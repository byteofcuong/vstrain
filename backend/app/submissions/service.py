"""Nhận một lần nộp mẫu, và mô tả tình trạng của các mẫu đã nộp.

Các hàm ở đây chỉ flush; bên gọi (API) quyết định lúc commit.
"""

import datetime as dt
import hashlib
import re
import unicodedata
from collections import defaultdict
from collections.abc import Callable, Collection, Sequence
from contextlib import suppress
from dataclasses import asdict, dataclass, field
from typing import Any, Protocol, TypeVar

from sqlalchemy import Select, delete, false, func, null, or_, select
from sqlalchemy.orm import Session

from app.audit import record
from app.build.workflow import adapter_for
from app.config import settings
from app.geo.normalize import place_key, strip_diacritics
from app.geo.resolve import PlaceResolver
from app.jobs import queue
from app.jobs.republish import queue_republish
from app.models import (
    AdminUnit,
    AppUser,
    Build,
    BuildSample,
    DatasetDef,
    Job,
    JobStatus,
    Lab,
    PlaceAlias,
    Sample,
    SampleAlignment,
    SamplePlacement,
    SampleSequence,
    SampleStatus,
    Submission,
    SubmissionOutcome,
    UnitLevel,
    UserRole,
)
from app.ownership import of_lab
from app.pathogens import Pathogen
from app.pathogens.registry import PATHOGENS
from app.samples.queries import lock_for_visibility_change, public_or
from app.signals.service import drop_shadowed_new_lineage
from app.submissions.confidence import confidence
from app.submissions.kinds import fits, kind_of, submission_min_length
from app.submissions.placement import provisional_count
from app.submissions.validate import (
    CleanSubmission,
    CollectionDate,
    Details,
    InvalidSubmission,
    Problem,
    SequenceLimits,
    batch_name,
    check_metadata,
    check_submission,
    clean_collection_date,
    clean_details,
    pair_batch,
    read_fasta_records,
    read_metadata,
)

INGEST_JOB = "ingest_sample"
# Số mẫu của một người được nằm chờ kiểm tra cùng lúc, để một tài khoản không lấp đầy hàng đợi.
MAX_PENDING = 20
# Số mẫu một người được nộp trong 24 giờ. Mẫu được kiểm tra trong khoảng một giây rồi không còn là "đang chờ", nên
# trần ở trên không giới hạn tổng số; mỗi mẫu được nhận là một mẫu tạm phải gắn lại sau từng lần build.
MAX_PER_DAY = 200
# Số mẫu giống hệt được nêu tên trong lời hỏi lại; tổng số luôn được báo.
MAX_IDENTICAL_NAMED = 5
_DAY = dt.timedelta(days=1)
_WAITING = (JobStatus.QUEUED.value, JobStatus.RUNNING.value)
# Job không chạy tới cùng: hỏng, hoặc bị admin huỷ giữa chừng.
_STOPPED_SHORT = (JobStatus.FAILED.value, JobStatus.CANCELLED.value)
# Mẫu đã nhận, kể cả bị admin ẩn: có loại chuỗi (`kinds.kind_of`).
_KEPT = (SampleStatus.ACCEPTED.value, SampleStatus.HIDDEN.value)

# Việt Nam không có giờ mùa hè, nên một độ lệch cố định là đủ.
_VIETNAM_TIME = dt.timezone(dt.timedelta(hours=7))
_UNIT_CODE = re.compile(r"[a-z0-9]+:[a-z0-9-]+")


class TooManyPending(RuntimeError):
    """Người nộp đang có quá nhiều mẫu chờ kiểm tra."""


class TooManyToday(RuntimeError):
    """Người nộp đã nộp hết số mẫu được phép trong 24 giờ."""


class AlreadyPublished(RuntimeError):
    """Mẫu đã được công bố; không có gì để làm lại."""


class NotPublishable(RuntimeError):
    """Mẫu chưa có kết luận đạt (đang chờ kiểm tra, hay bị từ chối): chưa có gì để công bố."""


class IdenticalSequence(RuntimeError):
    """Chuỗi vừa nộp giống hệt chuỗi của mẫu mà người nộp được phép biết; chờ người nộp xác nhận."""

    def __init__(self, matches: list[dict[str, Any]], total: int) -> None:
        super().__init__(f"{total} samples have this exact sequence")
        self.matches = matches
        self.total = total


class NotTheSubmitter(PermissionError):
    """Người gọi (admin) thấy được mẫu này nhưng không thuộc phòng đã nộp nó."""


class NoLab(PermissionError):
    """Tài khoản không thuộc phòng nào (admin) thì không nộp được mẫu: mẫu phải thuộc về một phòng (Phase 58)."""


class BeingChecked(RuntimeError):
    """Việc kiểm tra của mẫu còn đang chờ hoặc đang chạy."""


class InABuild(RuntimeError):
    """Mẫu đã vào ít nhất một build, kể cả build cũ: nó nằm trong file bất biến của build đó (ADR-009)."""


class NotEditable(RuntimeError):
    """Mẫu chưa được nhận, đã bị từ chối hoặc đã bị ẩn."""


class _Dated(Protocol):
    date: CollectionDate


_Checked = TypeVar("_Checked", bound=_Dated)


def today_in_vietnam() -> dt.date:
    """Hôm nay theo giờ Việt Nam: mẫu lấy sáng nay ở Hà Nội không bị coi là "ngày mai" theo giờ của server."""
    return dt.datetime.now(_VIETNAM_TIME).date()


