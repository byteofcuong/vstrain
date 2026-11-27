#!/bin/sh
# Test của backup.sh và restore.sh. Chạy trong container `backup` (có pg_dump, psql và biến PG* trỏ tới `db`):
#
#   docker compose -f deploy/docker-compose.yml run --rm backup sh /opt/vstrain/test-backup.sh
#
# Chỉ dùng thư mục tạm và hai database thử (vstrain_backup_test, vstrain_backup_test_restore); database đang
# chạy không bị đụng tới. Thoát mã 0 khi mọi kiểm tra qua.
set -u

here=$(dirname "$0")
backup="$here/backup.sh"
restore="$here/restore.sh"
scratch=vstrain_backup_test
failures=0
checks=0

pass() { checks=$((checks + 1)); }
fail() { checks=$((checks + 1)); failures=$((failures + 1)); echo "HỎNG: $*" >&2; }
expect() {  # mô tả, lệnh kiểm
    description=$1
    shift
    if "$@"; then pass; else fail "$description"; fi
}
exists() { [ -e "$1" ]; }
missing() { [ ! -e "$1" ]; }

new_dir() {
    dir=$(mktemp -d)
    mkdir -p "$dir/db" "$dir/builds"
    echo "$dir"
}

touch_dumps() {  # thư mục, các ngày
    dir=$1
    shift
    for day in "$@"; do
        : > "$dir/db/vstrain-$day.dump"
        : > "$dir/builds/builds-$day.tar.gz"
    done
}

# --- Chính sách giữ bản ---

dir=$(new_dir)
touch_dumps "$dir" 20261001 20261008 20261009 20261015 20261023
: > "$dir/db/README"
: > "$dir/db/vstrain-2026100.dump"
: > "$dir/db/vstrain-20261001.dump.tmp"
: > "$dir/db/other-20250101.dump"
: > "$dir/db/vstrain-20250101.dump.bak"
mkdir "$dir/db/vstrain-20250101.dump"
VS_BACKUP_DIR=$dir VS_BACKUP_TODAY=20261023 VS_BACKUP_KEEP_DAYS=14 sh "$backup" prune
expect "prune thoát mã 0" [ $? -eq 0 ]
for day in 20261001 20261008; do
    expect "bản $day quá 14 ngày bị xoá (db)" missing "$dir/db/vstrain-$day.dump"
    expect "bản $day quá 14 ngày bị xoá (builds)" missing "$dir/builds/builds-$day.tar.gz"
done
for day in 20261009 20261015 20261023; do
    expect "bản $day trong hạn còn (db)" exists "$dir/db/vstrain-$day.dump"
    expect "bản $day trong hạn còn (builds)" exists "$dir/builds/builds-$day.tar.gz"
done
for name in README vstrain-2026100.dump vstrain-20261001.dump.tmp other-20250101.dump \
    vstrain-20250101.dump.bak vstrain-20250101.dump; do
    expect "tệp tên lạ $name không bị đụng" exists "$dir/db/$name"
done
rm -rf "$dir"

dir=$(new_dir)
touch_dumps "$dir" 20250101 20250102
VS_BACKUP_DIR=$dir VS_BACKUP_TODAY=20261023 VS_BACKUP_KEEP_DAYS=14 sh "$backup" prune
expect "bản mới nhất được giữ dù quá hạn (db)" exists "$dir/db/vstrain-20250102.dump"
expect "bản mới nhất được giữ dù quá hạn (builds)" exists "$dir/builds/builds-20250102.tar.gz"
expect "bản cũ hơn bản mới nhất bị xoá" missing "$dir/db/vstrain-20250101.dump"
rm -rf "$dir"

dir=$(new_dir)
touch_dumps "$dir" 20261009 20261010
VS_BACKUP_DIR=$dir VS_BACKUP_TODAY=20261024 VS_BACKUP_KEEP_DAYS=14 sh "$backup" prune
expect "ranh giới: đúng 15 ngày thì bị xoá" missing "$dir/db/vstrain-20261009.dump"
expect "ranh giới: đúng 14 ngày thì còn" exists "$dir/db/vstrain-20261010.dump"
rm -rf "$dir"

