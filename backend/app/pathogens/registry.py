"""Đọc và kiểm cấu hình mầm bệnh: `app/pathogens/<id>/pathogen.toml`.

Mọi file được đọc một lần lúc import. Một file hỏng làm tiến trình dừng ngay khi khởi động, với lỗi nêu file và
trường, thay vì hỏng ở request hay job đầu tiên cần tới nó. Cấu hình là mã đã qua review: không giá trị nào lấy từ
request.
"""

import hashlib
import json
import re
import tomllib
from dataclasses import dataclass, field
from pathlib import Path
from string import Formatter
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, field_validator, model_validator

from app.pathogens.lineage import GENOME, GeneReference, Lineage

PATHOGENS_DIR = Path(__file__).parent
# Gốc repo: `backend/app/pathogens` → gốc. Trong container là `/srv` (`/srv/backend`, `/srv/vendor`).
REPO_ROOT = PATHOGENS_DIR.parents[2]
CONFIG_NAME = "pathogen.toml"

_OUTPUT_FIELDS = {"serotype", "gene"}
# Trường của webapp đọc từ cột cùng tên của nguồn, trừ khi `[source.columns]` nói khác.
SOURCE_FIELDS = ("accession", "strain", "date", "country", "division", "location", "host")


class PathogenConfigError(ValueError):
    """Cấu hình mầm bệnh không đọc được hoặc không hợp lệ."""


Name = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_]+$", max_length=40)]
# Tên một cột của nguồn dữ liệu: cột của ingest Pathoplexus có dấu chấm (`qc.overallStatus` của RSV, Phase 78). Vẫn
# không có khoảng trắng, tab hay ký tự điều khiển, nên tên cột đi vào tham số lệnh và dòng tiêu đề TSV vẫn an toàn.
ColumnName = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_][A-Za-z0-9_.-]*$", max_length=60)]
# Mô tả mầm bệnh cho thẻ của trang danh sách (Phase 78, #14): mầm bệnh là gì, cây dựng trên dữ liệu nào, và điều gì
# cây này không trả lời được. Chỉ để hiển thị, nên ở `_TREE_IRRELEVANT`.
Description = Annotated[str, StringConstraints(min_length=40, max_length=400)]
Title = Annotated[str, StringConstraints(min_length=1, max_length=200)]
HttpsUrl = Annotated[str, StringConstraints(pattern=r"^https://[^\s]+$")]
Slug = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9-]*$", max_length=60)]
# Đường dẫn của một cây: hai hay ba đoạn, cùng dạng với regex của nginx (`deploy/nginx/site.conf`) và `route.ts`. Đoạn
# `t` dành cho `/t/<mã mẫu>`, và đoạn đầu không là tên dành riêng (`_address`).
UrlPath = Annotated[
    str, StringConstraints(pattern=r"^/[a-z0-9][a-z0-9-]{0,39}(?:/[a-z0-9][a-z0-9._-]{0,39}){1,2}$", max_length=130)
]
# Trục ngang của cây khi mở (`m` trên URL của viewer) và lý do riêng khiến ngày của một cây yếu (Phase 62b).
Axis = Literal["time", "div"]
# `shared_clock`: nhiều serotype dùng chung một tốc độ đồng hồ; `short_segment`: đồng hồ ước lượng trên một đoạn ngắn.
DateCaveat = Literal["shared_clock", "short_segment"]
# Đoạn đầu của các trang khác và của các đường dẫn nginx phát (`route.ts`, `RESERVED`).
RESERVED_SEGMENTS = frozenset(
    {"login", "submit", "mine", "account", "admin", "api", "builds", "assets", "report", "guide"}
)


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class _Columns(_Strict):
    """Cột của nguồn cho từng trường của webapp, khi khác tên mặc định (ví dụ accession của ncov)."""

    accession: ColumnName = "accession"
    strain: ColumnName = "strain"
    date: ColumnName = "date"
    country: ColumnName = "country"
    division: ColumnName = "division"
    location: ColumnName = "location"
    host: ColumnName = "host"


class _Prefilter(_Strict):
    """Nguồn quá lớn để nạp nguyên (ncov): chỉ giữ mẫu của nước nhà, một kho ứng viên bối cảnh lấy đều theo (nước,
    tháng) từ chính nguồn đó (Phase 63, `app/samples/prefilter.py`), và vài mẫu bắt buộc."""

    home_country: Title
    context_pool: int = Field(ge=1, le=200_000)  # số mẫu nước khác tối đa trong kho
    min_length: int = Field(ge=1)  # độ dài tối thiểu (cột `length` của nguồn), như ngưỡng của workflow
    include_strains: list[Title] = []

    @field_validator("home_country")
    @classmethod
    def _quotable(cls, country: str) -> str:
        # Nước nhà nằm trong câu truy vấn của workflow (`country == '…'`, `app/build/workflow.py`).
        if "'" in country or '"' in country:
            raise ValueError("must not contain quotes")
        return country


