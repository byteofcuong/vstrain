"""Chọn mẫu cho một lần build của dataset.

Quy tắc: mẫu nộp đã công bố trước (Phase 52), rồi mẫu GenBank trong nước, trong phần dành cho mẫu trong nước; rồi
thêm mẫu bối cảnh thế giới chia đều theo (nước, năm) cho tới trần. Thứ tự trong mỗi nhóm cố định theo một hàm băm,
không ngẫu nhiên: cùng dữ liệu cho cùng tập mẫu, và một mẫu mới chỉ làm đổi nhiều nhất một lựa chọn cũ. Nhờ vậy cây
của hai lần build liên tiếp gần giống nhau.
"""

import hashlib
import json
from collections import defaultdict
from collections.abc import Hashable, Sequence
from dataclasses import dataclass

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import Session

from app.build.metadata import input_rows, table
from app.build.workflow import overlay
from app.models import DatasetDef, Sample, SampleAlignment, SampleSequence
from app.pathogens import Pathogen
from app.pathogens.registry import PATHOGENS
from app.samples.queries import is_public, lock_for_selection

ALL_SEROTYPES = "all"  # đích của workflow gộp mọi serotype
SUBMISSION = "submission"  # `sample.source` của mẫu nộp


class NotBuildable(RuntimeError):
    """Workflow không có đích cho dataset này (mầm bệnh không có cấu hình, serotype hay gen lạ)."""


@dataclass(frozen=True)
class Choice:
    sample_id: int
    role: str  # 'home': mẫu trong nước; 'context': mẫu bối cảnh thế giới


@dataclass(frozen=True)
class Selection:
    choices: list[Choice]
    # Mẫu nộp đủ điều kiện mà không còn chỗ trong phần của mẫu trong nước, theo thứ tự công bố.
    overflow: list[int]


def _rank(salt: str, value: object) -> str:
    return hashlib.sha1(f"{salt}:{value!r}".encode()).hexdigest()  # noqa: S324 - chỉ để xếp thứ tự, không bảo mật


def _round_robin(groups: dict[Hashable, list[int]], budget: int, salt: str) -> list[int]:
    """Lần lượt lấy một mẫu ở mỗi nhóm cho tới khi đủ `budget`."""
    queues = [
        sorted(members, key=lambda sample_id: _rank(salt, sample_id))
        for _, members in sorted(groups.items(), key=lambda item: _rank(salt, item[0]))
    ]
    taken: list[int] = []
    depth = 0
    while len(taken) < budget:
        layer = [queue[depth] for queue in queues if depth < len(queue)]
        if not layer:
            break
        taken.extend(layer[: budget - len(taken)])
        depth += 1
    return taken


def _pathogen_of(dataset: DatasetDef) -> Pathogen | None:
    pathogen = PATHOGENS.get(dataset.pathogen)
    if pathogen is None:
        return None
    workflow = pathogen.workflow
    return pathogen if dataset.serotype in workflow.serotypes and dataset.gene in workflow.genes else None


def buildable(dataset: DatasetDef) -> bool:
    """Workflow của mầm bệnh có đích cho dataset này (`serotype` × `gene`)."""
    return _pathogen_of(dataset) is not None


def require_buildable(dataset: DatasetDef) -> Pathogen:
    pathogen = _pathogen_of(dataset)
    if pathogen is None:
        raise NotBuildable(
            f"Dataset {dataset.slug} ({dataset.pathogen}, {dataset.serotype}, {dataset.gene}) cannot be built: "
            "the workflow has no such target"
        )
    return pathogen