dir=$(new_dir)
touch_dumps "$dir" 20261231 20270101
VS_BACKUP_DIR=$dir VS_BACKUP_TODAY=20270102 VS_BACKUP_KEEP_DAYS=1 sh "$backup" prune
expect "ngày tính qua năm mới: bản 2 ngày tuổi bị xoá với hạn 1 ngày" missing "$dir/db/vstrain-20261231.dump"
expect "ngày tính qua năm mới: bản 1 ngày tuổi còn" exists "$dir/db/vstrain-20270101.dump"
rm -rf "$dir"

for value in 0 -1 abc "" "14 " 1.5 00 014; do
    dir=$(new_dir)
    touch_dumps "$dir" 20200101 20261023
    VS_BACKUP_DIR=$dir VS_BACKUP_TODAY=20261023 VS_BACKUP_KEEP_DAYS=$value sh "$backup" prune 2>/dev/null
    expect "VS_BACKUP_KEEP_DAYS='$value' bị từ chối" [ $? -ne 0 ]
    expect "VS_BACKUP_KEEP_DAYS='$value' không xoá gì" exists "$dir/db/vstrain-20200101.dump"
    rm -rf "$dir"
done

dir=$(new_dir)
touch_dumps "$dir" 20200101 20200102
(unset VS_BACKUP_KEEP_DAYS; VS_BACKUP_DIR=$dir VS_BACKUP_TODAY=20200116 sh "$backup" prune)
expect "mặc định 14 ngày: bản 15 ngày tuổi bị xoá" missing "$dir/db/vstrain-20200101.dump"
expect "mặc định 14 ngày: bản 14 ngày tuổi còn" exists "$dir/db/vstrain-20200102.dump"
rm -rf "$dir"

# --- Sao lưu và khôi phục một database thử ---

dropdb --if-exists --force "$scratch" && dropdb --if-exists --force "${scratch}_restore" || exit 1
createdb "$scratch" || exit 1
psql -q -d "$scratch" -v ON_ERROR_STOP=1 \
    -c "CREATE TABLE sample (id int); INSERT INTO sample VALUES (1), (2), (3);" \
    -c "CREATE TABLE job (id int); INSERT INTO job VALUES (1);" || exit 1

dir=$(new_dir)
mkdir -p "$dir/source/dengue/b000001"
echo '{}' > "$dir/source/dengue/b000001/tree.json"
touch_dumps "$dir" 20200101
PGDATABASE=$scratch VS_BACKUP_DIR=$dir VS_BUILDS_DIR=$dir/source VS_BACKUP_TODAY=20261023 sh "$backup" tick
expect "sao lưu thoát mã 0" [ $? -eq 0 ]
expect "có bản dump của hôm nay" exists "$dir/db/vstrain-20261023.dump"
expect "có bản nén của hôm nay" exists "$dir/builds/builds-20261023.tar.gz"
expect "bản dump đọc được" pg_restore --list "$dir/db/vstrain-20261023.dump" >/dev/null
expect "bản nén chứa tree.json" sh -c "tar -tzf '$dir/builds/builds-20261023.tar.gz' | grep -q 'dengue/b000001/tree.json'"
expect "không còn tệp tạm" [ -z "$(find "$dir" -name '*.tmp')" ]
expect "sao lưu xong thì dọn bản quá hạn" missing "$dir/db/vstrain-20200101.dump"

PGDATABASE=$scratch sh "$restore" "$dir/db/vstrain-20261023.dump" "${scratch}_restore" >/dev/null
expect "khôi phục thoát mã 0" [ $? -eq 0 ]
expect "khôi phục ra đúng 3 dòng sample" [ "$(psql -At -d "${scratch}_restore" -c 'SELECT count(*) FROM sample')" = 3 ]

PGDATABASE=$scratch sh "$backup" compare "$scratch" "${scratch}_restore" >/dev/null
expect "so số dòng: hai database giống nhau thì qua" [ $? -eq 0 ]
psql -q -d "${scratch}_restore" -c "DELETE FROM job"
PGDATABASE=$scratch sh "$backup" compare "$scratch" "${scratch}_restore" >/dev/null 2>&1
expect "so số dòng: thiếu một dòng thì hỏng" [ $? -ne 0 ]
psql -q -d "${scratch}_restore" -c "DROP TABLE job"
PGDATABASE=$scratch sh "$backup" compare "$scratch" "${scratch}_restore" >/dev/null 2>&1
expect "so số dòng: thiếu một bảng thì hỏng" [ $? -ne 0 ]

