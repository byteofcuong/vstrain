import dataclasses
import datetime as dt
import hashlib
from collections import Counter

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.build.datasets import seed_datasets
from app.build.selection import NotBuildable, buildable, choose, select_samples
from app.models import Build, DatasetDef, Sample, SampleAlignment, SampleSequence
from app.pathogens import get_pathogen
from app.pathogens.registry import PATHOGENS
from tests.support import add_pathogen, add_sample


def add_sequence(session, sample: Sample, sequence: str) -> None:
    session.add(
        SampleSequence(
            sample_id=sample.id,
            sequence=sequence,
            length=len(sequence),
            sha256=hashlib.sha256(sequence.encode()).hexdigest(),
        )
    )
    session.flush()


def add_genome(
    session, country: str, year: int | None, *, serotype: str | None = "denv1", acgt=10_500, meta=None, **fields
) -> Sample:
    """Một bản ghi GenBank như ingest của Nextstrain để lại: serotype, vùng, độ phủ từng gen trong `meta`."""
    dates = {"date_min": dt.date(year, 1, 1), "date_max": dt.date(year, 12, 31)} if year else {}
    values = {"region": "Asia", "E_coverage": "1.0"} | ({"serotype_genbank": serotype} if serotype else {})
    sample = add_sample(session, country=country, meta=values | (meta or {}), **(dates | fields))
    add_sequence(session, sample, "A" * acgt)
    return sample


def add_submitted(
    session, year: int = 2024, *, lineage="denv1", status="aligned", acgt=10_500, meta: dict | None = None
) -> Sample:
    """Một mẫu nộp đã qua kiểm tra: serotype là lineage tìm ra lúc gióng; `meta` là độ phủ gen mà job kiểm tra ghi."""
    day = {"date_min": dt.date(year, 5, 1), "date_max": dt.date(year, 5, 1)}
    extra = {"meta": meta} if meta is not None else {}
    sample = add_sample(session, source="submission", accession=None, country="Vietnam", **day, **extra)
    add_sequence(session, sample, "C" * acgt)
    session.add(
        SampleAlignment(
            sample_id=sample.id,
            lineage=lineage,
            status=status,
            aligned_sequence="ACGT" if status == "aligned" else None,
            valid_nt=acgt if status == "aligned" else None,
            sequence_sha256="0" * 64,
            tool="nextclade 3.24.0",
        )
    )
    session.flush()
    return sample


def make_dataset(session, **fields) -> DatasetDef:
    defaults = {
        "slug": "dengue-denv1",
        "title": "Dengue virus 1",
        "pathogen": "dengue",
        "lineage": "denv1",
        "serotype": "denv1",
        "gene": "genome",
        "min_length": 5000,
        "max_samples": 100,
        "min_context_share": 0.0,
    }
    dataset = DatasetDef(**(defaults | fields))
    session.add(dataset)
    session.flush()
    return dataset


def picked(session, dataset: DatasetDef) -> dict[int, str]:
    return {choice.sample_id: choice.role for choice in select_samples(session, dataset)}


def test_every_home_sample_is_taken_then_context_is_spread_over_country_and_year(session):
    home = [add_genome(session, "Vietnam", 2019) for _ in range(3)]
    context = {
        ("Thailand", 2019): [add_genome(session, "Thailand", 2019) for _ in range(5)],
        ("Brazil", 2019): [add_genome(session, "Brazil", 2019) for _ in range(5)],
        ("Brazil", 2020): [add_genome(session, "Brazil", 2020) for _ in range(5)],
    }

    chosen = picked(session, make_dataset(session, max_samples=9))

    per_group = {group: sum(1 for sample in samples if sample.id in chosen) for group, samples in context.items()}
    assert {sample.id for sample in home} <= set(chosen)
    assert Counter(chosen.values()) == {"home": 3, "context": 6}
    assert per_group == {("Thailand", 2019): 2, ("Brazil", 2019): 2, ("Brazil", 2020): 2}