class _Source(_Strict):
    metadata_url: HttpsUrl
    sequences_url: HttpsUrl
    required_columns: list[ColumnName] = Field(min_length=1)
    known_columns: list[ColumnName] = []  # cột của nguồn mà hệ thống biết nhưng không bắt buộc; cột khác là lạ
    columns: _Columns = _Columns()
    # Trường mà tiêu đề FASTA của nguồn mang: accession (dengue, sởi) hay tên mẫu (ncov).
    sequence_id: Literal["accession", "strain"] = "accession"
    interval_days: int = Field(default=1, ge=1, le=30)  # khoảng cách giữa hai lần nạp
    max_download_mb: int = Field(default=1024, ge=1, le=16384)  # trần của mỗi file tải về
    prefilter: _Prefilter | None = None

    @field_validator("required_columns", "known_columns")
    @classmethod
    def _unique(cls, columns: list[str]) -> list[str]:
        if len(set(columns)) != len(columns):
            raise ValueError("columns must not repeat")
        return columns

    @model_validator(mode="after")
    def _apart(self) -> "_Source":
        both = sorted(set(self.required_columns) & set(self.known_columns))
        if both:
            raise ValueError(f"known_columns must not repeat required columns: {', '.join(both)}")
        names = [url.rstrip("/").rsplit("/", 1)[-1] for url in (self.metadata_url, self.sequences_url)]
        if len(set(names)) < len(names):
            raise ValueError("the downloaded files must have different names")
        if self.columns.accession not in self.required_columns:
            raise ValueError(f"the accession column {self.columns.accession!r} must be a required column")
        return self


class _NextcladeDataset(_Strict):
    """Bộ dữ liệu Nextclade mà một rule của workflow tự tải mỗi lần dựng (Phase 79, #24).

    Bước `prepare` tải trước bản ghim vào đúng `output` của rule đó, nên workflow dùng bản đã ghim mà `vendor/`
    không phải sửa một dòng nào. Trường nằm trong `config_sha256`: đổi tag là dựng lại cây.
    """

    # Tên dataset như `nextclade dataset list` in ra (lối tắt `sars-cov-2` hay tên đầy đủ có dấu `/`).
    name: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9/._-]*$", max_length=120)]
    # Một bản có thật của Nextclade, không phải "latest": dấu thời gian như `2026-10-28--15-04-26Z`.
    tag: Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}--\d{2}-\d{2}-\d{2}Z$")]
    # File zip mà rule của workflow khai là `output`, tính từ thư mục chạy Snakemake.
    output: str


class _Workflow(_Strict):
    # Kiểu workflow: cách dựng overlay, đích và đầu vào cho nó. Danh sách kiểu là `ADAPTERS` của
    # `app/build/workflow.py`, không phải ở đây (vòng import); `check_workflows()` bắt kiểu lạ lúc khởi động.
    kind: Name = "dengue"
    path: str  # thư mục chạy Snakemake
    root: str | None = None  # thư mục đã chép, có `SHA256SUMS`; mặc định là thư mục cha của `path`
    commit: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{40}$")]
    # Kho GitHub của workflow gốc (`chủ/tên`), để bản publish nêu đúng cây được dựng bằng workflow nào. Mặc định là
    # `nextstrain/<kind>`, để file của dengue không đổi (hash đầu vào gồm hash của file cấu hình).
    repository: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")] | None = None
    output_pattern: str
    frequencies_pattern: str
    exclude: str
    # Danh sách loại của workflow khoá theo tên mẫu (ncov), không chỉ theo accession.
    exclude_names: bool = False
    # Danh sách mẫu luôn giữ của workflow, khoá theo accession (tính từ `path`): bước chọn mẫu thêm mọi mẫu có trong
    # đó, ngoài trần, như `augur subsample --include` (Phase 70, sởi).
    include: str | None = None
    lineage_column: Name | None = None  # cột lineage của nguồn (serotype của dengue); không có thì không lọc
    nextclade: list[_NextcladeDataset] = []
    serotypes: list[Name] = Field(min_length=1)
    genes: list[Name] = Field(min_length=1)

    @field_validator("output_pattern", "frequencies_pattern")
    @classmethod
    def _fields(cls, pattern: str) -> str:
        used = {name for _, name, _, _ in Formatter().parse(pattern) if name is not None}
        if "serotype" not in used or not used <= _OUTPUT_FIELDS:
            raise ValueError("must use {serotype}, and may use {gene}")
        return pattern


