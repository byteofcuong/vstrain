"""Fixture của stack test đầu-cuối (`specs/SPEC-e2e-co-lap.md`, Phase 51).

Hai lệnh, chạy trong image worker (cần `augur read-file` để đọc file `.zst`):

    python -m e2e.fixture choose --sources /data/sources --out e2e/accessions   (một lần, trên stack chính)
    python -m e2e.fixture load --sources /srv/sources                         (trên stack e2e)

`choose` chọn một tập accession cố định từ bản nguồn đã tải, theo luật tất định, và ghi danh sách vào repo.
`load` chỉ chạy trên database `vstrain_e2e`: nạp đúng các accession đó bằng đường nạp GenBank của webapp, đặt trần
nhỏ cho hai cây DENV1, xếp job dựng cây thật cho DENV1 (cả bộ gen, gen E) và sởi, và publish một cây SARS-CoV-2 nhỏ
tự sinh (workflow ncov cần mạng).
"""

import argparse
import csv
import hashlib
import json
import subprocess
import sys
from collections import defaultdict
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.engine import make_url

ACCESSIONS = Path(__file__).parent / "accessions"
E2E_DATABASE = "vstrain_e2e"

# Hai cây DENV1 của fixture lấy tối đa chừng này mẫu, để còn genome đủ điều kiện nằm ngoài cây cho test nộp mẫu.
DENV1_CAP = 150
# Cây dựng thật trên fixture; cây SARS-CoV-2 tự sinh.
REAL_BUILDS = ("dengue-denv1", "dengue-denv1-e", "measles-n450")
SYNTHETIC_COVID = "sars-cov-2-vietnam"

csv.field_size_limit(sys.maxsize)


def _rank(text: str) -> str:
    return hashlib.sha1(text.encode()).hexdigest()


def latest_snapshot(sources: Path, pathogen: str) -> Path:
    """Thư mục ngày mới nhất của nguồn một mầm bệnh (`data/sources/<pathogen>/<YYYY-MM-DD>/`)."""
    days = sorted(path for path in (sources / pathogen).iterdir() if path.is_dir())
    if not days:
        raise SystemExit(f"No downloaded source for {pathogen} in {sources}")
    return days[-1]


def _unpacked_lines(path: Path) -> Iterator[str]:
    with subprocess.Popen(
        ["augur", "read-file", str(path)], stdout=subprocess.PIPE, text=True, encoding="utf-8"
    ) as run:
        assert run.stdout is not None
        yield from run.stdout
    if run.returncode != 0:
        raise SystemExit(f"augur read-file {path} failed ({run.returncode})")


def read_metadata(path: Path) -> Iterator[dict[str, str]]:
    yield from csv.DictReader(_unpacked_lines(path), delimiter="\t")


def read_fasta(path: Path) -> Iterator[tuple[str, str]]:
    name, parts = None, []
    for line in _unpacked_lines(path):
        line = line.strip()
        if line.startswith(">"):
            if name is not None:
                yield name, "".join(parts)
            name, parts = line[1:].split()[0], []
        elif line:
            parts.append(line)
    if name is not None:
        yield name, "".join(parts)


def _exact_date(value: str) -> bool:
    return _year_known(value) and "X" not in value


def _year_known(value: str) -> bool:
    """Ngày dạng `YYYY-MM-DD`, cho phép tháng và ngày là `XX` (workflow nhận ngày mơ hồ), trước 2025."""
    return len(value) == 10 and value[4] == "-" and value[7] == "-" and value[:4].isdigit() and value < "2025"


def round_robin(groups: dict[Any, list[str]], count: int) -> list[str]:
    """Mỗi nhóm một mẫu mỗi lượt, nhóm và mẫu xếp theo hàm băm: tất định, trải đều theo nhóm."""
    queues = [sorted(members, key=_rank) for _, members in sorted(groups.items(), key=lambda item: _rank(str(item[0])))]
    chosen: list[str] = []
    while len(chosen) < count and any(queues):
        for queue in queues:
            if queue and len(chosen) < count:
                chosen.append(queue.pop(0))
    return chosen


