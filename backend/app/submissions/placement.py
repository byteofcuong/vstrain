"""Đặt một mẫu vào cây của một build đã có bằng Nextclade, thay vì dựng lại cây.

Người dùng Nextstrain muốn biết một mẫu mới rơi vào đâu thì chạy `nextclade run --input-tree` trên cây đang
phát (0,36 giây ở cây DENV1); module này chạy đúng lệnh đó khi mẫu được nộp. Kết quả là một "tip tạm": nó cho
biết mẫu nằm gần những mẫu nào, còn vị trí chính thức chỉ có khi mẫu vào cây ở một lần build sau.
"""

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.build.deep_json import dump_json, load_json
from app.build.publish import build_folder, builds_root
from app.config import settings
from app.jobs.steps import JobContext
from app.models import (
    Build,
    BuildSample,
    DatasetDef,
    Sample,
    SampleAlignment,
    SamplePlacement,
    SampleSequence,
    SampleStatus,
    Submission,
)
from app.ownership import samples_of
from app.pathogens import Lineage, get_lineage
from app.pathogens.lineage import GENOME, GeneReference
from app.pathogens.registry import PATHOGENS
from app.signals.service import record_placement
from app.submissions.align import RawSequence, is_nucleotide_text, raw_sequences
from app.submissions.confidence import long_branch
from app.submissions.kinds import fits

_TIMEOUT_SECONDS = 600


class PlacementFailed(RuntimeError):
    """Có lần gắn bị hỏng (công cụ lỗi, cây không đọc được). Chỉ được ném sau khi mọi lần gắn còn lại đã được thử."""

    def __init__(self, attempted: int, failures: list[str]) -> None:
        # Lỗi của job chỉ giữ phần cuối của thông báo, nên con số đứng trước và danh sách được cắt ngắn ở đây.
        listed = "; ".join(failures[:5]) + (f"; and {len(failures) - 5} more" if len(failures) > 5 else "")
        super().__init__(f"{len(failures)} of {attempted} placements failed: {listed}")


@dataclass(frozen=True)
class Placement:
    """Chỗ một mẫu được gắn vào cây, nói bằng tên các node của cây gốc để viewer tìm lại được."""

    parent_node: str  # node gần nhất phía trên mẫu mà cây gốc có
    # Node của cây gốc mà cành dẫn tới nó bị chẻ ra để gắn mẫu; `None` khi mẫu treo thẳng vào `parent_node`.
    branch_node: str | None
    attach_div: float  # độ phân kỳ tại điểm gắn
    div: float  # độ phân kỳ của mẫu


def node_names(auspice: dict[str, Any]) -> set[str]:
    """Tên mọi node của một cây Auspice v2. Duyệt bằng ngăn xếp: cây thật có thể sâu hàng nghìn tầng."""
    names: set[str] = set()
    pending = [auspice["tree"]]
    while pending:
        node = pending.pop()
        names.add(node["name"])
        pending.extend(node.get("children") or [])
    return names


def _div(node: dict[str, Any]) -> float:
    value = node.get("node_attrs", {}).get("div")
    if not isinstance(value, int | float):
        raise ValueError(f"Node {node['name']} of the placed tree has no divergence")
    return float(value)


def read_placement(placed: dict[str, Any], base_names: set[str], tip: str) -> Placement:
    """Tìm mẫu `tip` trong cây Nextclade trả về và mô tả chỗ gắn theo các node của cây gốc.

    Nextclade hoặc treo mẫu thẳng vào một node có sẵn, hoặc chẻ một cành bằng một node mới rồi treo mẫu vào đó.
    `LookupError` nếu cây không có mẫu; `ValueError` nếu chỗ gắn không mô tả được.
    """
    # Cây JSON không có con trỏ tới node cha: ghi lại cha của từng node trong lúc tìm, để lần ngược lên được.
    parent_of: dict[int, dict[str, Any]] = {}
    pending = [placed["tree"]]
    while pending:
        node = pending.pop()
        if node["name"] == tip:
            break
        for child in node.get("children") or []:
            parent_of[id(child)] = node
            pending.append(child)
    else:
        raise LookupError(f"Sample {tip} is not in the placed tree")

    if node.get("children"):
        raise ValueError(f"Sample {tip} is not a tip of the placed tree")
    attached_to = anchor = parent_of.get(id(node))
    while anchor is not None and anchor["name"] not in base_names:
        anchor = parent_of.get(id(anchor))
    if attached_to is None or anchor is None:
        raise ValueError(f"Sample {tip} has no node of the build above it")

    branch = None
    if attached_to is not anchor:
        siblings = (child["name"] for child in attached_to["children"] if child is not node)
        branch = next((name for name in siblings if name in base_names), None)
    return Placement(parent_node=anchor["name"], branch_node=branch, attach_div=_div(attached_to), div=_div(node))