class _Selection(_Strict):
    extra_exclude: str | None = None
    min_gene_coverage: float | None = Field(default=None, gt=0, le=1)
    require_full_date: bool = False  # workflow loại mẫu có ngày không đủ (ncov)
    always_include: list[Title] = []  # tên mẫu luôn vào cây (gốc của workflow ncov)
    # Workflow tự chọn bối cảnh trong số ứng viên (proximity của ncov, Phase 63): phần bối cảnh mà webapp đưa vào là
    # tới chừng này mẫu, không cắt theo trần của cây.
    context_candidates: int | None = Field(default=None, ge=1, le=200_000)


NextcladeArg = Annotated[str, StringConstraints(pattern=r"^--[a-z0-9-]+=[^\s]+$")]


class _QcRule(_Strict):
    enabled: bool


# Quy tắc QC của Nextclade (khối `qc` của pathogen.json). Chỉ khai quy tắc không cần tham số; quy tắc thiếu là tắt.
QcRuleName = Literal["frameShifts", "stopCodons"]


class _GeneAlignment(_Strict):
    # Tham số Nextclade khi gắn mẫu lên cây của một gen, theo rule cắt gen của workflow (Phase 54).
    nextclade_args: list[NextcladeArg]
    uncertain_branch_substitutions: int | None = Field(default=None, gt=0)


class _Genotype(_Strict):
    # Dataset genotype Nextclade đã chép vào `vendor/` (có `SHA256SUMS`), tính từ gốc repo; dataset của lineage K ở
    # thư mục con K (Phase 72).
    datasets: str
    # Cột ghi vào `meta` của mẫu nộp: tên cột → regex trên clade Nextclade, nhóm 1 là giá trị; không khớp thì ô trống.
    columns: dict[Name, str]

    @field_validator("columns")
    @classmethod
    def _patterns(cls, columns: dict[str, str]) -> dict[str, str]:
        if not columns:
            raise ValueError("must list at least one column")
        for name, pattern in columns.items():
            try:
                compiled = re.compile(pattern)
            except re.error as error:
                raise ValueError(f"{name}: {error}") from None
            if compiled.groups != 1:
                raise ValueError(f"{name}: the pattern needs exactly one group")
        return columns


class _Alignment(_Strict):
    nextclade_args: list[NextcladeArg]
    # Cành gắn từ mức này (số thay thế, cây genome) thì tip tạm là "vị trí không chắc" (Phase 55).
    uncertain_branch_substitutions: int | None = Field(default=None, gt=0)
    # QC của dataset Nextclade, dùng khi gắn tạm lên mọi cây của mầm bệnh (Phase 55).
    qc: dict[QcRuleName, _QcRule] | None = None
    # Mỗi gen khác genome của workflow; reference của gen nằm ở `<lineage>/<gen>/` (Phase 54).
    genes: dict[Name, _GeneAlignment] = {}
    # Genotype của mẫu nộp, như ingest của Nextstrain gán cho bản ghi GenBank (Phase 72).
    genotype: _Genotype | None = None


class _Lineage(_Strict):
    key: Name
    title: Title
    reference_fasta: str
    reference_genbank: str
    annotation: str
    max_divergence: float = Field(gt=0, lt=1)


class _Dataset(_Strict):
    slug: Slug
    title_vi: Title
    title_en: Title
    # Đường dẫn công khai của cây (Phase 60, specs/SPEC-duong-dan-mam-benh.md): `/<id>/` rồi một hay hai đoạn.
    url_path: UrlPath
    # Đường dẫn trước đây của cây: link cũ được chuyển sang `url_path`. Đường dẫn đã công bố là hợp đồng.
    old_url_paths: list[UrlPath] = []
    serotype: Name
    gene: Name
    min_length: int = Field(gt=0)
    max_samples: int = Field(gt=0)
    min_context_share: float = Field(ge=0, lt=1)
    interval_hours: int | None = Field(default=None, ge=1, le=8760)
    # Cách trình bày ngày (Phase 62b, specs/SPEC-canh-bao-khoa-hoc.md): trục ngang khi mở cây, như
    # `display_defaults.distance_measure` của Auspice, và lý do riêng khiến ngày trên cây này yếu.
    default_axis: Axis = "time"
    date_caveat: DateCaveat | None = None

    @field_validator("url_path")
    @classmethod
    def _url_path(cls, path: str) -> str:
        return _address(path)

    @field_validator("old_url_paths")
    @classmethod
    def _old_url_paths(cls, paths: list[str]) -> list[str]:
        # Một đường dẫn cũ khai hai lần, ở một cây hay hai cây, bị `check_addresses` từ chối.
        return [_address(path) for path in paths]


def _address(path: str) -> str:
    segments = path.split("/")[1:]
    if segments[0] in RESERVED_SEGMENTS:
        raise ValueError(f"{path}: /{segments[0]} is the address of another page")
    if "t" in segments[1:]:
        raise ValueError(f"{path}: the segment t is kept for /t/<sample>")
    return path


