"""Mô hình dữ liệu. Mỗi lát cắt thêm bảng của nó, kèm một migration."""

import datetime as dt
from enum import StrEnum

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Computed,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Identity,
    Index,
    Integer,
    MetaData,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

# Tên ràng buộc cố định để migration gọi đúng tên khi sửa hoặc xoá.
NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


class UnitLevel(StrEnum):
    MACRO_REGION = "macro_region"  # miền: Bắc, Trung, Nam
    REGION = "region"  # vùng kinh tế - xã hội
    PROVINCE = "province"  # đơn vị cấp tỉnh


class AdminUnit(Base):
    """Đơn vị hành chính hoặc vùng, có hiệu lực theo thời gian.

    Nextstrain dùng tên làm khoá và không có khái niệm thời gian. Ở đây mỗi đơn vị có mã riêng; tỉnh của bộ 63
    hết hiệu lực ngày 2025-06-30 và trỏ tới đơn vị kế thừa trong bộ 34 (hiệu lực từ 2025-07-01).
    """

    __tablename__ = "admin_unit"
    __table_args__ = (
        CheckConstraint("level IN ('macro_region', 'region', 'province')", name="level_known"),
        CheckConstraint("(level = 'province') = (unit_set IS NOT NULL)", name="only_provinces_have_a_set"),
    )

    code: Mapped[str] = mapped_column(String(60), primary_key=True)  # mã nội bộ, ví dụ 'vn63:dak-lak'
    level: Mapped[str] = mapped_column(String(20))
    unit_set: Mapped[str | None] = mapped_column(String(10))  # 'vn63' | 'vn34'; vùng và miền không thuộc bộ nào
    name_vi: Mapped[str] = mapped_column(String(100))
    name_en: Mapped[str] = mapped_column(String(100))
    parent_code: Mapped[str | None] = mapped_column(ForeignKey("admin_unit.code"))  # tỉnh -> vùng -> miền
    successor_code: Mapped[str | None] = mapped_column(ForeignKey("admin_unit.code"))
    valid_from: Mapped[dt.date | None] = mapped_column(Date)
    valid_to: Mapped[dt.date | None] = mapped_column(Date)


class PlaceAlias(Base):
    """Một cách viết địa danh, đã chuẩn hoá thành khoá bằng `place_key`, trỏ tới đúng một đơn vị."""

    __tablename__ = "place_alias"

    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    unit_code: Mapped[str] = mapped_column(ForeignKey("admin_unit.code", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20))  # 'name' | 'variant' | 'city'
    source: Mapped[str] = mapped_column(String(20))  # 'seed' | 'admin'
    example: Mapped[str] = mapped_column(String(200))  # một cách viết gốc của khoá, để người đọc hiểu khoá


class SampleStatus(StrEnum):
    RECEIVED = "received"  # vừa nộp, chưa qua kiểm tra chất lượng
    ACCEPTED = "accepted"
    REJECTED = "rejected"  # không qua kiểm tra chất lượng; lý do nằm ở `sample_alignment.error`
    HIDDEN = "hidden"  # admin ẩn


class PathogenDef(Base):
    """Một mầm bệnh mà mẫu và dataset trỏ tới (Phase 65). Cấu hình nằm ở `pathogen.toml` (`app/pathogens/registry.py`);
    bảng này chỉ giữ mã và tên, để database tự từ chối một mã lạ. `init-db` ghi tên từ registry; mầm bệnh đã bỏ khỏi
    registry vẫn giữ dòng của nó khi còn mẫu hay dataset cũ trỏ tới."""

    __tablename__ = "pathogen"

    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    name_vi: Mapped[str] = mapped_column(String(200))
    name_en: Mapped[str] = mapped_column(String(200))


