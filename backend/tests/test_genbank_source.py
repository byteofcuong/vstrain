import dataclasses
import datetime as dt
import hashlib
import json
import shutil
import subprocess
import threading
import time
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from sqlalchemy import func, select

from app.config import settings
from app.geo.seed import seed_geo
from app.jobs import queue, tools
from app.jobs.steps import JobContext
from app.models import Build, BuildSample, DatasetDef, Job, JobStep, Sample, SampleSequence, SampleStatus
from app.pathogens import get_pathogen, registry
from app.samples import source
from app.samples.source import (
    PREFILTER_FILES,
    SourceProblem,
    check_columns,
    download,
    ingest_genbank,
    keep_latest,
    too_many_gone,
)
from app.samples.visibility import change_visibility

DENGUE = get_pathogen("dengue")
COLUMNS = [*DENGUE.source.required_columns, "authors"]


# File trong thư mục phục vụ bật ETag theo nội dung và 304; mỗi request ghi một dòng "<đường dẫn> <If-None-Match>".
CONDITIONAL = ".conditional"


# --- Máy chủ HTTP cục bộ: phục vụ file trong một thư mục, hoặc một câu trả lời hỏng theo đường dẫn ---


class _Handler(BaseHTTPRequestHandler):
    folder: Path

    def do_GET(self):  # noqa: N802 - tên do http.server đặt
        if self.path == "/truncated":
            self.send_response(200)
            self.send_header("Content-Length", "1000")
            self.end_headers()
            self.wfile.write(b"only a part")
            return
        if self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", "/big.zst")
            self.end_headers()
            return
        if self.path in ("/chunked", "/slow"):
            # Không có Content-Length: chỉ đếm byte thật mới biết file lớn bao nhiêu. `/slow` nhỏ giọt từng chút.
            self.send_response(200)
            self.end_headers()
            for _ in range(20):
                self.wfile.write(b"x" * 100)
                self.wfile.flush()
                if self.path == "/slow":
                    time.sleep(0.1)
            return
        target = self.folder / self.path.lstrip("/")
        if not target.is_file():
            self.send_error(404)
            return
        body = target.read_bytes()
        etag = '"phien-ban-1"'
        if (self.folder / CONDITIONAL).exists():
            # Như S3 của data.nextstrain.org: ETag theo nội dung, trả 304 khi bản của bên tải còn đúng (Phase 70, E8).
            etag = f'"{hashlib.sha256(body).hexdigest()[:16]}"'
            with (self.folder / CONDITIONAL).open("a", encoding="utf-8") as log:
                log.write(f"{self.path} {self.headers.get('If-None-Match')}\n")
            if self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.end_headers()
                return
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("ETag", etag)
        self.send_header("Last-Modified", "Wed, 25 Nov 2026 20:00:00 GMT")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


@pytest.fixture
def server(tmp_path) -> Iterator[tuple[str, Path]]:
    folder = tmp_path / "served"
    folder.mkdir()
    handler = type("Handler", (_Handler,), {"folder": folder})
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}", folder
    httpd.shutdown()
    httpd.server_close()


# --- Tải ---


def test_a_download_lands_whole_with_its_size_and_checksum(server, tmp_path):
    base, served = server
    (served / "metadata.tsv.zst").write_bytes(b"x" * 300_000)

    info = download(f"{base}/metadata.tsv.zst", tmp_path / "metadata.tsv.zst")

    assert (tmp_path / "metadata.tsv.zst").read_bytes() == b"x" * 300_000
    assert info["bytes"] == 300_000
    assert info["sha256"] == hashlib.sha256(b"x" * 300_000).hexdigest()
    assert info["etag"] == '"phien-ban-1"'
    assert not list(tmp_path.glob("*.part"))


@pytest.mark.parametrize("path", ["/missing.zst", "/truncated", "/big.zst", "/redirect"])
def test_a_download_that_fails_is_too_big_or_is_redirected_leaves_nothing_behind(server, tmp_path, path):
    # Redirect bị từ chối dù đích hợp lệ: địa chỉ cố định trong cấu hình, nên redirect nghĩa là nguồn đã đổi.
    base, served = server
    (served / "big.zst").write_bytes(b"x" * 2_000 if path == "/big.zst" else b"x")
    (tmp_path / "out.zst").write_bytes(b"ban cu")  # bản của lần trước không bị ghi đè bằng bản hỏng

    with pytest.raises(SourceProblem):
        download(f"{base}{path}", tmp_path / "out.zst", max_bytes=1_000)

    assert (tmp_path / "out.zst").read_bytes() == b"ban cu"
    assert not list(tmp_path.glob("*.part"))


def test_a_file_of_unknown_length_is_cut_off_at_the_limit(server, tmp_path):
    base, _ = server
    out = tmp_path / "out"
    out.mkdir()
    with pytest.raises(SourceProblem, match="larger than 1000"):
        download(f"{base}/chunked", out / "out.zst", max_bytes=1_000)
    assert list(out.iterdir()) == []


def test_a_download_that_trickles_in_is_stopped_at_its_deadline(server, tmp_path):
    # Mỗi lần đọc đều có dữ liệu trước timeout của socket, nên chỉ hạn tổng của cả lần tải mới dừng được nó.
    base, _ = server
    out = tmp_path / "out"
    out.mkdir()
    with pytest.raises(SourceProblem, match="deadline"):
        download(f"{base}/slow", out / "out.zst", deadline=0.5)
    assert list(out.iterdir()) == []


