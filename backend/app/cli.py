"""Lệnh quản trị: `python -m app.cli <lệnh>`."""

import argparse
import dataclasses
import datetime as dt
import getpass
import json
import sys
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app import schema
from app.accounts import labs
from app.accounts import service as accounts
from app.build.datasets import seed_datasets, seed_pathogens
from app.build.selection import NotBuildable
from app.db import SessionLocal
from app.geo.seed import seed_geo
from app.jobs import queue
from app.jobs.republish import queue_republish
from app.models import Build, Job, JobStep
from app.samples.importer import import_genbank
from app.samples.report import geo_report
from app.scheduling import schedule
from app.scheduling.schedule import BUILD_JOB, BuildAlreadyWaiting, request_build
from app.submissions.genotype import queue_genotype
from app.submissions.ingest import queue_gene_coverage


def run_seed_geo(_args: argparse.Namespace) -> None:
    with SessionLocal.begin() as session:
        counts = seed_geo(session)
    print(f"Đã nạp {counts['units']} đơn vị và {counts['aliases']} tên thay thế.")


def init_db(args: argparse.Namespace) -> None:
    """Đưa schema lên phiên bản mới nhất, nạp dữ liệu địa danh và dataset mặc định; chạy lại nhiều lần vẫn an toàn."""
    schema.upgrade()
    run_seed_geo(args)
    with SessionLocal.begin() as session:
        # Dataset trỏ tới mầm bệnh của nó (khoá ngoại, Phase 65): mầm bệnh trước.
        seed_pathogens(session)
        created = seed_datasets(session)
    print(f"Đã tạo {created} dataset mặc định.")
    with SessionLocal.begin() as session:
        # Mẫu nộp đã nhận trước Phase 54 chưa có độ phủ gen: tính bù bằng một job (cần Nextclade, chạy ở worker).
        if queue_gene_coverage(session):
            print("Đã xếp job tính độ phủ gen cho mẫu nộp cũ.")
        # Mẫu nộp chưa được gán genotype (nhận trước Phase 72, hay lần gán trước hỏng).
        if queue_genotype(session):
            print("Đã xếp job gán genotype cho mẫu nộp.")


def run_import_genbank(args: argparse.Namespace) -> None:
    with SessionLocal() as session:
        # Như job nạp: đổi tên hay địa danh của một tip thì xếp publish lại cây có nó, cùng commit (Phase 53).
        report = import_genbank(
            session,
            args.metadata,
            args.sequences,
            pathogen=args.pathogen,
            before_commit=lambda changed: queue_republish(session, changed),
        )
    summary = dataclasses.asdict(report) | {"changed": len(report.changed)}
    json.dump(summary, sys.stdout, ensure_ascii=False, indent=2)
    print()


def run_geo_report(args: argparse.Namespace) -> None:
    with SessionLocal() as session:
        report = geo_report(session, pathogen=args.pathogen)
    json.dump(report, sys.stdout, ensure_ascii=False, indent=2)
    print()


def enqueue_job(session: Session, kind: str, params: Any, *, priority: int) -> Job:
    """Xếp một job từ dòng lệnh. Job dựng cây đi qua `request_build`, như nút "Dựng ngay" và như lịch.

    Nhờ vậy lệnh này không xếp được job dựng cây thứ hai cho một dataset đang có một job chưa xong.
    """
    if not isinstance(params, dict):
        raise ValueError("--params must be a JSON object")
    if kind == BUILD_JOB:
        slug = params.get("dataset")
        if not isinstance(slug, str):
            raise LookupError('A build needs the slug of a dataset: --params \'{"dataset": "..."}\'')
        return request_build(session, slug, priority=priority)
    return queue.enqueue(session, kind, params, priority=priority)


def run_enqueue(args: argparse.Namespace) -> None:
    try:
        with SessionLocal.begin() as session:
            job = enqueue_job(session, args.kind, json.loads(args.params), priority=args.priority)
            print(job.id)
    except (LookupError, ValueError, BuildAlreadyWaiting, NotBuildable) as refused:
        raise SystemExit(str(refused)) from None


def enqueue_republish(session: Session) -> list[int]:
    """Xếp một job publish lại cho build hiện hành của mỗi dataset (ví dụ sau khi đổi định dạng publish)."""
    current = session.scalars(select(Build.id).where(Build.is_current).order_by(Build.id)).all()
    return [queue.enqueue(session, "publish_build", {"build_id": build_id}).id for build_id in current]