def test_selection_is_the_same_every_time(session):
    for country in ("Thailand", "Brazil", "India"):
        for _ in range(6):
            add_genome(session, country, 2019)
    dataset = make_dataset(session, max_samples=7)

    assert picked(session, dataset) == picked(session, dataset)


def test_one_new_sample_changes_at_most_one_previous_choice(session):
    for country in ("Thailand", "Brazil", "India"):
        for year in (2018, 2019):
            for _ in range(8):
                add_genome(session, country, year)
    dataset = make_dataset(session, max_samples=12)
    before = set(picked(session, dataset))

    add_genome(session, "Thailand", 2019)
    after = set(picked(session, dataset))

    assert len(after) == 12
    assert len(before - after) <= 1


def test_only_dated_long_enough_genomes_of_the_serotype_that_the_workflow_keeps_are_eligible(session):
    good = add_genome(session, "Thailand", 2019)
    edge = add_genome(session, "Thailand", 2019, acgt=5_000)
    add_genome(session, "Thailand", None)
    add_genome(session, "Thailand", 2019, acgt=4_999)
    add_genome(session, "Thailand", 2019, serotype="denv2")
    add_genome(session, "Thailand", 2019, serotype=None)
    add_genome(session, "Thailand", 2019, meta={"is_lab_host": "true"})
    # Workflow loại mẫu không có nước hay vùng (`--exclude-where country=? region=?`).
    add_genome(session, "Thailand", 2019, meta={"region": ""})
    no_region = add_genome(session, "Thailand", 2019)
    no_region.meta = {key: value for key, value in no_region.meta.items() if key != "region"}
    add_genome(session, None, 2019)
    # Không có chuỗi thì không có gì để dựng.
    add_sample(session, country="Thailand", date_min=dt.date(2019, 1, 1), date_max=dt.date(2019, 1, 1))
    session.flush()

    assert picked(session, make_dataset(session)) == {good.id: "context", edge.id: "context"}


def test_the_letters_counted_are_a_c_g_and_t_in_either_case(session):
    sample = add_sample(session, country="Thailand", date_min=dt.date(2019, 1, 1), date_max=dt.date(2019, 1, 1))
    add_sequence(session, sample, "acgtACGTNNNN----RYKMSWBDHV")

    assert session.scalar(select(SampleSequence.acgt_count).where(SampleSequence.sample_id == sample.id)) == 8


def test_genomes_on_the_exclude_lists_of_the_workflow_and_of_this_system_are_never_chosen(session):
    kept = add_genome(session, "Thailand", 2019)
    excluded = get_pathogen("dengue").excluded_accessions
    # Một accession thật trong `exclude.txt` của workflow (bản trùng của mẫu khác).
    listed = add_genome(session, "Thailand", 2019, accession=sorted(excluded)[0])

    assert listed.accession in excluded
    assert picked(session, make_dataset(session)) == {kept.id: "context"}


def test_a_submitted_sample_counts_with_the_serotype_found_when_it_was_checked(session):
    denv1 = add_submitted(session)
    add_submitted(session, lineage="denv2")
    add_submitted(session, status="failed")
    add_submitted(session, acgt=4_000)

    assert picked(session, make_dataset(session)) == {denv1.id: "home"}


def test_a_tree_of_all_serotypes_takes_every_serotype_and_samples_without_one(session):
    chosen = [
        add_genome(session, "Thailand", 2019, serotype=serotype) for serotype in ("denv1", "denv2", "denv4", None)
    ]
    submitted = add_submitted(session, lineage="denv3")
    dataset = make_dataset(session, slug="dengue-all", serotype="all", lineage=None)

    assert set(picked(session, dataset)) == {sample.id for sample in chosen} | {submitted.id}