@pytest.mark.parametrize("url", ["file:///etc/passwd", "ftp://example.org/a.zst"])
def test_only_web_addresses_are_downloaded(tmp_path, url):
    with pytest.raises(SourceProblem):
        download(url, tmp_path / "out.zst")
    assert list(tmp_path.iterdir()) == []


# --- Cột ---


def test_a_missing_required_column_is_named_and_unknown_columns_are_only_reported():
    header = [column for column in COLUMNS if column != "E_coverage"] + ["brand_new"]
    with pytest.raises(SourceProblem, match="E_coverage"):
        check_columns(header, DENGUE.source)

    warnings = check_columns([*DENGUE.source.required_columns, "brand_new"], DENGUE.source)
    assert warnings["unknown_columns"] == ["brand_new"]
    assert "authors" in warnings["missing_known_columns"]


@pytest.mark.parametrize(
    "header",
    [
        [],
        ["<!DOCTYPE html>"],
        ["﻿accession", *DENGUE.source.required_columns[1:]],
        [*DENGUE.source.required_columns, "country"],
    ],
    ids=["empty", "html", "bom", "duplicate"],
)
def test_a_header_that_cannot_be_trusted_is_refused(header):
    with pytest.raises(SourceProblem):
        check_columns(header, DENGUE.source)


def test_exactly_five_percent_gone_is_allowed_and_one_more_is_not():
    for total in range(1, 2001):
        assert not too_many_gone(total // 20, total), total
        assert too_many_gone(total // 20 + 1, total), total
    assert not too_many_gone(0, 0)


def test_the_columns_the_selection_reads_are_required():
    assert {"is_lab_host", "E_coverage", "region", "serotype_genbank"} <= set(DENGUE.source.required_columns)


# --- Dọn thư mục nguồn ---


def test_only_the_newest_day_folders_are_kept_and_nothing_else_is_touched(tmp_path):
    days = [(dt.date(2026, 10, 1) + dt.timedelta(days=offset)).isoformat() for offset in range(10)]
    for day in days:
        (tmp_path / day).mkdir()
        (tmp_path / day / "metadata.tsv.zst").write_bytes(b"x")
    (tmp_path / "ghi-chu").mkdir()
    (tmp_path / "2026-10-99.txt").write_text("không phải thư mục ngày")
    outside = tmp_path.parent / "ngoai"
    outside.mkdir(exist_ok=True)
    (outside / "giu.txt").write_text("giữ")
    # Một symlink mang tên ngày cũ nhất, trỏ ra ngoài: không bao giờ bị coi là thư mục ngày, không bị đi theo.
    (tmp_path / "2000-01-01").symlink_to(outside, target_is_directory=True)

    removed = keep_latest(tmp_path, 7)

    assert sorted(removed) == days[:3]
    expected = sorted([*days[3:], "ghi-chu", "2026-10-99.txt", "2000-01-01"])
    assert sorted(path.name for path in tmp_path.iterdir()) == expected
    assert (outside / "giu.txt").exists()


# --- Cả job, với `augur read-file` giả (chép nguyên file) ---


def metadata_text(accessions: list[str], columns: list[str] = COLUMNS) -> str:
    values = {"date": "2019-05-01", "region": "Asia", "country": "Thailand", "serotype_genbank": "denv1"}
    lines = ["\t".join(columns)]
    for accession in accessions:
        row = values | {"accession": accession, "strain": f"strain-{accession}", "E_coverage": "1.0"}
        lines.append("\t".join(row.get(column, "") for column in columns))
    return "\n".join(lines) + "\n"


def publish(served: Path, accessions: list[str], *, without_sequence: tuple[str, ...] = (), **options) -> None:
    (served / "metadata_all.tsv.zst").write_text(metadata_text(accessions, **options), encoding="utf-8")
    fasta = "".join(f">{accession}\n{'ACGT' * 3000}\n" for accession in accessions if accession not in without_sequence)
    (served / "sequences_all.fasta.zst").write_text(fasta, encoding="utf-8")


@pytest.fixture
def feed(server, tmp_path, monkeypatch) -> Path:
    """Mầm bệnh dengue lấy dữ liệu từ máy chủ cục bộ; `augur read-file` được thay bằng phép chép file."""
    base, served = server
    changed = dataclasses.replace(
        DENGUE.source, metadata_url=f"{base}/metadata_all.tsv.zst", sequences_url=f"{base}/sequences_all.fasta.zst"
    )
    monkeypatch.setitem(registry.PATHOGENS, "dengue", dataclasses.replace(DENGUE, source=changed))
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))

    def run_tool(
        argv,
        *,
        cwd,
        log_path,
        timeout,
        env=None,
        allowed=tools.ALLOWED_TOOLS,
        stop=None,
        stdout_path=None,
        max_output_bytes=None,
    ):
        argv = [str(argument) for argument in argv]
        assert argv[:2] == ["augur", "read-file"] and len(argv) == 3 and "augur" in allowed
        assert max_output_bytes == source.MAX_UNPACKED_BYTES  # bản giải nén luôn có trần
        shutil.copyfile(argv[2], stdout_path)
        log_path.write_text("", encoding="utf-8")
        return tools.ToolResult(tuple(argv), 0, 0.1, 0.1, 10.0, log_path, "")

    monkeypatch.setattr(tools, "run_tool", run_tool)
    return served