def submission_pathogen() -> Pathogen:
    """Mầm bệnh nhận mẫu nộp: mầm bệnh khai báo `lineages` (reference để gióng mẫu nộp) trong `pathogen.toml`.

    Hiện chỉ dengue. Hai mầm bệnh cùng nhận thì form phải hỏi mầm bệnh; chưa có, nên đó là lỗi cấu hình. Cây của nó
    phải tính `div` theo từng vị trí: chỉ báo tin cậy của tip tạm dựa vào đó (`confidence.py`; Phase 70, F7).
    """
    taking = [pathogen for pathogen in PATHOGENS.values() if pathogen.lineages]
    if len(taking) != 1:
        raise RuntimeError(f"Submissions need exactly one pathogen with lineages; {len(taking)} pathogens have them")
    if not adapter_for(taking[0]).divergence_per_site:
        raise RuntimeError(
            f"Submissions to {taking[0].id} are not supported: its trees do not count divergence per site"
        )
    return taking[0]


def sequence_limits() -> SequenceLimits:
    """Khoảng độ dài của một chuỗi nộp: từ `min_length` nhỏ nhất của các cây (dengue: 1.000, cây gen E; Phase 54) tới
    hơn reference dài nhất một chút. Chuỗi qua được bước này còn phải là genome hay phủ đủ một gen (`kinds.kind_of`)."""
    pathogen = submission_pathogen()
    lineages = pathogen.lineages.values()
    return SequenceLimits(
        min_length=submission_min_length(pathogen),
        # Rộng hơn reference dài nhất 10%: đủ cho đoạn chèn và phần đầu mồi còn sót ở hai đầu.
        max_length=int(max(lineage.reference_length for lineage in lineages) * 1.1),
    )


def _unit_of(session: Session, code: str, date: CollectionDate | None) -> AdminUnit:
    """Đơn vị cấp tỉnh có mã `code`, còn hiệu lực trong khoảng ngày lấy mẫu."""
    unit = session.get(AdminUnit, code) if _UNIT_CODE.fullmatch(code) else None
    if unit is None or unit.level != UnitLevel.PROVINCE.value:
        raise InvalidSubmission([Problem("unitCode", "UNKNOWN_UNIT", "No province with this code")])
    if date is not None and not _valid_on(unit, date):
        raise InvalidSubmission(
            [Problem("unitCode", "UNIT_NOT_VALID_ON_DATE", "This province did not exist on the collection date")]
        )
    return unit


def _valid_on(unit: AdminUnit, date: CollectionDate) -> bool:
    """Tỉnh tồn tại vào một lúc nào đó trong khoảng ngày lấy mẫu."""
    started = unit.valid_from is None or unit.valid_from <= date.last
    ended = unit.valid_to is not None and unit.valid_to < date.first
    return started and not ended


def _successors_valid_on(
    named: Sequence[AdminUnit], date: CollectionDate, provinces: Sequence[AdminUnit]
) -> list[AdminUnit]:
    """Tỉnh kế thừa của các tỉnh `named` đã hết hiệu lực, còn hiệu lực trong khoảng ngày lấy mẫu (Phase 68, #7).

    Theo đúng luật của bộ phân giải GenBank (`PlaceResolver.current_unit`) với ngày muộn nhất của khoảng: tên tỉnh cũ
    ghi cho mẫu lấy sau ngày sáp nhập là tỉnh mới chứa nó. Ngày rơi vào khoảng trống giữa hai mốc thì không có tỉnh
    nào, như trước.
    """
    resolver = PlaceResolver(provinces, [])
    by_code = {unit.code: unit for unit in provinces}
    found = set()
    for unit in named:
        with suppress(KeyError):  # kế thừa trỏ ra ngoài danh mục tỉnh: không đi theo
            found.add(resolver.current_unit(unit.code, date.last))
    return [by_code[code] for code in sorted(found) if code in by_code and _valid_on(by_code[code], date)]


def _province_named(
    session: Session, value: str, date: CollectionDate | None, provinces: Sequence[AdminUnit]
) -> AdminUnit:
    """Tỉnh theo mã (như form) hoặc theo tên tiếng Việt đúng như trong danh mục (NFC, không phân biệt hoa thường).

    Tên khớp nhiều tỉnh còn hiệu lực trong khoảng ngày lấy mẫu (năm 2025 có cả bộ 63 và bộ 34) thì không đoán: người
    nộp phải ghi mã. Ngày sai thì không xét hiệu lực, để lời báo chỉ nói về ngày.
    """
    text = value.strip()
    if _UNIT_CODE.fullmatch(text):
        return _unit_of(session, text, date)
    key = unicodedata.normalize("NFC", text).casefold()
    named = [unit for unit in provinces if unicodedata.normalize("NFC", unit.name_vi).casefold() == key]
    if not named:
        # Phase 59: tên như Excel hay ghi ("Ha Noi", "TP Hồ Chí Minh", "Saigon"), qua khoá so khớp và bảng tên thay thế
        # của bộ phân giải địa danh dùng chung với GenBank (`app/geo`).
        plain = place_key(text)
        alias = session.scalar(select(PlaceAlias.unit_code).where(PlaceAlias.key == plain)) if plain else None
        aliased = {place_key(unit.name_vi) for unit in provinces if unit.code == alias}
        named = [unit for unit in provinces if plain and place_key(unit.name_vi) in {plain} | aliased]
    if not named:
        raise InvalidSubmission([Problem("unitCode", "UNKNOWN_UNIT", "No province with this code or name")])
    if date is None:
        return named[0]
    valid = [unit for unit in named if _valid_on(unit, date)]
    if not valid:
        valid = _successors_valid_on(named, date, provinces)
    if not valid:
        raise InvalidSubmission(
            [Problem("unitCode", "UNIT_NOT_VALID_ON_DATE", "This province did not exist on the collection date")]
        )
    if len(valid) > 1:
        raise InvalidSubmission(
            [Problem("unitCode", "AMBIGUOUS_UNIT", "More than one province had this name then; give its code")]
        )
    return valid[0]