def tree_reference(tree: dict[str, Any], reference: GeneReference, folder: Path) -> Path:
    """Reference để Nextclade gắn mẫu vào `tree`: chuỗi gốc của cây nếu cây có, không thì reference của gen.

    Workflow của Nextstrain suy ra gốc cây (không cố định gốc bằng reference), và đột biến trên nhánh tính so với
    gốc đó; Nextclade coi `--input-ref` là gốc, nên phải nhận đúng chuỗi ấy. Chuỗi gốc đã được gióng theo reference
    của gen (cả genome, hay gen E với cây gen E), nên phải dài bằng nó để annotation đúng toạ độ; lệch thì lỗi, không
    gắn mẫu theo toạ độ sai (Phase 54).
    """
    root = (tree.get("root_sequence") or {}).get("nuc")
    if not root:
        return reference.reference_fasta
    if not is_nucleotide_text(root):
        raise ValueError("The root sequence of the tree contains characters that are not nucleotide codes")
    if len(root) != reference.reference_length:
        raise ValueError(
            f"The root sequence of the tree is {len(root)} nt long, but the {reference.gene} reference is "
            f"{reference.reference_length} nt"
        )
    path = folder / "root.fasta"
    path.write_text(f">root\n{_filled_root(root, reference)}\n", encoding="ascii", newline="\n")
    return path


def _filled_root(root: str, reference: GeneReference) -> str:
    """Chuỗi gốc với mỗi `-` thay bằng base của reference ở cùng vị trí (R3).

    `augur ancestral` có thể suy ra `-` ở gốc; Nextclade bỏ mọi `-` khi đọc `--input-ref`, nên reference ngắn đi và toạ
    độ dồn lệch (gen E: annotation vượt biên, Nextclade sập). Gốc đã gióng theo reference nên cùng toạ độ với nó.
    """
    if "-" not in root:
        return root
    lines = reference.reference_fasta.read_text(encoding="ascii").splitlines()
    bases = "".join(line.strip() for line in lines if not line.startswith(">"))
    return "".join(bases[index] if base == "-" else base for index, base in enumerate(root))


_MUTATION = re.compile(r"(\D)(\d+)(\D)")


def nextclade_tree(tree: dict[str, Any], tree_path: Path, reference: GeneReference, folder: Path) -> Path:
    """Cây để Nextclade gắn mẫu: cây của build, hay một bản sao khớp `tree_reference` khi gốc có `-` (R3).

    Bản sao có gốc như `tree_reference` đưa Nextclade. Trên mỗi đường từ gốc xuống, đột biến nuc đầu tiên tại một vị
    trí gốc có `-` (`-594A`) được viết lại từ base mới (`T594A`), hay bỏ khi đích bằng base mới; chuỗi của mọi node
    khác gốc vẫn như cũ. Đột biến amino acid và chuỗi gốc amino acid bị bỏ: codon có `-` ở gốc được dịch là `X`, mà
    Nextclade dịch reference ra amino acid thật và từ chối đột biến từ `X`. Gắn tạm chỉ dùng đột biến nuc.
    """
    root = (tree.get("root_sequence") or {}).get("nuc")
    if not root or "-" not in root:
        return tree_path
    filled = _filled_root(root, reference)
    gaps = {index + 1: filled[index] for index, base in enumerate(root) if base == "-"}

    top: dict[str, Any] = {}
    # (node của build, bản sao đang dựng, các vị trí còn `-` thừa hưởng từ gốc). Không đệ quy: cây thật sâu ~500 tầng.
    pending = [(tree["tree"], top, frozenset(gaps))]
    while pending:
        original, copy, inherited = pending.pop()
        copy.update((key, value) for key, value in original.items() if key not in ("children", "branch_attrs"))
        attributes = original.get("branch_attrs")
        if attributes is not None:
            copy["branch_attrs"] = {key: value for key, value in attributes.items() if key != "mutations"}
            if "mutations" in attributes:
                nuc, inherited = _rewritten(attributes["mutations"].get("nuc") or [], gaps, inherited)
                copy["branch_attrs"]["mutations"] = {"nuc": nuc}
        if "children" in original:
            copy["children"] = made = [{} for _ in original["children"]]
            pending.extend((child, into, inherited) for child, into in zip(original["children"], made, strict=True))

    rewritten = {key: value for key, value in tree.items() if key not in ("tree", "root_sequence")}
    rewritten |= {"tree": top, "root_sequence": {"nuc": filled}}
    path = folder / "tree.json"
    path.write_bytes(dump_json(rewritten))
    return path