def ingest_now(session, work: Path, params: dict | None = None) -> dict:
    work.mkdir(parents=True, exist_ok=True)
    queue.enqueue(session, "ingest_genbank", {"pathogen": "dengue"} if params is None else params)
    # Chỉ lấy job nạp: hàng đợi có thể đang giữ job publish lại mà chính lần nạp trước vừa xếp (Phase 53).
    job = queue.claim(session, "w1", frozenset({"ingest_genbank"}))
    return ingest_genbank(JobContext(session=session, job=job, work_dir=work))


def statuses(session) -> dict[str, tuple[str, bool]]:
    rows = session.execute(select(Sample.accession, Sample.status, Sample.meta).where(Sample.source == "genbank"))
    return {accession: (status, "withdrawn_at" in meta) for accession, status, meta in rows}


ACCESSIONS = [f"PQ{number:06d}" for number in range(20)]


@pytest.fixture(autouse=True)
def geography(session):
    seed_geo(session)


def test_a_daily_ingest_downloads_checks_and_imports_then_cleans_up(session, feed, tmp_path):
    publish(feed, ACCESSIONS, columns=[*COLUMNS, "brand_new"])

    result = ingest_now(session, tmp_path / "job")

    assert (result["created"], result["updated"], result["withdrawn"], result["restored"]) == (20, 0, 0, 0)
    assert result["unknown_columns"] == ["brand_new"]
    assert result["metadata_sha256"] == hashlib.sha256((feed / "metadata_all.tsv.zst").read_bytes()).hexdigest()
    day = Path(settings.data_dir) / "sources" / "dengue" / dt.datetime.now(dt.UTC).date().isoformat()
    record = json.loads((day / "SOURCE.json").read_text(encoding="utf-8"))
    assert record["metadata"]["bytes"] == (feed / "metadata_all.tsv.zst").stat().st_size
    assert (day / "sequences_all.fasta.zst").read_bytes() == (feed / "sequences_all.fasta.zst").read_bytes()
    assert [path.name for path in day.parent.iterdir()] == [day.name]  # không còn thư mục `.part`
    # Bản giải nén (hàng trăm MB khi chạy thật) không ở lại thư mục của job.
    assert not list((tmp_path / "job").glob("*.tsv")) and not list((tmp_path / "job").glob("*.fasta"))
    names = [step.name for step in session.scalars(select(JobStep).order_by(JobStep.position))]
    assert names == ["download", "decompress_metadata", "decompress_sequences", "check", "import", "withdraw"]
    assert set(statuses(session).values()) == {(SampleStatus.ACCEPTED.value, False)}


def test_ingesting_the_same_files_again_changes_nothing(session, feed, tmp_path):
    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-1")
    before = statuses(session)
    sequences = dict(session.execute(select(SampleSequence.sample_id, SampleSequence.sha256)).all())

    result = ingest_now(session, tmp_path / "job-2")

    assert (result["created"], result["withdrawn"], result["restored"]) == (0, 0, 0)
    assert statuses(session) == before
    assert dict(session.execute(select(SampleSequence.sample_id, SampleSequence.sha256)).all()) == sequences


def test_a_record_gone_from_the_source_is_hidden_and_comes_back_when_it_returns(session, feed, tmp_path):
    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-1")
    # Admin đã ẩn một bản ghi khác: lần nạp không bao giờ đụng tới quyết định đó.
    hidden_by_admin = session.scalars(select(Sample).filter_by(accession=ACCESSIONS[1])).one()
    hidden_by_admin.status = SampleStatus.HIDDEN.value
    session.commit()

    publish(feed, ACCESSIONS[2:] + ["PQ999999"])  # hai bản ghi biến mất (10% của 20) thì quá ngưỡng...
    with pytest.raises(SourceProblem, match="2/20"):
        ingest_now(session, tmp_path / "job-2")
    assert session.scalar(select(func.count()).select_from(Sample).filter_by(accession="PQ999999")) == 0

    publish(feed, ACCESSIONS[1:])  # ...một bản ghi (5%) thì đúng ngưỡng: nạp và ẩn
    result = ingest_now(session, tmp_path / "job-3")

    assert result["withdrawn"] == 1
    after = statuses(session)
    assert after[ACCESSIONS[0]] == (SampleStatus.HIDDEN.value, True)
    assert after[ACCESSIONS[1]] == (SampleStatus.HIDDEN.value, False)

    # Vẫn vắng ở lần sau: không bị đánh dấu lại, không đếm lại.
    marked = session.scalars(select(Sample).filter_by(accession=ACCESSIONS[0])).one().meta["withdrawn_at"]
    result = ingest_now(session, tmp_path / "job-3b")
    assert result["withdrawn"] == 0
    assert session.scalars(select(Sample).filter_by(accession=ACCESSIONS[0])).one().meta["withdrawn_at"] == marked

    publish(feed, ACCESSIONS)
    result = ingest_now(session, tmp_path / "job-4")

    assert result["restored"] == 1
    after = statuses(session)
    assert after[ACCESSIONS[0]] == (SampleStatus.ACCEPTED.value, False)
    assert after[ACCESSIONS[1]] == (SampleStatus.HIDDEN.value, False)


