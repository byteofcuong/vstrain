"""Gắn tạm vào một cây sâu hơn giới hạn đệ quy của `json.loads` (Phase 53, B2).

Image worker chạy Python 3.11, mà `json.loads` của nó dừng ở cây khoảng 500 tầng. Publish đã đọc cây bằng
`deep_json.load_json` từ Phase 27; gắn tạm thì chưa, nên mọi lần gắn trên một cây như vậy đều hỏng.
"""

import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.build.publish import builds_root
from app.config import settings
from app.jobs import queue
from app.jobs.steps import JobContext
from app.models import DatasetDef, SamplePlacement
from app.pathogens import get_pathogen
from app.submissions import placement
from tests.support import add_sample, make_build

DEPTH = 20_000  # vượt giới hạn của cả Python 3.11 (worker) lẫn 3.12 (api)
GENOME = "ACGT" * 2_700


def chain_text(depth: int, extra_tip: str | None = None) -> str:
    """Cây gần như một chuỗi, viết bằng tay vì `json.dumps` cũng đệ quy. `extra_tip` treo vào node sâu nhất."""
    bottom = '{"name": "tip-bottom", "node_attrs": {"div": 1.0}}'
    if extra_tip is not None:
        bottom = (
            '{"name": "NODE_bottom", "node_attrs": {"div": 0.5}, "children": ['
            f'{bottom}, {{"name": "{extra_tip}", "node_attrs": {{"div": 0.75}}}}]}}'
        )
    # Tầng ngoài cùng là NODE_<depth-1>, tầng trong cùng là NODE_0000000 (cha của `bottom`).
    opening = [
        f'{{"name": "NODE_{level:07d}", "node_attrs": {{"div": 0.0}}, "children": '
        f'[{{"name": "tip-{level}", "node_attrs": {{"div": 0.1}}}}, '
        for level in reversed(range(depth))
    ]
    text = "".join(opening) + bottom + "]}" * depth
    return f'{{"version": "v2", "meta": {{}}, "tree": {text}}}'


def test_the_test_tree_is_really_too_deep_for_the_standard_parser():
    with pytest.raises(RecursionError):
        json.loads(chain_text(DEPTH))


def test_a_sample_is_placed_on_a_tree_deeper_than_the_standard_parser_follows(session, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", str(tmp_path / "data"))
    dataset = DatasetDef(
        slug="dengue-denv1",
        title="DENV1",
        pathogen="dengue",
        lineage="denv1",
        serotype="denv1",
        gene="genome",
        min_length=5000,
        max_samples=10,
    )
    session.add(dataset)
    session.flush()
    tips = [add_sample(session) for _ in range(2)]
    build = make_build(session, dataset, tips, builds_root(), tmp_path)
    tree_path = builds_root() / f"dengue-denv1/b{build.id:06d}" / "auspice.json"
    tree_path.write_text(chain_text(DEPTH), encoding="utf-8")
    sample = add_sample(session, source="submission", accession=None)

    def fake_nextclade(name, argv, *, timeout, **options):
        # Nextclade thật treo mẫu vào cây và ghi hai file; ở đây ghi đúng hai file đó.
        folder = context.work_dir / name
        record = {"seqName": sample.internal_id, "clade": "DENV1/I", "privateNucMutations": {}}
        # Có cấu hình QC (Phase 55) thì Nextclade luôn ghi `qc`.
        record["qc"] = {"overallStatus": "good", "overallScore": 0.0}
        record["privateNucMutations"]["totalPrivateSubstitutions"] = 3
        (folder / "placed.ndjson").write_text(json.dumps(record) + "\n", encoding="utf-8")
        (folder / "placed.json").write_text(chain_text(DEPTH, sample.internal_id), encoding="utf-8")

    queue.enqueue(session, "place_pending", {"dataset": dataset.slug})
    context = JobContext(session=session, job=queue.claim(session, "w1"), work_dir=tmp_path / "work")
    context.work_dir.mkdir()
    monkeypatch.setattr(context, "run_tool", fake_nextclade)
    raw = SimpleNamespace(id=sample.id, internal_id=sample.internal_id, sequence=GENOME, sha256="0" * 64)

    placed = placement.place_on_build(
        context, get_pathogen("dengue").lineages["denv1"], dataset, build, raw, name="place-denv1"
    )

    assert placed is not None and placed.parent_node == f"NODE_{0:07d}"
    stored = session.get(SamplePlacement, (sample.id, build.id))
    assert (stored.parent_node, stored.branch_node, stored.private_mutations) == (
        f"NODE_{0:07d}",
        "tip-bottom",
        3,
    )
    assert Path(tree_path).read_text(encoding="utf-8") == chain_text(DEPTH)