def identical_samples(session: Session, user: AppUser, sha256: str) -> tuple[list[dict[str, Any]], int]:
    """Các mẫu có đúng chuỗi này mà `user` được phép biết, của phòng mình trước rồi mới nhất trước; kèm tổng số.

    Được phép biết: mẫu do phòng của `user` nộp (mọi tình trạng) và mẫu công khai (`public_or`). Mẫu chưa công khai của
    phòng khác, kể cả mẫu đạt kiểm tra mà phòng đó chưa công bố, không bao giờ được tính: nói rằng nó giống hệt là để
    lộ rằng nó tồn tại. Admin không có phòng chỉ được biết mẫu công khai.
    """
    mine = func.coalesce(of_lab(user), false())
    found = (
        public_or(mine, Sample, mine.label("mine"))
        .join(SampleSequence, SampleSequence.sample_id == Sample.id)
        .outerjoin(Submission, Submission.sample_id == Sample.id)
        .where(SampleSequence.sha256 == sha256)
    )
    total = session.scalar(select(func.count()).select_from(found.subquery())) or 0
    rows = session.execute(found.order_by(mine.desc(), Sample.id.desc()).limit(MAX_IDENTICAL_NAMED)).all()
    matches = [
        {
            "display_name": sample.display_name,
            "source": sample.source,
            "mine": is_mine,
            # Mã nội bộ chỉ cho mẫu của phòng mình (để tìm lại trong "Mẫu của phòng"); accession chỉ cho bản ghi
            # GenBank.
            "internal_id": sample.internal_id if is_mine else None,
            "accession": sample.accession if sample.source == "genbank" else None,
        }
        for sample, is_mine in rows
    ]
    return matches, total


def _checked_with_unit(
    session: Session,
    check: Callable[[], _Checked],
    *,
    collection_date: str,
    unit_code: str,
    today: dt.date,
    unit_of: Callable[[str, CollectionDate | None], AdminUnit] | None = None,
    details: tuple[str | None, str | None, str | None] = (None, None, None),
) -> tuple[_Checked, AdminUnit, Details]:
    """Chạy phép kiểm tra các trường, ba trường riêng (quận/huyện, mã của phòng, đơn vị gửi) rồi xét tỉnh; ném
    `InvalidSubmission` kèm mọi lỗi của cả ba.

    `unit_of` tìm tỉnh từ thứ người nộp ghi; mặc định là theo mã (form).
    """
    problems: list[Problem] = []
    cleaned = unit = clean = None
    try:
        cleaned = check()
    except InvalidSubmission as error:
        problems.extend(error.problems)
    try:
        district, lab_code, sent_by = details
        clean = clean_details(district=district, lab_code=lab_code, sent_by=sent_by)
    except InvalidSubmission as error:
        problems.extend(error.problems)
    # Tỉnh được xét cả khi trường khác sai, để form báo mọi lỗi trong một lượt.
    date = cleaned.date if cleaned else None
    if date is None:
        with suppress(InvalidSubmission):
            date = clean_collection_date(collection_date, today=today)
    try:
        unit = unit_of(unit_code, date) if unit_of else _unit_of(session, unit_code, date)
    except InvalidSubmission as error:
        problems.extend(error.problems)
    if problems or cleaned is None or unit is None or clean is None:
        raise InvalidSubmission(problems)
    return cleaned, unit, clean


def submit(
    session: Session,
    user: AppUser,
    *,
    display_name: str,
    collection_date: str,
    unit_code: str,
    host: str | None,
    fasta: str,
    today: dt.date,
    allow_identical: bool = False,
    publish: bool = False,
    district: str | None = None,
    lab_code: str | None = None,
    sent_by: str | None = None,
) -> Sample:
    """Lưu một mẫu vừa nộp ở trạng thái `received` và xếp job kiểm tra nó.

    Mẫu chưa công bố trừ khi `publish` (Phase 38): chỉ người nộp và admin thấy nó, và nó không vào build.

    Ném `InvalidSubmission` kèm mọi lỗi tìm được, `TooManyPending`, `TooManyToday`, hoặc `IdenticalSequence` khi chuỗi
    giống hệt một mẫu đã có và người nộp chưa xác nhận (`allow_identical`); khi đó chưa có gì được ghi.
    """
    hold_limits(session, user, 1)

    cleaned, unit, details = _checked_with_unit(
        session,
        lambda: check_submission(
            display_name=display_name,
            collection_date=collection_date,
            host=host,
            fasta=fasta,
            limits=sequence_limits(),
            today=today,
        ),
        collection_date=collection_date,
        unit_code=unit_code,
        today=today,
        details=(district, lab_code, sent_by),
    )
    # Hai lần nộp cùng lúc của một tài khoản đi lần lượt nhờ khoá ở `hold_limits`, nên lần sau thấy mẫu của lần trước.
    sha256 = hashlib.sha256(cleaned.sequence.encode("ascii")).hexdigest()
    matches, identical_to = identical_samples(session, user, sha256)
    if identical_to and not allow_identical:
        raise IdenticalSequence(matches, identical_to)
    return _store(session, user, cleaned, unit, sha256, identical_to, publish=publish, details=details)