def test_a_record_whose_sequence_is_missing_counts_as_gone_so_a_cut_fasta_is_caught(session, feed, tmp_path):
    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-1")

    publish(feed, ACCESSIONS, without_sequence=tuple(ACCESSIONS[10:]))  # FASTA cụt giữa chừng
    with pytest.raises(SourceProblem, match="10/20"):
        ingest_now(session, tmp_path / "job-2")
    assert set(statuses(session).values()) == {(SampleStatus.ACCEPTED.value, False)}

    publish(feed, ACCESSIONS, without_sequence=(ACCESSIONS[5],))
    assert ingest_now(session, tmp_path / "job-3")["withdrawn"] == 1
    assert statuses(session)[ACCESSIONS[5]] == (SampleStatus.HIDDEN.value, True)


def test_an_import_that_breaks_half_way_hides_nothing_and_a_rerun_settles_it(session, feed, tmp_path, monkeypatch):
    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-1")
    publish(feed, ACCESSIONS[1:] + ["PQ999999"])
    real_import = source.import_genbank

    def breaks_after_the_first_batch(*args, **options):
        real_import(*args, **(options | {"batch_size": 5}))  # các lô đầu đã commit, như khi chạy thật
        raise OSError("disk full")

    monkeypatch.setattr(source, "import_genbank", breaks_after_the_first_batch)
    with pytest.raises(OSError):
        ingest_now(session, tmp_path / "job-2")
    assert set(statuses(session).values()) == {(SampleStatus.ACCEPTED.value, False)}

    monkeypatch.setattr(source, "import_genbank", real_import)
    assert ingest_now(session, tmp_path / "job-3")["withdrawn"] == 1
    assert statuses(session)[ACCESSIONS[0]] == (SampleStatus.HIDDEN.value, True)


def test_leftovers_of_a_killed_download_are_cleared_by_the_next_one(session, feed, tmp_path):
    folder = Path(settings.data_dir) / "sources" / "dengue"
    for name in ("2020-01-01.part", "2020-01-02.old"):
        (folder / name).mkdir(parents=True)
        (folder / name / "metadata_all.tsv.zst").write_bytes(b"do dang")
    (folder / "ghi-chu.part").mkdir()  # tên không theo dạng ngày: không phải của job này, không đụng tới
    publish(feed, ACCESSIONS)

    ingest_now(session, tmp_path / "job")

    today = dt.datetime.now(dt.UTC).date().isoformat()
    assert sorted(path.name for path in folder.iterdir()) == sorted([today, "ghi-chu.part"])


def test_a_copy_of_the_day_moved_aside_is_put_back_when_the_new_one_cannot_take_its_place(
    session, feed, tmp_path, monkeypatch
):
    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-1")
    day = Path(settings.data_dir) / "sources" / "dengue" / dt.datetime.now(dt.UTC).date().isoformat()
    good = {path.name: path.read_bytes() for path in day.iterdir()}
    rename = Path.rename

    def fails_for_the_new_copy(self, target):
        if self.name.endswith(".part"):
            raise OSError("disk full")
        return rename(self, target)

    monkeypatch.setattr(Path, "rename", fails_for_the_new_copy)
    with pytest.raises(OSError):
        ingest_now(session, tmp_path / "job-2")

    assert {path.name: path.read_bytes() for path in day.iterdir()} == good
    assert [path.name for path in day.parent.iterdir()] == [day.name]


def test_a_failed_download_keeps_the_last_good_copy_of_the_day(session, feed, tmp_path):
    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-1")
    day = Path(settings.data_dir) / "sources" / "dengue" / dt.datetime.now(dt.UTC).date().isoformat()
    good = {path.name: path.read_bytes() for path in day.iterdir()}

    (feed / "sequences_all.fasta.zst").unlink()  # tải metadata được, chuỗi thì hỏng
    with pytest.raises(SourceProblem):
        ingest_now(session, tmp_path / "job-2")

    assert {path.name: path.read_bytes() for path in day.iterdir()} == good
    assert [path.name for path in day.parent.iterdir()] == [day.name]


def test_records_already_withdrawn_do_not_count_towards_the_limit_again(session, feed, tmp_path):
    many = [f"PQ{number:06d}" for number in range(40)]
    publish(feed, many)
    ingest_now(session, tmp_path / "job-1")
    publish(feed, many[2:])
    assert ingest_now(session, tmp_path / "job-2")["withdrawn"] == 2  # 2/40, đúng ngưỡng

    # Hai bản ghi đã rút vẫn vắng, thêm một bản ghi nữa biến mất: 1/38 bản ghi còn hiện, dưới ngưỡng.
    publish(feed, many[3:])
    assert ingest_now(session, tmp_path / "job-3")["withdrawn"] == 1