# Diễn tập đếm database đang chạy trước và sau khi dump: bảng không đổi thì bản khôi phục phải bằng đúng; bảng đổi
# trong lúc dump thì bản khôi phục phải nằm giữa hai lần đếm.
check_counts() {  # trước, sau, bản khôi phục
    printf '%b' "$1" > "$dir/before"
    printf '%b' "$2" > "$dir/after"
    printf '%b' "$3" > "$dir/restored"
    sh "$backup" check-counts "$dir/before" "$dir/after" "$dir/restored" >/dev/null 2>&1
}
check_counts 'job 5\nsample 3\n' 'job 5\nsample 3\n' 'job 5\nsample 3\n'
expect "đếm: mọi bảng khớp thì qua" [ $? -eq 0 ]
check_counts 'job 5\nsample 3\n' 'job 5\nsample 3\n' 'job 5\nsample 2\n'
expect "đếm: bảng không đổi mà thiếu một dòng thì hỏng" [ $? -ne 0 ]
check_counts 'job 5\nsample 3\n' 'job 9\nsample 3\n' 'job 7\nsample 3\n'
expect "đếm: bảng đổi trong lúc dump, bản khôi phục nằm giữa thì qua" [ $? -eq 0 ]
check_counts 'job 9\nsample 3\n' 'job 5\nsample 3\n' 'job 9\nsample 3\n'
expect "đếm: bảng bị xoá bớt trong lúc dump, bản khôi phục bằng lần đếm trước thì qua" [ $? -eq 0 ]
check_counts 'job 5\nsample 3\n' 'job 9\nsample 3\n' 'job 4\nsample 3\n'
expect "đếm: bảng đổi trong lúc dump, bản khôi phục ngoài khoảng thì hỏng" [ $? -ne 0 ]
check_counts 'job 5\nsample 3\n' 'job 5\nsample 3\n' 'job 5\n'
expect "đếm: bản khôi phục thiếu một bảng thì hỏng" [ $? -ne 0 ]
check_counts 'job 5\nsample 3\n' 'job 5\nsample 3\n' 'job 5\nlạ 1\nsample 3\n'
expect "đếm: bản khôi phục thừa một bảng thì hỏng" [ $? -ne 0 ]
check_counts 'job 0\nsample 0\n' 'job 0\nsample 0\n' 'job 0\nsample 0\n'
expect "đếm: database rỗng thì hỏng (diễn tập trên dữ liệu thật phải có dòng)" [ $? -ne 0 ]

# --- Một lần sao lưu là một cặp (Phase 64, A7) ---

pair_dir=$(new_dir)
mkdir -p "$pair_dir/source/dengue/b000001/p-aaa"
echo '{}' > "$pair_dir/source/dengue/b000001/p-aaa/tree.json"
pair() {  # lệnh, ngày
    PGDATABASE=$scratch VS_BACKUP_DIR=$pair_dir VS_BUILDS_DIR=$pair_dir/source VS_BACKUP_TODAY=$2 \
        sh "$backup" "$1" >/dev/null 2>&1
}

# `once` không ghi đè cặp hằng ngày đã có: nó ghi một cặp mang giờ.
echo tốt > "$pair_dir/db/vstrain-20261023.dump"
echo tốt > "$pair_dir/builds/builds-20261023.tar.gz"
pair once 20261023
expect "once thoát mã 0" [ $? -eq 0 ]
expect "once không ghi đè bản dump hằng ngày" [ "$(cat "$pair_dir/db/vstrain-20261023.dump")" = tốt ]
expect "once không ghi đè bản nén hằng ngày" [ "$(cat "$pair_dir/builds/builds-20261023.tar.gz")" = tốt ]
expect "once ghi một bản dump mang giờ" [ -n "$(ls "$pair_dir/db" | grep -E '^vstrain-20261023-[0-9]{6}\.dump$')" ]
expect "once ghi một bản nén mang giờ" [ -n "$(ls "$pair_dir/builds" | grep -E '^builds-20261023-[0-9]{6}\.tar\.gz$')" ]

# Thiếu một nửa của cặp hôm nay: `tick` làm lại cả cặp, không ghép bản dump cũ với bản nén mới.
echo cũ > "$pair_dir/db/vstrain-20261024.dump"
pair tick 20261024
expect "tick thoát mã 0" [ $? -eq 0 ]
expect "tick làm lại bản dump của cặp" pg_restore --list "$pair_dir/db/vstrain-20261024.dump" >/dev/null
expect "tick ghi bản nén của cặp" exists "$pair_dir/builds/builds-20261024.tar.gz"

