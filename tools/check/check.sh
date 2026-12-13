#!/usr/bin/env bash
# Forkline behaviour gate: typecheck, unit tests (which hold the golden, seam and contract-snapshot
# tests) and build. Free: no live calls. `npm run regression` is the separate, paid suite.
#   npm run check                  everything
#   npm run check -- src/router    the unit tests narrowed to these paths or patterns (typecheck and
#                                  build still run in full)
# Every step runs even when an earlier one fails. Only failures are printed, then PASS or FAIL.
# The full output goes to .check-output/last.txt in the checkout it runs in.
# A machine-wide lock (per user) makes parallel runs, one per agent worktree, queue instead of competing.
set -u
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root" || exit 2
out_dir="$root/.check-output"
mkdir -p "$out_dir"
out="$out_dir/last.txt"
lock="${FORKLINE_CHECK_LOCK:-/tmp/forkline-check-$(id -u).lock}"

# Re-run this script under the lock. `flock -o` holds it in the flock process only, so a child that
# outlives the check (a stray subprocess) can never keep it.
if [ -z "${FORKLINE_CHECK_LOCKED:-}" ]; then
  flock -n "$lock" true || echo "check: another check holds $lock; waiting"
  FORKLINE_CHECK_LOCKED=1 exec flock -o "$lock" bash "$0" "$@"
fi

if [ ! -d node_modules ]; then
  echo "check: no node_modules here. In a worktree, run 'npm run setup:worktree' first"
  echo FAIL
  exit 1
fi

: >"$out"
failed=()

# step <name> <pattern of lines worth printing on failure> <command...>
step() {
  local name="$1" pattern="$2"
  shift 2
  local log="$out_dir/$name.txt"
  "$@" >"$log" 2>&1
  local status=$?
  { echo "===== $name: $* (exit $status)"; cat "$log"; echo; } >>"$out"
  if [ $status -ne 0 ]; then
    failed+=("$name")
    echo "--- $name failed (exit $status)"
    # Colour codes off, then only the lines that name a failure; the rest is in the full output.
    local lines
    lines="$(sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -E "$pattern" | head -n 40)"
    if [ -n "$lines" ]; then echo "$lines"; else tail -n 20 "$log"; fi
  fi
  rm -f "$log"
}

step typecheck 'error TS|error:' npx tsc --noEmit
step unit '(FAIL|×|✗) |AssertionError|Error:|Test Files|Tests ' npx vitest run --reporter=default "$@"
step build 'error TS|error:' npx tsc -p tsconfig.build.json

if [ ${#failed[@]} -eq 0 ]; then
  if [ $# -gt 0 ]; then echo "PASS, unit tests narrowed to: $* (full output: .check-output/last.txt)"; exit 0; fi
  echo "PASS (full output: .check-output/last.txt)"
  exit 0
fi
echo "FAIL: ${failed[*]} (full output: $out)"
exit 1