def _rewritten(
    mutations: list[str], gaps: dict[int, str], inherited: frozenset[int]
) -> tuple[list[str], frozenset[int]]:
    """Đột biến nuc của một nhánh theo gốc đã lấp, và các vị trí vẫn còn `-` thừa hưởng từ gốc sau nhánh đó."""
    kept = []
    for text in mutations:
        found = _MUTATION.fullmatch(text)
        if found is None or int(found[2]) not in inherited:
            kept.append(text)
            continue
        position = int(found[2])
        inherited = inherited - {position}
        if found[1] != "-":
            kept.append(text)  # cây tự mâu thuẫn: để Nextclade báo như trước
        elif found[3] != gaps[position]:
            kept.append(f"{gaps[position]}{position}{found[3]}")
    return kept, inherited


def place_on_build(
    context: JobContext, lineage: Lineage, dataset: DatasetDef, build: Build, sample: RawSequence, *, name: str
) -> Placement | None:
    """Gắn một mẫu vào cây của `build` và ghi chỗ gắn vào `sample_placement`; `None` nếu Nextclade không đặt được.

    Reference, annotation và tham số Nextclade theo gen của dataset (`Lineage.reference`): cây gen E dùng reference gen
    E, nên Nextclade gióng mẫu (cả genome) vào đúng vùng gen ấy. Công cụ chỉ thấy mã nội bộ và chuỗi của mẫu. Chỉ flush.
    """
    gene = lineage.reference(dataset.gene)
    if not is_nucleotide_text(sample.sequence):
        raise ValueError(f"Sequence of {sample.internal_id} contains characters that are not nucleotide codes")
    tree_path = builds_root() / build_folder(dataset, build) / "auspice.json"
    folder = context.work_dir / name
    folder.mkdir(parents=True, exist_ok=True)
    with (folder / "input.fasta").open("w", encoding="ascii", newline="\n") as handle:
        handle.write(f">{sample.internal_id}\n{sample.sequence}\n")
    base = load_json(tree_path.read_bytes())  # cây có thể sâu hơn giới hạn của `json.loads` (Phase 53)
    reference = tree_reference(base, gene, folder)
    nextclade_input_tree = nextclade_tree(base, tree_path, gene, folder)
    # QC của dataset Nextclade (Phase 55). File chỉ có khối `qc`: tham số gióng vẫn là `nextclade_alignment_args`.
    qc_arguments = []
    if gene.qc_json is not None:
        pathogen_json = folder / "pathogen.json"
        pathogen_json.write_text(
            json.dumps({"schemaVersion": _PATHOGEN_JSON_SCHEMA, "qc": json.loads(gene.qc_json)}), encoding="utf-8"
        )
        qc_arguments = [f"--input-pathogen-json={pathogen_json}"]
    context.run_tool(
        name,
        [
            "nextclade",
            "run",
            f"--input-ref={reference}",
            f"--input-annotation={gene.annotation}",
            f"--input-tree={nextclade_input_tree}",
            *gene.nextclade_alignment_args,
            *qc_arguments,
            f"--output-ndjson={folder / 'placed.ndjson'}",
            f"--output-tree={folder / 'placed.json'}",
            f"--jobs={settings.tool_threads}",
            folder / "input.fasta",
        ],
        timeout=_TIMEOUT_SECONDS,
    )

    records = [json.loads(line) for line in (folder / "placed.ndjson").read_text(encoding="utf-8").splitlines() if line]
    record = next((one for one in records if one.get("seqName") == sample.internal_id), None)
    # Chuỗi mà Nextclade không gióng được có dòng kết quả mang `errors` và không có mặt trong cây.
    if record is None or record.get("errors"):
        return None
    base_names = node_names(base)
    placed = read_placement(load_json((folder / "placed.json").read_bytes()), base_names, sample.internal_id)

    values = {
        "parent_node": placed.parent_node,
        "branch_node": placed.branch_node,
        "attach_div": placed.attach_div,
        "div": placed.div,
        "private_mutations": int(record["privateNucMutations"]["totalPrivateSubstitutions"]),
        "clade": record.get("clade"),
        # Giá trị ngoài ba trạng thái của Nextclade bị ràng buộc `qc_status_known` của bảng từ chối.
        "qc_status": (record.get("qc") or {}).get("overallStatus") if gene.qc_json is not None else None,
    }
    statement = insert(SamplePlacement).values(sample_id=sample.id, build_id=build.id, **values)
    replaced = {**values, "placed_at": statement.excluded.placed_at}
    context.session.execute(
        statement.on_conflict_do_update(
            index_elements=[SamplePlacement.sample_id, SamplePlacement.build_id], set_=replaced
        )
    )
    context.session.flush()
    # Tín hiệu giám sát (Phase 75): cành dài theo cùng ngưỡng với nhãn "vị trí không chắc", và dòng lần đầu ở tỉnh.
    branch, long = long_branch(
        dataset.pathogen, dataset.serotype, dataset.gene, div=placed.div, attach_div=placed.attach_div
    )
    record_placement(
        context.session, dataset, build, sample.id, clade=values["clade"], branch_substitutions=branch, long_branch=long
    )
    return placed


