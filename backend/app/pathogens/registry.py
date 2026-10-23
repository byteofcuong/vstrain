"""Đọc và kiểm cấu hình mầm bệnh: `app/pathogens/<id>/pathogen.toml`.

Mọi file được đọc một lần lúc import. Một file hỏng làm tiến trình dừng ngay khi khởi động, với lỗi nêu file và
trường, thay vì hỏng ở request hay job đầu tiên cần tới nó. Cấu hình là mã đã qua review: không giá trị nào lấy từ
request.
"""

import hashlib
import re
import tomllib
from dataclasses import dataclass
from pathlib import Path
from string import Formatter
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, field_validator, model_validator

from app.pathogens.lineage import Lineage

PATHOGENS_DIR = Path(__file__).parent
# Gốc repo: `backend/app/pathogens` → gốc. Trong container là `/srv` (`/srv/backend`, `/srv/vendor`).
REPO_ROOT = PATHOGENS_DIR.parents[2]
CONFIG_NAME = "pathogen.toml"
GENOME = "genome"

_OUTPUT_FIELDS = {"serotype", "gene"}


class PathogenConfigError(ValueError):
    """Cấu hình mầm bệnh không đọc được hoặc không hợp lệ."""


Name = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_]+$", max_length=40)]
Title = Annotated[str, StringConstraints(min_length=1, max_length=200)]
HttpsUrl = Annotated[str, StringConstraints(pattern=r"^https://[^\s]+$")]
Slug = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9-]*$", max_length=60)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class _Source(_Strict):
    metadata_url: HttpsUrl
    sequences_url: HttpsUrl
    required_columns: list[Name] = Field(min_length=1)
    known_columns: list[Name] = []  # cột của nguồn mà hệ thống biết nhưng không bắt buộc; cột khác là lạ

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
        return self


class _Workflow(_Strict):
    path: str
    commit: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{40}$")]
    output_pattern: str
    frequencies_pattern: str
    exclude: str
    lineage_column: Name
    serotypes: list[Name] = Field(min_length=1)
    genes: list[Name] = Field(min_length=1)

    @field_validator("output_pattern", "frequencies_pattern")
    @classmethod
    def _fields(cls, pattern: str) -> str:
        used = {name for _, name, _, _ in Formatter().parse(pattern) if name is not None}
        if used != _OUTPUT_FIELDS:
            raise ValueError("must use exactly {serotype} and {gene}")
        return pattern


class _Selection(_Strict):
    extra_exclude: str
    min_gene_coverage: float = Field(gt=0, le=1)


class _Alignment(_Strict):
    nextclade_args: list[Annotated[str, StringConstraints(pattern=r"^--[a-z0-9-]+=[^\s]+$")]]


class _Lineage(_Strict):
    key: Name
    title: Title
    reference_fasta: str
    reference_genbank: str
    annotation: str
    min_valid_nt: int = Field(gt=0)
    max_divergence: float = Field(gt=0, lt=1)


class _Dataset(_Strict):
    slug: Slug
    title_vi: Title
    title_en: Title
    serotype: Name
    gene: Name
    min_length: int = Field(gt=0)
    max_samples: int = Field(gt=0)
    min_context_share: float = Field(ge=0, lt=1)
    interval_hours: int | None = Field(default=None, ge=1, le=8760)


class _Pathogen(_Strict):
    id: Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9-]*$", max_length=40)]
    name_vi: Title
    name_en: Title
    source: _Source
    workflow: _Workflow
    selection: _Selection
    alignment: _Alignment
    lineages: list[_Lineage] = Field(min_length=1)
    datasets: list[_Dataset] = Field(min_length=1)

    @model_validator(mode="after")
    def _references(self) -> "_Pathogen":
        serotypes, genes = set(self.workflow.serotypes), set(self.workflow.genes)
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
class Source:
    metadata_url: str
    sequences_url: str
    required_columns: tuple[str, ...]
    known_columns: tuple[str, ...] = ()


@dataclass(frozen=True)
class Workflow:
    path: Path  # thư mục `phylogenetic/` của workflow đã chép vào repo
    commit: str
    output_pattern: str  # đích cây của workflow, theo `{serotype}` và `{gene}`
    frequencies_pattern: str  # đích tần suất tip
    lineage_column: str
    serotypes: tuple[str, ...]
    genes: tuple[str, ...]


@dataclass(frozen=True)
class DatasetSpec:
    """Một dataset mặc định: một đích của workflow, kèm quy tắc chọn mẫu."""

    slug: str
    title_vi: str
    title_en: str
    serotype: str
    gene: str
    min_length: int
    max_samples: int
    min_context_share: float
    interval_hours: int | None


