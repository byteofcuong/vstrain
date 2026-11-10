"""Phần ráp nối của hệ thống job: lịch dựng cây và nạp dữ liệu, bảng handler theo loại job, vòng lặp worker.

Gói này biết mọi gói nghiệp vụ; hạ tầng hàng đợi (`app.jobs`) thì không biết gói nào (Phase 65,
`tests/test_architecture.py`). Chạy worker: `python -m app.scheduling.worker`.
"""