def run_republish(args: argparse.Namespace) -> None:
    with SessionLocal.begin() as session:
        for job_id in enqueue_republish(session):
            print(job_id)


def run_job(args: argparse.Namespace) -> None:
    """In một job cùng các bước của nó, để theo dõi từ dòng lệnh."""
    with SessionLocal() as session:
        job = session.get(Job, args.id)
        if job is None:
            sys.exit(f"Không có job {args.id}")
        steps = session.scalars(select(JobStep).filter_by(job_id=job.id).order_by(JobStep.position))
        report = {
            "id": job.id,
            "kind": job.kind,
            "status": job.status,
            "params": job.params,
            "result": job.result,
            "error": job.error,
            "worker": job.worker,
            "seconds": (job.finished_at - job.started_at).total_seconds() if job.finished_at else None,
            "steps": [{"name": step.name, "status": step.status, **step.metrics} for step in steps],
        }
    json.dump(report, sys.stdout, ensure_ascii=False, indent=2)
    print()


def run_create_user(args: argparse.Namespace) -> None:
    """Tạo một tài khoản. Mật khẩu không nhận qua tham số dòng lệnh, vì tham số nằm trong danh sách tiến trình."""
    if args.password_stdin:
        # Đọc byte rồi tự giải mã: mật khẩu tiếng Việt không phụ thuộc bảng mã mặc định của terminal.
        try:
            password = sys.stdin.buffer.readline().decode("utf-8").rstrip("\r\n")
        except UnicodeDecodeError:
            # Thà dừng còn hơn băm một chuỗi khác với thứ người dùng sẽ gõ lúc đăng nhập.
            sys.exit("Mật khẩu đọc từ stdin không phải UTF-8. Bỏ --password-stdin để gõ mật khẩu trực tiếp.")
    else:
        password = getpass.getpass("Mật khẩu: ")
        if getpass.getpass("Nhập lại mật khẩu: ") != password:
            sys.exit("Hai lần nhập mật khẩu không giống nhau.")
    try:
        with SessionLocal.begin() as session:
            # Phòng theo tên, chưa có thì tạo (Phase 58); không có `--lab` thì người nộp có phòng riêng.
            lab = labs.find_or_create_lab(session, args.lab) if args.lab is not None else None
            user = accounts.create_user(
                session,
                email=args.email,
                display_name=args.name,
                password=password,
                role=args.role,
                lab_id=lab.id if lab else None,
            )
            lab_name = labs.lab_names(session, {user.lab_id}).get(user.lab_id) if user.lab_id else None
    except ValueError as error:
        sys.exit(f"Không tạo được tài khoản: {error}")
    where = f", phòng {lab_name}" if lab_name else ""
    print(f"Đã tạo tài khoản {user.email} với vai trò {user.role}{where}.")


def run_unlock_user(args: argparse.Namespace) -> None:
    """Mở khoá một tài khoản như admin bấm "Mở khoá" (Phase 57): khi không còn admin nào đăng nhập được."""
    try:
        with SessionLocal.begin() as session:
            user = accounts.unlock_by_email(session, args.email)
            email = user.email
    except accounts.UserNotFound:
        sys.exit("Không có tài khoản nào dùng email này.")
    print(f"Đã mở khoá {email}: không còn bị khoá hay phải chờ.")


_LOCK_NOT_AVAILABLE = "55P03"
_LOCK_TIMED_OUT = "A scheduling pass held the schedule lock too long; nothing was changed"


def _timed_out(error: OperationalError) -> bool:
    """Lỗi là do quá `lock_timeout`, không phải mất kết nối hay lỗi khác của database."""
    return getattr(error.orig, "sqlstate", None) == _LOCK_NOT_AVAILABLE


def run_schedule_hold(args: argparse.Namespace) -> None:
    """Tạm dừng lịch tự động (Phase 46); e2e gọi lệnh này lúc bắt đầu, với `--keep-other`."""
    try:
        with SessionLocal.begin() as session:
            until = schedule.hold_schedule(
                session, dt.datetime.now(dt.UTC), args.minutes, args.reason, keep_other=args.keep_other
            )
    except ValueError as refused:
        raise SystemExit(str(refused)) from None
    except OperationalError as error:
        if not _timed_out(error):
            raise
        raise SystemExit(_LOCK_TIMED_OUT) from None
    print(f"Schedule held until {until.isoformat()}")