def hold_limits(session: Session, user: AppUser, count: int) -> int:
    """Khoá dòng tài khoản rồi xét hai trần cho `count` mẫu sắp nộp; trả về phòng của tài khoản, đọc sau khi có khoá.

    Ném `NoLab`, `TooManyPending` hoặc `TooManyToday`. Khoá giữ tới khi request commit hoặc bị huỷ: các request cùng
    lúc của một người lần lượt đếm rồi ghi, nên không cùng lọt qua hai trần. Hai trần tính theo tài khoản, không theo
    phòng: chúng chống một tài khoản làm đầy hàng đợi, và tính theo phòng thì một người làm cả phòng phải chờ.

    Chuyển phòng (`labs.set_user_lab`) khoá cùng dòng, nên mẫu được ghi vào phòng của tài khoản lúc ghi. FOR NO KEY
    UPDATE như mọi khoá dòng `app_user` (Phase 57): không chặn khoá chia sẻ của khoá ngoại.
    """
    locked = select(AppUser).where(AppUser.id == user.id).with_for_update(key_share=True)
    session.scalar(locked.execution_options(populate_existing=True))
    if user.lab_id is None:
        raise NoLab("An account that belongs to no lab cannot submit samples")
    # Đang chờ là có job còn trong hàng đợi hoặc đang chạy, không phải là mẫu chưa có kết luận: job hỏng không tự
    # chạy lại và mẫu của nó ở lại trạng thái `received`, nên đếm theo trạng thái mẫu thì vài sự cố của worker đủ
    # khoá một phòng xét nghiệm vĩnh viễn.
    pending = session.scalar(
        select(func.count())
        .select_from(Submission)
        .join(Job, Job.id == Submission.job_id)
        .where(Submission.submitter_id == user.id, Job.status.in_(_WAITING))
    )
    if (pending or 0) + count > MAX_PENDING:
        raise TooManyPending(f"{pending} submissions are still being checked")
    recent = session.scalar(
        select(func.count())
        .select_from(Submission)
        .where(Submission.submitter_id == user.id, Submission.created_at > func.now() - _DAY)
    )
    if (recent or 0) + count > MAX_PER_DAY:
        raise TooManyToday(f"{recent} submissions in the last 24 hours")
    return user.lab_id


def _store(
    session: Session,
    user: AppUser,
    cleaned: CleanSubmission,
    unit: AdminUnit,
    sha256: str,
    identical_to: int,
    *,
    publish: bool,
    details: Details,
) -> Sample:
    """Lưu một mẫu đã qua kiểm tra ở trạng thái `received`, kèm chuỗi, lần nộp, job kiểm tra và dòng nhật ký.

    `publish` sai thì `published_at` rỗng: mẫu chưa công bố. Từ migration 0018 cột không còn mặc định; ghi rõ rỗng cho
    dễ đọc.
    """
    sample = Sample(
        display_name=cleaned.display_name,
        pathogen=submission_pathogen().id,
        source="submission",
        status=SampleStatus.RECEIVED.value,
        collection_date_raw=cleaned.date.raw,
        date_min=cleaned.date.first,
        date_max=cleaned.date.last,
        country=settings.home_country,
        division_raw=unit.name_vi,
        admin_unit_code=unit.code,
        region_code=unit.parent_code,
        geo_status="province",
        host=cleaned.host,
        # `null()` chứ không phải `None`: với `None`, SQLAlchemy bỏ cột khỏi câu INSERT. Từ migration 0018 cột không
        # còn mặc định `now()` nên kết quả cũng là rỗng, nhưng ghi rõ thì không phụ thuộc vào schema.
        published_at=func.now() if publish else null(),
    )
    session.add(sample)
    session.flush()
    session.refresh(sample)  # mã nội bộ do database sinh ra
    session.add(
        SampleSequence(
            sample_id=sample.id,
            sequence=cleaned.sequence,
            length=len(cleaned.sequence),
            sha256=sha256,
        )
    )
    # Đứng trước job dựng cây trong hàng đợi: người nộp đang chờ kết quả.
    job = queue.enqueue(session, INGEST_JOB, {"sample_id": sample.id}, priority=queue.INTERACTIVE)
    # Phòng là phòng `hold_limits` vừa đọc lại dưới khoá (Phase 58).
    session.add(
        Submission(
            sample_id=sample.id,
            submitter_id=user.id,
            lab_id=user.lab_id,
            job_id=job.id,
            district=details.district,
            lab_code=details.lab_code,
            sent_by=details.sent_by,
        )
    )
    # Mẫu được nộp dù đã được báo là giống hệt: nhật ký giữ lại số mẫu giống hệt lúc đó.
    noted = {"publish": publish} | ({"identical_to": identical_to} if identical_to else {})
    record(session, user.id, "sample_submitted", f"sample:{sample.internal_id}", **noted)
    session.flush()
    return sample


# Tên trường của nộp lẻ thành tên cột của file metadata, để lỗi của một dòng chỉ đúng ô cần sửa.
_BATCH_FIELDS = {
    "displayName": "name",
    "collectionDate": "collection_date",
    "unitCode": "province",
    "host": "host",
    "fasta": "sequence",
    "district": "district",
    "labCode": "lab_code",
    "sentBy": "sent_by",
}


@dataclass
class BatchItem:
    """Kết quả của một dòng trong lô: `submitted` (kèm mẫu), `invalid` (kèm lỗi) hay `identical` (kèm mẫu giống hệt)."""

    name: str
    status: str
    sample: Sample | None = None
    problems: list[Problem] = field(default_factory=list)
    matches: list[dict[str, Any]] = field(default_factory=list)
    match_count: int = 0


