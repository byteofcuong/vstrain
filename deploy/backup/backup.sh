#!/bin/sh
# Sao lưu database và thư mục bản dựng. Chạy trong service `backup` (image postgres:16):
#
#   sh backup.sh loop     mỗi giờ: cặp của hôm nay (UTC) chưa đủ thì sao lưu. Service chạy lệnh này.
#   sh backup.sh tick     một vòng của loop: thiếu một nửa của cặp hôm nay thì làm lại cả cặp
#   sh backup.sh once     sao lưu ngay vào cặp mang giờ (`…-YYYYMMDD-HHMMSS…`), không đụng cặp của hôm nay
#   sh backup.sh status   thoát mã 0 khi bản dump và bản nén mới nhất là của hôm nay hoặc hôm qua (healthcheck)
#   sh backup.sh prune    chỉ dọn bản quá hạn
#   sh backup.sh drill    diễn tập: dump, khôi phục vào vstrain_restore, so số dòng mọi bảng, rồi xoá nó
#   sh backup.sh compare <database> <database>   so số dòng mọi bảng của hai database
#   sh backup.sh check-counts <trước> <sau> <khôi phục>   kiểm số đếm như diễn tập (dùng trong test)
#
# Kết nối database qua biến của libpq (PGHOST, PGUSER, PGPASSWORD, PGDATABASE). Biến riêng:
#   VS_BACKUP_DIR        thư mục chứa bản sao lưu (mặc định /backups), gồm db/ và builds/
#   VS_BUILDS_DIR        thư mục bản dựng cần nén (mặc định /srv/builds)
#   VS_BACKUP_KEEP_DAYS  số ngày giữ bản (mặc định 14; số nguyên ≥ 1)
#   VS_BACKUP_TODAY      ngày YYYYMMDD thay cho hôm nay; chỉ để test
#
# Một lần sao lưu là một cặp (Phase 64, A7, specs/SPEC-trien-khai.md): bản dump trước, bản nén thư mục bản dựng sau,
# rồi kiểm mọi bản publish hiện hành mà database ghi đều có trong bản nén. Bản dựng được ghi ra đĩa trước khi database
# trỏ tới nó và chỉ bị xoá sau nhiều ngày, nên bản nén lấy sau bản dump có đủ những gì bản dump trỏ tới.
#   VS_DRILL_DB          database mà diễn tập khôi phục vào rồi xoá (mặc định vstrain_restore); test đặt tên riêng
set -u
# Bản sao lưu chứa băm mật khẩu và email: mọi tệp script ghi chỉ chủ của nó đọc được (Phase 69, H5). Thư mục thì
# tạo riêng với 755, xem `backup_pair`.
umask 077

backup_dir=${VS_BACKUP_DIR:-/backups}
builds_dir=${VS_BUILDS_DIR:-/srv/builds}
here=$(dirname "$0")
restore_db=${VS_DRILL_DB:-vstrain_restore}

# Tên của bản hằng ngày (`…-YYYYMMDD…`) và của bản `once` (`…-YYYYMMDD-HHMMSS…`).
DUMP_NAMES='^vstrain-[0-9]{8}(-[0-9]{6})?\.dump$'
ARCHIVE_NAMES='^builds-[0-9]{8}(-[0-9]{6})?\.tar\.gz$'

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) backup: $*" >&2; }

today() { echo "${VS_BACKUP_TODAY:-$(date -u +%Y%m%d)}"; }

# Số ngày giữ bản. Giá trị lạ là lỗi chứ không phải "không giữ gì": 0 sẽ xoá mọi bản trừ bản mới nhất.
keep_days() {
    value=${VS_BACKUP_KEEP_DAYS-14}
    case $value in
        '' | *[!0-9]* | 0*)
            log "VS_BACKUP_KEEP_DAYS phải là số nguyên ≥ 1 (đang là '$value'); không xoá gì"
            return 1
            ;;
    esac
    echo "$value"
}