def test_a_withdrawn_record_that_an_administrator_shows_again_stays_shown(session, feed, tmp_path):
    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-1")
    publish(feed, ACCESSIONS[1:])
    ingest_now(session, tmp_path / "job-2")
    shown = session.scalars(select(Sample).filter_by(accession=ACCESSIONS[0])).one()
    shown.status = SampleStatus.ACCEPTED.value  # admin bấm "hiện lại"
    session.commit()

    assert ingest_now(session, tmp_path / "job-3")["withdrawn"] == 0
    assert statuses(session)[ACCESSIONS[0]] == (SampleStatus.ACCEPTED.value, True)

    # Bản ghi trở lại nguồn: dấu rút được xoá, nhưng nó đã hiện nên không có gì để hiện lại (Phase 53).
    publish(feed, ACCESSIONS)
    assert ingest_now(session, tmp_path / "job-4")["restored"] == 0
    assert statuses(session)[ACCESSIONS[0]] == (SampleStatus.ACCEPTED.value, False)


def test_a_withdrawn_record_the_administrator_hid_again_stays_hidden_when_it_returns(session, feed, tmp_path):
    # Phase 53 (A6): rút tự động → admin cho hiện → admin ẩn lại. Quyết định cuối là của admin.
    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-1")
    publish(feed, ACCESSIONS[1:])
    ingest_now(session, tmp_path / "job-2")
    record = session.scalars(select(Sample).filter_by(accession=ACCESSIONS[0])).one()
    change_visibility(session, record, hide=False)
    change_visibility(session, record, hide=True)
    session.commit()

    publish(feed, ACCESSIONS)
    result = ingest_now(session, tmp_path / "job-3")

    assert result["restored"] == 0
    assert statuses(session)[ACCESSIONS[0]] == (SampleStatus.HIDDEN.value, False)


def current_build_of(session, accessions: list[str], slug: str = "dengue-denv1") -> Build:
    """Một build hiện hành đã publish, có các bản ghi này làm tip."""
    dataset = DatasetDef(
        slug=slug,
        title=slug,
        pathogen="dengue",
        lineage="denv1",
        serotype="denv1",
        gene="genome",
        min_length=5000,
        max_samples=10,
    )
    session.add(dataset)
    session.flush()
    build = Build(dataset_id=dataset.id, is_current=True, path=f"{slug}/b000001/p-000000000000")
    session.add(build)
    session.flush()
    for accession in accessions:
        sample_id = session.scalars(select(Sample.id).filter_by(accession=accession)).one()
        session.add(BuildSample(build_id=build.id, sample_id=sample_id, role="context"))
    session.commit()
    return build


def queued_publications(session) -> list[int]:
    return sorted(
        session.scalars(
            select(Job.params["build_id"].as_integer()).where(Job.kind == "publish_build", Job.status == "queued")
        )
    )


def test_an_ingest_that_changes_hides_or_shows_a_tip_queues_one_publication_of_its_tree(session, feed, tmp_path):
    # Phase 53 (B3): file đã publish chỉ đổi khi publish lại.
    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-1")
    build = current_build_of(session, ACCESSIONS[:3])

    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-2")
    assert queued_publications(session) == []  # không gì đổi

    (feed / "metadata_all.tsv.zst").write_text(
        metadata_text(ACCESSIONS).replace(f"strain-{ACCESSIONS[1]}", "renamed"), encoding="utf-8"
    )
    ingest_now(session, tmp_path / "job-3")
    assert queued_publications(session) == [build.id]

    publish(feed, ACCESSIONS)  # tên cũ trở lại; xoá hàng đợi để bước sau chỉ thấy việc rút
    ingest_now(session, tmp_path / "job-3b")
    session.execute(Job.__table__.delete().where(Job.kind == "publish_build"))
    session.commit()
    publish(feed, ACCESSIONS[1:])  # tip đầu tiên bị rút
    assert ingest_now(session, tmp_path / "job-4")["withdrawn"] == 1
    assert queued_publications(session) == [build.id]

    session.execute(Job.__table__.delete().where(Job.kind == "publish_build"))
    session.commit()
    publish(feed, ACCESSIONS)  # nó trở lại
    assert ingest_now(session, tmp_path / "job-5")["restored"] == 1
    assert queued_publications(session) == [build.id]


def test_a_record_withdrawn_from_the_source_republishes_an_old_build_that_still_holds_it(session, feed, tmp_path):
    # Phase 66 (#2): rút là quyền riêng tư như ẩn; bản publish của build cũ vẫn được phát ở URL cũ.
    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-1")
    old = current_build_of(session, ACCESSIONS[:3])
    old.is_current = False
    session.commit()
    session.execute(Job.__table__.delete().where(Job.kind == "publish_build"))
    session.commit()

    publish(feed, ACCESSIONS[1:])
    assert ingest_now(session, tmp_path / "job-2")["withdrawn"] == 1

    assert queued_publications(session) == [old.id]


def test_a_file_missing_a_required_column_fails_before_anything_is_written(session, feed, tmp_path):
    publish(feed, ACCESSIONS, columns=[column for column in COLUMNS if column != "is_lab_host"])

    with pytest.raises(SourceProblem, match="is_lab_host"):
        ingest_now(session, tmp_path / "job")

    assert session.scalar(select(func.count()).select_from(Sample)) == 0


