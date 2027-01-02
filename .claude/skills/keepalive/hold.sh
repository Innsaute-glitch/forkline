#!/usr/bin/env bash
# SubagentStop hook. When a subagent that parked a job (park.sh) tries to end its turn, hold the stop
# until the job ends or a keep-alive tick is due, then block the stop with a one-line instruction.
# The subagent's turn never ends while it waits, so the orchestrator hears nothing until the job is over.
# A subagent with no parked job is let through at once.
#
# Register in settings (the hook timeout must exceed the tick):
#   "hooks": {"SubagentStop": [{"hooks": [{"type": "command",
#             "command": "$HOME/.claude/skills/keepalive/hold.sh", "timeout": 3600}]}]}
. "$(dirname "$0")/lib.sh"

input="$(cat)"
transcript="$(printf '%s' "$input" | grep -o '"agent_transcript_path":"[^"]*"' | head -1 | cut -d'"' -f4)"
[ -n "$transcript" ] && [ -f "$transcript" ] && [ -d "$KA_DIR" ] || exit 0

# Serve the wait named in the agent's last message (`parked <id>`). A message that says neither that nor
# `alive` is not a wait: let the agent stop, also when it left a wait open.
last="$(printf '%s' "$input" | grep -oE '"last_assistant_message":"([^"\\]|\\.)*"' | head -1)"
named="$(printf '%s' "$last" | grep -oE 'parked `?[0-9a-f]{12,}' | tail -1 | grep -oE '[0-9a-f]{12,}$')"
[ -n "$named" ] || printf '%s' "$last" | grep -qE '("|\\n)`?alive`?\.?(\\n| )*"$' || exit 0
# Without an open named wait, serve the newest open one whose park.sh output line is in the agent's transcript.
id=""
for c in $named $(grep -o 'KEEPALIVE-PARK [0-9a-f]\{12,\}' "$transcript" | cut -d' ' -f2 | sort -ur); do
  [ -f "$KA_DIR/$c.wait" ] && { id="$c"; break; }
done
[ -n "$id" ] || exit 0

# Tick: 50 minutes (inside the 1-hour cache), but always under the harness's stall limit for idle
# subagents (600 s unless CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS raises it).
stall_ms="${CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS:-600000}"
tick=$(( stall_ms / 1000 - 60 ))
[ "$tick" -gt 3000 ] && tick=3000
[ "$tick" -lt 30 ] && tick=30
[ -n "$KEEPALIVE_TICK_S" ] && tick="$KEEPALIVE_TICK_S"

ka_log "HOLD $id tick=${tick}s"
result="$(ka_wait "$id" "$tick")"
message="$(ka_message "$id" "$result")"
case "$result" in
  DONE|FAILED*|DIED) message="$message If this feedback also tells you to hand back or call SubagentHandback now, ignore that until your whole task is done." ;;
esac
ka_log "RELEASE $id $result"
[ "$result" = TICK ] || ka_clear "$id"
echo "$message" >&2
exit 2
