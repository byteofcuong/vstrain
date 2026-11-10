import pytest
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError

from app import schema
from app.models import Base
from tests.support import TEST_DATABASE, drop_database, recreate_database


def table_names(url: str) -> set[str]:
    engine = create_engine(url)
    try:
        return set(inspect(engine).get_table_names())
    finally:
        engine.dispose()


def test_tests_run_on_the_test_database(session):
    assert session.execute(text("SELECT current_database()")).scalar_one() == TEST_DATABASE


def test_migrations_go_up_down_and_up_again():
    # Database riêng, vì downgrade xoá sạch bảng mà các test khác đang dùng.
    name = f"{TEST_DATABASE}_migrations"
    url = recreate_database(name)
    try:
        schema.upgrade(url)
        assert {"admin_unit", "place_alias"} <= table_names(url)

        schema.downgrade(url)
        assert table_names(url) <= {"alembic_version"}

        schema.upgrade(url)
        assert {"admin_unit", "place_alias"} <= table_names(url)
    finally:
        drop_database(name)


def test_the_status_of_samples_is_not_dropped_while_some_of_them_are_not_public():
    # Schema trước 0009 không có chỗ ghi "chưa công khai": bỏ cột `status` thì mẫu chưa kiểm tra, bị từ chối hay
    # bị ẩn đều hiện ra ở API công khai.
    name = f"{TEST_DATABASE}_downgrade"
    url = recreate_database(name)
    engine = create_engine(url)
    try:
        schema.upgrade(url)
        with engine.begin() as connection:
            # Từ 0025 mẫu trỏ tới một mầm bệnh có thật; `init-db` ghi các dòng này.
            connection.execute(text("INSERT INTO pathogen VALUES ('dengue', 'Sốt xuất huyết', 'Dengue')"))
            connection.execute(
                text(
                    "INSERT INTO sample (display_name, pathogen, source, status, geo_status, published_at) "
                    "VALUES ('x', 'dengue', 'submission', 'hidden', 'missing', now())"
                )
            )

        with pytest.raises(RuntimeError, match="1 sample"):
            schema.downgrade(url, "0008")
        assert "submission" in table_names(url)

        # Người vận hành đã quyết định: mẫu thành công khai. Mẫu công khai không cản việc lùi schema.
        with engine.begin() as connection:
            connection.execute(text("UPDATE sample SET status = 'accepted'"))
        schema.downgrade(url, "0008")
        assert "submission" not in table_names(url)
    finally:
        engine.dispose()
        drop_database(name)


def test_a_cancelled_job_becomes_a_failed_one_when_the_schema_goes_back_to_where_jobs_could_not_be_cancelled():
    name = f"{TEST_DATABASE}_cancelled"
    url = recreate_database(name)
    engine = create_engine(url)
    try:
        schema.upgrade(url)
        with engine.begin() as connection:
            connection.execute(text("INSERT INTO job (kind, status) VALUES ('build_dataset', 'cancelled')"))
            connection.execute(
                text("INSERT INTO job (kind, status, error) VALUES ('tool_versions', 'failed', 'RuntimeError: x')")
            )

        schema.downgrade(url, "0010")

        with engine.begin() as connection:
            rows = connection.execute(text("SELECT kind, status, error FROM job ORDER BY id")).all()
            assert [tuple(row) for row in rows] == [
                ("build_dataset", "failed", "Cancelled by an administrator"),
                ("tool_versions", "failed", "RuntimeError: x"),
            ]
            with pytest.raises(IntegrityError):
                with connection.begin_nested():
                    connection.execute(text("INSERT INTO job (kind, status) VALUES ('noop', 'cancelled')"))

        schema.upgrade(url)
        with engine.begin() as connection:
            connection.execute(text("INSERT INTO job (kind, status) VALUES ('noop', 'cancelled')"))
    finally:
        engine.dispose()
        drop_database(name)


