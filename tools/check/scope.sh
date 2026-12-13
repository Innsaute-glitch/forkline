#!/usr/bin/env bash
# check-scope wrapper: takes the same machine-wide lock as check, so heavy runs queue. See scope.ts.
#   npm run check:scope -- --label <name> [--base <git ref>] [--no-wire]
set -u
root="$(cd "$(dirname "$0")/../.." && pwd)"
lock="${FORKLINE_CHECK_LOCK:-/tmp/forkline-check.lock}"
exec 9>"$lock"
if ! flock -n 9; then
  echo "check-scope: another check holds $lock; waiting"
  flock 9
fi
exec "$root/node_modules/.bin/tsx" "$root/tools/check/scope.ts" "$@"