# Xoá tệp đúng mẫu `<tiền tố>YYYYMMDD<hậu tố>` có ngày trước `cutoff`. Tệp mới nhất của loại này luôn được giữ, để
# sao lưu hỏng nhiều ngày liền không làm mất hết bản cũ. Ngày đọc từ tên tệp, không từ thời điểm sửa.
prune_kind() {
    dir=$1 prefix=$2 pattern=$3 cutoff=$4
    [ -d "$dir" ] || return 0
    names=$(ls -1 "$dir" | grep -E "$pattern" | sort)
    newest=$(echo "$names" | tail -n 1)
    for name in $names; do
        [ "$name" = "$newest" ] && continue
        [ -f "$dir/$name" ] || continue
        rest=${name#"$prefix"}
        day=$(echo "$rest" | cut -c1-8)
        if [ "$day" -lt "$cutoff" ]; then
            rm -f "$dir/$name" && log "đã xoá bản quá hạn $name"
        fi
    done
}

cutoff_day() {
    keep=$(keep_days) || return 1
    date -u -d "$(today) -$keep days" +%Y%m%d
}

prune() {
    cutoff=$(cutoff_day) || return 1
    prune_kind "$backup_dir/db" vstrain- "$DUMP_NAMES" "$cutoff"
    prune_kind "$backup_dir/builds" builds- "$ARCHIVE_NAMES" "$cutoff"
}

# Tệp tạm có tên ngẫu nhiên (mktemp), không dựa vào số tiến trình: trong mỗi container, service và một lần chạy tay
# đều là PID 1. Tệp tạm của một tiến trình chết giữa chừng bị dọn khi đã quá một ngày; chỉ tệp tạm của script này.
new_tmp() {
    mktemp --suffix=.tmp "$1.XXXXXXXX"
}

clean_stale_tmp() {
    [ -d "$backup_dir/db" ] \
        && find "$backup_dir/db" -maxdepth 1 -type f -name 'vstrain-*.dump.*.tmp' -mmin +1440 -exec rm -f {} +
    [ -d "$backup_dir/builds" ] \
        && find "$backup_dir/builds" -maxdepth 1 -type f -name 'builds-*.tar.gz.*.tmp' -mmin +1440 -exec rm -f {} +
    return 0
}

# Bản publish hiện hành mà database đang ghi (`build.path`), mỗi dòng một đường dẫn; rỗng khi database không có bảng
# `build` (database thử của test). psql hỏng là hỏng, không phải danh sách rỗng: không thì bước kiểm cặp qua mà không
# kiểm gì (review P64 pha 2).
current_publications() {
    has_build=$(psql -At -c "SELECT to_regclass('public.build') IS NOT NULL") || return 1
    [ "$has_build" = t ] || return 0
    psql -At -c "SELECT path FROM build WHERE is_current AND path IS NOT NULL ORDER BY path"
}

# Sao lưu một cặp mang nhãn `stamp` (ngày, hay ngày-giờ của `once`): ghi cả hai ra tệp tạm, kiểm từng tệp đọc được và
# bản nén có đủ bản publish hiện hành, rồi mới đổi tên. Không bao giờ có một bản dở mang tên của bản thật, và một cặp
# hỏng không thay cặp cũ. Xong thì dọn bản quá hạn.
backup_pair() {
    stamp=$1
    dump="$backup_dir/db/vstrain-$stamp.dump"
    archive="$backup_dir/builds/builds-$stamp.tar.gz"
    # Thư mục để 755: API (UID 999) đọc tên tệp để báo bản sao lưu cũ. Tệp bên trong vẫn là 600.
    (umask 022 && mkdir -p "$backup_dir/db" "$backup_dir/builds") || return 1
    # Đọc trước khi dump: bản publish hiện hành lúc này vẫn còn trên đĩa khi nén (chúng chỉ bị xoá sau nhiều ngày).
    expected=$(current_publications) || { log "không đọc được danh sách bản publish hiện hành"; return 1; }
    dump_tmp=$(new_tmp "$dump") || return 1
    archive_tmp=$(new_tmp "$archive") || { rm -f "$dump_tmp"; return 1; }
    listing=$(mktemp) || { rm -f "$dump_tmp" "$archive_tmp"; return 1; }
    status=1
    if ! pg_dump -Fc -f "$dump_tmp"; then
        log "pg_dump hỏng"
    elif [ ! -s "$dump_tmp" ] || ! pg_restore --list "$dump_tmp" > /dev/null; then
        log "bản dump không đọc được"
    # tar thoát mã 1 khi một tệp đổi trong lúc nén: coi là hỏng, thử lại ở vòng sau.
    elif ! tar -czf "$archive_tmp" -C "$builds_dir" . || ! tar -tzf "$archive_tmp" > "$listing"; then
        log "nén thư mục bản dựng hỏng"
    else
        status=0
        for path in $expected; do
            if ! grep -qxF "./$path/" "$listing"; then
                log "bản nén thiếu bản publish hiện hành $path"
                status=1
            fi
        done
    fi
    if [ $status -eq 0 ] && mv -f "$dump_tmp" "$dump" && mv -f "$archive_tmp" "$archive"; then
        log "đã sao lưu: $(basename "$dump") ($(du -h "$dump" | cut -f1)), $(basename "$archive") ($(du -h "$archive" | cut -f1))"
    else
        status=1
    fi
    rm -f "$dump_tmp" "$archive_tmp" "$listing"
    [ $status -eq 0 ] || return 1
    prune
}

# Sao lưu ngay, vào một cặp mang ngày giờ (UTC): không ghi đè cặp hằng ngày hay một cặp `once` trước đó.
backup_once() {
    keep_days > /dev/null || return 1
    clean_stale_tmp
    backup_pair "$(today)-$(date -u +%H%M%S)"
}

# Một vòng của service: cặp của hôm nay (UTC) thiếu một nửa thì làm lại cả cặp, để hai nửa luôn cùng một lần.
tick() {
    keep_days > /dev/null || return 1
    clean_stale_tmp
    day=$(today)
    if [ -e "$backup_dir/db/vstrain-$day.dump" ] && [ -e "$backup_dir/builds/builds-$day.tar.gz" ]; then
        return 0
    fi
    backup_pair "$day"
}

loop() {
    keep_days > /dev/null || exit 2
    while :; do
        tick || log "sao lưu hỏng; thử lại sau một giờ"
        sleep 3600
    done
}

fresh_kind() {  # thư mục, tiền tố, mẫu tên, ngày sớm nhất được chấp nhận
    dir=$1 prefix=$2 pattern=$3 earliest=$4
    newest=$(ls -1 "$dir" 2> /dev/null | grep -E "$pattern" | sort | tail -n 1)
    if [ -z "$newest" ]; then
        echo "chưa có bản nào trong $dir"
        return 1
    fi
    rest=${newest#"$prefix"}
    day=$(echo "$rest" | cut -c1-8)
    if [ "$day" -lt "$earliest" ]; then
        echo "bản mới nhất đã cũ: $newest"
        return 1
    fi
    echo "bản mới nhất: $newest"
}

# Cho healthcheck của service: tốt khi bản dump và bản nén mới nhất đều là của hôm nay hoặc hôm qua (UTC).
report_status() {
    yesterday=$(date -u -d "$(today) -1 days" +%Y%m%d) || return 1
    result=0
    fresh_kind "$backup_dir/db" vstrain- "$DUMP_NAMES" "$yesterday" || result=1
    fresh_kind "$backup_dir/builds" builds- "$ARCHIVE_NAMES" "$yesterday" || result=1
    return $result
}

tables_of() {
    psql -At -d "$1" -c "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
}

count_rows() {
    psql -At -d "$1" -c "SELECT count(*) FROM public.\"$2\""
}

# So danh sách bảng và số dòng của từng bảng; in bảng so sánh, thoát mã khác 0 nếu có chỗ lệch.
compare() {
    first=$1 second=$2
    if [ "$(tables_of "$first")" != "$(tables_of "$second")" ]; then
        log "danh sách bảng của $first và $second khác nhau"
        return 1
    fi
    status=0
    printf '%-24s %12s %12s\n' bảng "$first" "$second"
    for table in $(tables_of "$first"); do
        a=$(count_rows "$first" "$table") || return 1
        b=$(count_rows "$second" "$table") || return 1
        mark=""
        if [ "$a" != "$b" ]; then
            mark="  LỆCH"
            status=1
        fi
        printf '%-24s %12s %12s%s\n' "$table" "$a" "$b" "$mark"
    done
    return $status
}

counts_of() {
    for table in $(tables_of "$1"); do
        echo "$table $(count_rows "$1" "$table")" || return 1
    done
}

# Kiểm số dòng của bản khôi phục theo hai lần đếm database đang chạy, ngay trước và ngay sau khi dump (mỗi tệp một
# dòng "<bảng> <số dòng>"). Bảng không đổi giữa hai lần đếm thì bản khôi phục phải bằng đúng; bảng đổi trong lúc dump
# (một job đang ghi các bước của nó chẳng hạn) thì phải nằm giữa hai lần đếm. Tất cả bằng 0 cũng là hỏng: diễn tập
# trên một database rỗng không chứng minh được gì.
check_counts() {
    before=$1 after=$2 restored=$3
    if [ "$(cut -d' ' -f1 "$before")" != "$(cut -d' ' -f1 "$restored")" ]; then
        log "danh sách bảng của bản khôi phục khác database đang chạy"
        return 1
    fi
    status=0 total=0
    printf '%-24s %12s %12s %12s\n' bảng trước sau "khôi phục"
    for table in $(cut -d' ' -f1 "$before"); do
        b=$(grep "^$table " "$before" | cut -d' ' -f2)
        a=$(grep "^$table " "$after" | cut -d' ' -f2)
        r=$(grep "^$table " "$restored" | cut -d' ' -f2)
        if [ -z "$a" ] || [ -z "$r" ]; then
            log "bảng $table thiếu số đếm"
            return 1
        fi
        low=$b high=$a
        [ "$a" -lt "$b" ] && low=$a high=$b
        mark=""
        if [ "$r" -lt "$low" ] || [ "$r" -gt "$high" ]; then
            mark="  LỆCH"
            status=1
        elif [ "$b" != "$a" ]; then
            mark="  (đổi trong lúc dump)"
        fi
        total=$((total + r))
        printf '%-24s %12s %12s %12s%s\n' "$table" "$b" "$a" "$r" "$mark"
    done
    if [ "$total" -eq 0 ]; then
        log "mọi bảng đều rỗng"
        return 1
    fi
    return $status
}

# Diễn tập khôi phục: đếm, dump, đếm lại, khôi phục vào vstrain_restore, kiểm số dòng, kiểm bản nén mới nhất
# đọc được, rồi xoá vstrain_restore.
drill() {
    live=${PGDATABASE:?PGDATABASE chưa đặt}
    # Database của diễn tập bị xoá ở cuối, nên tên của nó phải qua cùng lớp chặn với restore.sh trước khi làm gì.
    sh "$here/restore.sh" --check "$restore_db" || return 2
    work=$(mktemp -d) || return 1
    status=1
    if counts_of "$live" > "$work/before" \
        && pg_dump -Fc -f "$work/drill.dump" \
        && counts_of "$live" > "$work/after" \
        && sh "$here/restore.sh" "$work/drill.dump" "$restore_db" > /dev/null \
        && counts_of "$restore_db" > "$work/restored" \
        && check_counts "$work/before" "$work/after" "$work/restored"; then
        status=0
    fi
    echo "bản dump của diễn tập: $(du -h "$work/drill.dump" 2> /dev/null | cut -f1)"
    newest=$(ls -1 "$backup_dir/builds" 2> /dev/null | grep -E "$ARCHIVE_NAMES" | sort | tail -n 1)
    if [ -n "$newest" ]; then
        # Mã thoát là của tar: trong một ống, `$?` là của lệnh cuối (Phase 69, B5).
        if tar -tzf "$backup_dir/builds/$newest" > "$work/archive-list"; then
            echo "bản nén mới nhất $newest đọc được: $(wc -l < "$work/archive-list") mục"
        else
            log "bản nén mới nhất $newest không đọc được"
            status=1
        fi
    else
        echo "chưa có bản nén nào của thư mục bản dựng"
    fi
    dropdb --if-exists --force "$restore_db"
    rm -rf "$work"
    [ $status -eq 0 ] && echo "diễn tập: khớp" || log "diễn tập: KHÔNG khớp"
    return $status
}

case ${1:-} in
    loop) loop ;;
    tick) tick ;;
    once) backup_once ;;
    status) report_status ;;
    prune) prune ;;
    drill) drill ;;
    compare) compare "${2:?}" "${3:?}" ;;
    check-counts) check_counts "${2:?}" "${3:?}" "${4:?}" ;;
    *)
        echo "Dùng: sh backup.sh loop|tick|once|status|prune|drill|compare|check-counts" >&2
        exit 2
        ;;
esac