def choose_dengue(rows: Iterable[dict[str, str]]) -> dict[str, list[str]]:
    """Genome DENV1 (Việt Nam theo từng loại địa danh, bối cảnh trải theo nước và năm) và vài chuỗi chỉ có gen E."""
    home: dict[str, list[str]] = defaultdict(list)
    context: dict[tuple[str, str], list[str]] = defaultdict(list)
    gene_only: dict[str, list[tuple[bool, str]]] = defaultdict(list)
    for row in rows:
        accession, serotype, date = row["accession"], row["serotype_genbank"], row["date"]
        length = int(row["length"] or 0)
        if not _year_known(date) or not row["country"] or not row["region"]:
            continue
        if serotype == "denv1" and length >= 10_000:
            # Mẫu Việt Nam có ngày đủ thì hiếm ngoài Khánh Hòa: nhận cả ngày chỉ biết năm, như nguồn GenBank.
            if row["country"] == "Vietnam":
                home[row["division"] or row["location"] or "(trống)"].append(accession)
            elif _exact_date(date):
                context[(row["country"], date[:4])].append(accession)
        if not _exact_date(date):
            continue
        coverage = float(row["E_coverage"] or 0)
        if serotype in {"denv1", "denv2", "denv3", "denv4"} and 1_000 <= length <= 2_500 and coverage >= 0.9:
            gene_only[serotype].append((row["country"] != "Vietnam", accession))
    # Việt Nam: đủ các loại địa danh mà bản đồ và bộ phân giải gặp (tỉnh, vùng, miền, trống).
    quotas = {"Nha Trang": 20, "Red River Delta": 6, "South": 15, "(trống)": 6}
    chosen_home = [a for place, n in quotas.items() for a in sorted(home.get(place, []), key=_rank)[:n]]
    chosen_e = [
        a
        for serotype in sorted(gene_only)
        for _, a in sorted(gene_only[serotype], key=lambda x: (x[0], _rank(x[1])))[:2]
    ]
    return {
        "denv1-home": chosen_home,
        "denv1-context": round_robin(context, 200),
        "e-gene-only": chosen_e,
    }


def choose_measles(rows: Iterable[dict[str, str]], lengths: dict[str, int]) -> dict[str, list[str]]:
    home: dict[str, list[str]] = defaultdict(list)
    context: dict[tuple[str, str], list[str]] = defaultdict(list)
    for row in rows:
        accession, date = row["accession"], row["date"]
        if not _exact_date(date) or not row["country"] or lengths.get(accession, 0) < 450:
            continue
        if row["country"] == "Vietnam":
            home[row["division"] or "(trống)"].append(accession)
        else:
            context[(row["country"], date[:4])].append(accession)
    return {"measles-home": round_robin(home, 15), "measles-context": round_robin(context, 35)}


def write_list(path: Path, sections: dict[str, list[str]]) -> int:
    lines = [f"# {name}\n" + "".join(f"{accession}\n" for accession in members) for name, members in sections.items()]
    path.write_text("".join(lines), encoding="utf-8", newline="\n")
    return sum(len(members) for members in sections.values())


def read_list(path: Path) -> set[str]:
    return {
        line.strip()
        for line in path.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.startswith("#")
    }


def choose(sources: Path, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    dengue = latest_snapshot(sources, "dengue")
    count = write_list(out / "dengue.txt", choose_dengue(read_metadata(dengue / "metadata_all.tsv.zst")))
    print(f"dengue: {count} accessions from {dengue.name}")
    measles = latest_snapshot(sources, "measles")
    lengths = {name: len(sequence) for name, sequence in read_fasta(measles / "sequences.fasta.zst")}
    count = write_list(out / "measles.txt", choose_measles(read_metadata(measles / "metadata.tsv.zst"), lengths))
    print(f"measles: {count} accessions from {measles.name}")


def require_e2e_database(url: str) -> None:
    """`load` ghi vào database: chỉ được chạy trên database của stack e2e."""
    name = make_url(url).database
    if name != E2E_DATABASE:
        raise SystemExit(f"Refusing to load the end-to-end fixture into database {name!r}; expected {E2E_DATABASE!r}")


def _subset(snapshot: Path, names: tuple[str, str], wanted: set[str], key: str, out: Path) -> tuple[Path, Path]:
    metadata_out, fasta_out = out / "metadata.tsv", out / "sequences.fasta"
    rows = read_metadata(snapshot / names[0])
    first = next(rows)
    with metadata_out.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(first), delimiter="\t", lineterminator="\n")
        writer.writeheader()
        for row in (first, *rows):
            if row[key] in wanted:
                writer.writerow(row)
    with fasta_out.open("w", encoding="utf-8", newline="\n") as handle:
        for name, sequence in read_fasta(snapshot / names[1]):
            if name in wanted:
                handle.write(f">{name}\n{sequence}\n")
    return metadata_out, fasta_out