def _eligible(dataset: DatasetDef, pathogen: Pathogen) -> list:
    """Điều kiện để một mẫu được chọn; đọc ở `specs/SPEC-build-workflow.md`, mục "Chọn mẫu"."""
    meta = Sample.meta
    submitted = Sample.source == SUBMISSION
    conditions = [
        Sample.pathogen == dataset.pathogen,
        is_public(),  # mẫu nộp chưa công bố không vào cây (Phase 38)
        Sample.date_min.is_not(None),  # cây theo thời gian cần ít nhất năm lấy mẫu
        SampleSequence.acgt_count >= dataset.min_length,
        # Workflow loại mẫu không có nước, không có vùng, hay là mẫu nuôi cấy (`--exclude-where`).
        func.coalesce(Sample.country, "") != "",
        or_(submitted, func.coalesce(meta["region"].astext, "") != ""),
        func.lower(func.coalesce(meta["is_lab_host"].astext, "")) != "true",
        or_(Sample.accession.is_(None), Sample.accession.not_in(sorted(pathogen.excluded_accessions))),
        # Mẫu nộp đã qua kiểm tra luôn có kết quả gióng: đó là chỗ serotype của nó được xác định.
        or_(~submitted, SampleAlignment.sample_id.is_not(None)),
    ]
    if pathogen.excluded_names:
        # Danh sách của workflow khoá theo tên mẫu (ncov): tên của nguồn là tên hiển thị.
        conditions.append(Sample.display_name.not_in(sorted(pathogen.excluded_names)))
    if pathogen.require_full_date:
        # Workflow loại mẫu có ngày không đủ (ncov: `exclude_ambiguous_dates_by: any`).
        conditions.append(Sample.date_min == Sample.date_max)
    lineage_column = pathogen.workflow.lineage_column
    if lineage_column is not None and dataset.serotype != ALL_SEROTYPES:
        serotype = case((submitted, SampleAlignment.lineage), else_=meta[lineage_column].astext)
        conditions.append(serotype == dataset.serotype)
    # Không lọc theo độ phủ gen (Phase 70, #15): cây một gen nhận như upstream, workflow tự loại chuỗi không cắt được
    # gen. `min_gene_coverage` chỉ là ngưỡng của cửa nộp (`app/submissions/kinds.py`).
    return conditions


def choose(session: Session, dataset: DatasetDef, *, lock: bool = True) -> Selection:
    """Mẫu cho một lần build, cùng mẫu nộp không còn chỗ; `NotBuildable` nếu workflow không có đích cho dataset.

    Mẫu nộp đủ điều kiện luôn được chọn trước, mẫu công bố mới nhất trước (`published_at`, rồi `id`, giảm dần; Phase
    68, G12: giám sát cần mẫu mới), tới hết phần của mẫu trong nước (`specs/SPEC-mau-nop-vao-cay.md`); phần còn lại
    chia vòng xoay cho mẫu GenBank trong nước.

    Với `lock` (bước chọn mẫu của job dựng cây), lấy khoá chia sẻ `lock_for_selection` tới hết transaction của bên gọi
    (Phase 59): lần xoá mẫu chạy cùng lúc chờ tới khi `build_sample` được ghi và commit, rồi thấy mẫu đã vào build; mẫu
    đã bị xoá thì không còn ở đây. Lượt xét lịch chỉ tính hash nên không lấy khoá: nó chọn mẫu cho mọi dataset trong một
    transaction, và giữ khoá cả lượt thì ẩn, hiện, xoá mẫu phải chờ (review P59 pha 2, phát hiện 1).
    """
    pathogen = require_buildable(dataset)
    if lock:
        lock_for_selection(session)
    candidates = session.execute(
        select(
            Sample.id,
            Sample.source,
            Sample.published_at,
            Sample.country,
            Sample.date_min,
            Sample.admin_unit_code,
            Sample.region_code,
        )
        .join(SampleSequence, SampleSequence.sample_id == Sample.id)
        .outerjoin(SampleAlignment, and_(SampleAlignment.sample_id == Sample.id, SampleAlignment.status == "aligned"))
        .where(*_eligible(dataset, pathogen))
    ).all()

    submitted: list[tuple[object, int]] = []
    home: dict[Hashable, list[int]] = defaultdict(list)
    context: dict[Hashable, list[int]] = defaultdict(list)
    for sample_id, source, published_at, country, date_min, unit_code, region_code in candidates:
        if source == SUBMISSION:
            submitted.append((published_at, sample_id))
        elif country == dataset.home_country:
            home[(unit_code or region_code, date_min.year)].append(sample_id)
        else:
            context[(country, date_min.year)].append(sample_id)

    home_budget = int(dataset.max_samples * (1 - dataset.min_context_share))
    queued = [sample_id for _, sample_id in sorted(submitted, reverse=True)]
    chosen_submitted, overflow = queued[:home_budget], queued[home_budget:]
    chosen_home = chosen_submitted + _round_robin(home, home_budget - len(chosen_submitted), dataset.slug)
    # Workflow tự chọn bối cảnh trong số ứng viên (proximity của ncov, Phase 63): đưa tới `context_candidates` mẫu.
    context_budget = pathogen.context_candidates or dataset.max_samples - len(chosen_home)
    chosen_context = _round_robin(context, context_budget, dataset.slug)
    choices = [Choice(sample_id, "home") for sample_id in chosen_home] + [
        Choice(sample_id, "context") for sample_id in chosen_context
    ]
    required = _required(session, dataset, pathogen, {choice.sample_id for choice in choices})
    return Selection(choices + required, overflow)


