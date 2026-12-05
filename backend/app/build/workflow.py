"""Chạy workflow dựng cây của Nextstrain đã chép vào repo, nguyên vẹn (ADR-011).

Webapp chỉ quyết mẫu nào vào cây (`selection.py`) và tên mẫu (mã nội bộ, `inputs.py`). Phần còn lại là của
workflow: lọc, gióng, dựng cây, `refine`, `traits`, clade, tần suất, với tham số của nó. Những gì webapp đổi nằm
trong một config overlay, Snakemake gộp nó lên config của workflow (dict gộp sâu, list bị thay cả).
"""

import json
import shutil
from pathlib import Path
from typing import Any

from app.build.metadata import METADATA_COLUMNS, metadata_row, source_columns, source_row
from app.config import settings
from app.models import DatasetDef
from app.pathogens import Pathogen, get_pathogen
from app.pathogens.vendor import verify_vendored

# Overlay viết bằng JSON, là cú pháp flow hợp lệ của YAML (không cần thư viện YAML), mở đầu bằng một dòng chú thích.
# Snakemake thử đọc config như JSON trước và ra OrderedDict, mà workflow ghi lại config bằng `yaml.dump`
# (`shared/vendored/snakemake/config.smk`), thứ không ghi được OrderedDict. Dòng chú thích làm JSON hỏng, nên
# Snakemake đọc file như YAML và ra dict thường.
OVERLAY = "overlay.yaml"
_OVERLAY_HEADER = "# Config overlay của webapp, gộp lên config của workflow (app/build/workflow.py)\n"
WORKFLOW_TIMEOUT = 8 * 3600
# Webapp đã chọn mẫu và đã cắt theo trần của dataset: trần của workflow phải lớn hơn mọi trần của webapp.
SUBSAMPLE_MAX_SEQUENCES = "100000"


class VendoredWorkflowChanged(RuntimeError):
    """Bản chép của workflow khác danh sách hash của nó: không chạy mã chưa qua review."""


# Tên file đầu vào của sởi và ncov (dengue đặt theo serotype, xem `input_names`).
METADATA = "metadata.tsv"
SEQUENCES = "sequences.fasta"


class UnknownWorkflow(ValueError):
    """Mầm bệnh khai một kiểu workflow mà webapp chưa có adapter."""


class WorkflowAdapter:
    """Những gì webapp phải biết về một kiểu workflow của Nextstrain (`workflow.kind` của `pathogen.toml`).

    Thêm một mầm bệnh có workflow mới là thêm một adapter vào `ADAPTERS`; không có nhánh theo kiểu workflow ở chỗ khác.
    """

    # `div` của cây tính theo từng vị trí (mặc định của `augur refine`), không phải số đột biến. Chỉ báo tin cậy của tip
    # tạm (`app/submissions/confidence.py`) dựa vào điều này (Phase 70, F7).
    divergence_per_site = True

    def input_names(self, dataset: DatasetDef) -> tuple[str, str]:
        """Tên file metadata và file chuỗi mà overlay trỏ tới, trong thư mục `data/` của workflow."""
        return METADATA, SEQUENCES

    def overlay(self, dataset: DatasetDef, root: str | None, home: int | None = None) -> dict[str, Any]:
        """Config đặt lên config của workflow; `home` là số mẫu trong nước đã chọn, `None` khi chưa chọn mẫu."""
        raise NotImplementedError

    def table(self, pathogen: Pathogen) -> tuple[tuple[str, ...], Any]:
        """Cột và hàm viết dòng của file metadata; mặc định là các cột của nguồn dữ liệu (`source_row`)."""
        return source_columns(pathogen), lambda row: source_row(row, pathogen)

    def upstream_include(self, dataset: DatasetDef) -> tuple[str, str] | None:
        """Danh sách mẫu luôn giữ của upstream, mà overlay thay bằng `data/include.txt`: đường dẫn tính từ thư mục chạy
        Snakemake, và trường của mẫu mà danh sách khoá theo (`accession` hay `name`); `None` khi không có."""
        return None

    def drop_stages(self, dataset: DatasetDef) -> tuple[tuple[str, str], ...]:
        """File FASTA trung gian mà workflow để lại, theo thứ tự chạy, kèm lý do khi một mẫu đầu vào không có trong
        file đó (`OutcomeReason`). File cuối là bản gióng mà cây được dựng từ: mẫu có trong đó mà không có trong cây
        là bị lọc theo đồng hồ. Rỗng thì không dò được, lý do là `unknown`."""
        return ()