def test_datasets_without_a_schedule_get_one_of_24_hours_and_the_others_keep_theirs():
    name = f"{TEST_DATABASE}_schedule"
    url = recreate_database(name)
    engine = create_engine(url)
    try:
        schema.upgrade(url, "0012")
        with engine.begin() as connection:
            for slug, hours in [("none", None), ("six", 6), ("day", 24), ("year", 8760)]:
                connection.execute(
                    text(
                        "INSERT INTO dataset_def (slug, title, pathogen, lineage, max_samples, build_interval_hours) "
                        "VALUES (:slug, 'x', 'dengue', 'denv1', 10, :hours)"
                    ),
                    {"slug": slug, "hours": hours},
                )

        schema.upgrade(url)

        def hours() -> dict:
            with engine.begin() as connection:
                rows = connection.execute(text("SELECT slug, build_interval_hours FROM dataset_def")).all()
            return dict(rows)

        assert hours() == {"none": 24, "six": 6, "day": 24, "year": 8760}
        assert "worker_presence" in table_names(url)

        # Đi xuống không biết dòng nào vốn trống, nên không đặt lại gì; admin tắt lịch được như cũ.
        schema.downgrade(url, "0012")
        assert hours() == {"none": 24, "six": 6, "day": 24, "year": 8760}
        assert "worker_presence" not in table_names(url)

        schema.upgrade(url)
        assert "worker_presence" in table_names(url)
    finally:
        engine.dispose()
        drop_database(name)


def test_datasets_name_the_serotype_and_gene_they_build_and_only_a_genome_tree_of_one_serotype_keeps_a_lineage():
    name = f"{TEST_DATABASE}_pathogens"
    url = recreate_database(name)
    engine = create_engine(url)
    columns = "slug, title, pathogen, lineage, max_samples, build_interval_hours"
    try:
        schema.upgrade(url, "0013")
        with engine.begin() as connection:
            for slug, lineage, hours in [("dengue-denv1", "denv1", 24), ("edited", "denv3", None)]:
                connection.execute(
                    text(f"INSERT INTO dataset_def ({columns}) VALUES (:slug, 'x', 'dengue', :lineage, 777, :hours)"),
                    {"slug": slug, "lineage": lineage, "hours": hours},
                )

        schema.upgrade(url)

        def rows() -> list[tuple]:
            with engine.begin() as connection:
                found = connection.execute(
                    text(
                        "SELECT slug, lineage, serotype, gene, min_length, max_samples, build_interval_hours "
                        "FROM dataset_def ORDER BY slug"
                    )
                )
                return [tuple(row) for row in found]

        # Dòng có sẵn là cây genome của serotype ghi ở `lineage`; các trường khác giữ nguyên.
        assert rows() == [
            ("dengue-denv1", "denv1", "denv1", "genome", 5000, 777, 24),
            ("edited", "denv3", "denv3", "genome", 5000, 777, None),
        ]

        insert = (
            "INSERT INTO dataset_def (slug, title, pathogen, lineage, serotype, gene, min_length, max_samples) "
            "VALUES (:slug, 'x', 'dengue', :lineage, :serotype, :gene, 1000, 10)"
        )
        with engine.begin() as connection:
            connection.execute(text(insert), {"slug": "e", "lineage": None, "serotype": "denv1", "gene": "E"})
            connection.execute(text(insert), {"slug": "all", "lineage": None, "serotype": "all", "gene": "genome"})
            for lineage, serotype, gene in [("denv1", "denv2", "genome"), ("denv1", "denv1", "E")]:
                with pytest.raises(IntegrityError, match="lineage_is_the_serotype_of_a_genome_tree"):
                    with connection.begin_nested():
                        connection.execute(
                            text(insert), {"slug": "bad", "lineage": lineage, "serotype": serotype, "gene": gene}
                        )
            for missing in ("serotype", "gene", "min_length"):
                with pytest.raises(IntegrityError, match="not-null"):
                    with connection.begin_nested():
                        connection.execute(text(f"UPDATE dataset_def SET {missing} = NULL WHERE slug = 'e'"))

        # Schema cũ bắt buộc có lineage: không tự xoá dataset (xoá dataset là xoá theo mọi build của nó).
        with pytest.raises(RuntimeError, match="2 datasets"):
            schema.downgrade(url, "0013")
        assert [row[0] for row in rows()] == ["all", "dengue-denv1", "e", "edited"]

        with engine.begin() as connection:
            connection.execute(text("DELETE FROM dataset_def WHERE lineage IS NULL"))
        schema.downgrade(url, "0013")
        with engine.begin() as connection:
            assert "serotype" not in {column["name"] for column in inspect(connection).get_columns("dataset_def")}
            with pytest.raises(IntegrityError, match="not-null"):
                with connection.begin_nested():
                    connection.execute(text("UPDATE dataset_def SET lineage = NULL"))

        schema.upgrade(url)
        assert [row[:5] for row in rows()] == [
            ("dengue-denv1", "denv1", "denv1", "genome", 5000),
            ("edited", "denv3", "denv3", "genome", 5000),
        ]
    finally:
        engine.dispose()
        drop_database(name)