def segments_of(path: str) -> tuple[str, ...]:
    return tuple(path.split("/")[1:])


def _starts(path: str, prefix: str) -> bool:
    """`prefix` là phần đầu của `path` tính theo đoạn (`/a/b` của `/a/b/c`, không của `/a/bc`), kể cả khi bằng nhau."""
    whole, head = segments_of(path), segments_of(prefix)
    return whole[: len(head)] == head


class _Signals(_Strict):
    # Cột của bản publish cho "dòng" của tín hiệu giám sát (Phase 75): genotype hay clade.
    lineage_column: Annotated[str, StringConstraints(pattern=r"^[A-Za-z][A-Za-z0-9_]*$", max_length=60)]


class _Pathogen(_Strict):
    id: Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9-]*$", max_length=40)]
    name_vi: Title
    name_en: Title
    description_vi: Description
    description_en: Description
    source: _Source
    workflow: _Workflow
    selection: _Selection = _Selection()
    # Mẫu nộp (gióng và gắn tạm) chỉ có ở mầm bệnh khai báo `lineages` và `alignment` (dengue).
    alignment: _Alignment | None = None
    lineages: list[_Lineage] = []
    datasets: list[_Dataset] = Field(min_length=1)
    # Cây toàn cầu của Nextstrain, cho câu hỏi về nguồn gốc xa mà cây dồn mẫu vào Việt Nam không trả lời (Phase 62b).
    global_tree_url: HttpsUrl | None = None
    # Tín hiệu giám sát (Phase 75); không khai thì không có tín hiệu "dòng lần đầu ở tỉnh".
    signals: _Signals | None = None

    @model_validator(mode="after")
    def _references(self) -> "_Pathogen":
        serotypes, genes = set(self.workflow.serotypes), set(self.workflow.genes)
        for name in ("output_pattern", "frequencies_pattern"):
            if len(genes) > 1 and "{gene}" not in getattr(self.workflow, name):
                raise ValueError(f"workflow.{name}: must use {{gene}} when the workflow has several genes")
        if self.lineages and self.alignment is None:
            raise ValueError("alignment: required when lineages are listed")
        if self.alignment is not None:
            wanted = genes - {GENOME}
            if set(self.alignment.genes) != wanted:
                raise ValueError(
                    f"alignment.genes: must list exactly the workflow genes other than {GENOME}: "
                    f"{', '.join(sorted(wanted)) or 'none'}"
                )
        keys = [lineage.key for lineage in self.lineages]
        for key in keys:
            if key not in serotypes:
                raise ValueError(f"lineages: {key} is not one of workflow.serotypes")
            if keys.count(key) > 1:
                raise ValueError(f"lineages: {key} appears twice")
        slugs = [dataset.slug for dataset in self.datasets]
        targets = [(dataset.serotype, dataset.gene) for dataset in self.datasets]
        for dataset in self.datasets:
            if slugs.count(dataset.slug) > 1:
                raise ValueError(f"datasets.slug: {dataset.slug} appears twice")
            if dataset.serotype not in serotypes:
                raise ValueError(f"datasets.serotype: {dataset.serotype} of {dataset.slug} is not a workflow serotype")
            if dataset.gene not in genes:
                raise ValueError(f"datasets.gene: {dataset.gene} of {dataset.slug} is not a workflow gene")
            if targets.count((dataset.serotype, dataset.gene)) > 1:
                raise ValueError(f"datasets.serotype/gene: {dataset.slug} repeats another dataset's target")
        return self


@dataclass(frozen=True)
class Prefilter:
    home_country: str
    context_pool: int
    min_length: int
    include_strains: tuple[str, ...]


@dataclass(frozen=True)
class Genotype:
    """Dataset genotype Nextclade cho mẫu nộp (Phase 72): thư mục đã chép, và cách đọc các cột từ clade."""

    root: Path  # thư mục đã chép, có `SHA256SUMS`; dataset của lineage K ở `root / K`
    columns: tuple[tuple[str, str], ...]  # (tên cột, regex trên clade; nhóm 1 là giá trị)

    def dataset(self, lineage: str) -> Path:
        return self.root / lineage

    def values(self, clade: str) -> dict[str, str]:
        """Các cột của một clade Nextclade; clade trống hay không khớp thì ô trống, như `csvtk mutate` của ingest."""
        values = {}
        for name, pattern in self.columns:
            match = re.match(pattern, clade)
            values[name] = (match.group(1) or "") if match else ""
        return values


@dataclass(frozen=True)
class Source:
    metadata_url: str
    sequences_url: str
    required_columns: tuple[str, ...]
    known_columns: tuple[str, ...] = ()
    # Cột của nguồn theo trường của webapp (`SOURCE_FIELDS`).
    columns: dict[str, str] = field(default_factory=lambda: {name: name for name in SOURCE_FIELDS})
    sequence_id: str = "accession"
    interval_days: int = 1
    prefilter: Prefilter | None = None
    max_download_mb: int = 1024