@pytest.mark.parametrize(
    ("params", "error"),
    [({"pathogen": "zika"}, LookupError), ({"pathogen": "dengue", "url": "http://example.org/x"}, ValueError)],
)
def test_the_job_takes_only_a_known_pathogen_and_never_an_address(session, feed, tmp_path, params, error):
    with pytest.raises(error):
        ingest_now(session, tmp_path / "job", params)
    assert not (Path(settings.data_dir) / "sources").exists()


def test_old_source_folders_are_pruned_after_an_ingest(session, feed, tmp_path):
    folder = Path(settings.data_dir) / "sources" / "dengue"
    for offset in range(1, 10):
        (folder / (dt.date(2020, 1, 1) + dt.timedelta(days=offset)).isoformat()).mkdir(parents=True)
    publish(feed, ACCESSIONS)

    ingest_now(session, tmp_path / "job")

    kept = sorted(path.name for path in folder.iterdir() if path.is_dir())
    assert len(kept) == 7 and kept[-1] == dt.datetime.now(dt.UTC).date().isoformat()


# --- Giải nén thật ---


@pytest.mark.tools
def test_a_zstandard_file_is_read_back_by_augur(tmp_path):
    text = metadata_text(ACCESSIONS)
    (tmp_path / "metadata.tsv").write_text(text, encoding="utf-8")
    subprocess.run(["zstd", "-q", "metadata.tsv"], cwd=tmp_path, check=True)  # noqa: S607 - chỉ trong test
    (tmp_path / "metadata.tsv").unlink()

    tools.run_tool(
        ["augur", "read-file", tmp_path / "metadata.tsv.zst"],
        cwd=tmp_path,
        log_path=tmp_path / "read.log",
        timeout=60,
        stdout_path=tmp_path / "out.tsv",
    )

    assert (tmp_path / "out.tsv").read_text(encoding="utf-8") == text


# --- Nguồn lọc trước (SARS-CoV-2) ---

COVID = registry.PATHOGENS["sars-cov-2"]
COVID_COLUMNS = ["strain", "genbank_accession", "date", "region", "country", "division", "location", "host", "length"]


@pytest.fixture
def covid_feed(server, tmp_path, monkeypatch):
    """SARS-CoV-2 lấy hai file từ máy chủ cục bộ; bước lọc trước được thay bằng phép ghi các dòng đã chọn."""
    base, served = server
    changed = dataclasses.replace(
        COVID.source,
        metadata_url=f"{base}/metadata.tsv.zst",
        sequences_url=f"{base}/sequences.fasta.zst",
    )
    monkeypatch.setitem(registry.PATHOGENS, "sars-cov-2", dataclasses.replace(COVID, source=changed))
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    kept: dict = {"rows": [], "gone": set()}

    def fake_prefilter(run, folder, files, source):
        # Kho bối cảnh lấy từ chính tập mở (Phase 63): không còn tải tập bối cảnh riêng.
        assert set(files) == {"metadata", "sequences"}
        for name in PREFILTER_FILES:  # file trung gian như bước lọc thật để lại
            (folder / name).write_text("x\n", encoding="utf-8")
        lines = ["\t".join(COVID_COLUMNS)] + [
            "\t".join([strain, accession, "2021-07-03", "Asia", country, country, "", "Human", "29000"])
            for strain, accession, country in kept["rows"]
        ]
        (folder / "metadata.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")
        fasta = "".join(f">{strain}\n{'ACGT' * 7000}\n" for strain, _, _ in kept["rows"])
        (folder / "sequences.fasta").write_text(fasta, encoding="utf-8")
        return {"metadata": folder / "metadata.tsv", "sequences": folder / "sequences.fasta"}

    monkeypatch.setattr(source, "prefilter", fake_prefilter)

    def fake_listed(run, folder, metadata, column, accessions):
        # Bản nguồn đầy đủ còn mọi bản ghi từng được phục vụ, trừ những bản ghi bị rút thật (`gone`).
        assert metadata.name == "metadata.tsv.zst" and column == "genbank_accession"
        return set(accessions) - kept["gone"]

    monkeypatch.setattr(source, "listed_accessions", fake_listed)
    for name in ("metadata.tsv.zst", "sequences.fasta.zst"):
        (served / name).write_text("big\n", encoding="utf-8")
    return kept


def covid_rows(home: range, context: range) -> list[tuple[str, str, str]]:
    return [(f"Vietnam/{n}/2021", f"OK{n:06d}", "Vietnam") for n in home] + [
        (f"Thailand/{n}/2021", f"OL{n:06d}", "Thailand") for n in context
    ]


def test_a_prefiltered_source_is_imported_and_its_big_files_are_not_kept(session, covid_feed, tmp_path):
    covid_feed["rows"] = covid_rows(range(20), range(10))

    result = ingest_now(session, tmp_path / "w1", {"pathogen": "sars-cov-2"})

    assert result["created"] == 30
    sample = session.scalars(select(Sample).filter_by(accession="OK000003")).one()
    assert (sample.pathogen, sample.display_name, sample.country) == ("sars-cov-2", "Vietnam/3/2021", "Vietnam")
    (day,) = (tmp_path / "data" / "sources" / "sars-cov-2").iterdir()
    assert sorted(path.name for path in day.iterdir()) == ["SOURCE.json"]
    # File trung gian của bước lọc cũng không ở lại thư mục làm việc.
    assert not [name for name in PREFILTER_FILES if (tmp_path / "w1" / name).exists()]


