from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Cấu hình đọc từ biến môi trường có tiền tố VS_."""

    model_config = SettingsConfigDict(env_prefix="VS_")

    database_url: str = "postgresql+psycopg://vietstrain:vietstrain@db:5432/vietstrain"
    data_dir: str = "/data"
    work_dir: str = "/work"  # thư mục làm việc của job, nằm trên volume của Docker cho nhanh
    tool_threads: int = 8  # số luồng cho Nextclade và IQ-TREE; bằng số CPU đã dùng khi đo baseline
    # RAM mà Snakemake được dùng cho các rule chạy cùng lúc (`--resources mem_mb`, Phase 63). Máy ảo Docker của
    # máy phát triển có 5,79 GB cho cả stack.
    workflow_mem_mb: int = 4500
    work_retention_days: int = 7  # thư mục làm việc của job đã kết thúc được giữ bấy nhiêu ngày để tìm lỗi
    # Dòng nhật ký hành động cũ hơn thế bị xoá khi dọn định kỳ. Ít nhất một ngày: 0 sẽ xoá sạch nhật ký.
    audit_retention_days: int = Field(365, ge=1)
    # Bản publish đã bị thay thế và build cũ được giữ thêm bấy nhiêu ngày, để trình duyệt đang mở chúng còn tải được
    # các cột chưa tải. Ít nhất một ngày.
    publication_retention_days: int = Field(7, ge=1)
    # Số build mới nhất được giữ lại ngoài build hiện hành của mỗi dataset; 0 là chỉ giữ build hiện hành.
    keep_builds: int = Field(5, ge=0)
    # Số mẫu tạm nhiều nhất của một phòng xét nghiệm trên một build (Phase 34; tính theo phòng từ Phase 58,
    # `specs/SPEC-quyen-lab.md`). Mỗi mẫu tạm là một lần chạy Nextclade sau từng lần dựng, và viewer tải mọi mẫu tạm
    # của cây đang xem. Mẫu của phòng khác không chiếm chỗ của phòng này.
    max_placements_per_lab: int = Field(2000, ge=0)
    # Nước nhà của nơi chạy webapp: nước của mẫu nộp, và nước mà bộ nhập GenBank phân giải địa danh tới tỉnh (bộ
    # phân giải chỉ biết tỉnh, thành của Việt Nam). Cây đọc nước nhà của chính dataset (`dataset_def.home_country`).
    home_country: str = Field("Vietnam", min_length=1)
    # Vùng của nước nhà theo cách ghi của ingest Nextstrain (cột `region`): vùng của mẫu nộp trong file đầu vào.
    home_region: str = Field("Asia", min_length=1)
    # Vai của các worker phải có mặt (`all`, `fast` của làn nhanh, hoặc các loại job của worker có `--only`, nối bằng
    # dấu phẩy), cách nhau bởi dấu chấm phẩy. Vai được chờ mà chưa từng báo, hoặc đã bị quên, làm `/api/health` báo
    # "degraded" (503).
    expected_workers: str = "all;fast"
    # Giờ (UTC) mà lịch xếp việc nạp GenBank hằng ngày; mặc định 20 giờ UTC là 3 giờ sáng ở Việt Nam. Rỗng thì tắt.
    ingest_hour_utc: int | None = Field(20, ge=0, le=23)
    # Worker chung có tự dựng lại cây tới hạn không (ADR-010). Stack của test đầu-cuối tắt nó (`off`), để cây của
    # fixture đứng yên trong lúc test (Phase 51); lệnh `schedule-hold` vẫn là cách tạm dừng khi vận hành.
    build_schedule: bool = True
    cookie_secure: bool = False  # cookie phiên chỉ đi qua HTTPS; bật khi triển khai sau HTTPS
    # Tài liệu API (`/api/docs`, `/api/redoc`, `/api/openapi.json`). Bật cho máy phát triển; bản triển khai tắt
    # (`deploy/docker-compose.prod.yml`, Phase 64).
    api_docs: bool = True
    # Thư mục mà service `backup` ghi bản sao lưu (`db/`, `builds/`), mount chỉ đọc vào `api`: băng cảnh báo của admin
    # báo khi bản mới nhất cũ hơn hôm qua (Phase 56). Rỗng: không xét (stack không sao lưu, như stack e2e).
    backup_dir: str | None = None
    # Trần của một lần tải FASTA của phần đang lọc: số mẫu (sau khi bỏ mã trùng) và tổng byte của các chuỗi.
    fasta_max_samples: int = Field(5000, ge=1)
    fasta_max_bytes: int = Field(64 * 1024 * 1024, ge=1)

    @field_validator("ingest_hour_utc", "backup_dir", mode="before")
    @classmethod
    def _empty_is_off(cls, value: object) -> object:
        return None if isinstance(value, str) and not value.strip() else value


settings = Settings()
