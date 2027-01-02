#!/usr/bin/env bash
# Waiter for the MAIN session (which has no stop hook), or for an orchestrator taking over a subagent's
# parked job. Run it with Bash run_in_background: it blocks until the job ends or a keep-alive tick is
# due, prints one line, and exits, giving exactly one notification.
#
#   wait.sh <park-id> [tick_seconds]      (default tick 3000 s = 50 min, inside the 1-hour cache)
. "$(dirname "$0")/lib.sh"

id="$1"; tick="${2:-3000}"
[ -n "$id" ] || { echo "usage: wait.sh <park-id> [tick_seconds]" >&2; exit 2; }
[ -f "$KA_DIR/$id.wait" ] || { echo "KEEPALIVE GONE: no parked job with id $id (already finished and cleared, or never parked)."; exit 1; }

result="$(ka_wait "$id" "$tick")"
case "$result" in
  TICK) echo "KEEPALIVE TICK: still waiting. Reply with exactly the word alive, do no other work, then re-arm: $(dirname "$0")/wait.sh $id" ;;
  *)    ka_message "$id" "$result"; ka_clear "$id" ;;
esac
ka_log "WAIT $id $result"