def test_every_sequence_gets_a_count_of_its_a_c_g_and_t_letters_and_keeps_it_up_to_date():
    name = f"{TEST_DATABASE}_acgt"
    url = recreate_database(name)
    engine = create_engine(url)

    def counts() -> dict:
        with engine.begin() as connection:
            return dict(connection.execute(text("SELECT sample_id, acgt_count FROM sample_sequence")).all())

    try:
        schema.upgrade(url, "0014")
        with engine.begin() as connection:
            sample_id = connection.execute(
                text(
                    "INSERT INTO sample (display_name, pathogen, source, geo_status) "
                    "VALUES ('x', 'dengue', 'genbank', 'missing') RETURNING id"
                )
            ).scalar_one()
            connection.execute(
                text("INSERT INTO sample_sequence (sample_id, sequence, length, sha256) VALUES (:id, :seq, 26, 'h')"),
                {"id": sample_id, "seq": "acgtACGTNNNN----RYKMSWBDHV"},
            )

        schema.upgrade(url)
        assert counts() == {sample_id: 8}

        # Cột do database tính: chuỗi đổi thì số đếm đổi theo, không ai phải nhớ cập nhật nó.
        with engine.begin() as connection:
            connection.execute(text("UPDATE sample_sequence SET sequence = 'AAAA'"))
        assert counts() == {sample_id: 4}

        schema.downgrade(url, "0014")
        with engine.begin() as connection:
            columns = {column["name"] for column in inspect(connection).get_columns("sample_sequence")}
        assert "acgt_count" not in columns

        schema.upgrade(url)
        assert counts() == {sample_id: 4}
    finally:
        engine.dispose()
        drop_database(name)


def test_every_sample_already_stored_stays_public_and_unpublished_ones_hold_the_schema_back():
    # Phase 38: cột `published_at` có mặc định `now()`, nên mọi mẫu có trước nó vẫn công khai. Schema cũ không có chỗ
    # ghi "chưa công bố": lùi khi còn mẫu chưa công bố thì chúng hiện ra ở API công khai.
    name = f"{TEST_DATABASE}_published"
    url = recreate_database(name)
    engine = create_engine(url)
    insert = (
        "INSERT INTO sample (display_name, pathogen, source, geo_status) "
        "VALUES ('x', 'dengue', 'submission', 'missing') RETURNING id"
    )
    try:
        schema.upgrade(url, "0015")
        with engine.begin() as connection:
            old = connection.execute(text(insert)).scalar_one()

        # Tới 0017: từ 0018 (Phase 53) hai cột không còn mặc định, câu INSERT này không còn hợp lệ.
        schema.upgrade(url, "0017")
        with engine.begin() as connection:
            assert connection.execute(
                text("SELECT published_at IS NOT NULL FROM sample WHERE id = :id"), {"id": old}
            ).scalar_one()
            new = connection.execute(text(insert)).scalar_one()
            assert connection.execute(
                text("SELECT published_at IS NOT NULL FROM sample WHERE id = :id"), {"id": new}
            ).scalar_one()
            connection.execute(text("UPDATE sample SET published_at = NULL WHERE id = :id"), {"id": new})

        with pytest.raises(RuntimeError, match="1 sample"):
            schema.downgrade(url, "0015")

        with engine.begin() as connection:
            connection.execute(text("UPDATE sample SET published_at = now()"))
        schema.downgrade(url, "0015")
        with engine.begin() as connection:
            columns = {column["name"] for column in inspect(connection).get_columns("sample")}
        assert "published_at" not in columns
    finally:
        engine.dispose()
        drop_database(name)