_PATHOGEN_JSON_SCHEMA = "3.0.0"  # `schemaVersion` của pathogen.json trong dataset Nextclade dengue


def _current_builds(context: JobContext, lineage: Lineage, slug: str | None = None) -> list[Any]:
    """Các dataset một lineage có gen mà lineage có reference, đang có build hiện hành đã publish, kèm build đó.

    Chỉ cây cùng serotype (genome, và gen E từ Phase 54): cây gộp các serotype không có reference chung, nên không
    nhận mẫu tạm.
    """
    query = (
        select(DatasetDef, Build)
        .join(Build, Build.dataset_id == DatasetDef.id)
        .where(
            DatasetDef.pathogen == lineage.pathogen,
            DatasetDef.serotype == lineage.key,
            DatasetDef.gene.in_(placeable_genes(lineage)),
            Build.is_current,
            Build.path.is_not(None),
        )
        .order_by(DatasetDef.slug)
    )
    if slug is not None:
        query = query.where(DatasetDef.slug == slug)
    return list(context.session.execute(query).all())


def placeable_genes(lineage: Lineage) -> list[str]:
    """Gen mà mẫu của `lineage` gắn tạm được: genome và mọi gen có reference."""
    return [GENOME, *sorted(lineage.genes)]


def provisional_count(session: Any, build: Build, lab_id: int) -> int:
    """Số mẫu tạm của phòng `lab_id` đang có trên `build`: mẫu đã nhận, có chỗ gắn trên build, chưa là tip chính thức.

    Đúng những mẫu của phòng mà `GET .../placements?scope=mine` trả về; trần `max_placements_per_lab` đếm theo số này
    (Phase 58, A3): mẫu của phòng khác, kể cả mẫu chưa công bố mà phòng này không thấy, không chiếm chỗ của phòng này.
    """
    in_build = select(BuildSample.sample_id).where(BuildSample.build_id == build.id)
    return session.scalar(
        select(func.count())
        .select_from(SamplePlacement)
        .join(Sample, Sample.id == SamplePlacement.sample_id)
        .where(
            SamplePlacement.build_id == build.id,
            Sample.status == SampleStatus.ACCEPTED.value,
            Sample.id.not_in(in_build),
            Sample.id.in_(samples_of(lab_id)),
        )
    )