# Bản nén phải có mọi bản publish hiện hành mà database ghi; bản không còn hiện hành thì không cần.
psql -q -d "$scratch" -v ON_ERROR_STOP=1 \
    -c "CREATE TABLE build (path text, is_current boolean)" \
    -c "INSERT INTO build VALUES ('dengue/b000001/p-aaa', true), ('dengue/b000000/p-old', false), (NULL, true)" \
    || exit 1
pair tick 20261025
expect "cặp có đủ bản publish hiện hành thì qua" [ $? -eq 0 ]
expect "cặp có đủ bản publish hiện hành mang tên thật" exists "$pair_dir/db/vstrain-20261025.dump"
psql -q -d "$scratch" -c "INSERT INTO build VALUES ('dengue/b000002/p-bbb', true)"
pair tick 20261026
expect "bản nén thiếu một bản publish hiện hành thì hỏng" [ $? -ne 0 ]
expect "cặp hỏng không mang tên thật (dump)" missing "$pair_dir/db/vstrain-20261026.dump"
expect "cặp hỏng không mang tên thật (bản nén)" missing "$pair_dir/builds/builds-20261026.tar.gz"
expect "cặp hỏng không để lại tệp tạm" [ -z "$(find "$pair_dir" -name '*.tmp')" ]
# psql không trả lời được (khác với database không có bảng `build`): không biết bản publish nào phải có, nên cặp hỏng
# thay vì qua bước kiểm mà không kiểm gì (review P64 pha 2, phát hiện 2).
mkdir -p "$pair_dir/broken"
printf '#!/bin/sh\necho "psql: could not connect" >&2\nexit 2\n' > "$pair_dir/broken/psql"
chmod +x "$pair_dir/broken/psql"
PATH="$pair_dir/broken:$PATH" PGDATABASE=$scratch VS_BACKUP_DIR=$pair_dir VS_BUILDS_DIR=$pair_dir/source \
    VS_BACKUP_TODAY=20261027 sh "$backup" tick >/dev/null 2>&1
expect "psql hỏng thì cặp hỏng" [ $? -ne 0 ]
expect "psql hỏng thì không có bản dump mang tên thật" missing "$pair_dir/db/vstrain-20261027.dump"
psql -q -d "$scratch" -c "DROP TABLE build"

# Healthcheck và việc dọn bản quá hạn nhận cả cặp của `once`.
status_dir=$(new_dir)
: > "$status_dir/db/vstrain-20261023-101010.dump"
: > "$status_dir/builds/builds-20261023-101010.tar.gz"
VS_BACKUP_DIR=$status_dir VS_BACKUP_TODAY=20261023 sh "$backup" status >/dev/null
expect "healthcheck nhận cặp của once" [ $? -eq 0 ]
: > "$status_dir/db/vstrain-20200101-101010.dump"
VS_BACKUP_DIR=$status_dir VS_BACKUP_TODAY=20261023 VS_BACKUP_KEEP_DAYS=14 sh "$backup" prune
expect "dọn bản quá hạn nhận bản của once" missing "$status_dir/db/vstrain-20200101-101010.dump"
rm -rf "$status_dir" "$pair_dir"

# Diễn tập khôi phục vào database riêng của test, không đụng vstrain_restore (có thể đang giữ một bản cứu hộ).
PGDATABASE=$scratch VS_DRILL_DB=${scratch}_drill_restore VS_BACKUP_DIR=$dir VS_BUILDS_DIR=$dir/source \
    sh "$backup" drill >/dev/null
expect "diễn tập trên database thử qua" [ $? -eq 0 ]
expect "diễn tập xoá database khôi phục của nó khi xong" \
    [ -z "$(psql -At -d postgres -c "SELECT 1 FROM pg_database WHERE datname = '${scratch}_drill_restore'")" ]

# Bản nén mới nhất hỏng (cắt cụt giữa chừng) thì diễn tập hỏng: mã thoát là của tar, không phải của `wc` (Phase 69, B5).
head -c 60 "$dir/builds/builds-20261023.tar.gz" > "$dir/builds/builds-20261024.tar.gz"
PGDATABASE=$scratch VS_DRILL_DB=${scratch}_drill_restore VS_BACKUP_DIR=$dir VS_BUILDS_DIR=$dir/source \
    sh "$backup" drill >/dev/null 2>&1