class Sample(Base):
    """Một mẫu: bản ghi GenBank hoặc mẫu do phòng xét nghiệm nộp.

    Nextstrain không có bản ghi theo mẫu ở phía server; ở đây mỗi mẫu là một dòng truy vấn được.
    """

    __tablename__ = "sample"
    __table_args__ = (
        CheckConstraint(
            "geo_status IN ('province', 'region', 'missing', 'unresolved', 'foreign')", name="geo_status_known"
        ),
        CheckConstraint(
            "(date_min IS NULL) = (date_max IS NULL) AND (date_min IS NULL OR date_min <= date_max)",
            name="date_range_valid",
        ),
        CheckConstraint("status IN ('received', 'accepted', 'rejected', 'hidden')", name="status_known"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    # Mã duy nhất mà pipeline được thấy: chỉ có chữ ASCII và số, không phụ thuộc tên do người dùng đặt.
    # Chữ S đứng đầu để công cụ không đọc nhầm thành số; quá bảy chữ số thì không đệm và không cắt.
    internal_id: Mapped[str] = mapped_column(
        String(20),
        Computed("'S' || CASE WHEN id < 10000000 THEN lpad(id::text, 7, '0') ELSE id::text END", persisted=True),
        unique=True,
    )
    display_name: Mapped[str] = mapped_column(String(300))  # tên hiển thị, không bao giờ đưa cho công cụ ngoài
    pathogen: Mapped[str] = mapped_column(ForeignKey("pathogen.id", ondelete="RESTRICT"))
    source: Mapped[str] = mapped_column(String(20))  # 'genbank' | 'submission'
    # Chỉ mẫu 'accepted' là công khai và được vào build. Mẫu nộp bắt đầu ở 'received', rồi thành 'accepted' hoặc
    # 'rejected' sau bước kiểm tra chất lượng; admin đổi được giữa 'accepted' và 'hidden'.
    # Không có mặc định (Phase 53): mọi đường ghi phải nói rõ; một câu INSERT quên cột này thì hỏng.
    status: Mapped[str] = mapped_column(String(20))
    # Lúc mẫu được công bố; rỗng là chưa công bố (Phase 38): chỉ người nộp và admin thấy nó, và nó không vào build.
    # Không có mặc định (Phase 53): một đường ghi quên cột này thì mẫu chưa công bố, tức hỏng về phía an toàn. Bộ nhập
    # GenBank ghi lúc chèn; luồng nộp ghi theo lựa chọn của người nộp.
    published_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    accession: Mapped[str | None] = mapped_column(String(40), unique=True)

    collection_date_raw: Mapped[str | None] = mapped_column(String(40))
    date_min: Mapped[dt.date | None] = mapped_column(Date)  # ngày không trọn vẹn được lưu thành khoảng
    date_max: Mapped[dt.date | None] = mapped_column(Date)

    country: Mapped[str | None] = mapped_column(String(100))
    division_raw: Mapped[str | None] = mapped_column(String(200))  # địa danh gốc, giữ nguyên văn
    location_raw: Mapped[str | None] = mapped_column(String(200))
    admin_unit_code: Mapped[str | None] = mapped_column(ForeignKey("admin_unit.code"), index=True)
    region_code: Mapped[str | None] = mapped_column(ForeignKey("admin_unit.code"), index=True)
    geo_status: Mapped[str] = mapped_column(String(20))

    host: Mapped[str | None] = mapped_column(String(100))
    meta: Mapped[dict] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))  # các trường gốc còn lại
    # Lý do admin ẩn mẫu (Phase 59); chỉ phòng đã nộp và admin thấy; xoá khi hiện lại.
    hidden_reason: Mapped[str | None] = mapped_column(String(500))
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SampleSequence(Base):
    """Chuỗi nucleotide của một mẫu, tách bảng riêng để truy vấn metadata không phải đọc chuỗi."""

    __tablename__ = "sample_sequence"

    sample_id: Mapped[int] = mapped_column(ForeignKey("sample.id", ondelete="CASCADE"), primary_key=True)
    sequence: Mapped[str] = mapped_column(Text)
    length: Mapped[int] = mapped_column(Integer)
    # Để biết chuỗi có đổi không mà không phải so cả chuỗi, và để tìm mẫu có chuỗi giống hệt lúc nộp.
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    # Số A, C, G, T (cả chữ thường): độ dài mà `augur filter --min-length` xét. Database tự tính, nên mọi đường ghi
    # chuỗi (nạp GenBank, nộp mẫu, sửa tay) đều cho cùng một số.
    acgt_count: Mapped[int] = mapped_column(
        Integer, Computed("length(regexp_replace(sequence, '[^ACGTacgt]', '', 'g'))", persisted=True)
    )