def select_samples(session: Session, dataset: DatasetDef) -> list[Choice]:
    """Mẫu cho một lần build (`choose` mà không có danh sách mẫu nộp không còn chỗ), không lấy khoá chọn mẫu: cho lượt
    xét lịch và các phép đo, không cho job dựng cây."""
    return choose(session, dataset, lock=False).choices


def _required(session: Session, dataset: DatasetDef, pathogen: Pathogen, chosen: set[int]) -> list[Choice]:
    """Mẫu luôn vào cây, ngoài trần, nếu chưa được chọn.

    - Gốc của workflow ncov (`always_include`, theo tên mẫu): chỉ khi nó đủ mọi điều kiện chọn mẫu.
    - Chủng trong danh sách luôn giữ của workflow (`included_accessions`, sởi; Phase 70): như `augur subsample
      --include`, bất kể nước, vùng hay độ dài; chỉ cần đúng mầm bệnh, công khai, có chuỗi, có ngày (file đầu vào và
      cây theo thời gian cần nó) và không bị loại. Vai trò theo nước của mẫu.
    """
    required: list[Choice] = []
    if pathogen.always_include:
        roots = session.scalars(
            select(Sample.id)
            .join(SampleSequence, SampleSequence.sample_id == Sample.id)
            .outerjoin(
                SampleAlignment, and_(SampleAlignment.sample_id == Sample.id, SampleAlignment.status == "aligned")
            )
            .where(*_eligible(dataset, pathogen), Sample.display_name.in_(pathogen.always_include))
            .order_by(Sample.id)
        ).all()
        required += [Choice(sample_id, "context") for sample_id in roots]
    if pathogen.included_accessions:
        listed = session.execute(
            select(Sample.id, Sample.country)
            .join(SampleSequence, SampleSequence.sample_id == Sample.id)
            .where(
                Sample.pathogen == dataset.pathogen,
                is_public(),
                Sample.date_min.is_not(None),
                Sample.accession.in_(sorted(pathogen.included_accessions)),
                Sample.accession.not_in(sorted(pathogen.excluded_accessions)),
            )
            .order_by(Sample.id)
        ).all()
        required += [
            Choice(sample_id, "home" if country == dataset.home_country else "context") for sample_id, country in listed
        ]
    taken = set(chosen)
    unique: list[Choice] = []
    for choice in required:
        if choice.sample_id not in taken:
            taken.add(choice.sample_id)
            unique.append(choice)
    return unique


def inputs_hash(session: Session, dataset: DatasetDef, choices: Sequence[Choice]) -> str:
    """Hash của những gì một cây được dựng từ: mẫu được chọn, vai trò, dòng metadata và chuỗi gốc của từng mẫu, và
    workflow cùng cấu hình.

    Cùng hash thì đầu vào của workflow y hệt, nên lịch build bỏ qua. Cây dựng lại từ cùng đầu vào không chắc giống hệt
    (workflow có bước ngẫu nhiên, ví dụ `--stochastic-resolve` của sởi): hash chỉ quyết định có dựng lại hay không,
    không hứa cùng cây (Phase 70, F5). Dòng metadata là đúng các ô sẽ ghi vào file đầu vào (`metadata.py`), nên đổi
    nước, vùng, vật chủ hay ngày là dựng lại. Tên hiển thị và địa danh dưới mức nước (tỉnh, huyện) không vào file của
    dengue, nên không làm dựng lại: chúng chỉ đổi các cột thuộc tính của bản publish (publish lại là đủ). Với mầm bệnh
    mà file đầu vào mang cột của nguồn (sởi, ncov), địa danh của nguồn có trong file, nên đổi nó là dựng lại. Hash tính
    trên mẫu **được chọn**, không trên tip của cây, nên mẫu mà workflow loại không làm lịch dựng lại mãi. Danh sách
    `include.txt` suy ra từ mẫu được chọn nên không cần băm riêng.
    """
    pathogen = require_buildable(dataset)
    roles = {choice.sample_id: choice.role for choice in choices}
    rows = session.execute(input_rows(Sample.id, SampleSequence.sha256).where(Sample.id.in_(roles)).order_by(Sample.id))
    digest = hashlib.sha256()
    # Phần bối cảnh của ncov là phần dư của trần (Phase 79), nên số mẫu trong nước phải vào hash cùng overlay.
    home = sum(1 for choice in choices if choice.role == "home")
    settings = json.dumps(overlay(dataset, home=home), sort_keys=True)
    digest.update(f"{pathogen.workflow.commit}|{pathogen.config_sha256}|{settings}\n".encode())
    _, row_cells = table(pathogen)
    for row in rows:
        cells = "\t".join(row_cells(row))
        digest.update(f"{row.id}|{roles[row.id]}|{cells}|{row.sha256}\n".encode())
    return digest.hexdigest()