@dataclass(frozen=True)
class PlacedOn:
    """Kết quả gắn một mẫu vừa nộp: dataset đã gắn được, và dataset mà phòng của mẫu đã đủ trần mẫu tạm."""

    placed: list[str]
    full: list[str]


def place_sample(context: JobContext, sample_id: int) -> PlacedOn:
    """Đặt một mẫu đã qua kiểm tra lên mọi dataset của lineage của nó mà mẫu hợp (`kinds.fits`).

    Genome lên cây genome và cây gen E (nếu phủ đủ gen E); chuỗi chỉ có gen E chỉ lên cây gen E (Phase 54). Dataset mà
    build hiện hành đã có mẫu thì bỏ qua: ở đó mẫu là một tip chính thức. Build mà phòng của mẫu đã đủ trần mẫu tạm
    cũng bỏ qua: gắn thêm thì phải bỏ chỗ của một mẫu khác của phòng. Một dataset làm lần gắn hỏng không chặn các
    dataset sau nó; `PlacementFailed` được ném khi đã thử hết.
    """
    session = context.session
    found = session.execute(
        select(Sample.pathogen, Sample.meta, SampleAlignment.lineage, SampleSequence.acgt_count)
        .join(SampleAlignment, SampleAlignment.sample_id == Sample.id)
        .join(SampleSequence, SampleSequence.sample_id == Sample.id)
        .where(
            Sample.id == sample_id,
            Sample.status == SampleStatus.ACCEPTED.value,
            SampleAlignment.status == "aligned",
        )
    ).one_or_none()
    if found is None:
        return PlacedOn(placed=[], full=[])
    lineage = get_lineage(found.pathogen, found.lineage)
    pathogen = PATHOGENS[found.pathogen]
    (sample,) = raw_sequences(session, [sample_id])
    lab_id = session.scalar(select(Submission.lab_id).where(Submission.sample_id == sample_id))

    placed: list[str] = []
    full: list[str] = []
    failures: list[str] = []
    attempted = 0
    for dataset, build in _current_builds(context, lineage):
        slug = dataset.slug
        if not fits(pathogen, dataset, lineage=lineage.key, acgt_count=found.acgt_count, meta=found.meta):
            continue
        if session.get(BuildSample, (build.id, sample_id)) is not None:
            continue
        if lab_id is not None and provisional_count(session, build, lab_id) >= settings.max_placements_per_lab:
            full.append(slug)
            continue
        attempted += 1
        try:
            if place_on_build(context, lineage, dataset, build, sample, name=f"place-{slug}") is not None:
                placed.append(slug)
            session.commit()
        except Exception as error:
            session.rollback()  # bỏ phần ghi dở của lần gắn hỏng; các lần trước đã commit
            failures.append(_failure(slug, error))
    if failures:
        raise PlacementFailed(attempted, failures)
    return PlacedOn(placed=placed, full=full)


def _still_there(session: Session, sample_id: int) -> bool:
    """Mẫu còn trong database không (không khoá dòng); một lần xoá đã commit thì không."""
    return session.scalar(select(Sample.id).where(Sample.id == sample_id)) is not None


def _failure(what: str, error: Exception) -> str:
    first_line = next(iter(str(error).splitlines()), "")
    return f"{what}: {type(error).__name__}: {first_line[:200]}"