def synthetic_tree(tips: int = 40) -> dict[str, Any]:
    """Một cây Auspice nhỏ, đủ cho trang SARS-CoV-2 hiện ra: tip có ngày, nước, vùng, clade."""
    countries = ["Vietnam", "Vietnam", "Vietnam", "Thailand", "Japan", "Singapore", "Cambodia", "India"]

    def tip(index: int) -> dict[str, Any]:
        country = countries[index % len(countries)]
        return {
            "name": f"E2E{index:04d}",
            "node_attrs": {
                "div": 0.0002 * (index % 7 + 1),
                "num_date": {"value": 2021.0 + index * 0.08},
                "country": {"value": country},
                "region": {"value": "Asia"},
                "clade_membership": {"value": "21J" if index % 2 else "21K"},
            },
        }

    def subtree(first: int, last: int, depth: int) -> dict[str, Any]:
        if last - first == 1:
            return tip(first)
        middle = (first + last) // 2
        return {
            "name": f"NODE_{first:04d}_{last:04d}",
            "node_attrs": {"div": 0.0001 * depth, "num_date": {"value": 2020.5 + depth * 0.05}},
            "children": [subtree(first, middle, depth + 1), subtree(middle, last, depth + 1)],
        }

    return {
        "version": "v2",
        "meta": {
            "title": "SARS-CoV-2 (cây nhỏ của test đầu-cuối)",
            "updated": "2026-01-01",
            "panels": ["tree", "map", "entropy", "frequencies"],
            "colorings": [
                {"key": "country", "title": "Country", "type": "categorical"},
                {"key": "region", "title": "Region", "type": "categorical"},
                {"key": "clade_membership", "title": "Clade", "type": "categorical"},
                {"key": "num_date", "title": "Date", "type": "continuous"},
            ],
            "genome_annotations": {"nuc": {"start": 1, "end": 29903, "strand": "+"}},
            "display_defaults": {"color_by": "clade_membership"},
        },
        "tree": subtree(0, tips, 0),
    }


def publish_synthetic(session, slug: str, work: Path) -> int:
    """Publish cây tự sinh qua đường publish thật, với dòng tip giả (cây không có mẫu trong database)."""
    from collections import namedtuple

    from app.build import publish
    from app.models import Build, DatasetDef

    row = namedtuple(
        "Row", "internal_id source display_name accession collection_date_raw admin_unit_code region_code meta role"
    )
    dataset = session.scalars(select(DatasetDef).filter_by(slug=slug)).one()
    tree = synthetic_tree()
    path = work / f"{slug}.json"
    path.write_text(json.dumps(tree), encoding="utf-8")
    original = publish._tip_rows
    publish._tip_rows = lambda _session, _build, tip_ids: [
        row(tip_id, "genbank", tip_id, None, None, None, None, {}, "context") for tip_id in tip_ids
    ]
    try:
        build = Build(dataset_id=dataset.id, sample_count=40)
        session.add(build)
        session.flush()
        publish.store_tree(dataset, build, path)
        publish.publish_build(session, build)
    finally:
        publish._tip_rows = original
    return build.id


def load(sources: Path) -> None:
    from app.config import settings
    from app.db import SessionLocal
    from app.jobs import queue
    from app.models import DatasetDef
    from app.pathogens.registry import PATHOGENS
    from app.samples.importer import import_genbank
    from app.scheduling.schedule import BUILD_JOB

    require_e2e_database(settings.database_url)
    work = Path(settings.data_dir) / "fixture"
    work.mkdir(parents=True, exist_ok=True)
    files = {
        "dengue": ("metadata_all.tsv.zst", "sequences_all.fasta.zst"),
        "measles": ("metadata.tsv.zst", "sequences.fasta.zst"),
    }
    with SessionLocal() as session:
        for pathogen_id, names in files.items():
            source = PATHOGENS[pathogen_id].source
            key = source.columns.get("accession", "accession")
            snapshot = latest_snapshot(sources, pathogen_id)
            folder = work / pathogen_id
            folder.mkdir(exist_ok=True)
            metadata, fasta = _subset(snapshot, names, read_list(ACCESSIONS / f"{pathogen_id}.txt"), key, folder)
            report = import_genbank(
                session, metadata, fasta, pathogen=pathogen_id, columns=source.columns, sequence_id=source.sequence_id
            )
            print(f"{pathogen_id} ({snapshot.name}): {report.created} created, {report.updated} updated")
        session.execute(
            update(DatasetDef)
            .where(DatasetDef.slug.in_(["dengue-denv1", "dengue-denv1-e"]))
            .values(max_samples=DENV1_CAP)
        )
        build_id = publish_synthetic(session, SYNTHETIC_COVID, work)
        print(f"{SYNTHETIC_COVID}: synthetic build {build_id}")
        jobs = [queue.enqueue(session, BUILD_JOB, {"dataset": slug}).id for slug in REAL_BUILDS]
        session.commit()
        print(f"queued build jobs: {jobs}")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="python -m e2e.fixture", description="Fixture của test đầu-cuối")
    commands = parser.add_subparsers(dest="command", required=True)
    pick = commands.add_parser("choose", help="chọn danh sách accession cố định từ nguồn đã tải")
    pick.add_argument("--sources", type=Path, required=True)
    pick.add_argument("--out", type=Path, default=ACCESSIONS)
    fill = commands.add_parser("load", help="nạp fixture vào database của stack e2e và xếp job dựng cây")
    fill.add_argument("--sources", type=Path, required=True)
    arguments = parser.parse_args(argv)
    if arguments.command == "choose":
        choose(arguments.sources, arguments.out)
    else:
        load(arguments.sources)


if __name__ == "__main__":
    main()