def test_a_sample_stored_without_a_status_is_refused_and_without_a_publication_date_stays_private():
    # Phase 53 (A2): mặc định `accepted` và `now()` làm một đường ghi quên giá trị thành mẫu công khai.
    name = f"{TEST_DATABASE}_no_defaults"
    url = recreate_database(name)
    engine = create_engine(url)
    columns = "display_name, pathogen, source, geo_status"
    values = "'x', 'dengue', 'genbank', 'missing'"
    try:
        schema.upgrade(url, "0017")
        with engine.begin() as connection:
            before = connection.execute(text(f"INSERT INTO sample ({columns}) VALUES ({values}) RETURNING id"))
            old = before.scalar_one()

        schema.upgrade(url)
        with engine.begin() as connection:
            # Dữ liệu có sẵn giữ nguyên: mẫu cũ vẫn công khai.
            assert connection.execute(
                text("SELECT status, published_at IS NOT NULL FROM sample WHERE id = :id"), {"id": old}
            ).one() == ("accepted", True)
        with pytest.raises(IntegrityError, match="status"), engine.begin() as connection:
            connection.execute(text(f"INSERT INTO sample ({columns}) VALUES ({values})"))
        with engine.begin() as connection:
            private = connection.execute(
                text(f"INSERT INTO sample ({columns}, status) VALUES ({values}, 'accepted') RETURNING published_at")
            ).scalar_one()
        assert private is None

        schema.downgrade(url, "0017")
        with engine.begin() as connection:
            restored = connection.execute(
                text(f"INSERT INTO sample ({columns}) VALUES ({values}) RETURNING status, published_at IS NOT NULL")
            ).one()
            kept = connection.execute(text("SELECT count(*) FROM sample")).scalar_one()
        assert (restored, kept) == (("accepted", True), 3)

        schema.upgrade(url)
        with engine.begin() as connection:
            assert connection.execute(text("SELECT count(*) FROM sample")).scalar_one() == 3
    finally:
        engine.dispose()
        drop_database(name)


def test_models_match_the_migrated_schema(engine):
    # Nếu sửa model mà quên viết migration (hoặc ngược lại), danh sách khác biệt sẽ không rỗng.
    with engine.connect() as connection:
        differences = compare_metadata(MigrationContext.configure(connection), Base.metadata)

    assert differences == []


def test_the_models_declare_every_check_constraint_of_the_migrated_schema(engine):
    # `compare_metadata` không so ràng buộc check: một ràng buộc chỉ có ở migration (hay chỉ ở model) lọt qua test trên.
    # Phase 55 (`sample_placement.qc_status`).
    with engine.connect() as connection:
        rows = connection.execute(
            text(
                "SELECT c.relname, k.conname FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid "
                "WHERE k.contype = 'c' AND c.relnamespace = 'public'::regnamespace AND c.relname <> 'alembic_version'"
            )
        ).all()
    migrated = {(table, name) for table, name in rows}
    declared = {
        (table.name, constraint.name)
        for table in Base.metadata.tables.values()
        for constraint in table.constraints
        if constraint.__class__.__name__ == "CheckConstraint"
    }

    assert migrated == declared
    assert ("sample_placement", "ck_sample_placement_qc_status_known") in declared