def test_a_gene_tree_needs_enough_letters_but_takes_any_coverage_of_the_gene(session):
    # Phase 70 (#15): cây gen E nhận như upstream; workflow tự loại chuỗi không cắt được gen (`align_and_extract_E`).
    # Ngưỡng 0,9 chỉ còn ở cửa nộp (`kinds.py`).
    good = add_genome(session, "Thailand", 2019, acgt=1_500, meta={"E_coverage": "0.95"})
    low = add_genome(session, "Thailand", 2019, acgt=10_000, meta={"E_coverage": "0.6"})
    lower = add_genome(session, "Thailand", 2019, acgt=10_000, meta={"E_coverage": "0.3"})
    blank = add_genome(session, "Thailand", 2019, acgt=10_000, meta={"E_coverage": ""})
    add_genome(session, "Thailand", 2019, acgt=999, meta={"E_coverage": "1.0"})
    submitted = add_submitted(session, acgt=10_500, meta={"E_coverage": "0.89"})
    uncounted = add_submitted(session, acgt=10_500)
    add_submitted(session, acgt=999, meta={"E_coverage": "1.0"})
    dataset = make_dataset(session, slug="dengue-denv1-e", gene="E", lineage=None, min_length=1000)

    assert set(picked(session, dataset)) == {good.id, low.id, lower.id, blank.id, submitted.id, uncounted.id}


def test_a_sequence_of_only_the_e_gene_never_joins_a_genome_tree(session):
    genome = add_submitted(session, acgt=5_000, meta={"E_coverage": "1.0"})
    add_submitted(session, acgt=4_999, meta={"E_coverage": "1.0"})
    add_submitted(session, acgt=1_485, meta={"E_coverage": "1.0"})

    assert set(picked(session, make_dataset(session))) == {genome.id}


def test_home_samples_leave_room_for_the_minimum_share_of_context(session):
    home_2018 = [add_genome(session, "Vietnam", 2018) for _ in range(5)]
    home_2019 = [add_genome(session, "Vietnam", 2019) for _ in range(5)]
    for _ in range(5):
        add_genome(session, "Thailand", 2019)

    chosen = picked(session, make_dataset(session, max_samples=8, min_context_share=0.25))

    assert Counter(chosen.values()) == {"home": 6, "context": 2}
    # Khi phải bớt mẫu trong nước thì bớt đều theo năm.
    assert sum(1 for sample in home_2018 if sample.id in chosen) == 3
    assert sum(1 for sample in home_2019 if sample.id in chosen) == 3


def test_everything_is_taken_when_there_is_less_than_the_cap(session):
    add_genome(session, "Vietnam", 2019)
    add_genome(session, "Thailand", 2019)

    assert Counter(picked(session, make_dataset(session, max_samples=50)).values()) == {"home": 1, "context": 1}


def test_a_dataset_has_at_most_one_current_build(session):
    first = make_dataset(session)
    second = make_dataset(session, slug="dengue-denv2", serotype="denv2", lineage="denv2")
    session.add_all(
        [
            Build(dataset_id=first.id, is_current=True),
            Build(dataset_id=first.id, is_current=False),
            Build(dataset_id=second.id, is_current=True),
        ]
    )
    session.flush()

    session.add(Build(dataset_id=first.id, is_current=True))
    with pytest.raises(IntegrityError):
        session.flush()


def test_default_datasets_are_created_once_from_the_pathogen_config_and_later_edits_are_kept(session):
    created_first = seed_datasets(session)
    denv1 = session.scalars(select(DatasetDef).filter_by(slug="dengue-denv1")).one()
    denv1.max_samples = 3000
    denv1.title = "Đã sửa"
    denv1.build_interval_hours = None
    session.flush()

    created_again = seed_datasets(session)

    session.expire_all()
    datasets = {dataset.slug: dataset for dataset in session.scalars(select(DatasetDef))}
    # Mười cây dengue, một cây sởi, một cây SARS-CoV-2, một cây RSV.
    assert (created_first, created_again) == (13, 0)
    assert len(datasets) == 13
    for spec in get_pathogen("dengue").datasets:
        dataset = datasets[spec.slug]
        if spec.slug == "dengue-denv1":
            continue
        assert (dataset.title, dataset.pathogen, dataset.serotype, dataset.gene) == (
            spec.title_vi,
            "dengue",
            spec.serotype,
            spec.gene,
        )
        assert (dataset.min_length, dataset.max_samples, dataset.min_context_share) == (
            spec.min_length,
            spec.max_samples,
            spec.min_context_share,
        )
        assert (dataset.build_interval_hours, dataset.home_country) == (24, "Vietnam")
    # Dataset đã có giữ nguyên mọi chỗ đã sửa, kể cả lịch đã tắt.
    denv1 = datasets["dengue-denv1"]
    assert (denv1.title, denv1.max_samples, denv1.build_interval_hours) == ("Đã sửa", 3000, None)
    assert (denv1.lineage, denv1.serotype, denv1.gene, denv1.min_length) == ("denv1", "denv1", "genome", 5000)


