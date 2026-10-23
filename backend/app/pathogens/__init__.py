"""Cấu hình mầm bệnh: reference cho mẫu nộp, workflow dựng cây, dataset mặc định.

Mọi tham số của công cụ ngoài nằm trong repo (`app/pathogens/<id>/pathogen.toml`) và đi qua review. Không tham số
nào lấy từ request. Nguồn của các file dữ liệu ghi ở `app/pathogens/dengue/NGUON.md`.
"""

from app.pathogens.lineage import Lineage
from app.pathogens.registry import Pathogen, get_lineage, get_pathogen

__all__ = ["Lineage", "Pathogen", "get_lineage", "get_pathogen"]