def submit_batch(
    session: Session,
    user: AppUser,
    *,
    fasta: str,
    metadata: str,
    today: dt.date,
    allow_identical: Collection[str] = (),
    publish: bool = False,
) -> list[BatchItem]:
    """Nộp nhiều mẫu một lần: mỗi dòng đạt thành một mẫu với job kiểm tra riêng, đúng như nộp lẻ. Chỉ flush.

    Ném `InvalidSubmission` khi cả lô không đọc được, `TooManyPending` hay `TooManyToday` khi cả lô (tính mọi bản ghi)
    vượt trần; khi đó chưa có gì được ghi. Dòng không đạt không để lại gì, và không chặn các dòng khác.
    Một cờ `publish` cho cả lô: một lần tải lên là một quyết định.
    """
    problems: list[Problem] = []
    records = rows = None
    try:
        records = read_fasta_records(fasta)
    except InvalidSubmission as error:
        problems.extend(error.problems)
    try:
        rows = read_metadata(metadata)
    except InvalidSubmission as error:
        problems.extend(error.problems)
    if problems or records is None or rows is None:
        raise InvalidSubmission(problems)

    hold_limits(session, user, len(records))
    allowed = {batch_name(name) for name in allow_identical}
    provinces = session.scalars(select(AdminUnit).where(AdminUnit.level == UnitLevel.PROVINCE.value)).all()
    limits = sequence_limits()
    items: list[BatchItem] = []
    for paired in pair_batch(records, rows):
        if paired.problems or paired.record is None or paired.row is None:
            items.append(BatchItem(paired.name, "invalid", problems=paired.problems))
            continue
        try:
            cleaned, unit, details = _checked_row(
                session, paired.name, paired.record.text, paired.row, limits, today, provinces
            )
        except InvalidSubmission as error:
            moved = [Problem(_BATCH_FIELDS.get(one.field, one.field), one.code, one.message) for one in error.problems]
            items.append(BatchItem(paired.name, "invalid", problems=moved))
            continue
        # Các dòng trước của lô đã được flush, nên một dòng giống hệt dòng trước của chính lô cũng được hỏi lại.
        sha256 = hashlib.sha256(cleaned.sequence.encode("ascii")).hexdigest()
        matches, identical_to = identical_samples(session, user, sha256)
        if identical_to and paired.name not in allowed:
            items.append(BatchItem(paired.name, "identical", matches=matches, match_count=identical_to))
            continue
        items.append(
            BatchItem(
                paired.name,
                "submitted",
                sample=_store(session, user, cleaned, unit, sha256, identical_to, publish=publish, details=details),
            )
        )

    submitted = sum(item.status == "submitted" for item in items)
    record(session, user.id, "batch_submitted", f"user:{user.id}", submitted=submitted, refused=len(items) - submitted)
    session.flush()
    return items


def _checked_row(
    session: Session,
    name: str,
    fasta: str,
    row: dict[str, str],
    limits: SequenceLimits,
    today: dt.date,
    provinces: Sequence[AdminUnit],
) -> tuple[CleanSubmission, AdminUnit, Details]:
    """Một dòng của lô qua đúng các phép kiểm tra của nộp lẻ; tỉnh theo mã hoặc theo tên."""
    return _checked_with_unit(
        session,
        lambda: check_submission(
            display_name=name,
            collection_date=row["collection_date"],
            host=row["host"] or None,
            fasta=fasta,
            limits=limits,
            today=today,
        ),
        collection_date=row["collection_date"],
        unit_code=row["province"],
        today=today,
        unit_of=lambda value, date: _province_named(session, value, date, provinces),
        details=(row["district"], row["lab_code"], row["sent_by"]),
    )


def edit(
    session: Session,
    user: AppUser,
    internal_id: str,
    *,
    display_name: str,
    collection_date: str,
    unit_code: str,
    host: str | None,
    today: dt.date,
    district: str | None = None,
    lab_code: str | None = None,
    sent_by: str | None = None,
) -> int:
    """Sửa tên, ngày, tỉnh, vật chủ và ba trường riêng của một mẫu đã được nhận; trả về id của mẫu. Chỉ flush.

    Chỉ người thuộc phòng đã nộp mẫu sửa được (Phase 58). Chuỗi không sửa được: chuỗi khác là mẫu khác. Mẫu đang là
    tip chính thức của một cây thì cây đó được publish lại (các cột viết lại từ database, cây không bị dựng lại).
    Ném `LookupError`, `NotTheSubmitter`, `BeingChecked`, `NotEditable` hoặc `InvalidSubmission`; khi đó chưa có
    gì được ghi.
    """
    # Trước mọi khoá dòng (Phase 66, A2): tên, ngày, địa danh là cột của bản publish; sửa xen giữa lúc một publish
    # đọc và lúc build của nó thành bản hiện hành thì `queue_republish` không thấy build đó.
    lock_for_visibility_change(session)
    found = session.execute(
        select(Sample, func.coalesce(of_lab(user), false()), Job.status, Submission)
        .join(Submission, Submission.sample_id == Sample.id)
        .outerjoin(Job, Job.id == Submission.job_id)
        .where(Sample.internal_id == internal_id)
    ).one_or_none()
    if found is None:
        raise LookupError(f"No submission with id {internal_id}")
    sample, mine, job_status, submission = found
    if not mine:
        # Admin xem được mẫu này nên được nói rõ lý do; phòng khác thì không được biết là có nó.
        if user.role == UserRole.ADMIN.value:
            raise NotTheSubmitter("Only a member of the lab that submitted a sample can change it")
        raise LookupError(f"No submission with id {internal_id}")
    if job_status in _WAITING:
        raise BeingChecked(f"Sample {internal_id} is still being checked")
    if sample.status != SampleStatus.ACCEPTED.value:
        raise NotEditable(f"Sample {internal_id} is {sample.status}")

    cleaned, unit, details = _checked_with_unit(
        session,
        lambda: check_metadata(display_name=display_name, collection_date=collection_date, host=host, today=today),
        details=(district, lab_code, sent_by),
        collection_date=collection_date,
        unit_code=unit_code,
        today=today,
    )

    changed = []
    if cleaned.display_name != sample.display_name:
        changed.append("displayName")
        sample.display_name = cleaned.display_name
    # So theo dạng đã lưu của ngày: khoảng ngày của một năm chưa hết còn tuỳ hôm nay, nên so khoảng thì gửi
    # lại đúng năm đó vào hôm sau cũng thành một lần sửa.
    if cleaned.date.raw != sample.collection_date_raw:
        changed.append("collectionDate")
        sample.collection_date_raw = cleaned.date.raw
        sample.date_min, sample.date_max = cleaned.date.first, cleaned.date.last
    if unit.code != sample.admin_unit_code:
        changed.append("unitCode")
        sample.division_raw, sample.admin_unit_code, sample.region_code = unit.name_vi, unit.code, unit.parent_code
    if cleaned.host != sample.host:
        changed.append("host")
        sample.host = cleaned.host
    # Ba trường riêng không có ở bản publish: đổi chúng không cần publish lại (Phase 59).
    private = []
    for name, attribute in (("district", "district"), ("labCode", "lab_code"), ("sentBy", "sent_by")):
        if getattr(details, attribute) != getattr(submission, attribute):
            private.append(name)
            setattr(submission, attribute, getattr(details, attribute))
    if changed:
        session.flush()
        queue_republish(session, [sample.id])
    if changed or private:
        record(session, user.id, "sample_edited", f"sample:{sample.internal_id}", fields=sorted(changed + private))
        session.flush()
    return sample.id