class SampleAlignment(Base):
    """Kết quả gióng một mẫu theo reference của lineage, làm một lần lúc nạp mẫu.

    Nextstrain gióng lại toàn bộ ở mỗi lần build (`augur align`, tăng nhanh hơn tuyến tính). Ở đây build chỉ
    ghép các chuỗi đã gióng sẵn.
    """

    __tablename__ = "sample_alignment"
    __table_args__ = (
        CheckConstraint("status IN ('aligned', 'failed')", name="status_known"),
        CheckConstraint("(status = 'aligned') = (aligned_sequence IS NOT NULL)", name="aligned_has_sequence"),
    )

    sample_id: Mapped[int] = mapped_column(ForeignKey("sample.id", ondelete="CASCADE"), primary_key=True)
    lineage: Mapped[str] = mapped_column(String(40), index=True)
    status: Mapped[str] = mapped_column(String(20))
    aligned_sequence: Mapped[str | None] = mapped_column(Text)  # dài đúng bằng reference, phần chèn đã bị bỏ
    valid_nt: Mapped[int | None] = mapped_column(Integer)  # số A, C, G, T; quyết định mẫu có vào build không
    coverage: Mapped[float | None] = mapped_column(Float)
    substitutions: Mapped[int | None] = mapped_column(Integer)
    deletions: Mapped[int | None] = mapped_column(Integer)
    insertions: Mapped[int | None] = mapped_column(Integer)
    missing: Mapped[int | None] = mapped_column(Integer)
    error: Mapped[str | None] = mapped_column(Text)
    sequence_sha256: Mapped[str] = mapped_column(String(64))  # chuỗi thô lúc gióng; khác đi thì phải gióng lại
    tool: Mapped[str] = mapped_column(String(60))
    aligned_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class DatasetDef(Base):
    """Một dataset: quy tắc chọn mẫu có trần. Mỗi lần dựng cây theo quy tắc này là một `Build`.

    Trần số mẫu là cách giữ thời gian build trong tầm kiểm soát: `augur refine` chạy một luồng và chiếm
    65-74% thời gian, nên thay vì một cây thật lớn, hệ thống dựng nhiều dataset vừa phải và chạy song song.
    """

    __tablename__ = "dataset_def"
    # Slug được dùng làm tên thư mục khi publish.
    __table_args__ = (
        CheckConstraint("slug ~ '^[a-z0-9][a-z0-9-]*$'", name="slug_is_path_safe"),
        CheckConstraint(
            "build_interval_hours IS NULL OR build_interval_hours BETWEEN 1 AND 8760", name="build_interval_in_range"
        ),
        CheckConstraint(
            "lineage IS NULL OR (lineage = serotype AND gene = 'genome')",
            name="lineage_is_the_serotype_of_a_genome_tree",
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    slug: Mapped[str] = mapped_column(String(60), unique=True)  # tên trong URL, ví dụ 'dengue-denv1'
    title: Mapped[str] = mapped_column(String(200))
    pathogen: Mapped[str] = mapped_column(ForeignKey("pathogen.id", ondelete="RESTRICT"))
    # Đích của workflow mà dataset dựng: `serotype` (hay "all") × `gene` (ví dụ "genome", "E").
    serotype: Mapped[str] = mapped_column(String(40))
    gene: Mapped[str] = mapped_column(String(40))
    # Số A, C, G, T tối thiểu của một chuỗi để được chọn vào cây (`filter.min_length` của workflow).
    min_length: Mapped[int] = mapped_column(Integer)
    # Chỉ để tương thích: serotype của cây genome một serotype, `None` với cây khác. Mẫu nộp được gắn tạm vào cây
    # genome cùng serotype (`app/submissions/placement.py`).
    lineage: Mapped[str | None] = mapped_column(String(40))
    max_samples: Mapped[int] = mapped_column(Integer)
    home_country: Mapped[str] = mapped_column(String(100), server_default="Vietnam")
    # Phần tối thiểu dành cho mẫu bối cảnh thế giới, để cây vẫn cho thấy mẫu trong nước nằm ở đâu.
    min_context_share: Mapped[float] = mapped_column(Float, server_default=text("0.25"))
    # Số giờ giữa hai lần build tự động; `None` là chỉ build khi có người yêu cầu.
    build_interval_hours: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Build(Base):
    """Một lần dựng cây của một dataset. Mỗi dataset có nhiều nhất một build hiện hành."""

    __tablename__ = "build"
    __table_args__ = (
        Index("uq_build_current_per_dataset", "dataset_id", unique=True, postgresql_where=text("is_current")),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    dataset_id: Mapped[int] = mapped_column(ForeignKey("dataset_def.id", ondelete="CASCADE"), index=True)
    # Trạng thái không lưu riêng: đã publish (có `path`) là xong, chưa thì theo trạng thái của job.
    job_id: Mapped[int | None] = mapped_column(ForeignKey("job.id", ondelete="SET NULL"))
    is_current: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    sample_count: Mapped[int | None] = mapped_column(Integer)
    content_hash: Mapped[str | None] = mapped_column(String(64))
    # Hash của những gì cây được dựng từ (mẫu nào, ngày nào, chuỗi nào): lịch build so nó để biết có cần dựng lại.
    inputs_hash: Mapped[str | None] = mapped_column(String(64))
    path: Mapped[str | None] = mapped_column(String(300))  # thư mục đã publish, tương đối so với thư mục builds
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))  # cây dựng xong
    published_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))  # lần publish gần nhất