def test_only_a_default_genome_tree_of_one_serotype_keeps_a_lineage(session):
    seed_datasets(session)

    lineages = dict(session.execute(select(DatasetDef.slug, DatasetDef.lineage)).all())
    assert lineages == {
        "dengue-all": None,
        "dengue-all-e": None,
        **{f"dengue-denv{n}": f"denv{n}" for n in range(1, 5)},
        **{f"dengue-denv{n}-e": None for n in range(1, 5)},
        # Sởi, SARS-CoV-2 và RSV không nhận mẫu nộp: không có lineage để gắn tạm.
        "measles-n450": None,
        "rsv-a-g": None,
        "sars-cov-2-vietnam": None,
    }


def test_a_seeded_dataset_takes_its_schedule_and_context_share_from_the_config(session):
    # Giá trị khác mặc định của bảng (`min_context_share` 0.25), để thấy chúng đến từ cấu hình.
    dengue = get_pathogen("dengue")
    changed = tuple(dataclasses.replace(spec, interval_hours=None, min_context_share=0.1) for spec in dengue.datasets)

    seed_datasets(session, [dataclasses.replace(dengue, datasets=changed)])

    assert set(session.scalars(select(DatasetDef.build_interval_hours))) == {None}
    assert set(session.scalars(select(DatasetDef.min_context_share))) == {0.1}


@pytest.mark.parametrize("slug", ["../secrets", "Dengue-DENV1", "dengue denv1", "dengue/denv1", "-dengue", ""])
def test_a_dataset_slug_must_be_safe_to_use_as_a_folder_name(session, slug):
    session.add(
        DatasetDef(
            slug=slug,
            title="x",
            pathogen="dengue",
            lineage="denv1",
            serotype="denv1",
            gene="genome",
            min_length=1,
            max_samples=10,
        )
    )

    with pytest.raises(IntegrityError):
        session.flush()


@pytest.mark.parametrize("status", ["received", "rejected", "hidden"])
def test_only_accepted_samples_are_chosen(session, status):
    kept = add_genome(session, "Vietnam", 2019)
    left_out = add_genome(session, "Vietnam", 2019)
    left_out.status = status
    session.flush()

    assert set(picked(session, make_dataset(session))) == {kept.id}


# --- Dataset mà workflow không có đích ---


@pytest.mark.parametrize(
    ("pathogen", "serotype", "gene"),
    [("zika", "all", "genome"), ("dengue", "denv5", "genome"), ("dengue", "denv1", "NS1")],
)
def test_choosing_samples_for_a_tree_the_workflow_cannot_make_is_refused(session, pathogen, serotype, gene):
    add_genome(session, "Vietnam", 2019)
    add_pathogen(session, pathogen)
    dataset = make_dataset(session, slug="other", pathogen=pathogen, serotype=serotype, gene=gene, lineage=None)

    assert not buildable(dataset)
    with pytest.raises(NotBuildable, match="other"):
        select_samples(session, dataset)


@pytest.mark.parametrize(("serotype", "gene"), [("denv1", "genome"), ("denv4", "E"), ("all", "genome"), ("all", "E")])
def test_every_target_of_the_workflow_can_be_built(session, serotype, gene):
    lineage = serotype if (gene, serotype) != ("genome", "all") and gene == "genome" else None
    dataset = make_dataset(session, slug="x", serotype=serotype, gene=gene, lineage=lineage)

    assert buildable(dataset)


