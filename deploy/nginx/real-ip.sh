#!/bin/sh
# Địa chỉ thật của người dùng khi VStrain đứng sau một reverse proxy (Phase 69, #11; specs/SPEC-trien-khai.md).
#
# Service `web` của bản prod chạy script này thay cho entrypoint của image nginx: nó ghi
# /etc/nginx/conf.d/00-real-ip.conf (cấp `http`, trước default.conf) rồi chuyển sang /docker-entrypoint.sh với lệnh
# của service. Hai biến:
#
#   VS_TRUSTED_PROXIES  địa chỉ hay dải CIDR của proxy (IPv4, IPv6), cách nhau bằng dấu cách hay dấu phẩy. Rỗng (mặc
#                       định): không tin proxy nào, giới hạn đăng nhập và tải FASTA tính theo địa chỉ của kết nối.
#   VS_REAL_IP_HEADER   header mang địa chỉ thật (mặc định X-Forwarded-For).
#
# nginx chỉ đọc header khi kết nối đến từ một địa chỉ đã khai, nên người ngoài không tự đặt được địa chỉ của mình. Giá
# trị sai thì thoát mã 1 và container không chạy: bỏ qua lặng lẽ thì mọi người lại chung một xô giới hạn.
set -eu
set -f  # `*` trong VS_TRUSTED_PROXIES không được thành tên tệp

conf=/etc/nginx/conf.d/00-real-ip.conf
proxies=$(printf '%s' "${VS_TRUSTED_PROXIES:-}" | tr ',' ' ')
header=${VS_REAL_IP_HEADER-X-Forwarded-For}

fail() {
    echo "real-ip: $*" >&2
    exit 1
}

# IPv4 có thể kèm /0–32: bốn số 0–255.
ipv4() {
    printf '%s' "$1" | grep -Eqx '([0-9]{1,3}\.){3}[0-9]{1,3}(/[0-9]{1,2})?' || return 1
    address=${1%%/*}
    if [ "$address" != "$1" ] && [ "${1#*/}" -gt 32 ]; then
        return 1
    fi
    old_ifs=$IFS
    IFS=.
    for part in $address; do
        [ "$part" -le 255 ] || { IFS=$old_ifs; return 1; }
    done
    IFS=$old_ifs
}

# IPv6 có thể kèm /0–128: chữ số hex và dấu hai chấm, ít nhất hai dấu hai chấm. nginx kiểm phần còn lại.
ipv6() {
    printf '%s' "$1" | grep -Eqx '[0-9A-Fa-f]*:[0-9A-Fa-f:]*:[0-9A-Fa-f]*(/[0-9]{1,3})?' || return 1
    if [ "${1%%/*}" != "$1" ] && [ "${1#*/}" -gt 128 ]; then
        return 1
    fi
}

rm -f "$conf"
if [ -n "$(printf '%s' "$proxies" | tr -d ' \t')" ]; then
    printf '%s' "$header" | grep -Eqx '[A-Za-z0-9-]+' || fail "VS_REAL_IP_HEADER không phải tên header: '$header'"
    lines=""
    for proxy in $proxies; do
        ipv4 "$proxy" || ipv6 "$proxy" || fail "VS_TRUSTED_PROXIES có '$proxy', không phải địa chỉ IP hay dải CIDR"
        lines="${lines}set_real_ip_from $proxy;
"
    done
    printf '# Ghi bởi real-ip.sh từ VS_TRUSTED_PROXIES, VS_REAL_IP_HEADER.\n%sreal_ip_header %s;\nreal_ip_recursive on;\n' \
        "$lines" "$header" > "$conf"
    echo "real-ip: tin proxy $proxies, đọc địa chỉ thật từ $header" >&2
fi

exec /docker-entrypoint.sh "$@"