class _Dengue(WorkflowAdapter):
    """`nextstrain/dengue`: một cặp file đầu vào theo serotype, cột metadata của webapp (`METADATA_COLUMNS`)."""

    def input_names(self, dataset: DatasetDef) -> tuple[str, str]:
        return f"metadata_{dataset.serotype}.tsv", f"sequences_{dataset.serotype}.fasta"

    def overlay(self, dataset: DatasetDef, root: str | None, home: int | None = None) -> dict[str, Any]:
        return {
            # Chỉ đích của dataset: `rule all` và ràng buộc wildcard của workflow đọc hai danh sách này.
            "serotypes": [dataset.serotype],
            "genes": [dataset.gene],
            "inputs": [
                {
                    "name": "webapp",
                    "metadata": "data/metadata_{serotype}.tsv",
                    "sequences": "data/sequences_{serotype}.fasta",
                }
            ],
            "strain_id_field": "vs_id",
            "display_strain_field": "strain",
            "filter": {
                # Danh sách của workflow khoá theo accession, còn tên mẫu là mã nội bộ: mẫu đã được loại lúc chọn.
                "exclude": "data/exclude.txt",
                "include": "data/include.txt",
                "subsample_max_sequences": SUBSAMPLE_MAX_SEQUENCES,
            },
        }

    def table(self, pathogen: Pathogen) -> tuple[tuple[str, ...], Any]:
        return METADATA_COLUMNS, lambda row: metadata_row(row, pathogen.workflow.lineage_column)

    def upstream_include(self, dataset: DatasetDef) -> tuple[str, str] | None:
        # `filter.include` của `defaults/config_dengue.yaml`, khoá theo accession.
        return f"defaults/{dataset.serotype}/include.txt", "accession"

    def drop_stages(self, dataset: DatasetDef) -> tuple[tuple[str, str], ...]:
        # `rules/prepare_sequences_E.smk` (cắt gen), `rules/prepare_sequences.smk` (lọc, gióng).
        folder = f"results/{dataset.serotype}/{dataset.gene}"
        cut = ((f"{folder}/sequences.fasta", "gene_cut"),) if dataset.gene != "genome" else ()
        return (*cut, (f"{folder}/filtered.fasta", "filtered"), (f"{folder}/aligned.fasta", "unknown"))


class _Measles(WorkflowAdapter):
    """`nextstrain/measles`: một đích `gene/serotype` (ví dụ `N450/global`)."""

    def overlay(self, dataset: DatasetDef, root: str | None, home: int | None = None) -> dict[str, Any]:
        target = f"{dataset.gene}/{dataset.serotype}"
        return {
            "builds": [target],
            "inputs": _local_inputs(),
            "strain_id_field": "strain",
            # Workflow ưu tiên `custom_subsample` hơn `subsample` (`rules/config.smk`): webapp đã chọn mẫu. `include`
            # giữ các chủng mà upstream luôn giữ (`upstream_include`), bất kể ngưỡng độ dài (Phase 70, #6). Augur tìm
            # đường dẫn tương đối ở thư mục chạy trước.
            "custom_subsample": {
                target: {"samples": {"all": {"min_length": dataset.min_length, "include": "data/include.txt"}}}
            },
        }

    def upstream_include(self, dataset: DatasetDef) -> tuple[str, str] | None:
        # `subsample.<đích>.*.include` của `defaults/config.yaml`, khoá theo mã Pathoplexus (`workflow.include`).
        include = get_pathogen(dataset.pathogen).workflow.include
        return (include, "accession") if include is not None else None