def publish(session: Session, user: AppUser, internal_id: str) -> int:
    """Công bố một mẫu đã nộp; trả về id của mẫu. Chỉ flush.

    Người của phòng đã nộp mẫu hoặc admin. Phòng khác nhận `LookupError` như mẫu không tồn tại: họ không được biết là có
    nó. Ném `AlreadyPublished` hay `NotPublishable`; khi đó chưa có gì được ghi. Không có đường ngược lại: mẫu đã vào
    một build nằm trong file bất biến của build đó tới lần dựng kế tiếp (ADR-009).
    """
    # Khoá dòng mẫu: hai lần công bố cùng lúc đi lần lượt, lần sau thấy mẫu đã công bố, nên không có hai dòng nhật ký.
    found = session.execute(
        select(Sample, func.coalesce(of_lab(user), false()))
        .join(Submission, Submission.sample_id == Sample.id)
        .where(Sample.internal_id == internal_id)
        .with_for_update(of=Sample)
        .execution_options(populate_existing=True)
    ).one_or_none()
    if found is None:
        raise LookupError(f"No submission with id {internal_id}")
    sample, mine = found
    is_admin = user.role == UserRole.ADMIN.value
    if not mine and not is_admin:
        raise LookupError(f"No submission with id {internal_id}")
    if sample.published_at is not None:
        raise AlreadyPublished(f"Sample {internal_id} is already published")
    # Mẫu bị admin ẩn vẫn công bố được: nó công khai khi được bỏ ẩn.
    if sample.status not in (SampleStatus.ACCEPTED.value, SampleStatus.HIDDEN.value):
        raise NotPublishable(f"Sample {internal_id} is {sample.status}")
    sample.published_at = func.now()
    by = "lab" if mine else "admin"
    record(session, user.id, "sample_published", f"sample:{sample.internal_id}", by=by)
    session.flush()
    # Phase 75: mẫu giờ công khai, nên tín hiệu "dòng lần đầu" của nó phải nhường cặp đã biết trước.
    drop_shadowed_new_lineage(session, sample.id)
    return sample.id


def delete_submission(session: Session, user: AppUser, internal_id: str) -> None:
    """Xoá hẳn một mẫu nộp chưa từng vào build nào (Phase 59); chỉ flush.

    Người của phòng đã nộp mẫu hoặc admin. Ném `LookupError` (không có, mẫu GenBank, phòng khác), `BeingChecked`
    (một job còn chờ hay đang chạy nói tới mẫu) hoặc `InABuild`; khi đó chưa có gì bị xoá. Khoá ngoại kéo theo chuỗi,
    kết quả gióng, chỗ gắn tạm, lần nộp, ghi chú bị loại; job ở lại (`submission.job_id` là SET NULL).

    Thứ tự khoá như ẩn, hiện: khoá advisory loại trừ trước, rồi dòng mẫu. Bước chọn mẫu của build giữ cùng khoá ở chế
    độ chia sẻ tới khi ghi xong `build_sample` (`lock_for_selection`), nên việc xét `build_sample` dưới đây không chạy
    đua với nó.
    """
    lock_for_visibility_change(session)
    found = session.execute(
        select(Sample, func.coalesce(of_lab(user), false()), Submission.lab_id)
        .join(Submission, Submission.sample_id == Sample.id)
        .where(Sample.internal_id == internal_id)
        .with_for_update(of=Sample)
        .execution_options(populate_existing=True)
    ).one_or_none()
    if found is None:
        raise LookupError(f"No submission with id {internal_id}")
    sample, mine, lab_id = found
    if not mine and user.role != UserRole.ADMIN.value:
        raise LookupError(f"No submission with id {internal_id}")
    waiting = select(Job.id).where(Job.status.in_(_WAITING), Job.params.contains({"sample_id": sample.id}))
    if session.scalar(waiting.limit(1)) is not None:
        raise BeingChecked(f"Sample {internal_id} is still being checked")
    if session.scalar(select(BuildSample.build_id).where(BuildSample.sample_id == sample.id).limit(1)) is not None:
        raise InABuild(f"Sample {internal_id} is part of a build")
    session.execute(delete(Sample).where(Sample.id == sample.id))
    session.expunge(sample)
    # Không ghi tên mẫu hay metadata: chỉ ai xoá và mẫu của phòng nào.
    record(session, user.id, "sample_deleted", f"sample:{internal_id}", by="lab" if mine else "admin", lab_id=lab_id)
    session.flush()