expect "diễn tập hỏng khi bản nén mới nhất bị cắt cụt" [ $? -ne 0 ]
echo "không phải tar" > "$dir/builds/builds-20261024.tar.gz"
PGDATABASE=$scratch VS_DRILL_DB=${scratch}_drill_restore VS_BACKUP_DIR=$dir VS_BUILDS_DIR=$dir/source \
    sh "$backup" drill >/dev/null 2>&1
expect "diễn tập hỏng khi bản nén mới nhất không phải tar" [ $? -ne 0 ]
expect "diễn tập hỏng vẫn xoá database khôi phục của nó" \
    [ -z "$(psql -At -d postgres -c "SELECT 1 FROM pg_database WHERE datname = '${scratch}_drill_restore'")" ]
rm -f "$dir/builds/builds-20261024.tar.gz"

# Bản sao lưu chỉ chủ của nó đọc được; thư mục do script tạo thì user khác (API, UID 999) vẫn đọc được tên tệp để báo
# bản sao lưu cũ (Phase 69, H5). Chạy với umask 022 như một shell thường.
perm_dir=$(mktemp -d)
mkdir -p "$perm_dir/source"
(umask 022; PGDATABASE=$scratch VS_BACKUP_DIR=$perm_dir/backups VS_BUILDS_DIR=$perm_dir/source \
    VS_BACKUP_TODAY=20261023 sh "$backup" tick 2>/dev/null)
expect "sao lưu vào thư mục chưa có thì qua" exists "$perm_dir/backups/db/vstrain-20261023.dump"
expect "bản dump mới chỉ chủ đọc được (600)" [ "$(stat -c %a "$perm_dir/backups/db/vstrain-20261023.dump")" = 600 ]
expect "bản nén mới chỉ chủ đọc được (600)" \
    [ "$(stat -c %a "$perm_dir/backups/builds/builds-20261023.tar.gz")" = 600 ]
for part in backups backups/db backups/builds; do
    expect "thư mục $part do script tạo đọc được tên tệp (755)" [ "$(stat -c %a "$perm_dir/$part")" = 755 ]
done
(umask 022; PGDATABASE=$scratch VS_BACKUP_DIR=$perm_dir/backups VS_BUILDS_DIR=$perm_dir/source \
    VS_BACKUP_TODAY=20261023 sh "$backup" once 2>/dev/null)
expect "bản dump của once chỉ chủ đọc được (600)" \
    [ "$(stat -c %a "$(ls -d "$perm_dir"/backups/db/vstrain-20261023-*.dump | head -n 1)")" = 600 ]
rm -rf "$perm_dir"

# Từ chối khôi phục vào database đang chạy và vào database hệ thống.
# Các phép thử "từ chối" chạy với dropdb, createdb, pg_restore giả: chúng chỉ ghi lại lời gọi. Nếu lớp chặn bị thiếu
# (mã cũ, hay một mutant), test hỏng mà không database thật nào bị xoá. Chỉ `pg_restore --list` đi tới bản thật.
mkdir -p "$dir/guard"
for tool in dropdb createdb; do
    printf '#!/bin/sh\necho "%s $*" >> "%s/destructive-calls"\nexit 0\n' "$tool" "$dir" > "$dir/guard/$tool"
done
printf '#!/bin/sh\n[ "$1" = --list ] && exec /usr/bin/pg_restore "$@"\necho "pg_restore $*" >> "%s/destructive-calls"\nexit 0\n' \
    "$dir" > "$dir/guard/pg_restore"
chmod +x "$dir/guard/"*
refused() {  # PGDATABASE, database đích
    rm -f "$dir/destructive-calls"
    PATH="$dir/guard:$PATH" PGDATABASE=$1 sh "$restore" "$dir/db/vstrain-20261023.dump" "$2" >/dev/null 2>&1
    code=$?
    [ "$code" -ne 0 ] && [ ! -e "$dir/destructive-calls" ]
}
expect "lớp giả ghi lại lời gọi khi đích hợp lệ" sh -c "! PGDATABASE=x PATH='$dir/guard:$PATH' sh '$restore' '$dir/db/vstrain-20261023.dump' ok_restore >/dev/null 2>&1; [ -s '$dir/destructive-calls' ]"
rm -f "$dir/destructive-calls"