# Resolution duy nhất webapp dùng của workflow rsv, và ngưỡng QC của chính upstream (Phase 78).
RSV_RESOLUTION = "all-time"
RSV_BAD_QC = "qc.overallStatus=bad"
# Scheme chọn mẫu của webapp cho ncov (Phase 63, specs/SPEC-covid-proximity.md).
NCOV_SCHEME = "vstrain_proximity"
# `augur filter --subsample-seed`: cùng đầu vào cho cùng tập bối cảnh. `sampling_scheme` là chỗ duy nhất của scheme
# ncov nhận một tham số tự do của `augur filter` (`_get_specific_subsampling_setting` của `main_workflow.smk`).
NCOV_SEED = "--subsample-seed 0"


def _context_budget(dataset: DatasetDef, home: int | None) -> int:
    """Phần bối cảnh của cây: phần dư của trần sau phần trong nước (Phase 79, #25).

    `min_context_share` là **sàn** của phần bối cảnh, không phải trần: khi nước nhà có ít mẫu đủ điều kiện, chỗ còn
    lại của trần về bối cảnh thay vì bỏ không. Bước chọn mẫu luôn cắt phần trong nước ở
    `max_samples × (1 - min_context_share)`, nên kết quả không bao giờ xuống dưới sàn. `home=None` (chưa chọn mẫu)
    giữ cách tính theo sàn.
    """
    floor = int(dataset.max_samples * dataset.min_context_share)
    return floor if home is None else max(floor, dataset.max_samples - home)


class _Ncov(WorkflowAdapter):
    """`nextstrain/ncov`: một build theo tên dataset, gốc cây đặt theo mã nội bộ của mẫu gốc.

    Chọn mẫu như build theo nước của ncov: tập focal là mọi mẫu trong nước mà webapp đưa vào (webapp đã cắt theo phần
    trong nước của trần), bối cảnh là mẫu nước khác chọn theo mức giống về di truyền với tập focal
    (`priorities: proximity`), tới phần bối cảnh của trần.
    """

    # `refine.divergence_unit: mutations` của `defaults/parameters.yaml`: `div` là số đột biến.
    divergence_per_site = False

    def overlay(self, dataset: DatasetDef, root: str | None, home: int | None = None) -> dict[str, Any]:
        country = dataset.home_country
        context = {
            "query": f"--query \"country != '{country}'\"",
            "group_by": "year month",
            "max_sequences": _context_budget(dataset, home),
            "priorities": {"type": "proximity", "focus": "focal"},
            "sampling_scheme": NCOV_SEED,
        }
        config: dict[str, Any] = {
            "inputs": _local_inputs(),
            "builds": {dataset.serotype: {"subsampling_scheme": NCOV_SCHEME}},
            "subsampling": {
                NCOV_SCHEME: {
                    "focal": {"query": f"--query \"country == '{country}'\"", "sampling_scheme": NCOV_SEED},
                    "context": context,
                }
            },
            "files": {"exclude": "data/exclude.txt", "include": "data/include.txt"},
        }
        if root is not None:
            config["refine"] = {"root": root}
        return config

    def upstream_include(self, dataset: DatasetDef) -> tuple[str, str] | None:
        # `files.include` của `defaults/parameters.yaml`, khoá theo tên mẫu.
        return "defaults/include.txt", "name"