def _stage(status: str, job_status: str | None, in_tree: bool, placed: bool, full: bool = False) -> str:
    """Mẫu đang ở đâu trên đường từ lúc nộp tới cây, nói bằng một từ cho giao diện.

    `full`: ở ít nhất một cây mẫu hợp, phòng của mẫu đã có đủ `max_placements_per_lab` mẫu tạm (Phase 68, G5).
    """
    running = job_status in _WAITING
    if status == SampleStatus.RECEIVED.value:
        # Job không còn, hoặc đã dừng mà mẫu vẫn chưa có kết luận: việc kiểm tra đã hỏng, cần người vận hành xem.
        return "processing" if running else "failed"
    if status != SampleStatus.ACCEPTED.value:
        return status  # 'rejected' | 'hidden'
    if in_tree:
        return "in_tree"
    if placed:
        return "placed"
    # Job ghi kết luận "đạt" trước rồi mới gắn mẫu lên cây: khi job còn chạy thì mẫu vẫn đang được xử lý.
    if running:
        return "processing"
    # Job hỏng sau khi mẫu đã đạt là hỏng ở bước gắn; mẫu được gắn lại sau lần build kế tiếp. Job xong êm mà không
    # có chỗ gắn nào thì mới thật là chưa có cây để gắn.
    if job_status in _STOPPED_SHORT:
        return "placement_failed"
    # Job xong êm mà không gắn vì phòng đã đủ trần mẫu tạm ở cây đó (`placement.place_sample`): nói đúng lý do.
    return "full" if full else "accepted"


def describe(session: Session, sample_ids: Sequence[int]) -> list[dict[str, Any]]:
    """Tình trạng của các mẫu đã nộp, theo đúng thứ tự `sample_ids`."""
    if not sample_ids:
        return []
    rows = session.execute(
        select(
            Sample,
            Submission,
            SampleAlignment,
            Job.status,
            SampleSequence.length,
            SampleSequence.acgt_count,
            AppUser.display_name,
            Lab.name,
        )
        .join(Submission, Submission.sample_id == Sample.id)
        .join(AppUser, AppUser.id == Submission.submitter_id)
        .join(Lab, Lab.id == Submission.lab_id)
        .outerjoin(SampleAlignment, SampleAlignment.sample_id == Sample.id)
        .outerjoin(Job, Job.id == Submission.job_id)
        .outerjoin(SampleSequence, SampleSequence.sample_id == Sample.id)
        .where(Sample.id.in_(sample_ids))
    ).all()

    # Chỉ build hiện hành mới có nghĩa với người xem: chỗ đặt trên một build cũ không còn được vẽ.
    current = (
        select(Build.id, DatasetDef.slug, DatasetDef.title, DatasetDef.pathogen, DatasetDef.serotype, DatasetDef.gene)
        .join(DatasetDef)
        .where(Build.is_current)
        .subquery()
    )
    member_of: dict[int, list[dict[str, str]]] = defaultdict(list)
    for sample_id, slug, title in session.execute(
        select(BuildSample.sample_id, current.c.slug, current.c.title)
        .join(current, current.c.id == BuildSample.build_id)
        .where(BuildSample.sample_id.in_(sample_ids))
        .order_by(current.c.slug)
    ):
        member_of[sample_id].append({"dataset": slug, "title": title})
    placed_on: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for placement, slug, title, pathogen_id, serotype, gene in session.execute(
        select(SamplePlacement, current.c.slug, current.c.title, current.c.pathogen, current.c.serotype, current.c.gene)
        .join(current, current.c.id == SamplePlacement.build_id)
        .where(SamplePlacement.sample_id.in_(sample_ids))
        .order_by(current.c.slug)
    ):
        placed_on[placement.sample_id].append(
            {
                "dataset": slug,
                "title": title,
                "clade": placement.clade,
                "private_mutations": placement.private_mutations,
                **asdict(confidence(pathogen_id, serotype, gene, placement)),
            }
        )

    # Dataset mà lần dựng gần nhất không có mẫu, và vì sao (`app/build/pipeline.py` ghi). Dataset bị xoá thì dòng
    # của nó đi theo.
    dropped_from: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for outcome, slug, title in session.execute(
        select(SubmissionOutcome, DatasetDef.slug, DatasetDef.title)
        .join(DatasetDef, DatasetDef.id == SubmissionOutcome.dataset_id)
        .where(SubmissionOutcome.sample_id.in_(sample_ids))
        .order_by(DatasetDef.slug)
    ):
        dropped_from[outcome.sample_id].append(
            {"dataset": slug, "title": title, "reason": outcome.reason, "build_id": outcome.build_id}
        )
    # Cây mà mẫu đã nhận hợp (`kinds.fits`), để "Mẫu của tôi" nói mẫu sẽ vào đâu (Phase 54).
    datasets = session.scalars(select(DatasetDef).order_by(DatasetDef.slug)).all()
    current_builds = {
        slug: build
        for slug, build in session.execute(
            select(DatasetDef.slug, Build).join(Build, Build.dataset_id == DatasetDef.id).where(Build.is_current)
        )
    }
    filled: dict[tuple[int, int], bool] = {}

    def lab_full(slug: str, lab_id: int) -> bool:
        """Build hiện hành của cây `slug` đã có đủ mẫu tạm của phòng `lab_id` (đếm như trần của job gắn tạm)."""
        build = current_builds.get(slug)
        if build is None:
            return False
        if (build.id, lab_id) not in filled:
            filled[(build.id, lab_id)] = provisional_count(session, build, lab_id) >= settings.max_placements_per_lab
        return filled[(build.id, lab_id)]

    described = {}
    for sample, submission, alignment, job_status, length, acgt_count, submitter, lab_name in rows:
        aligned = alignment is not None and alignment.status == "aligned"
        pathogen = PATHOGENS.get(sample.pathogen)
        kept = aligned and pathogen is not None and sample.status in _KEPT
        kind = kind_of(pathogen, acgt_count or 0, sample.meta) if kept else None
        targets = [
            {"dataset": dataset.slug, "title": dataset.title}
            for dataset in datasets
            if kind is not None
            and sample.status == SampleStatus.ACCEPTED.value
            and dataset.pathogen == sample.pathogen
            and fits(pathogen, dataset, lineage=alignment.lineage, acgt_count=acgt_count or 0, meta=sample.meta)
        ]
        hidden = sample.status == SampleStatus.HIDDEN.value
        full = any(lab_full(target["dataset"], submission.lab_id) for target in targets)
        described[sample.id] = {
            "internal_id": sample.internal_id,
            "display_name": sample.display_name,
            "collection_date": sample.collection_date_raw,
            "unit_code": sample.admin_unit_code,
            "host": sample.host,
            "status": sample.status,
            "published_at": sample.published_at,
            "stage": _stage(sample.status, job_status, bool(member_of[sample.id]), bool(placed_on[sample.id]), full),
            "reject_code": submission.reject_code,
            "reject_message": submission.reject_message,
            "lineage": alignment.lineage if aligned else None,
            "kind": kind,
            "targets": targets,
            "coverage": alignment.coverage if aligned else None,
            "valid_nt": alignment.valid_nt if aligned else None,
            "sequence_length": length,
            "submitted_at": submission.created_at,
            "submitter_name": submitter,
            "lab_name": lab_name,
            "district": submission.district,
            "lab_code": submission.lab_code,
            "sent_by": submission.sent_by,
            "hidden_reason": sample.hidden_reason if hidden else None,
            # Mẫu bị ẩn đã bị gỡ khỏi bản publish của mọi cây (Phase 53, 66): link tới cây chỉ mở một cây không có
            # nó (Phase 68, G9).
            "in_datasets": [] if hidden else member_of[sample.id],
            "placements": [] if hidden else placed_on[sample.id],
            "dropped_from": dropped_from[sample.id],
        }
    return [described[sample_id] for sample_id in sample_ids if sample_id in described]