# Chỉ nhận tên kết thúc bằng `_restore`: bản cũ giữ lại sau khi đổi tên (vstrain_old) không bị xoá nhầm.
for target in "$scratch" VSTRAIN_BACKUP_TEST postgres template1 template0 "Bad-Name" 1abc "a b" "" \
    vstrain_old vstrain _restore x_restore_ "BAD_restore" "bad-x_restore" "a b_restore" 'x";_restore'; do
    refused "$scratch" "$target"
    expect "từ chối khôi phục vào '$target', không gọi lệnh xoá hay tạo nào" [ $? -eq 0 ]
done
refused "${scratch}_restore" "${scratch}_restore"
expect "từ chối khôi phục vào database đang chạy dù tên kết thúc bằng _restore" [ $? -eq 0 ]
refused VSTRAIN_X_RESTORE vstrain_x_restore
expect "tên database đang chạy so không phân biệt hoa thường" [ $? -eq 0 ]

# Diễn tập xoá database của nó ở cuối: tên đó phải qua cùng lớp chặn, trước khi làm bất cứ gì.
drill_refused() {  # PGDATABASE, VS_DRILL_DB
    rm -f "$dir/destructive-calls"
    PATH="$dir/guard:$PATH" PGDATABASE=$1 VS_DRILL_DB=$2 VS_BACKUP_DIR=$dir sh "$backup" drill >/dev/null 2>&1
    code=$?
    [ "$code" -ne 0 ] && [ ! -e "$dir/destructive-calls" ]
}
for target in vstrain vstrain_old postgres "Bad-Name" "bad-x_restore"; do
    drill_refused "$scratch" "$target"
    expect "diễn tập từ chối VS_DRILL_DB='$target', không gọi lệnh xoá hay tạo nào" [ $? -eq 0 ]
done
drill_refused "${scratch}_restore" "${scratch}_restore"
expect "diễn tập từ chối VS_DRILL_DB trùng database đang chạy" [ $? -eq 0 ]
expect "database đang chạy còn nguyên sau các lần từ chối" \
    [ "$(psql -At -d "$scratch" -c 'SELECT count(*) FROM sample')" = 3 ]
PGDATABASE=$scratch sh "$restore" "$dir/khong-co.dump" >/dev/null 2>&1
expect "tệp dump không có thì hỏng" [ $? -ne 0 ]
echo "không phải dump" > "$dir/hong.dump"
PGDATABASE=$scratch sh "$restore" "$dir/db/vstrain-20261023.dump" "${scratch}_restore" >/dev/null
PGDATABASE=$scratch sh "$restore" "$dir/hong.dump" "${scratch}_restore" >/dev/null 2>&1
expect "tệp dump hỏng thì hỏng" [ $? -ne 0 ]
expect "tệp dump hỏng không xoá database đích đang có" \
    [ "$(psql -At -d "${scratch}_restore" -c 'SELECT count(*) FROM sample')" = 3 ]

# Sao lưu hỏng thì không dọn gì và không để lại bản dở.
rm -rf "$dir"
dir=$(new_dir)
mkdir -p "$dir/source"
touch_dumps "$dir" 20200101 20200102
PGDATABASE=khong_co_database VS_BACKUP_DIR=$dir VS_BUILDS_DIR=$dir/source VS_BACKUP_TODAY=20261023 \
    sh "$backup" once 2>/dev/null
expect "sao lưu một database không có thì hỏng" [ $? -ne 0 ]
expect "sao lưu hỏng thì không dọn bản cũ" exists "$dir/db/vstrain-20200101.dump"
expect "sao lưu hỏng không để lại bản của hôm nay" missing "$dir/db/vstrain-20261023.dump"
expect "sao lưu hỏng không để lại tệp tạm" [ -z "$(find "$dir" -name '*.tmp')" ]

# pg_dump báo thành công nhưng ghi ra thứ không đọc được: bản đó không được thành bản của hôm nay.
mkdir -p "$dir/fake"
printf '#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = -f ] && echo rac > "$2"; shift; done\nexit 0\n' > "$dir/fake/pg_dump"
chmod +x "$dir/fake/pg_dump"
PATH="$dir/fake:$PATH" PGDATABASE=$scratch VS_BACKUP_DIR=$dir VS_BUILDS_DIR=$dir/source VS_BACKUP_TODAY=20261023 \
    sh "$backup" once 2>/dev/null