class BuildSample(Base):
    """Mẫu nào nằm trong build nào, và vì sao được chọn."""

    __tablename__ = "build_sample"

    build_id: Mapped[int] = mapped_column(ForeignKey("build.id", ondelete="CASCADE"), primary_key=True)
    sample_id: Mapped[int] = mapped_column(ForeignKey("sample.id"), primary_key=True, index=True)
    role: Mapped[str] = mapped_column(String(20))  # 'home' | 'context'


class JobStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"  # admin huỷ khi job còn chờ hoặc đang chạy


class Job(Base):
    """Một việc chạy nền. Bảng này chính là hàng đợi: worker lấy dòng `queued` bằng FOR UPDATE SKIP LOCKED."""

    __tablename__ = "job"
    __table_args__ = (
        CheckConstraint("status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')", name="status_known"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    kind: Mapped[str] = mapped_column(String(40))  # tên handler trong worker
    params: Mapped[dict] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    status: Mapped[str] = mapped_column(String(20), server_default=JobStatus.QUEUED.value, index=True)
    priority: Mapped[int] = mapped_column(Integer, server_default=text("0"))  # số lớn hơn được lấy trước
    result: Mapped[dict | None] = mapped_column(JSONB)
    error: Mapped[str | None] = mapped_column(Text)
    worker: Mapped[str | None] = mapped_column(String(100))
    # Job hỏng mà job này là lần chạy lại; mỗi job hỏng chỉ được chạy lại một lần.
    retry_of: Mapped[int | None] = mapped_column(ForeignKey("job.id", ondelete="SET NULL"), unique=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    started_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    heartbeat_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))  # worker báo còn sống
    finished_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))