def test_the_notes_of_trees_that_left_a_submitted_sample_out_move_to_their_own_table_and_back():
    # M6 (Phase 52): `meta.dropped_from` (danh sách slug) thành bảng `submission_outcome`, lý do `unknown`, gắn với
    # build hiện hành của dataset; downgrade dựng lại danh sách. Slug của dataset đã bị xoá thì không còn gì để nói.
    name = f"{TEST_DATABASE}_outcomes"
    url = recreate_database(name)
    engine = create_engine(url)
    try:
        schema.upgrade(url, "0018")
        with engine.begin() as connection:
            dataset = connection.execute(
                text(
                    "INSERT INTO dataset_def (slug, title, pathogen, serotype, gene, min_length, max_samples) "
                    "VALUES ('dengue-denv1', 'x', 'dengue', 'denv1', 'genome', 5000, 10) RETURNING id"
                )
            ).scalar_one()
            build = connection.execute(
                text("INSERT INTO build (dataset_id, is_current) VALUES (:d, true) RETURNING id"), {"d": dataset}
            ).scalar_one()
            sample = connection.execute(
                text(
                    "INSERT INTO sample (display_name, pathogen, source, status, geo_status, published_at, meta) "
                    "VALUES ('x', 'dengue', 'submission', 'accepted', 'missing', now(), "
                    """'{"note": "giữ", "dropped_from": ["dengue-denv1", "dengue-da-xoa"]}') RETURNING id"""
                )
            ).scalar_one()

        schema.upgrade(url)
        with engine.begin() as connection:
            rows = connection.execute(text("SELECT sample_id, dataset_id, build_id, reason FROM submission_outcome"))
            assert [tuple(row) for row in rows] == [(sample, dataset, build, "unknown")]
            assert connection.execute(text("SELECT meta FROM sample")).scalar_one() == {"note": "giữ"}
            with pytest.raises(IntegrityError, match="reason"):
                with connection.begin_nested():
                    connection.execute(
                        text("UPDATE submission_outcome SET reason = 'because'"),
                    )

        schema.downgrade(url, "0018")
        with engine.begin() as connection:
            assert connection.execute(text("SELECT meta FROM sample")).scalar_one() == {
                "note": "giữ",
                "dropped_from": ["dengue-denv1"],
            }
        assert "submission_outcome" not in table_names(url)
    finally:
        engine.dispose()
        drop_database(name)


def test_the_schedule_keeps_its_checks_and_the_old_role_of_the_fast_worker_is_forgotten():
    # Phase 56 (B4): bảng `schedule_check`; vai `ingest_sample` cũ bị xoá, không thì nó làm hệ thống "degraded" suốt một
    # tuần sau khi worker nhanh đổi sang vai `fast`.
    name = f"{TEST_DATABASE}_schedule_check"
    url = recreate_database(name)
    engine = create_engine(url)
    try:
        schema.upgrade(url, "0020")
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO worker_presence (role, name, seen_at) VALUES "
                    "('all', 'a', now()), ('ingest_sample', 'b', now() - interval '1 hour')"
                )
            )
            dataset = connection.execute(
                text(
                    "INSERT INTO dataset_def (slug, title, pathogen, serotype, gene, min_length, max_samples) "
                    "VALUES ('dengue-denv1', 'x', 'dengue', 'denv1', 'genome', 5000, 10) RETURNING id"
                )
            ).scalar_one()

        schema.upgrade(url)
        with engine.begin() as connection:
            assert connection.execute(text("SELECT role FROM worker_presence")).scalars().all() == ["all"]
            connection.execute(
                text("INSERT INTO schedule_check (dataset_id, checked_at, outcome) VALUES (:d, now(), 'queued')"),
                {"d": dataset},
            )
            with pytest.raises(IntegrityError, match="outcome"):
                with connection.begin_nested():
                    connection.execute(text("UPDATE schedule_check SET outcome = 'maybe'"))
            connection.execute(text("DELETE FROM dataset_def"))
            assert connection.execute(text("SELECT count(*) FROM schedule_check")).scalar_one() == 0

        schema.downgrade(url, "0020")
        assert "schedule_check" not in table_names(url)
    finally:
        engine.dispose()
        drop_database(name)