class _Rsv(WorkflowAdapter):
    """`nextstrain/rsv`: một đích `{nhóm}/{build}/{resolution}`; webapp chỉ dùng resolution `all-time`."""

    def overlay(self, dataset: DatasetDef, root: str | None, home: int | None = None) -> dict[str, Any]:
        return {
            # Ba danh sách này quyết định đích của `rule all` và ràng buộc wildcard của workflow.
            "subtypes": [dataset.serotype],
            "builds_to_run": [dataset.gene],
            "resolutions_to_run": [RSV_RESOLUTION],
            "inputs": _local_inputs(),
            "strain_id_field": "strain",
            # `rule final_strain_name` đọc cột này **sau** khi `strain_id_field` thành index của bảng, nên hai khoá
            # không được trùng nhau (`row[display]` thành `KeyError`, rule cuối của workflow hỏng). Cột `accession`
            # mang cùng mã nội bộ, nên bước đổi tên không đổi tên tip nào.
            "display_strain_field": "accession",
            # Workflow ưu tiên `custom_subsample` hơn `subsample` (`snakemake_rules/config.smk`): webapp đã chọn mẫu,
            # chỉ giữ hai ngưỡng của upstream (độ dài và QC). `include` là danh sách luôn giữ của webapp.
            "custom_subsample": {
                f"{dataset.serotype}/{dataset.gene}/{RSV_RESOLUTION}": {
                    "samples": {
                        "all": {
                            "min_length": dataset.min_length,
                            "include": "data/include.txt",
                            "exclude_where": [RSV_BAD_QC],
                        }
                    }
                }
            },
        }

    def table(self, pathogen: Pathogen) -> tuple[tuple[str, ...], Any]:
        """Như các mầm bệnh không phải dengue, nhưng mã nội bộ cũng được ghi vào cột `accession`.

        `rule frequencies` của workflow này viết cứng `--metadata-id-columns accession`, còn mọi rule khác đọc
        `strain_id_field`. Hai cột mang hai khoá khác nhau thì `augur frequencies` nhận một bảng không khớp tên tip
        của cây và file tần suất tip ra rỗng, không báo lỗi. Accession thật của bản ghi vẫn còn ở `PPX_accession` và
        `INSDC_accession` của cùng file.
        """
        columns = source_columns(pathogen)
        accession = pathogen.source.columns["accession"]
        position = columns.index(accession)

        def row_of(row: Any) -> list[str]:
            cells = source_row(row, pathogen)
            cells[position] = row.internal_id
            return cells

        return columns, row_of


ADAPTERS: dict[str, WorkflowAdapter] = {
    "dengue": _Dengue(),
    "measles": _Measles(),
    "ncov": _Ncov(),
    "rsv": _Rsv(),
}


def check_workflows() -> None:
    """Mọi mầm bệnh trong registry khai một kiểu workflow có adapter; `UnknownWorkflow` nếu không.

    Gọi lúc khởi động (API và worker), không phải trong một validator của registry: `load_all()` chạy khi
    `app.pathogens.registry` được import, mà module này import `app.pathogens` (vòng import).
    """
    from app.pathogens.registry import PATHOGENS

    for pathogen in PATHOGENS.values():
        adapter_for(pathogen)


def adapter_for(pathogen: Pathogen) -> WorkflowAdapter:
    try:
        return ADAPTERS[pathogen.workflow.kind]
    except KeyError:
        raise UnknownWorkflow(f"No adapter for workflow kind {pathogen.workflow.kind!r}") from None


def input_names(dataset: DatasetDef) -> tuple[str, str]:
    """Tên file metadata và file chuỗi mà overlay trỏ tới, trong thư mục `data/` của workflow."""
    return adapter_for(get_pathogen(dataset.pathogen)).input_names(dataset)


def _local_inputs() -> list[dict[str, str]]:
    return [{"name": "webapp", "metadata": f"data/{METADATA}", "sequences": f"data/{SEQUENCES}"}]


