#!/usr/bin/env bash
# check-scope wrapper: takes the same machine-wide lock as check, so heavy runs queue. See scope.ts.
#   npm run check:scope -- --label <name> [--base <git ref>] [--no-wire]
set -u
root="$(cd "$(dirname "$0")/../.." && pwd)"
lock="${FORKLINE_CHECK_LOCK:-/tmp/forkline-check-$(id -u).lock}"
flock -n "$lock" true || echo "check-scope: another check holds $lock; waiting"
# `-o`: only the flock process holds the lock, so a Claude Code subprocess left over from the wire
# layer cannot keep it after check-scope ends.
exec flock -o "$lock" "$root/node_modules/.bin/tsx" "$root/tools/check/scope.ts" "$@"