def _marks() -> tuple[str, str]:
    """Hai chuỗi cho `translate` của PostgreSQL: mọi chữ Latin có dấu (cả hoa lẫn thường) và chữ không dấu của nó."""
    marked, plain = [], []
    for code in range(0xC0, 0x1EFA):
        letter = chr(code)
        bare = strip_diacritics(letter).lower()
        if len(bare) == 1 and bare.isascii() and bare.isalpha() and bare != letter.lower():
            marked.append(letter)
            plain.append(bare)
    return "".join(marked), "".join(plain)


_MARKED, _PLAIN = _marks()


def _folded(column: Any) -> Any:
    """Cột ở dạng không dấu, chữ thường, như `fold_search` làm với chuỗi tìm."""
    return func.translate(func.lower(column), _MARKED, _PLAIN)


def fold_search(text: str) -> str:
    """Chuỗi tìm ở dạng không dấu, chữ thường; `\\`, `%`, `_` được thoát để là chữ trong LIKE."""
    plain = strip_diacritics(unicodedata.normalize("NFC", text)).lower()
    return plain.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def matching(q: str | None) -> tuple[Any, ...]:
    """Điều kiện tìm (Phase 59): chuỗi con, không phân biệt hoa thường và dấu, trong tên mẫu, mã nội bộ, mã phòng."""
    if not q or not q.strip():
        return ()
    pattern = f"%{fold_search(q.strip())}%"
    return (
        or_(
            _folded(Sample.display_name).like(pattern, escape="\\"),
            func.lower(Sample.internal_id).like(pattern, escape="\\"),
            _folded(Submission.lab_code).like(pattern, escape="\\"),
        ),
    )


def submission_ids(session: Session, *, viewer: AppUser | None, q: str | None = None) -> Select:
    """Mã các mẫu đã nộp mà `viewer` được thấy (`None`: mọi phòng, cho admin), khớp `q`, mới nhất trước."""
    mine = () if viewer is None else (of_lab(viewer),)
    return (
        select(Submission.sample_id)
        .join(Sample, Sample.id == Submission.sample_id)
        .where(*mine, *matching(q))
        .order_by(Submission.sample_id.desc())
    )


def list_submissions(
    session: Session, *, viewer: AppUser | None, limit: int, offset: int, q: str | None = None
) -> tuple[list[dict[str, Any]], int]:
    """Một trang mẫu đã nộp, mới nhất trước: của phòng của `viewer`, hay của mọi phòng khi `viewer` là `None`."""
    found = submission_ids(session, viewer=viewer, q=q)
    total = session.scalar(select(func.count()).select_from(found.order_by(None).subquery())) or 0
    sample_ids = session.scalars(found.limit(limit).offset(offset)).all()
    return describe(session, sample_ids), total


def find_submission(session: Session, internal_id: str, *, viewer: AppUser | None) -> dict[str, Any] | None:
    """Một mẫu đã nộp theo mã nội bộ; `None` nếu không có, hoặc không thuộc phòng của `viewer` (`None`: admin)."""
    mine = () if viewer is None else (of_lab(viewer),)
    sample_id = session.scalar(
        select(Submission.sample_id)
        .join(Sample, Sample.id == Submission.sample_id)
        .where(Sample.internal_id == internal_id, *mine)
    )
    described = describe(session, [sample_id]) if sample_id is not None else []
    return described[0] if described else None