def test_accounts_keep_their_count_under_a_new_name_and_get_a_table_of_known_browsers():
    # Phase 57 (K10): `failed_since` đổi tên thành `last_failed_at`, giá trị còn nguyên; bảng `trusted_device` xoá theo
    # tài khoản; downgrade đổi tên lại.
    name = f"{TEST_DATABASE}_trusted_device"
    url = recreate_database(name)
    engine = create_engine(url)
    try:
        schema.upgrade(url, "0021")
        with engine.begin() as connection:
            user = connection.execute(
                text(
                    "INSERT INTO app_user (email, display_name, password_hash, role, failed_logins, failed_since) "
                    "VALUES ('lab@example.org', 'x', 'h', 'submitter', 3, '2026-11-05T09:00:00Z') RETURNING id"
                )
            ).scalar_one()

        schema.upgrade(url)
        with engine.begin() as connection:
            row = connection.execute(text("SELECT failed_logins, last_failed_at FROM app_user")).one()
            assert (row[0], row[1].isoformat()) == (3, "2026-11-05T09:00:00+00:00")
            connection.execute(
                text(
                    "INSERT INTO trusted_device (user_id, token_hash, created_at, last_used_at) "
                    "VALUES (:u, :h, now(), now())"
                ),
                {"u": user, "h": "a" * 64},
            )
            with pytest.raises(IntegrityError, match="token_hash"):
                with connection.begin_nested():
                    connection.execute(
                        text(
                            "INSERT INTO trusted_device (user_id, token_hash, created_at, last_used_at) "
                            "VALUES (:u, :h, now(), now())"
                        ),
                        {"u": user, "h": "a" * 64},
                    )
            connection.execute(text("DELETE FROM app_user"))
            assert connection.execute(text("SELECT count(*) FROM trusted_device")).scalar_one() == 0
            connection.execute(
                text(
                    "INSERT INTO app_user (email, display_name, password_hash, role, failed_logins, last_failed_at) "
                    "VALUES ('lab@example.org', 'x', 'h', 'admin', 2, '2026-11-06T09:00:00Z')"
                )
            )

        schema.downgrade(url, "0021")
        assert "trusted_device" not in table_names(url)
        with engine.begin() as connection:
            row = connection.execute(text("SELECT failed_logins, failed_since FROM app_user")).one()
            assert (row[0], row[1].isoformat()) == (2, "2026-11-06T09:00:00+00:00")

        schema.upgrade(url)
        assert "trusted_device" in table_names(url)
    finally:
        engine.dispose()
        drop_database(name)