@dataclass(frozen=True)
class NextcladeDataset:
    """Bộ dữ liệu Nextclade bản ghim mà bước `prepare` tải trước cho workflow (Phase 79)."""

    name: str
    tag: str
    output: str  # đường dẫn file zip, tính từ thư mục chạy Snakemake


@dataclass(frozen=True)
class Workflow:
    path: Path  # thư mục chạy Snakemake của workflow đã chép vào repo
    commit: str
    repository: str  # `chủ/tên` trên GitHub
    output_pattern: str  # đích cây của workflow, theo `{serotype}` (và `{gene}`)
    frequencies_pattern: str  # đích tần suất tip
    lineage_column: str | None
    serotypes: tuple[str, ...]
    genes: tuple[str, ...]
    kind: str = "dengue"
    root: Path | None = None  # thư mục đã chép, có `SHA256SUMS`
    include: str | None = None  # danh sách luôn giữ của workflow, tính từ `path`
    # Bộ dữ liệu Nextclade mà rule của workflow tự tải; webapp tải trước bản ghim (Phase 79).
    nextclade: tuple[NextcladeDataset, ...] = ()


@dataclass(frozen=True)
class DatasetSpec:
    """Một dataset mặc định: một đích của workflow, kèm quy tắc chọn mẫu."""

    slug: str
    title_vi: str
    title_en: str
    url_path: str  # đường dẫn công khai của cây
    old_url_paths: tuple[str, ...]  # đường dẫn trước đây, được chuyển sang `url_path`
    serotype: str
    gene: str
    min_length: int
    max_samples: int
    min_context_share: float
    interval_hours: int | None
    default_axis: str = "time"  # trục ngang khi mở cây
    date_caveat: str | None = None  # lý do riêng khiến ngày trên cây yếu


@dataclass(frozen=True)
class Pathogen:
    id: str
    name_vi: str
    name_en: str
    # Mô tả cho thẻ của trang danh sách (Phase 78, #14); không vào `config_sha256`.
    description_vi: str
    description_en: str
    directory: Path
    source: Source
    workflow: Workflow
    lineages: dict[str, Lineage]  # reference để gióng **mẫu nộp**, theo khoá
    datasets: tuple[DatasetSpec, ...]
    # Accession không bao giờ được chọn vào cây: danh sách của workflow cộng danh sách của hệ thống này.
    excluded_accessions: frozenset[str]
    # Độ phủ gen tối thiểu (`<gen>_coverage`) của một mẫu nộp chỉ có một gen (`kinds.py`). Cây không đọc nó (Phase 70).
    min_gene_coverage: float | None
    # Của cấu hình đã parse, trừ trường chỉ để hiển thị hay chỉ cho mẫu nộp (`_TREE_IRRELEVANT`): đổi một trường
    # mà cây đọc là đổi đầu vào của mọi cây.
    config_sha256: str
    # Tên mẫu không bao giờ được chọn (danh sách của workflow khoá theo tên, `exclude_names`).
    excluded_names: frozenset[str] = frozenset()
    require_full_date: bool = False
    always_include: tuple[str, ...] = ()
    global_tree_url: str | None = None  # cây toàn cầu của Nextstrain
    context_candidates: int | None = None  # workflow chọn bối cảnh trong tới chừng này ứng viên (ncov)
    # Accession luôn vào cây, ngoài trần (danh sách luôn giữ của workflow, `workflow.include`).
    included_accessions: frozenset[str] = frozenset()
    # Dataset genotype cho mẫu nộp (Phase 72); rỗng: mẫu nộp không được gán genotype.
    genotype: Genotype | None = None
    # Cột "dòng" của tín hiệu giám sát (Phase 75); rỗng: không có tín hiệu "dòng lần đầu ở tỉnh".
    lineage_column: str | None = None

    def lineage_of(self, spec: DatasetSpec) -> str | None:
        """Cột `lineage` của dataset: serotype của cây genome một lineage, `None` với cây khác (gen E, "all")."""
        return spec.serotype if spec.gene == GENOME and spec.serotype in self.lineages else None


def _inside(base: Path, relative: str, field: str) -> Path:
    """`base / relative`, chỉ khi đường dẫn tương đối nằm hẳn trong `base`."""
    if Path(relative).is_absolute() or re.match(r"^[A-Za-z]:", relative):
        raise PathogenConfigError(f"{field}: {relative!r} must be a relative path")
    resolved = (base / relative).resolve()
    if not resolved.is_relative_to(base.resolve()):
        raise PathogenConfigError(f"{field}: {relative!r} points outside {base}")
    return base / relative