def test_a_measles_tree_takes_samples_of_any_lineage_without_gene_coverage_columns(session):
    measles = make_dataset(
        session, slug="measles-n450", pathogen="measles", lineage=None, serotype="global", gene="N450", min_length=400
    )
    home = add_genome(session, "Vietnam", 2019, serotype=None, acgt=450, pathogen="measles", accession="PP_000001")
    abroad = add_genome(session, "Japan", 2019, serotype=None, acgt=15_000, pathogen="measles", accession="PP_000002")
    add_genome(session, "Japan", 2019, serotype=None, acgt=300, pathogen="measles", accession="PP_000003")
    add_genome(session, "Vietnam", 2019)  # dengue: mầm bệnh khác

    assert picked(session, measles) == {home.id: "home", abroad.id: "context"}


MEASLES_INCLUDED = sorted(PATHOGENS["measles"].included_accessions)


def test_measles_always_takes_the_strains_its_workflow_always_keeps_even_beyond_the_cap(session, monkeypatch):
    # Phase 70 (#6): như `augur subsample --include`, chủng trong `include_strains_N450.txt` vào cây bất kể trần và
    # các bộ lọc của bước chọn (27/34 chủng thật không có nước). Vẫn phải công bố, có chuỗi, không bị loại.
    measles = make_dataset(
        session,
        slug="measles-n450",
        pathogen="measles",
        lineage=None,
        serotype="global",
        gene="N450",
        min_length=400,
        max_samples=2,
        min_context_share=0.5,
    )

    def measles_genome(country, accession, acgt=450, **fields):
        return add_genome(
            session, country, 2019, serotype=None, acgt=acgt, pathogen="measles", accession=accession, **fields
        )

    for country, accession in (("Vietnam", "PP_100001"), ("Vietnam", "PP_100002"), ("Japan", "PP_100003")):
        measles_genome(country, accession)
    measles_genome("Japan", "PP_100004")
    a, b, c, d, e, f, g = MEASLES_INCLUDED[:7]
    no_country = measles_genome("", a, meta={"region": ""})
    measles_genome("Japan", g, date_min=None, date_max=None)  # cây theo thời gian cần ít nhất năm lấy mẫu
    short = measles_genome("Japan", b, acgt=100)
    home = measles_genome("Vietnam", c, acgt=100)  # quá ngắn cho vòng xoay: chỉ vào được nhờ danh sách
    measles_genome("Japan", d, status="hidden")
    measles_genome("Japan", e, published_at=None)
    no_sequence = add_sample(session, country="Japan", pathogen="measles", accession=f, meta={"region": "Asia"})
    excluded = dataclasses.replace(
        PATHOGENS["measles"], excluded_accessions=PATHOGENS["measles"].excluded_accessions | {a}
    )

    chosen = picked(session, measles)

    # Trần 2 (một trong nước, một bối cảnh) đã đầy; ba chủng luôn giữ nằm ngoài trần.
    assert Counter(chosen.values()) == {"home": 2, "context": 3} and no_sequence.id not in chosen
    assert {key: chosen[key] for key in (no_country.id, short.id, home.id)} == {
        no_country.id: "context",
        short.id: "context",
        home.id: "home",
    }
    assert len(chosen) == 5
    monkeypatch.setitem(PATHOGENS, "measles", excluded)
    assert no_country.id not in picked(session, measles)


def test_a_strain_kept_by_the_workflow_that_is_also_chosen_normally_is_taken_once(session):
    measles = make_dataset(
        session, slug="measles-n450", pathogen="measles", lineage=None, serotype="global", gene="N450", min_length=400
    )
    listed = add_genome(
        session, "Japan", 2019, serotype=None, acgt=450, pathogen="measles", accession=MEASLES_INCLUDED[0]
    )

    assert [choice.sample_id for choice in select_samples(session, measles)] == [listed.id]