def place_pending(context: JobContext) -> dict[str, Any]:
    """Job đặt lại các mẫu đã nộp lên build hiện hành của một dataset (tham số `dataset`).

    Chạy sau mỗi lần build: mẫu đã vào build thành tip chính thức, mẫu chưa vào (nộp sau khi build chọn mẫu, hoặc
    bị bước lọc đồng hồ phân tử loại) được gắn tạm vào cây mới, vì chỗ gắn trên cây cũ không còn nghĩa.

    Một mẫu làm lần gắn hỏng không chặn các mẫu sau nó: job này không tự chạy lại, nên dừng ở mẫu đó thì những mẫu
    đứng sau không bao giờ thành mẫu tạm. `PlacementFailed` được ném khi đã thử hết, để job vẫn được ghi là hỏng.

    Mỗi phòng có nhiều nhất `max_placements_per_lab` mẫu tạm trên build (Phase 58); mẫu mới nhất của mỗi phòng được
    gắn trước (giám sát cần mẫu mới), mẫu vượt trần của phòng không được gắn (`skipped`) và vẫn vào lần dựng kế tiếp
    như thường.
    """
    context.check_params("dataset")
    session = context.session
    slug = context.params.get("dataset")
    dataset = session.scalars(select(DatasetDef).filter_by(slug=slug)).one_or_none() if isinstance(slug, str) else None
    if dataset is None:
        raise LookupError(f"No dataset with slug {slug!r}")
    # Chỉ cây một lineage (genome, gen E) nhận mẫu gắn tạm (xem `_current_builds`).
    pathogen = PATHOGENS.get(dataset.pathogen)
    lineage = pathogen.lineages.get(dataset.serotype) if pathogen else None
    current = _current_builds(context, lineage, dataset.slug) if lineage else []
    if not current:
        return {"dataset": dataset.slug, "build_id": None, "placed": 0, "unplaced": 0, "skipped": 0, "gone": 0}
    _, build = current[0]

    in_build = select(BuildSample.sample_id).where(BuildSample.build_id == build.id)
    already = select(SamplePlacement.sample_id).where(SamplePlacement.build_id == build.id)
    candidates = session.execute(
        select(Sample.id, Sample.meta, SampleSequence.acgt_count, Submission.lab_id)
        .join(SampleAlignment, SampleAlignment.sample_id == Sample.id)
        .join(SampleSequence, SampleSequence.sample_id == Sample.id)
        .join(Submission, Submission.sample_id == Sample.id)
        .where(
            Sample.source == "submission",
            Sample.pathogen == dataset.pathogen,
            Sample.status == SampleStatus.ACCEPTED.value,
            SampleAlignment.lineage == lineage.key,
            SampleAlignment.status == "aligned",
            Sample.id.not_in(in_build),
            Sample.id.not_in(already),
        )
        .order_by(Sample.id.desc())
    ).all()
    # Chuỗi chỉ có gen E không lên cây genome; genome thiếu gen E không lên cây gen E (`kinds.fits`).
    waiting = [
        (sample_id, lab_id)
        for sample_id, meta, acgt_count, lab_id in candidates
        if fits(pathogen, dataset, lineage=lineage.key, acgt_count=acgt_count, meta=meta)
    ]
    # Chỗ còn lại của từng phòng; mẫu mới nhất của mỗi phòng lấy chỗ trước.
    room = {
        lab_id: max(0, settings.max_placements_per_lab - provisional_count(session, build, lab_id))
        for lab_id in {lab_id for _, lab_id in waiting}
    }
    trying = []
    for sample_id, lab_id in waiting:
        if room[lab_id] > 0:
            room[lab_id] -= 1
            trying.append(sample_id)

    placed = 0
    gone = 0
    failures: list[str] = []
    for number, sample in enumerate(raw_sequences(session, trying), start=1):
        # Mẫu bị xoá sau khi danh sách được đọc (Phase 59) thì bỏ qua. Không khoá dòng mẫu suốt lần chạy Nextclade: ẩn,
        # hiện, xoá mẫu không phải chờ nó (review P59 pha 2, phát hiện 2). Mẫu bị xoá trong lúc chạy thì lần ghi chỗ gắn
        # hỏng vì khoá ngoại; mẫu không còn thì đó không phải lỗi của job.
        if not _still_there(session, sample.id):
            gone += 1
            continue
        # Mỗi mẫu một lần chạy: đặt cả lô thì Nextclade gắn các mẫu mới vào nhau, không còn là vị trí so với build.
        try:
            if place_on_build(context, lineage, dataset, build, sample, name=f"place-{number:04d}") is not None:
                placed += 1
            session.commit()
        except Exception as error:
            session.rollback()  # bỏ phần ghi dở của mẫu hỏng; các mẫu trước đã commit
            if not _still_there(session, sample.id):
                gone += 1
                continue
            failures.append(_failure(sample.internal_id, error))
    if failures:
        raise PlacementFailed(len(trying), failures)
    return {
        "dataset": dataset.slug,
        "build_id": build.id,
        "placed": placed,
        "unplaced": len(trying) - placed - gone,
        "skipped": len(waiting) - len(trying),
        "gone": gone,
    }