def _file(base: Path, relative: str, field: str) -> Path:
    path = _inside(base, relative, field)
    if not path.is_file():
        raise PathogenConfigError(f"{field}: {relative!r} is not a file")
    return path


def _accessions(path: Path) -> set[str]:
    """Accession trong một danh sách loại hay luôn giữ: mỗi dòng "<accession> [# chú thích]"; dòng trống và chú thích
    bị bỏ."""
    accessions = set()
    for line in path.read_text(encoding="utf-8").splitlines():
        accession = line.split("#", 1)[0].strip()
        if accession:
            accessions.add(accession)
    return accessions


# Trường của `pathogen.toml` không đổi cây nào: tên và tiêu đề để hiển thị, tham số gióng và ngưỡng của mẫu nộp
# (Phase 52; độ phủ gen từ Phase 70). Đường dẫn theo khoá; `[]` là mọi phần tử của một danh sách.
_TREE_IRRELEVANT = (
    ("name_vi",),
    ("name_en",),
    ("description_vi",),  # mô tả cho thẻ của trang danh sách (Phase 78)
    ("description_en",),
    ("datasets", "[]", "title_vi"),
    ("datasets", "[]", "title_en"),
    ("datasets", "[]", "url_path"),
    ("datasets", "[]", "old_url_paths"),
    ("datasets", "[]", "default_axis"),
    ("datasets", "[]", "date_caveat"),
    ("global_tree_url",),
    ("signals",),  # tín hiệu giám sát đọc bản publish, không đổi cây (Phase 75)
    # Ứng viên bối cảnh của workflow tự chọn (Phase 63): ảnh hưởng của nó lên cây đã nằm trong `inputs_hash` (mẫu được
    # chọn), và trường mới không được làm đổi hash của mầm bệnh không khai nó.
    ("selection", "context_candidates"),
    ("selection", "min_gene_coverage"),
    ("lineages", "[]", "title"),
    ("lineages", "[]", "max_divergence"),
    ("alignment",),
)


# Trường mà mầm bệnh chưa khai thì không được làm đổi hash của mầm bệnh đó: bỏ khỏi hash khi rỗng (Phase 79).
# Khi có giá trị thì nó **vào** hash, vì nó đổi cây — đó là điểm khác với `_TREE_IRRELEVANT`.
_IRRELEVANT_WHEN_EMPTY = (("workflow", "nextclade"),)


def _value_at(value: Any, path: tuple[str, ...]) -> Any:
    for key in path:
        if not isinstance(value, dict) or key not in value:
            return None
        value = value[key]
    return value


def _without(value: Any, path: tuple[str, ...]) -> Any:
    if not path:
        return value
    head, rest = path[0], path[1:]
    if head == "[]":
        return [_without(item, rest) for item in value] if isinstance(value, list) else value
    if not isinstance(value, dict) or head not in value:
        return value
    if not rest:
        return {key: item for key, item in value.items() if key != head}
    return value | {head: _without(value[head], rest)}