class JobStep(Base):
    """Một bước của job, ghi ngay khi bắt đầu để giao diện thấy tiến độ khi job còn chạy."""

    __tablename__ = "job_step"
    __table_args__ = (UniqueConstraint("job_id", "position"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    job_id: Mapped[int] = mapped_column(ForeignKey("job.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer)  # thứ tự của bước trong job, từ 1
    name: Mapped[str] = mapped_column(String(60))
    status: Mapped[str] = mapped_column(String(20))  # 'running' | 'succeeded' | 'failed' | 'cancelled'
    started_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    metrics: Mapped[dict] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))  # thời gian, CPU, bộ nhớ
    log_tail: Mapped[str | None] = mapped_column(Text)


class UserRole(StrEnum):
    SUBMITTER = "submitter"  # nộp mẫu và xem mẫu của mình
    ADMIN = "admin"  # thêm quyền chạy build, xem job, sửa địa danh


class Lab(Base):
    """Một phòng xét nghiệm (Phase 58): mẫu nộp thuộc về phòng, không thuộc về tài khoản đã gửi nó.

    `name_key` là tên đã chuẩn hoá NFC rồi `casefold` (`app.accounts.labs.name_key`): hai tên chỉ khác chữ hoa hay
    cách dựng dấu là một phòng. Tính ở Python vì `lower()` của PostgreSQL theo locale của database.
    """

    __tablename__ = "lab"

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    name: Mapped[str] = mapped_column(String(100))  # công khai: cột "Phòng nộp mẫu" của bản publish
    name_key: Mapped[str] = mapped_column(String(400), unique=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AppUser(Base):
    """Một tài khoản. Khách không có dòng nào ở đây: mọi dữ liệu đã publish đều xem được mà không cần đăng nhập."""

    __tablename__ = "app_user"
    __table_args__ = (
        CheckConstraint("role IN ('submitter', 'admin')", name="role_known"),
        # Email là khoá đăng nhập; lưu chữ thường để hai cách viết hoa không thành hai tài khoản.
        CheckConstraint("email = lower(email)", name="email_is_lowercase"),
        # Người nộp luôn thuộc một phòng; admin có thể không (Phase 58).
        CheckConstraint("role = 'admin' OR lab_id IS NOT NULL", name="lab_required"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    display_name: Mapped[str] = mapped_column(String(100))
    password_hash: Mapped[str] = mapped_column(Text)  # chuỗi tự mô tả của `accounts.passwords`, không bao giờ rời DB
    role: Mapped[str] = mapped_column(String(20))
    is_locked: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))  # do admin khoá
    # Chuỗi lần sai mật khẩu từ trình duyệt lạ và từ form đổi mật khẩu (Phase 57): số lần, giờ của lần sai gần nhất,
    # và lúc hết thời gian phải chờ (`accounts.service.wait_after`).
    failed_logins: Mapped[int] = mapped_column(Integer, server_default=text("0"))
    last_failed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    locked_until: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    # Phòng của tài khoản; đổi phòng không mang mẫu theo (mẫu thuộc `submission.lab_id`).
    lab_id: Mapped[int | None] = mapped_column(ForeignKey("lab.id", ondelete="RESTRICT"), index=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TrustedDevice(Base):
    """Một trình duyệt đã đăng nhập đúng vào một tài khoản (Phase 57): nó có bộ đếm lần sai riêng, nên kẻ dò mật khẩu từ
    nơi khác không làm chủ tài khoản phải chờ. DB chỉ giữ SHA-256 của token trong cookie `vs_device`."""

    __tablename__ = "trusted_device"

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("app_user.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))
    failed_logins: Mapped[int] = mapped_column(Integer, server_default=text("0"))
    last_failed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    locked_until: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))


class UserSession(Base):
    """Một phiên đăng nhập. DB chỉ giữ SHA-256 của token; token thật chỉ nằm trong cookie của trình duyệt."""

    __tablename__ = "user_session"

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("app_user.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_seen_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Submission(Base):
    """Một lần nộp mẫu: phòng nào sở hữu, ai nộp, và job nào đang xử lý nó. Mỗi lần nộp là đúng một mẫu."""

    __tablename__ = "submission"

    sample_id: Mapped[int] = mapped_column(ForeignKey("sample.id", ondelete="CASCADE"), primary_key=True)
    # Không xoá được tài khoản đã nộp mẫu: admin khoá tài khoản chứ không xoá, để mẫu luôn có người chịu trách nhiệm.
    # Chỉ để biết ai đã nộp; quyền tính theo `lab_id` (`app/ownership.py`).
    submitter_id: Mapped[int] = mapped_column(ForeignKey("app_user.id"), index=True)
    # Phòng sở hữu mẫu, ghi lúc nộp (Phase 58).
    lab_id: Mapped[int] = mapped_column(ForeignKey("lab.id", ondelete="RESTRICT"), index=True)
    job_id: Mapped[int | None] = mapped_column(ForeignKey("job.id", ondelete="SET NULL"))
    # Vì sao mẫu không qua kiểm tra chất lượng: một mã để giao diện dịch, và một câu cho người đọc log.
    reject_code: Mapped[str | None] = mapped_column(String(40))
    reject_message: Mapped[str | None] = mapped_column(Text)
    # Metadata riêng của phòng (Phase 59): ở bảng này, không ở `sample`, nên không bao giờ vào bản publish, file
    # metadata của workflow hay hash đầu vào; chỉ phòng đã nộp và admin thấy.
    district: Mapped[str | None] = mapped_column(String(100))  # quận, huyện
    lab_code: Mapped[str | None] = mapped_column(String(60))  # mã mẫu của phòng
    sent_by: Mapped[str | None] = mapped_column(String(200))  # đơn vị gửi mẫu
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class OutcomeReason(StrEnum):
    """Vì sao lần dựng gần nhất của một cây không có một mẫu nộp đã công bố và đủ điều kiện (Phase 52)."""

    NO_ROOM = "no_room"  # vượt phần dành cho mẫu trong nước; mẫu công bố trước được ưu tiên
    GENE_CUT = "gene_cut"  # cây một gen: không cắt được đoạn gen đó
    FILTERED = "filtered"  # `augur filter` loại
    CLOCK_FILTER = "clock_filter"  # `augur refine --clock-filter-iqd` loại: lệch xa đường thời gian của cây
    UNKNOWN = "unknown"  # bị loại ở bước khác, hay workflow không để lại file để dò


class SubmissionOutcome(Base):
    """Một cây mà lần dựng gần nhất không có mẫu nộp này, và vì sao. Mẫu thành tip thì không có dòng nào."""

    __tablename__ = "submission_outcome"
    __table_args__ = (
        CheckConstraint(
            "reason IN (" + ", ".join(f"'{reason.value}'" for reason in OutcomeReason) + ")", name="reason_known"
        ),
    )

    sample_id: Mapped[int] = mapped_column(ForeignKey("sample.id", ondelete="CASCADE"), primary_key=True)
    dataset_id: Mapped[int] = mapped_column(
        ForeignKey("dataset_def.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    # Lần dựng đã bỏ mẫu; build bị dọn thì rỗng, câu trả lời vẫn đúng cho tới lần dựng sau.
    build_id: Mapped[int | None] = mapped_column(ForeignKey("build.id", ondelete="SET NULL"), index=True)
    reason: Mapped[str] = mapped_column(String(20))
    recorded_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SamplePlacement(Base):
    """Chỗ một mẫu được Nextclade gắn tạm vào cây của một build, trong lúc chờ lần build có mẫu đó.

    Các tên node là tên trong cây của chính build ấy; build khác thì phải đặt lại.
    """

    __tablename__ = "sample_placement"
    __table_args__ = (CheckConstraint("qc_status IN ('good', 'mediocre', 'bad')", name="qc_status_known"),)

    sample_id: Mapped[int] = mapped_column(ForeignKey("sample.id", ondelete="CASCADE"), primary_key=True)
    build_id: Mapped[int] = mapped_column(ForeignKey("build.id", ondelete="CASCADE"), primary_key=True, index=True)
    parent_node: Mapped[str] = mapped_column(String(100))  # node gần nhất phía trên mẫu mà cây của build có
    branch_node: Mapped[str | None] = mapped_column(String(100))  # node mà cành dẫn tới nó bị chẻ để gắn mẫu
    attach_div: Mapped[float] = mapped_column(Float)  # độ phân kỳ tại điểm gắn
    div: Mapped[float] = mapped_column(Float)  # độ phân kỳ của mẫu
    private_mutations: Mapped[int] = mapped_column(Integer)  # số thay thế nucleotide riêng của mẫu so với chỗ gắn
    clade: Mapped[str | None] = mapped_column(String(60))
    # QC của Nextclade theo cấu hình của dataset (Phase 55); rỗng: gắn trước khi có QC, hay mầm bệnh không có QC.
    qc_status: Mapped[str | None] = mapped_column(String(20))
    placed_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AuditLog(Base):
    """Nhật ký hành động: ai làm gì, lúc nào. Chỉ thêm, không sửa; không bao giờ chứa mật khẩu hay token."""

    __tablename__ = "audit_log"

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), index=True)
    # Người làm; tài khoản bị xoá thì dòng nhật ký vẫn còn.
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("app_user.id", ondelete="SET NULL"), index=True)
    action: Mapped[str] = mapped_column(String(60))  # ví dụ 'login', 'sample_submitted'
    subject: Mapped[str | None] = mapped_column(String(100))  # thứ bị tác động, ví dụ 'sample:S0000123'
    detail: Mapped[dict] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))


class WorkerPresence(Base):
    """Lần gần nhất thấy một worker còn sống, theo vai: `all`, hoặc các loại job mà worker có `--only` nhận.

    Mỗi vai một dòng, nên khởi động lại worker ghi đè chứ không thêm dòng; `/api/health` đọc bảng này.
    """

    __tablename__ = "worker_presence"

    role: Mapped[str] = mapped_column(String(200), primary_key=True)
    name: Mapped[str] = mapped_column(String(100))  # tiến trình báo gần nhất ('host:pid'); không hiện ở API
    seen_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ScheduleHold(Base):
    """Lịch tự động tạm dừng tới `until` (Phase 46): không xếp job dựng cây hay job nạp nào. Tối đa một dòng."""

    __tablename__ = "schedule_hold"
    __table_args__ = (CheckConstraint("id = 1", name="one_row"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, server_default=text("1"), autoincrement=False)
    until: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))
    reason: Mapped[str] = mapped_column(String(200))
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CheckOutcome(StrEnum):
    """Kết quả của lượt xét lịch build gần nhất cho một dataset (Phase 56)."""

    QUEUED = "queued"  # đã xếp job dựng cây
    UNCHANGED = "unchanged"  # tập mẫu sẽ chọn cho cùng hash với cây hiện hành
    NO_SAMPLES = "no_samples"  # không có mẫu nào để chọn
    TOO_SOON = "too_soon"  # chưa hết `build_interval_hours` kể từ lần thử gần nhất
    WAITING = "waiting"  # đã có job dựng cây đang chờ hay đang chạy
    NOT_BUILDABLE = "not_buildable"  # workflow không có đích cho dataset