def test_each_file_of_a_source_is_held_to_the_limit_that_source_sets(
    session, covid_feed, tmp_path, server, monkeypatch
):
    _, served = server
    covid = registry.PATHOGENS["sars-cov-2"]
    small = dataclasses.replace(covid, source=dataclasses.replace(covid.source, max_download_mb=1))
    monkeypatch.setitem(registry.PATHOGENS, "sars-cov-2", small)
    (served / "sequences.fasta.zst").write_bytes(b"x" * ((1 << 20) + 1))

    with pytest.raises(SourceProblem, match=f"larger than {1 << 20} bytes"):
        ingest_now(session, tmp_path / "w1", {"pathogen": "sars-cov-2"})


def test_a_prefiltered_ingest_that_fails_does_not_keep_its_big_files(session, covid_feed, tmp_path):
    covid_feed["rows"] = covid_rows(range(20), range(10))
    ingest_now(session, tmp_path / "w1", {"pathogen": "sars-cov-2"})
    covid_feed["rows"] = covid_rows(range(5), range(10))  # 15/20 mẫu Việt Nam biến mất: cổng 5% chặn

    with pytest.raises(SourceProblem):
        ingest_now(session, tmp_path / "w2", {"pathogen": "sars-cov-2"})

    (day,) = (tmp_path / "data" / "sources" / "sars-cov-2").iterdir()
    assert sorted(path.name for path in day.iterdir()) == ["SOURCE.json"]


def test_a_context_set_that_changes_withdraws_nothing_outside_the_home_country(session, covid_feed, tmp_path):
    covid_feed["rows"] = covid_rows(range(20), range(10))
    ingest_now(session, tmp_path / "w1", {"pathogen": "sars-cov-2"})
    # Tuần sau: tập bối cảnh khác hẳn; một mẫu Việt Nam bị rút (1/20, đúng ngưỡng 5%).
    covid_feed["rows"] = covid_rows(range(1, 20), range(10, 20))

    result = ingest_now(session, tmp_path / "w2", {"pathogen": "sars-cov-2"})

    assert result["withdrawn_accessions"] == ["OK000000"]
    shown = set(session.scalars(select(Sample.accession).where(Sample.status == "accepted")))
    assert {f"OL{n:06d}" for n in range(20)} <= shown


def test_a_context_record_gone_from_the_full_source_is_withdrawn_too(session, covid_feed, tmp_path):
    # Phase 53 (B10): trước đây chỉ mẫu Việt Nam được xét, mẫu bối cảnh bị rút hiện mãi.
    covid_feed["rows"] = covid_rows(range(20), range(20))
    ingest_now(session, tmp_path / "w1", {"pathogen": "sars-cov-2"})
    # Tuần sau: tập bối cảnh khác hẳn; một mẫu Việt Nam và một mẫu bối cảnh bị rút thật (2/40, đúng ngưỡng 5%).
    covid_feed["rows"] = covid_rows(range(1, 20), range(20, 30))
    covid_feed["gone"] = {"OL000003"}

    result = ingest_now(session, tmp_path / "w2", {"pathogen": "sars-cov-2"})

    assert result["withdrawn_accessions"] == ["OK000000", "OL000003"]
    shown = set(session.scalars(select(Sample.accession).where(Sample.status == "accepted")))
    assert {f"OL{n:06d}" for n in range(20) if n != 3} <= shown


def test_the_withdrawal_limit_of_a_prefiltered_source_counts_every_record(session, covid_feed, tmp_path):
    covid_feed["rows"] = covid_rows(range(20), range(20))
    ingest_now(session, tmp_path / "w1", {"pathogen": "sars-cov-2"})
    covid_feed["rows"] = covid_rows(range(20), range(20, 30))  # tập bối cảnh khác hẳn: phải hỏi bản đầy đủ
    covid_feed["gone"] = {f"OL{n:06d}" for n in range(3)}  # 3/40: quá 5%, có thể là bản nguồn bị cắt cụt

    with pytest.raises(SourceProblem, match="3/40"):
        ingest_now(session, tmp_path / "w2", {"pathogen": "sars-cov-2"})


# --- Request có điều kiện (Phase 70, E8) ---


def requests_of(served: Path) -> list[str]:
    return (served / CONDITIONAL).read_text(encoding="utf-8").splitlines()


def test_a_download_sends_the_validators_it_is_given_and_reports_a_file_that_did_not_change(server, tmp_path):
    base, served = server
    (served / CONDITIONAL).write_text("", encoding="utf-8")
    (served / "a.zst").write_bytes(b"x" * 1000)
    first = download(f"{base}/a.zst", tmp_path / "a.zst")

    again = download(f"{base}/a.zst", tmp_path / "b.zst", etag=first["etag"], last_modified=first["last_modified"])

    assert again is None and not (tmp_path / "b.zst").exists() and not list(tmp_path.glob("*.part"))
    assert requests_of(served) == ["/a.zst None", f"/a.zst {first['etag']}"]
    (served / "a.zst").write_bytes(b"y" * 1000)
    changed = download(f"{base}/a.zst", tmp_path / "b.zst", etag=first["etag"])
    assert changed["sha256"] == hashlib.sha256(b"y" * 1000).hexdigest()