def test_every_submitter_becomes_a_lab_and_owns_the_samples_they_sent():
    # Phase 58 (L1): mỗi người nộp, và mỗi admin đã từng nộp, thành một phòng tên "Phòng <id>"; mẫu nộp thuộc phòng của
    # người nộp; mẫu GenBank không đổi; downgrade bỏ phòng, quyền về lại theo người.
    name = f"{TEST_DATABASE}_labs"
    url = recreate_database(name)
    engine = create_engine(url)
    try:
        schema.upgrade(url, "0022")
        with engine.begin() as connection:

            def user(email: str, role: str) -> int:
                return connection.execute(
                    text(
                        "INSERT INTO app_user (email, display_name, password_hash, role) "
                        "VALUES (:e, 'Nguyễn Văn A', 'h', :r) RETURNING id"
                    ),
                    {"e": email, "r": role},
                ).scalar_one()

            def sample(source: str, status: str, published: bool) -> int:
                return connection.execute(
                    text(
                        "INSERT INTO sample (display_name, pathogen, source, status, geo_status, published_at) "
                        "VALUES ('x', 'dengue', :s, :st, 'missing', CASE WHEN :p THEN now() END) RETURNING id"
                    ),
                    {"s": source, "st": status, "p": published},
                ).scalar_one()

            sender, quiet, admin_sender, admin = (
                user("sender@example.org", "submitter"),
                user("quiet@example.org", "submitter"),
                user("admin-sender@example.org", "admin"),
                user("admin@example.org", "admin"),
            )
            sent = {
                sample("submission", "accepted", False): sender,
                sample("submission", "hidden", True): sender,
                sample("submission", "accepted", True): admin_sender,
            }
            genbank = sample("genbank", "accepted", True)
            for sample_id, submitter in sent.items():
                connection.execute(
                    text("INSERT INTO submission (sample_id, submitter_id) VALUES (:s, :u)"),
                    {"s": sample_id, "u": submitter},
                )

        schema.upgrade(url)
        with engine.begin() as connection:
            labs = dict(
                connection.execute(text("SELECT u.id, l.name FROM app_user u LEFT JOIN lab l ON l.id = u.lab_id")).all()
            )
            # Tên phòng đi vào bản publish công khai: không lấy tên hay email của người dùng.
            assert labs == {
                sender: f"Phòng {sender}",
                quiet: f"Phòng {quiet}",
                admin_sender: f"Phòng {admin_sender}",
                admin: None,
            }
            owners = dict(
                connection.execute(
                    text("SELECT s.sample_id, u.id FROM submission s JOIN app_user u ON u.lab_id = s.lab_id")
                ).all()
            )
            assert owners == sent
            assert (
                connection.execute(
                    text("SELECT count(*) FROM submission WHERE sample_id = :g"), {"g": genbank}
                ).scalar_one()
                == 0
            )
            keys = connection.execute(text("SELECT name_key FROM lab ORDER BY id")).scalars().all()
            assert keys == [f"phòng {sender}", f"phòng {quiet}", f"phòng {admin_sender}"]
            with pytest.raises(IntegrityError, match="lab_required"):
                with connection.begin_nested():
                    connection.execute(text("UPDATE app_user SET lab_id = NULL WHERE id = :u"), {"u": quiet})
            with pytest.raises(IntegrityError):
                with connection.begin_nested():
                    connection.execute(text("UPDATE submission SET lab_id = NULL"))

        schema.downgrade(url, "0022")
        assert "lab" not in table_names(url)
        with engine.begin() as connection:
            assert dict(connection.execute(text("SELECT sample_id, submitter_id FROM submission")).all()) == sent

        schema.upgrade(url)
        assert "lab" in table_names(url)
    finally:
        engine.dispose()
        drop_database(name)


def test_every_pathogen_already_named_by_a_sample_or_a_dataset_gets_a_row_and_unknown_ones_are_refused_after():
    # Phase 65 (Z7): bảng `pathogen` nhận mọi mã đã có trong `sample` và `dataset_def`, với tên tạm là chính mã đó
    # (`init-db` ghi tên thật từ registry ngay sau); downgrade bỏ bảng và giữ nguyên dữ liệu.
    name = f"{TEST_DATABASE}_pathogens"
    url = recreate_database(name)
    engine = create_engine(url)
    try:
        schema.upgrade(url, "0024")
        with engine.begin() as connection:
            for pathogen in ("dengue", "dengue", "zika"):
                connection.execute(
                    text(
                        "INSERT INTO sample (display_name, pathogen, source, status, geo_status) "
                        "VALUES ('x', :p, 'genbank', 'accepted', 'missing')"
                    ),
                    {"p": pathogen},
                )
            connection.execute(
                text(
                    "INSERT INTO dataset_def (slug, title, pathogen, serotype, gene, min_length, max_samples) "
                    "VALUES ('measles-n450', 'x', 'measles', 'all', 'N450', 400, 10)"
                )
            )

        schema.upgrade(url)
        with engine.begin() as connection:
            rows = connection.execute(text("SELECT id, name_vi, name_en FROM pathogen ORDER BY id")).all()
            assert [tuple(row) for row in rows] == [
                ("dengue", "dengue", "dengue"),
                ("measles", "measles", "measles"),
                ("zika", "zika", "zika"),
            ]
        with pytest.raises(IntegrityError, match="fk_sample_pathogen_pathogen"), engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO sample (display_name, pathogen, source, status, geo_status) "
                    "VALUES ('x', 'rsv', 'genbank', 'accepted', 'missing')"
                )
            )

        schema.downgrade(url, "0024")
        assert "pathogen" not in table_names(url)
        with engine.begin() as connection:
            assert connection.execute(text("SELECT count(*) FROM sample")).scalar_one() == 3

        schema.upgrade(url)
        assert "pathogen" in table_names(url)
    finally:
        engine.dispose()
        drop_database(name)