def ncov_genome(session, country, day, name, **fields):
    dates = {"date_min": day[0], "date_max": day[1]}
    return add_genome(
        session, country, None, serotype=None, acgt=29_000, pathogen="sars-cov-2", display_name=name, **(dates | fields)
    )


def test_the_root_is_taken_once_when_chosen_anyway_and_never_when_it_does_not_qualify(session):
    covid = make_dataset(
        session,
        slug="sars-cov-2-vietnam",
        pathogen="sars-cov-2",
        lineage=None,
        serotype="vietnam",
        gene="genome",
        min_length=27000,
        max_samples=10,
    )
    exact = (dt.date(2021, 7, 3), dt.date(2021, 7, 3))
    local = ncov_genome(session, "Vietnam", exact, "Vietnam/A/2021", accession="OK000001")
    root = ncov_genome(session, "China", (dt.date(2019, 12, 26),) * 2, "Wuhan-Hu-1/2019", accession="MN908947")

    # Trần còn chỗ: gốc vào như một mẫu bối cảnh thường, và chỉ một lần.
    assert sorted(choice.sample_id for choice in select_samples(session, covid)) == sorted([local.id, root.id])

    # Gốc không đủ điều kiện (ngày không đủ) thì không được thêm vào, dù là mẫu bắt buộc.
    root.date_max = dt.date(2019, 12, 31)
    session.flush()
    assert [choice.sample_id for choice in select_samples(session, covid)] == [local.id]


def test_a_sars_cov_2_tree_needs_exact_dates_skips_listed_names_and_always_keeps_the_root(session):
    covid = make_dataset(
        session,
        slug="sars-cov-2-vietnam",
        pathogen="sars-cov-2",
        lineage=None,
        serotype="vietnam",
        gene="genome",
        min_length=27000,
        max_samples=2,
    )
    exact = (dt.date(2021, 7, 3), dt.date(2021, 7, 3))
    month = (dt.date(2021, 7, 1), dt.date(2021, 7, 31))
    first = ncov_genome(session, "Vietnam", exact, "Vietnam/A/2021", accession="OK000001")
    second = ncov_genome(session, "Vietnam", exact, "Vietnam/B/2021", accession="OK000002")
    ncov_genome(session, "Vietnam", month, "Vietnam/C/2021", accession="OK000003")  # ngày không đủ
    ncov_genome(session, "Vietnam", exact, "HKU-SZ-002a_2020", accession="OK000004")  # trong exclude.txt của ncov
    root = ncov_genome(session, "China", (dt.date(2019, 12, 26),) * 2, "Wuhan-Hu-1/2019", accession="MN908947")

    chosen = picked(session, covid)

    # Trần 2 đã đủ với mẫu trong nước, nhưng gốc của workflow vẫn vào cây.
    assert chosen == {first.id: "home", second.id: "home", root.id: "context"}


def test_a_pathogen_whose_workflow_picks_the_context_gets_every_candidate_up_to_its_limit(session, monkeypatch):
    # Phase 63: workflow ncov chọn bối cảnh theo proximity trong số ứng viên; webapp không cắt theo trần của cây.
    covid = make_dataset(
        session,
        slug="sars-cov-2-vietnam",
        pathogen="sars-cov-2",
        lineage=None,
        serotype="vietnam",
        gene="genome",
        min_length=27000,
        max_samples=4,
        min_context_share=0.5,
    )
    exact = (dt.date(2021, 7, 3), dt.date(2021, 7, 3))
    home = [ncov_genome(session, "Vietnam", exact, f"Vietnam/{n}/2021", accession=f"OK{n:06d}") for n in range(3)]
    abroad = [
        ncov_genome(session, country, exact, f"{country}/{n}/2021", accession=f"OL{n:06d}{country[:2]}")
        for country in ("Thailand", "Brazil", "Kenya")
        for n in range(2)
    ]

    chosen = picked(session, covid)

    # Phần trong nước vẫn là `max_samples × (1 − min_context_share)`; bối cảnh là mọi ứng viên (dưới 10.000).
    assert Counter(chosen.values()) == {"home": 2, "context": 6}
    assert {sample.id for sample in abroad} <= set(chosen)
    assert len({sample.id for sample in home} & set(chosen)) == 2

    # Giới hạn ứng viên vẫn chia đều theo (nước, năm).
    limited = dataclasses.replace(PATHOGENS["sars-cov-2"], context_candidates=3)
    monkeypatch.setitem(PATHOGENS, "sars-cov-2", limited)
    countries = Counter(sample.country for sample in abroad if sample.id in picked(session, covid))
    assert countries == {"Thailand": 1, "Brazil": 1, "Kenya": 1}