expect "bản dump không đọc được thì sao lưu hỏng" [ $? -ne 0 ]
expect "bản dump không đọc được không thành bản của hôm nay" missing "$dir/db/vstrain-20261023.dump"
expect "bản dump không đọc được thì không dọn bản cũ" exists "$dir/db/vstrain-20200101.dump"
# Một lần sao lưu là một cặp (Phase 64): dump hỏng thì bản nén của lần đó cũng không mang tên thật.
expect "dump hỏng thì không có bản nén nào của lần đó" [ -z "$(ls "$dir/builds" | grep '^builds-20261023')" ]
rm -rf "$dir"
dir=$(new_dir)
touch_dumps "$dir" 20200101 20200102

PGDATABASE=$scratch VS_BACKUP_DIR=$dir VS_BUILDS_DIR=$dir/khong-co VS_BACKUP_TODAY=20261023 sh "$backup" once 2>/dev/null
expect "thư mục bản dựng không có thì sao lưu hỏng" [ $? -ne 0 ]
# Một lần sao lưu là một cặp (Phase 64): bước nén hỏng thì bản dump của lần đó cũng không mang tên thật, để không
# bao giờ có bản dump mà không có bản nén khớp với nó. Lần sau làm lại cả cặp.
expect "bước nén hỏng thì không có bản dump nào của lần đó" [ -z "$(ls "$dir/db" | grep '^vstrain-20261023')" ]
expect "bước nén hỏng không để lại bản nén của lần đó" [ -z "$(ls "$dir/builds" | grep '^builds-20261023')" ]
expect "bước nén hỏng thì không dọn bản dump cũ" exists "$dir/db/vstrain-20200101.dump"
expect "bước nén hỏng không dọn bản nén cũ" exists "$dir/builds/builds-20200101.tar.gz"
rm -rf "$dir"

# Tệp tạm mang số tiến trình: một lần chạy tay không xoá tệp đang ghi của service, tệp tạm bỏ dở lâu thì bị dọn.
dir=$(new_dir)
mkdir -p "$dir/source"
: > "$dir/db/vstrain-20261023.dump.999999.tmp"
: > "$dir/db/vstrain-20261020.dump.888888.tmp"
touch -d '2 days ago' "$dir/db/vstrain-20261020.dump.888888.tmp"
PGDATABASE=$scratch VS_BACKUP_DIR=$dir VS_BUILDS_DIR=$dir/source VS_BACKUP_TODAY=20261023 sh "$backup" once 2>/dev/null
expect "sao lưu không xoá tệp tạm của tiến trình khác" exists "$dir/db/vstrain-20261023.dump.999999.tmp"
expect "sao lưu dọn tệp tạm bỏ dở hơn một ngày" missing "$dir/db/vstrain-20261020.dump.888888.tmp"
rm -rf "$dir"

# Tên tệp tạm không được dựa vào số tiến trình: trong mỗi container, service và lần chạy tay đều là PID 1.
dir=$(new_dir)
mkdir -p "$dir/source" "$dir/fake"
printf '#!/bin/sh\nfor a in "$@"; do [ -n "${next:-}" ] && echo "$a" >> "%s/temp-names"; next=; [ "$a" = -f ] && next=1; done\nexec /usr/bin/pg_dump "$@"\n' "$dir" > "$dir/fake/pg_dump"
printf '#!/bin/sh\n[ "$1" = -czf ] && echo "$2" >> "%s/temp-names"\nexec /bin/tar "$@"\n' "$dir" > "$dir/fake/tar"
chmod +x "$dir/fake/"*
for run in 1 2; do
    PATH="$dir/fake:$PATH" PGDATABASE=$scratch VS_BACKUP_DIR=$dir VS_BUILDS_DIR=$dir/source VS_BACKUP_TODAY=20261023 \
        sh "$backup" once 2>/dev/null
    [ "$run" = 1 ] && sleep 1  # `once` đặt tên theo giây
done
expect "tệp tạm của bản dump có phần ngẫu nhiên" \
    [ "$(grep -cE '/vstrain-20261023(-[0-9]{6})?\.dump\.[A-Za-z0-9]{8}\.tmp$' "$dir/temp-names")" -eq 2 ]