def overlay(dataset: DatasetDef, *, root: str | None = None, home: int | None = None) -> dict[str, Any]:
    """Config đặt lên config của workflow cho một lần dựng; chỉ có đường dẫn tương đối và giá trị cố định.

    `root` (chỉ ncov) là mã nội bộ của mẫu làm gốc cây: workflow đặt gốc theo tên mẫu, mà tên mẫu là mã nội bộ.
    `home` (chỉ ncov) là số mẫu trong nước đã chọn, để phần bối cảnh lấy hết phần dư của trần (Phase 79).
    """
    return adapter_for(get_pathogen(dataset.pathogen)).overlay(dataset, root, home)


def targets(dataset: DatasetDef) -> tuple[str, str]:
    """Đích cây và đích tần suất tip của dataset, tương đối so với thư mục `phylogenetic/`."""
    workflow = get_pathogen(dataset.pathogen).workflow
    fields = {"serotype": dataset.serotype, "gene": dataset.gene}
    return workflow.output_pattern.format(**fields), workflow.frequencies_pattern.format(**fields)


def snakemake_command(dataset: DatasetDef, *, threads: int) -> list[str]:
    # Đích đứng trước `--configfile`: tham số đó nhận nhiều giá trị và sẽ nuốt mọi thứ đứng sau nó. Với `--resources`,
    # Snakemake không chạy song song các rule mà tổng RAM khai vượt mức này, và hạ mức của rule khai cao hơn xuống bằng
    # nó (Snakemake 9; proximity của ncov khai 6.000).
    memory = f"mem_mb={settings.workflow_mem_mb}"
    return ["snakemake", *targets(dataset), "--cores", str(threads), "--resources", memory, "--configfile", OVERLAY]


def prepare_workflow(source: Path, work_dir: Path, run_dir: str) -> Path:
    """Chép thư mục workflow đã vendor (`source`, có `SHA256SUMS`) vào thư mục của job và kiểm **bản chép**.

    Kiểm trên bản sẽ chạy, không trên bản gốc: không có khe hở giữa lúc kiểm và lúc chạy. Trả về thư mục chạy
    Snakemake (`run_dir` tính từ bản chép: `phylogenetic` với dengue và sởi, `.` với ncov), đã có `data/`.
    """
    destination = work_dir / "workflow"
    shutil.copytree(source, destination, symlinks=True)
    problems = verify_vendored(destination)
    if problems:
        raise VendoredWorkflowChanged(f"The vendored workflow differs from its checksums: {'; '.join(problems[:10])}")
    folder = destination / run_dir if run_dir != "." else destination
    (folder / "data").mkdir()
    return folder


def write_overlay(folder: Path, dataset: DatasetDef, *, root: str | None = None, home: int | None = None) -> None:
    """Ghi overlay của lần dựng vào thư mục chạy."""
    chosen = overlay(dataset, root=root, home=home)
    content = _OVERLAY_HEADER + json.dumps(chosen, indent=2, ensure_ascii=True) + "\n"
    (folder / OVERLAY).write_text(content, encoding="utf-8", newline="\n")


def _number(value: str) -> float | None:
    try:
        return float(value)
    except ValueError:
        return None


def read_benchmarks(folder: Path) -> list[tuple[str, dict[str, float]]]:
    """Số đo từng rule mà Snakemake ghi (`benchmarks/**/*.txt`): tên rule kèm thời gian và bộ nhớ, xếp theo tên.

    File không đọc được vẫn cho một bước không có số đo, để danh sách rule đầy đủ.
    """
    steps = []
    for path in sorted(folder.rglob("*.txt")):
        name = path.relative_to(folder).with_suffix("").as_posix()
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        metrics: dict[str, float] = {}
        if len(lines) >= 2:
            row = dict(zip(lines[0].split("\t"), lines[1].split("\t"), strict=False))
            seconds, rss = _number(row.get("s", "")), _number(row.get("max_rss", ""))
            if seconds is not None:
                metrics["wall_seconds"] = round(seconds, 3)
            if rss is not None:
                metrics["max_rss_mb"] = round(rss, 1)
        steps.append((name, metrics))
    return steps
