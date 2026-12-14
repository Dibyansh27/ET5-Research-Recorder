#!/usr/bin/env bash
set -u

failed=0

check() {
    local label="$1"
    shift
    if "$@" >/dev/null 2>&1; then
        printf '[PASS] %s\n' "$label"
    else
        printf '[FAIL] %s\n' "$label"
        failed=1
    fi
}

check 'ET5 visible to WSL (2104:0313)' lsusb -d 2104:0313
check 'tobiifreed system service active' systemctl is-active --quiet et5-tobiifreed.service
check 'daemon listening on loopback port 7081' bash -c "ss -ltn | grep -Eq '127\\.0\\.0\\.1:7081[[:space:]]'"
if journalctl -u et5-tobiifreed.service --no-pager -n 250 2>/dev/null | grep -q 'gaze #[0-9]'; then
    printf '[PASS] daemon journal contains gaze samples\n'
else
    printf '[WARN] no logged gaze sample found in the latest daemon journal entries\n'
fi

exit "$failed"
