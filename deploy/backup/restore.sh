#!/bin/sh
# Khôi phục một bản `pg_dump -Fc` vào một database riêng (mặc định `vietstrain_restore`), không bao giờ vào database
# đang chạy. Chạy trong service `backup`:
#
#   docker compose -f deploy/docker-compose.yml run --rm backup sh /opt/vietstrain/restore.sh /backups/db/<tệp>.dump
#
# Database đích bị xoá rồi tạo lại. Xong thì in số dòng của các bảng chính. Đưa bản khôi phục thành database chính
# là việc làm tay: README, mục "Sao lưu và khôi phục".
#
#   sh restore.sh --check <database>   chỉ kiểm tên database đích theo cùng lớp chặn; thoát mã 0 khi được phép
set -u

log() { echo "restore: $*" >&2; }

check_only=
if [ "${1:-}" = --check ]; then
    check_only=1
    dump=
    target=${2-}
else
    dump=${1:-}
    target=${2-vietstrain_restore}
    if [ -z "$dump" ]; then
        echo "Dùng: sh restore.sh <tệp dump> [database đích] | --check <database>" >&2
        exit 2
    fi
fi
live=$(echo "${PGDATABASE:-vietstrain}" | tr '[:upper:]' '[:lower:]')

# Chỉ nhận tên kết thúc bằng `_restore` (danh sách cho phép, không phải danh sách cấm): database chính, database hệ
# thống, và bản cũ giữ lại sau khi đổi tên theo README (`vietstrain_old`) đều không thể bị xoá nhầm.
case $target in
    '' | [!a-z_]* | *[!a-z0-9_]*)
        log "tên database đích '$target' không hợp lệ (chỉ chữ thường, số, gạch dưới; không bắt đầu bằng số)"
        exit 2
        ;;
    [a-z_]*_restore) ;;
    *)
        log "database đích phải có tên kết thúc bằng _restore (đang là '$target')"
        exit 2
        ;;
esac
if [ "$target" = "$live" ]; then
    log "không khôi phục vào database đang chạy '$target'"
    exit 2
fi
[ -n "$check_only" ] && exit 0
if [ ! -f "$dump" ]; then
    log "không có tệp $dump"
    exit 1
fi
if ! pg_restore --list "$dump" > /dev/null; then
    log "$dump không phải một bản dump đọc được"
    exit 1
fi

dropdb --if-exists --force "$target" || exit 1
createdb "$target" || exit 1
if ! pg_restore --no-owner --no-privileges --exit-on-error -d "$target" "$dump"; then
    log "khôi phục hỏng; database $target có thể dở dang"
    exit 1
fi

echo "đã khôi phục $dump vào $target"
for table in sample build job; do
    count=$(psql -At -d "$target" -c "SELECT count(*) FROM public.\"$table\"" 2> /dev/null) || count="(không có bảng)"
    printf '%-8s %s\n' "$table" "$count"
done