def test_a_sample_that_is_not_published_is_never_chosen(session):
    # Phase 38: mẫu nộp chưa công bố không vào cây; công bố rồi thì vào như mọi mẫu.
    kept = add_genome(session, "Vietnam", 2019)
    private = add_genome(session, "Vietnam", 2019)
    private.published_at = None
    session.flush()
    dataset = make_dataset(session)

    assert set(picked(session, dataset)) == {kept.id}
    private.published_at = dt.datetime(2026, 10, 27, tzinfo=dt.UTC)
    session.flush()
    assert set(picked(session, dataset)) == {kept.id, private.id}


# --- Mẫu nộp vào cây chính thức (Phase 52) ---


def test_a_submitted_sample_is_always_chosen_even_when_its_group_is_crowded(session):
    # M1: trước Phase 52 mẫu nộp đi chung vòng xoay (tỉnh, năm) với hai mươi bản ghi GenBank cùng nhóm và phần của mẫu
    # trong nước chỉ có hai chỗ: nó thường không được chọn, mà không ai được báo.
    dataset = make_dataset(session, max_samples=4, min_context_share=0.5)
    crowd = [add_genome(session, "Vietnam", 2024) for _ in range(20)]
    abroad = [add_genome(session, "Thailand", 2024) for _ in range(5)]
    submitted = add_submitted(session, 2024)

    chosen = picked(session, dataset)

    assert chosen[submitted.id] == "home"
    assert sum(role == "home" for role in chosen.values()) == 2
    assert sum(role == "context" for role in chosen.values()) == 2
    assert len(set(chosen) & {sample.id for sample in crowd}) == 1
    assert len(set(chosen) & {sample.id for sample in abroad}) == 2


def test_submitted_samples_beyond_the_home_share_are_the_earliest_published(session):
    # M2 (Phase 68, G12): mẫu công bố mới nhất được ưu tiên, giám sát cần mẫu mới; cùng lúc công bố thì mẫu nộp sau
    # (mã lớn hơn) trước.
    dataset = make_dataset(session, max_samples=4, min_context_share=0.5)
    add_genome(session, "Vietnam", 2024)
    abroad = add_genome(session, "Thailand", 2024)
    late, early, tied_first, tied_second = (add_submitted(session, 2024) for _ in range(4))
    moment = dt.datetime(2026, 11, 1, tzinfo=dt.UTC)
    late.published_at = moment + dt.timedelta(days=2)
    early.published_at = moment
    tied_first.published_at = tied_second.published_at = moment + dt.timedelta(days=1)
    session.flush()

    selection = choose(session, dataset)

    roles = {choice.sample_id: choice.role for choice in selection.choices}
    assert roles == {late.id: "home", tied_second.id: "home", abroad.id: "context"}
    assert selection.overflow == [tied_first.id, early.id]
    # Hàm cũ vẫn trả đúng danh sách được chọn (lịch build và hash dùng nó).
    assert picked(session, dataset) == roles


def test_a_submitted_sample_that_does_not_meet_the_conditions_is_neither_chosen_nor_overflow(session):
    dataset = make_dataset(session, max_samples=4, min_context_share=0.5)
    add_genome(session, "Vietnam", 2024)
    other_serotype = add_submitted(session, 2024, lineage="denv2")
    failed = add_submitted(session, 2024, status="failed")

    selection = choose(session, dataset)

    chosen = {choice.sample_id for choice in selection.choices}
    assert not chosen & {other_serotype.id, failed.id}
    assert selection.overflow == []