class ScheduleCheck(Base):
    """Lượt xét lịch build gần nhất của một dataset (Phase 56): admin thấy lịch đang làm gì, và lịch không tính lại tập
    mẫu mỗi phút cho dataset vừa được thấy là không đổi."""

    __tablename__ = "schedule_check"
    __table_args__ = (
        CheckConstraint(
            "outcome IN (" + ", ".join(f"'{outcome.value}'" for outcome in CheckOutcome) + ")", name="outcome_known"
        ),
    )

    dataset_id: Mapped[int] = mapped_column(ForeignKey("dataset_def.id", ondelete="CASCADE"), primary_key=True)
    checked_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))
    # Lần gần nhất lịch tính tập mẫu (và hash) cho dataset; `None` khi chưa tính lần nào.
    computed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    outcome: Mapped[str] = mapped_column(String(20))
    inputs_hash: Mapped[str | None] = mapped_column(String(64))


class SignalKind(StrEnum):
    """Loại tín hiệu giám sát (Phase 75, `specs/SPEC-tin-hieu-giam-sat.md`)."""

    NEW_LINEAGE = "new_lineage"  # một cặp (tỉnh, dòng) lần đầu có trong dataset
    LONG_BRANCH = "long_branch"  # mẫu nộp gắn tạm với cành từ ngưỡng của cây