@dataclass(frozen=True)
class Pathogen:
    id: str
    name_vi: str
    name_en: str
    directory: Path
    source: Source
    workflow: Workflow
    lineages: dict[str, Lineage]  # reference để gióng **mẫu nộp**, theo khoá
    datasets: tuple[DatasetSpec, ...]
    # Accession không bao giờ được chọn vào cây: danh sách của workflow cộng danh sách của hệ thống này.
    excluded_accessions: frozenset[str]
    min_gene_coverage: float  # độ phủ gen tối thiểu (`<gen>_coverage`) cho cây một gen
    config_sha256: str  # của file `pathogen.toml`: đổi cấu hình là đổi đầu vào của mọi cây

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
    """Accession trong một danh sách loại: mỗi dòng "<accession> [# chú thích]"; dòng trống và chú thích bị bỏ."""
    accessions = set()
    for line in path.read_text(encoding="utf-8").splitlines():
        accession = line.split("#", 1)[0].strip()
        if accession:
            accessions.add(accession)
    return accessions


def _build(raw: _Pathogen, directory: Path, repo_root: Path, config: bytes) -> Pathogen:
    if raw.id != directory.name:
        raise PathogenConfigError(f"id: {raw.id!r} must be the name of its folder, {directory.name!r}")
    workflow_dir = _inside(repo_root, raw.workflow.path, "workflow.path")
    under_vendor = workflow_dir.resolve().is_relative_to((repo_root / "vendor").resolve())
    if not under_vendor or not (workflow_dir / "Snakefile").is_file():
        raise PathogenConfigError(f"workflow.path: {raw.workflow.path!r} must be a workflow folder under vendor/")
    arguments = tuple(raw.alignment.nextclade_args)
    lineages = {
        item.key: Lineage(
            pathogen=raw.id,
            key=item.key,
            title=item.title,
            reference_fasta=_file(directory, item.reference_fasta, f"lineages.{item.key}.reference_fasta"),
            reference_genbank=_file(directory, item.reference_genbank, f"lineages.{item.key}.reference_genbank"),
            annotation=_file(directory, item.annotation, f"lineages.{item.key}.annotation"),
            min_valid_nt=item.min_valid_nt,
            max_divergence=item.max_divergence,
            nextclade_alignment_args=arguments,
        )
        for item in raw.lineages
    }
    excluded = _accessions(_file(workflow_dir, raw.workflow.exclude, "workflow.exclude"))
    excluded |= _accessions(_file(directory, raw.selection.extra_exclude, "selection.extra_exclude"))
    return Pathogen(
        id=raw.id,
        name_vi=raw.name_vi,
        name_en=raw.name_en,
        directory=directory,
        source=Source(
            raw.source.metadata_url,
            raw.source.sequences_url,
            tuple(raw.source.required_columns),
            tuple(raw.source.known_columns),
        ),
        workflow=Workflow(
            path=workflow_dir,
            commit=raw.workflow.commit,
            output_pattern=raw.workflow.output_pattern,
            frequencies_pattern=raw.workflow.frequencies_pattern,
            lineage_column=raw.workflow.lineage_column,
            serotypes=tuple(raw.workflow.serotypes),
            genes=tuple(raw.workflow.genes),
        ),
        lineages=lineages,
        datasets=tuple(DatasetSpec(**dataset.model_dump()) for dataset in raw.datasets),
        excluded_accessions=frozenset(excluded),
        min_gene_coverage=raw.selection.min_gene_coverage,
        config_sha256=hashlib.sha256(config).hexdigest(),
    )


def _describe(error: ValidationError) -> str:
    return "; ".join(
        f"{'.'.join(str(part) for part in item['loc']) or 'file'}: {item['msg']}" for item in error.errors()
    )


def load_pathogen(path: Path, *, repo_root: Path = REPO_ROOT) -> Pathogen:
    """Đọc và kiểm một file cấu hình; `PathogenConfigError` nêu file và trường khi có gì sai."""
    try:
        config = path.read_bytes()
        raw = _Pathogen.model_validate(tomllib.loads(config.decode("utf-8")))
        return _build(raw, path.parent, repo_root, config)
    except (tomllib.TOMLDecodeError, UnicodeDecodeError) as error:
        raise PathogenConfigError(f"{path}: not valid TOML: {error}") from None
    except ValidationError as error:
        raise PathogenConfigError(f"{path}: {_describe(error)}") from None
    except PathogenConfigError as error:
        raise PathogenConfigError(f"{path}: {error}") from None


def load_all(directory: Path = PATHOGENS_DIR, *, repo_root: Path = REPO_ROOT) -> dict[str, Pathogen]:
    """Mọi mầm bệnh có file cấu hình trong `directory`, theo `id`."""
    pathogens = [load_pathogen(path, repo_root=repo_root) for path in sorted(directory.glob(f"*/{CONFIG_NAME}"))]
    return {pathogen.id: pathogen for pathogen in pathogens}


PATHOGENS: dict[str, Pathogen] = load_all()


def get_pathogen(pathogen: str) -> Pathogen:
    """Cấu hình của một mầm bệnh; `KeyError` nếu không có."""
    return PATHOGENS[pathogen]


def get_lineage(pathogen: str, key: str) -> Lineage:
    """Reference để gióng mẫu nộp; `KeyError` nếu mầm bệnh hay khoá không có trong cấu hình."""
    return PATHOGENS[pathogen].lineages[key]