def test_an_unchanged_source_is_not_downloaded_or_imported_again(session, feed, tmp_path):
    (feed / CONDITIONAL).write_text("", encoding="utf-8")
    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-1")
    folder = Path(settings.data_dir) / "sources" / "dengue"
    before = {path.name: path.read_bytes() for path in folder.rglob("*") if path.is_file()}

    result = ingest_now(session, tmp_path / "job-2")

    assert result["unchanged"] is True and result["created"] == 0
    assert result["metadata_sha256"] == hashlib.sha256((feed / "metadata_all.tsv.zst").read_bytes()).hexdigest()
    assert {path.name: path.read_bytes() for path in folder.rglob("*") if path.is_file()} == before
    # Chỉ có bước tải; không giải nén, không nạp, không rút.
    last_job = session.scalar(select(func.max(JobStep.job_id)))
    names = [
        step.name for step in session.scalars(select(JobStep).filter_by(job_id=last_job).order_by(JobStep.position))
    ]
    assert names == ["download"]
    assert len(requests_of(feed)) == 4 and all(not line.endswith(" None") for line in requests_of(feed)[2:])


def test_when_one_file_changed_both_are_downloaded_whole_and_imported(session, feed, tmp_path):
    (feed / CONDITIONAL).write_text("", encoding="utf-8")
    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-1")
    sequences = (feed / "sequences_all.fasta.zst").read_bytes()
    (feed / "metadata_all.tsv.zst").write_text(metadata_text(ACCESSIONS, [*COLUMNS, "new"]), encoding="utf-8")
    assert (feed / "sequences_all.fasta.zst").read_bytes() == sequences

    result = ingest_now(session, tmp_path / "job-2")

    assert "unchanged" not in result and result["unknown_columns"] == ["new"]
    day = Path(settings.data_dir) / "sources" / "dengue" / dt.datetime.now(dt.UTC).date().isoformat()
    assert (day / "sequences_all.fasta.zst").read_bytes() == sequences
    # File đầu đã đổi thì file sau hỏi không điều kiện, một lần.
    second = requests_of(feed)[2:]
    assert len(second) == 2 and not second[0].endswith(" None")
    assert second[1] == "/sequences_all.fasta.zst None"


def test_when_only_the_second_file_changed_the_first_is_downloaded_again_whole(session, feed, tmp_path):
    (feed / CONDITIONAL).write_text("", encoding="utf-8")
    publish(feed, ACCESSIONS)
    ingest_now(session, tmp_path / "job-1")
    metadata = (feed / "metadata_all.tsv.zst").read_bytes()
    fasta = "".join(f">{accession}\n{'ACGT' * 3000}A\n" for accession in ACCESSIONS)
    (feed / "sequences_all.fasta.zst").write_text(fasta, encoding="utf-8")

    result = ingest_now(session, tmp_path / "job-2")

    assert "unchanged" not in result and result["updated"] == len(ACCESSIONS)
    day = Path(settings.data_dir) / "sources" / "dengue" / dt.datetime.now(dt.UTC).date().isoformat()
    assert (day / "metadata_all.tsv.zst").read_bytes() == metadata
    # metadata: 304, sequences: 200, rồi metadata tải lại không điều kiện.
    second = requests_of(feed)[2:]
    assert len(second) == 3 and second[2] == "/metadata_all.tsv.zst None"


def test_a_download_whose_import_failed_is_never_the_mark_for_the_next_one(session, feed, tmp_path, monkeypatch):
    (feed / CONDITIONAL).write_text("", encoding="utf-8")
    publish(feed, ACCESSIONS)

    def breaks(*args, **options):
        raise OSError("disk full")

    real_import = source.import_genbank
    monkeypatch.setattr(source, "import_genbank", breaks)
    with pytest.raises(OSError):
        ingest_now(session, tmp_path / "job-1")
    monkeypatch.setattr(source, "import_genbank", real_import)

    result = ingest_now(session, tmp_path / "job-2")

    assert "unchanged" not in result and result["created"] == 20
    assert all(line.endswith(" None") for line in requests_of(feed))


def test_a_changed_source_config_downloads_without_conditions(session, covid_feed, tmp_path, server, monkeypatch):
    # R3: kho bối cảnh 10.000 lên 25.000 phải nạp lại dù tập mở chưa đổi.
    _, served = server
    (served / CONDITIONAL).write_text("", encoding="utf-8")
    covid_feed["rows"] = covid_rows(range(3), range(2))
    ingest_now(session, tmp_path / "w1", {"pathogen": "sars-cov-2"})
    assert ingest_now(session, tmp_path / "w2", {"pathogen": "sars-cov-2"})["unchanged"] is True
    covid = registry.PATHOGENS["sars-cov-2"]
    bigger = dataclasses.replace(covid.source.prefilter, context_pool=covid.source.prefilter.context_pool + 1)
    monkeypatch.setitem(
        registry.PATHOGENS,
        "sars-cov-2",
        dataclasses.replace(covid, source=dataclasses.replace(covid.source, prefilter=bigger)),
    )

    result = ingest_now(session, tmp_path / "w3", {"pathogen": "sars-cov-2"})

    assert "unchanged" not in result
    assert all(line.endswith(" None") for line in requests_of(served)[-2:])