def config_hash(raw: _Pathogen) -> str:
    """Hash của cấu hình mà cây đọc: JSON có sắp khoá của cấu hình đã parse, bỏ `_TREE_IRRELEVANT`. Chú thích, khoảng
    trắng và thứ tự khoá của file TOML không làm đổi nó."""
    tree = raw.model_dump(mode="json")
    for path in _TREE_IRRELEVANT:
        tree = _without(tree, path)
    for path in _IRRELEVANT_WHEN_EMPTY:
        if not _value_at(tree, path):
            tree = _without(tree, path)
    return hashlib.sha256(json.dumps(tree, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def _build(raw: _Pathogen, directory: Path, repo_root: Path) -> Pathogen:
    if raw.id != directory.name:
        raise PathogenConfigError(f"id: {raw.id!r} must be the name of its folder, {directory.name!r}")
    for dataset in raw.datasets:
        if segments_of(dataset.url_path)[0] != raw.id:
            raise PathogenConfigError(
                f"datasets.url_path: {dataset.url_path} of {dataset.slug} must start with /{raw.id}/"
            )
    workflow_dir = _inside(repo_root, raw.workflow.path, "workflow.path")
    under_vendor = workflow_dir.resolve().is_relative_to((repo_root / "vendor").resolve())
    if not under_vendor or not (workflow_dir / "Snakefile").is_file():
        raise PathogenConfigError(f"workflow.path: {raw.workflow.path!r} must be a workflow folder under vendor/")
    root = workflow_dir.parent if raw.workflow.root is None else _inside(repo_root, raw.workflow.root, "workflow.root")
    vendor = (repo_root / "vendor").resolve()
    if root.resolve() == vendor or not root.resolve().is_relative_to(vendor) or not workflow_dir.is_relative_to(root):
        raise PathogenConfigError(
            f"workflow.root: {raw.workflow.root!r} must be the vendored folder holding workflow.path"
        )
    for item in raw.workflow.nextclade:
        # File chưa có lúc nạp cấu hình (bước `prepare` mới tải), nên chỉ kiểm đường dẫn nằm trong thư mục chạy.
        _inside(workflow_dir, item.output, "workflow.nextclade.output")
    arguments = tuple(raw.alignment.nextclade_args) if raw.alignment else ()
    gene_alignments = raw.alignment.genes if raw.alignment else {}
    qc_json = (
        json.dumps({name: rule.model_dump() for name, rule in raw.alignment.qc.items()}, sort_keys=True)
        if raw.alignment and raw.alignment.qc is not None
        else None
    )
    genome_threshold = raw.alignment.uncertain_branch_substitutions if raw.alignment else None
    genotype = _genotype(raw, repo_root, vendor)

    def gene_references(key: str) -> dict[str, GeneReference]:
        # Quy ước: reference của gen G cho lineage K ở `K/G/` (sinh bằng `scripts/gene_reference.py`).
        return {
            gene: GeneReference(
                gene=gene,
                reference_fasta=_file(directory, f"{key}/{gene}/reference.fasta", f"lineages.{key}.{gene}"),
                reference_genbank=_file(directory, f"{key}/{gene}/reference.gb", f"lineages.{key}.{gene}"),
                annotation=_file(directory, f"{key}/{gene}/annotation.gff3", f"lineages.{key}.{gene}"),
                nextclade_alignment_args=tuple(item.nextclade_args),
                qc_json=qc_json,
                uncertain_branch_substitutions=item.uncertain_branch_substitutions,
            )
            for gene, item in gene_alignments.items()
        }

    lineages = {
        item.key: Lineage(
            pathogen=raw.id,
            key=item.key,
            title=item.title,
            reference_fasta=_file(directory, item.reference_fasta, f"lineages.{item.key}.reference_fasta"),
            reference_genbank=_file(directory, item.reference_genbank, f"lineages.{item.key}.reference_genbank"),
            annotation=_file(directory, item.annotation, f"lineages.{item.key}.annotation"),
            max_divergence=item.max_divergence,
            nextclade_alignment_args=arguments,
            genes=gene_references(item.key),
            qc_json=qc_json,
            uncertain_branch_substitutions=genome_threshold,
        )
        for item in raw.lineages
    }
    workflow_excluded = _accessions(_file(workflow_dir, raw.workflow.exclude, "workflow.exclude"))
    included = (
        _accessions(_file(workflow_dir, raw.workflow.include, "workflow.include"))
        if raw.workflow.include is not None
        else set()
    )
    # Danh sách của workflow khoá theo đúng thứ workflow so (`augur filter --exclude` so với tên mẫu của nó): theo tên
    # thì chỉ so với tên, không với accession (exclude.txt của ncov có accession của chính gốc cây, `MN908947`).
    excluded = set() if raw.workflow.exclude_names else set(workflow_excluded)
    if raw.selection.extra_exclude is not None:
        excluded |= _accessions(_file(directory, raw.selection.extra_exclude, "selection.extra_exclude"))
    prefilter = raw.source.prefilter
    return Pathogen(
        id=raw.id,
        name_vi=raw.name_vi,
        name_en=raw.name_en,
        description_vi=raw.description_vi,
        description_en=raw.description_en,
        directory=directory,
        source=Source(
            raw.source.metadata_url,
            raw.source.sequences_url,
            tuple(raw.source.required_columns),
            tuple(raw.source.known_columns),
            columns=raw.source.columns.model_dump(),
            sequence_id=raw.source.sequence_id,
            interval_days=raw.source.interval_days,
            max_download_mb=raw.source.max_download_mb,
            prefilter=Prefilter(
                prefilter.home_country, prefilter.context_pool, prefilter.min_length, tuple(prefilter.include_strains)
            )
            if prefilter
            else None,
        ),
        workflow=Workflow(
            path=workflow_dir,
            commit=raw.workflow.commit,
            repository=raw.workflow.repository or f"nextstrain/{raw.workflow.kind}",
            output_pattern=raw.workflow.output_pattern,
            frequencies_pattern=raw.workflow.frequencies_pattern,
            lineage_column=raw.workflow.lineage_column,
            serotypes=tuple(raw.workflow.serotypes),
            genes=tuple(raw.workflow.genes),
            kind=raw.workflow.kind,
            root=root,
            include=raw.workflow.include,
            nextclade=tuple(NextcladeDataset(item.name, item.tag, item.output) for item in raw.workflow.nextclade),
        ),
        lineages=lineages,
        datasets=tuple(
            DatasetSpec(**(dataset.model_dump() | {"old_url_paths": tuple(dataset.old_url_paths)}))
            for dataset in raw.datasets
        ),
        excluded_accessions=frozenset(excluded),
        min_gene_coverage=raw.selection.min_gene_coverage,
        config_sha256=config_hash(raw),
        excluded_names=frozenset(workflow_excluded) if raw.workflow.exclude_names else frozenset(),
        require_full_date=raw.selection.require_full_date,
        always_include=tuple(raw.selection.always_include),
        context_candidates=raw.selection.context_candidates,
        global_tree_url=raw.global_tree_url,
        included_accessions=frozenset(included),
        genotype=genotype,
        lineage_column=raw.signals.lineage_column if raw.signals else None,
    )


def _genotype(raw: _Pathogen, repo_root: Path, vendor: Path) -> Genotype | None:
    """Dataset genotype đã khai: thư mục dưới `vendor/` có `SHA256SUMS`, và một dataset cho mỗi lineage."""
    item = raw.alignment.genotype if raw.alignment else None
    if item is None:
        return None
    field = "alignment.genotype.datasets"
    root = _inside(repo_root, item.datasets, field)
    if root.resolve() == vendor or not root.resolve().is_relative_to(vendor) or not (root / "SHA256SUMS").is_file():
        raise PathogenConfigError(
            f"{field}: {item.datasets!r} must be a vendored folder (with SHA256SUMS) under vendor/"
        )
    for lineage in raw.lineages:
        _file(root, f"{lineage.key}/pathogen.json", field)
    return Genotype(root=root, columns=tuple(item.columns.items()))


def _describe(error: ValidationError) -> str:
    return "; ".join(
        f"{'.'.join(str(part) for part in item['loc']) or 'file'}: {item['msg']}" for item in error.errors()
    )


def load_pathogen(path: Path, *, repo_root: Path = REPO_ROOT) -> Pathogen:
    """Đọc và kiểm một file cấu hình; `PathogenConfigError` nêu file và trường khi có gì sai."""
    try:
        config = path.read_bytes()
        raw = _Pathogen.model_validate(tomllib.loads(config.decode("utf-8")))
        pathogen = _build(raw, path.parent, repo_root)
    except (tomllib.TOMLDecodeError, UnicodeDecodeError) as error:
        raise PathogenConfigError(f"{path}: not valid TOML: {error}") from None
    except ValidationError as error:
        raise PathogenConfigError(f"{path}: {_describe(error)}") from None
    except PathogenConfigError as error:
        raise PathogenConfigError(f"{path}: {error}") from None
    check_addresses([(path, dataset) for dataset in pathogen.datasets])
    return pathogen


def check_addresses(datasets: list[tuple[Path, DatasetSpec]]) -> None:
    """Đường dẫn của các cây không chồng nhau (specs/SPEC-duong-dan-mam-benh.md, năm luật): mỗi đường dẫn, mới hay
    cũ, mở đúng một cây. `PathogenConfigError` nêu file và trường của cây vi phạm."""
    for file, dataset in datasets:
        for _, other in datasets:
            if other.slug == dataset.slug:
                continue
            if _starts(other.url_path, dataset.url_path):
                raise PathogenConfigError(
                    f"{file}: datasets.url_path: {dataset.url_path} of {dataset.slug} is, or starts, "
                    f"{other.url_path} of {other.slug}"
                )
    owners: dict[str, str] = {}
    for file, dataset in datasets:
        for old in dataset.old_url_paths:
            if old in owners:
                raise PathogenConfigError(
                    f"{file}: datasets.old_url_paths: {old} of {dataset.slug} is also an old address of {owners[old]}"
                )
            owners[old] = dataset.slug
            for _, other in datasets:
                if _starts(other.url_path, old):
                    raise PathogenConfigError(
                        f"{file}: datasets.old_url_paths: {old} of {dataset.slug} would open {other.url_path} "
                        f"of {other.slug}"
                    )


def load_all(directory: Path = PATHOGENS_DIR, *, repo_root: Path = REPO_ROOT) -> dict[str, Pathogen]:
    """Mọi mầm bệnh có file cấu hình trong `directory`, theo `id`."""
    files = sorted(directory.glob(f"*/{CONFIG_NAME}"))
    pathogens = [load_pathogen(path, repo_root=repo_root) for path in files]
    loaded = zip(files, pathogens, strict=True)
    check_addresses([(file, dataset) for file, pathogen in loaded for dataset in pathogen.datasets])
    return {pathogen.id: pathogen for pathogen in pathogens}


PATHOGENS: dict[str, Pathogen] = load_all()


def get_pathogen(pathogen: str) -> Pathogen:
    """Cấu hình của một mầm bệnh; `KeyError` nếu không có."""
    return PATHOGENS[pathogen]


def get_lineage(pathogen: str, key: str) -> Lineage:
    """Reference để gióng mẫu nộp; `KeyError` nếu mầm bệnh hay khoá không có trong cấu hình."""
    return PATHOGENS[pathogen].lineages[key]