class LineageSeen(Base):
    """Một cặp (tỉnh, dòng) đã có trong bản hiện hành của dataset (Phase 75): mốc để biết cặp nào là lần đầu."""

    __tablename__ = "lineage_seen"

    dataset_id: Mapped[int] = mapped_column(ForeignKey("dataset_def.id", ondelete="CASCADE"), primary_key=True)
    unit_code: Mapped[str] = mapped_column(ForeignKey("admin_unit.code"), primary_key=True)
    lineage: Mapped[str] = mapped_column(String(60), primary_key=True)
    # Build đầu tiên có cặp này; build bị dọn thì rỗng, cặp vẫn là đã thấy.
    first_build_id: Mapped[int | None] = mapped_column(ForeignKey("build.id", ondelete="SET NULL"), index=True)
    first_seen_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SurveillanceSignal(Base):
    """Một tín hiệu giám sát (Phase 75): ai thấy nó là ai thấy mẫu của nó, tính lúc đọc."""

    __tablename__ = "surveillance_signal"
    __table_args__ = (
        CheckConstraint("kind IN (" + ", ".join(f"'{kind.value}'" for kind in SignalKind) + ")", name="kind_known"),
        Index(
            "uq_surveillance_signal_long_branch",
            "dataset_id",
            "sample_id",
            unique=True,
            postgresql_where=text("kind = 'long_branch'"),
        ),
        Index(
            "uq_surveillance_signal_new_lineage",
            "dataset_id",
            "unit_code",
            "lineage",
            "sample_id",
            unique=True,
            postgresql_where=text("kind = 'new_lineage'"),
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    dataset_id: Mapped[int] = mapped_column(ForeignKey("dataset_def.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    sample_id: Mapped[int] = mapped_column(ForeignKey("sample.id", ondelete="CASCADE"), index=True)
    build_id: Mapped[int | None] = mapped_column(ForeignKey("build.id", ondelete="SET NULL"), index=True)
    unit_code: Mapped[str | None] = mapped_column(ForeignKey("admin_unit.code"))
    lineage: Mapped[str | None] = mapped_column(String(60))
    branch_substitutions: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
