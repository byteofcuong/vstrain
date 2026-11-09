"""Worker giữ URL và mật khẩu database trong môi trường của nó; công cụ ngoài (Snakemake, Augur, Nextclade) chạy cùng
UID và chạy mã của workflow đã chép vào repo. Công cụ không nhận các biến đó (`tools.py`), nhưng tiến trình cùng UID
vẫn đọc được `/proc/<pid>/environ` và `/proc/<pid>/mem` của worker. Đánh dấu worker là không "dumpable" thì kernel
chặn cả hai, cùng `ptrace` (Phase 64, Đ4, `specs/SPEC-trien-khai.md`). Tiến trình con lấy lại cờ mặc định khi `exec`.
"""

import ctypes
import sys

PR_SET_DUMPABLE = 4


def forbid_inspection() -> None:
    """Không cho tiến trình khác cùng UID đọc môi trường, bộ nhớ, hay `ptrace` tiến trình này. Chỉ Linux."""
    if not sys.platform.startswith("linux"):
        return
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(PR_SET_DUMPABLE, 0, 0, 0, 0) != 0:
        raise OSError(ctypes.get_errno(), "prctl(PR_SET_DUMPABLE, 0) failed")