def run_schedule_release(args: argparse.Namespace) -> None:
    try:
        with SessionLocal.begin() as session:
            released = schedule.release_schedule(session, reason=args.reason)
    except OperationalError as error:
        if not _timed_out(error):
            raise
        raise SystemExit(_LOCK_TIMED_OUT) from None
    print("Schedule released" if released else "Nothing to release")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="python -m app.cli", description="Lệnh quản trị VStrain")
    commands = parser.add_subparsers(dest="command", required=True)

    commands.add_parser("init-db", help="chạy migration rồi nạp dữ liệu địa danh").set_defaults(run=init_db)
    commands.add_parser("seed-geo", help="nạp hoặc cập nhật đơn vị hành chính và tên thay thế").set_defaults(
        run=run_seed_geo
    )

    genbank = commands.add_parser("import-genbank", help="nhập bản ghi GenBank từ kết quả ingest của Nextstrain")
    genbank.add_argument("--metadata", type=Path, required=True, help="file metadata TSV")
    genbank.add_argument("--sequences", type=Path, required=True, help="file FASTA, tên chuỗi là accession")
    genbank.add_argument("--pathogen", default="dengue")
    genbank.set_defaults(run=run_import_genbank)

    report = commands.add_parser("geo-report", help="thống kê mức gán địa danh của mẫu Việt Nam (JSON)")
    report.add_argument("--pathogen", help="chỉ mẫu của mầm bệnh này, ví dụ dengue")
    report.set_defaults(run=run_geo_report)

    enqueue = commands.add_parser("enqueue", help="xếp một job vào hàng đợi, in ra mã job")
    enqueue.add_argument("kind", help="loại job, ví dụ tool_versions")
    enqueue.add_argument("--params", default="{}", help="tham số của job, dạng JSON")
    enqueue.add_argument("--priority", type=int, default=0)
    enqueue.set_defaults(run=run_enqueue)

    commands.add_parser(
        "republish", help="publish lại build hiện hành của mọi dataset (sau khi đổi định dạng publish), in mã các job"
    ).set_defaults(run=run_republish)

    job = commands.add_parser("job", help="xem một job và các bước của nó (JSON)")
    job.add_argument("id", type=int)
    job.set_defaults(run=run_job)

    user = commands.add_parser("create-user", help="tạo một tài khoản; mật khẩu được hỏi, hoặc đọc từ stdin")
    user.add_argument("--email", required=True)
    user.add_argument("--name", required=True, help="tên hiển thị")
    user.add_argument("--role", choices=["submitter", "admin"], default="submitter")
    user.add_argument("--lab", help="tên phòng xét nghiệm (chưa có thì tạo); bỏ trống thì người nộp có phòng riêng")
    user.add_argument("--password-stdin", action="store_true", help="đọc mật khẩu từ dòng đầu của stdin")
    user.set_defaults(run=run_create_user)

    unlock = commands.add_parser("unlock-user", help="mở khoá một tài khoản, gỡ cả thời gian chờ vì nhập sai")
    unlock.add_argument("--email", required=True)
    unlock.set_defaults(run=run_unlock_user)

    hold = commands.add_parser("schedule-hold", help="tạm dừng lịch dựng cây và lịch nạp trong một số phút")
    hold.add_argument("--minutes", type=int, required=True, help=f"1 tới {schedule.HOLD_MAX_MINUTES}")
    hold.add_argument("--reason", required=True, help=f"tối đa {schedule.HOLD_REASON_CHARS} ký tự")
    hold.add_argument(
        "--keep-other", action="store_true", help="không thay một lần tạm dừng còn hiệu lực mang lý do khác"
    )
    hold.set_defaults(run=run_schedule_hold)

    release = commands.add_parser("schedule-release", help="gỡ tạm dừng lịch")
    release.add_argument("--reason", help="chỉ gỡ khi lý do của lần tạm dừng đúng bằng chuỗi này")
    release.set_defaults(run=run_schedule_release)

    args = parser.parse_args(argv)
    args.run(args)


if __name__ == "__main__":
    main()