expect "tệp tạm của bản nén có phần ngẫu nhiên" \
    [ "$(grep -cE '/builds-20261023(-[0-9]{6})?\.tar\.gz\.[A-Za-z0-9]{8}\.tmp$' "$dir/temp-names")" -eq 2 ]
expect "hai lần chạy dùng bốn tệp tạm khác nhau" [ "$(sort -u "$dir/temp-names" | wc -l)" -eq 4 ]
: > "$dir/db/ghi-chu.tmp"
touch -d '2 days ago' "$dir/db/ghi-chu.tmp"
PGDATABASE=$scratch VS_BACKUP_DIR=$dir VS_BUILDS_DIR=$dir/source VS_BACKUP_TODAY=20261023 sh "$backup" once 2>/dev/null
expect "dọn tệp tạm không đụng tệp .tmp không phải của nó" exists "$dir/db/ghi-chu.tmp"
rm -rf "$dir"

# Một vòng của service: đủ cặp của hôm nay thì không làm gì; thiếu một nửa thì làm lại cả cặp (Phase 64).
dir=$(new_dir)
mkdir -p "$dir/source" "$dir/fake"
printf '#!/bin/sh\necho called >> "%s/pg_dump-calls"\nexec /usr/bin/pg_dump "$@"\n' "$dir" > "$dir/fake/pg_dump"
chmod +x "$dir/fake/pg_dump"
tick() { PATH="$dir/fake:$PATH" PGDATABASE=$scratch VS_BACKUP_DIR=$dir VS_BUILDS_DIR=$dir/source VS_BACKUP_TODAY=20261023 sh "$backup" tick 2>/dev/null; }
touch_dumps "$dir" 20261023
tick
expect "vòng lặp: đủ hai tệp của hôm nay thì không dump" missing "$dir/pg_dump-calls"
expect "vòng lặp: đủ hai tệp của hôm nay thì không nén lại" [ ! -s "$dir/builds/builds-20261023.tar.gz" ]
rm -f "$dir/db/vstrain-20261023.dump"
tick
expect "vòng lặp: thiếu bản dump thì dump" [ -s "$dir/db/vstrain-20261023.dump" ]
expect "vòng lặp: thiếu bản dump thì nén lại cùng lần đó" [ -s "$dir/builds/builds-20261023.tar.gz" ]
rm -f "$dir/builds/builds-20261023.tar.gz" "$dir/pg_dump-calls"
tick
expect "vòng lặp: thiếu bản nén thì nén" [ -s "$dir/builds/builds-20261023.tar.gz" ]
expect "vòng lặp: thiếu bản nén thì dump lại cùng lần đó" exists "$dir/pg_dump-calls"
rm -rf "$dir"

# Trạng thái cho healthcheck của service: có bản dump của hôm nay hoặc hôm qua.
dir=$(new_dir)
status_of() { VS_BACKUP_DIR=$dir VS_BACKUP_TODAY=$1 sh "$backup" status >/dev/null 2>&1; }
status_of 20261023
expect "trạng thái: chưa có bản nào thì hỏng" [ $? -ne 0 ]
: > "$dir/db/vstrain-20261022.dump"
status_of 20261023
expect "trạng thái: có bản dump mà chưa có bản nén thì hỏng" [ $? -ne 0 ]
: > "$dir/builds/builds-20261020.tar.gz"
status_of 20261023
expect "trạng thái: bản nén mới nhất đã cũ thì hỏng" [ $? -ne 0 ]
: > "$dir/builds/builds-20261022.tar.gz"
status_of 20261023
expect "trạng thái: có bản của hôm qua thì tốt" [ $? -eq 0 ]
: > "$dir/builds/builds-20261024.tar.gz"
status_of 20261024
expect "trạng thái: bản mới nhất đã hai ngày tuổi thì hỏng" [ $? -ne 0 ]
: > "$dir/db/vstrain-20261024.dump.123.tmp"
status_of 20261024
expect "trạng thái: tệp tạm không được tính" [ $? -ne 0 ]
rm -rf "$dir"

dropdb --if-exists --force "$scratch"
dropdb --if-exists --force "${scratch}_restore"

echo "$checks kiểm tra, $failures hỏng"
[ "$failures" -eq 0 ]
