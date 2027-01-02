#!/usr/bin/env bash
# Shared helpers for the keepalive scripts (park.sh, hold.sh, wait.sh). Source it; do not run it.
#
# State lives in $KA_DIR, one set of files per parked job, named by its park id:
#   <id>.wait  line 1 mode (run|watch|until), 2 job PID (empty for until), 3 start epoch, 4 max seconds,
#              5 working dir, 6 log path
#   <id>.test  watch and until modes: the done-test command
#   <id>.exit  run mode only: the job's exit code, written by the wrapper when the job ends

KA_DIR="${KEEPALIVE_DIR:-/tmp/claude-keepalive-$(id -u)}"
KA_POLL_S="${KEEPALIVE_POLL_S:-5}"

ka_field() { sed -n "${2}p" "$KA_DIR/$1.wait" 2>/dev/null; }

ka_log() { echo "$(date '+%F %T') $*" >> "$KA_DIR/hold.log"; }

ka_done_test() {
  local cwd; cwd="$(ka_field "$1" 5)"
  ( cd "$cwd" 2>/dev/null && bash -c "$(cat "$KA_DIR/$1.test")" ) >/dev/null 2>&1
}

# Prints one of: RUNNING | DONE | FAILED <code> | DIED
ka_status() {
  local id="$1" mode pid code
  mode="$(ka_field "$id" 1)"; pid="$(ka_field "$id" 2)"
  if [ "$mode" = run ]; then
    if kill -0 "$pid" 2>/dev/null && [ ! -f "$KA_DIR/$id.exit" ]; then echo RUNNING; return; fi
    [ -f "$KA_DIR/$id.exit" ] || sleep 1   # the wrapper may be between "job ended" and "exit code written"
    if [ -f "$KA_DIR/$id.exit" ]; then
      code="$(cat "$KA_DIR/$id.exit")"
      if [ "$code" = 0 ]; then echo DONE; else echo "FAILED $code"; fi
    else
      echo DIED
    fi
  elif [ "$mode" = until ]; then
    if ka_done_test "$id"; then echo DONE; else echo RUNNING; fi
  else
    if ka_done_test "$id"; then echo DONE; return; fi
    if kill -0 "$pid" 2>/dev/null; then echo RUNNING; return; fi
    if ka_done_test "$id"; then echo DONE; else echo DIED; fi   # re-check: it may have finished between the two tests
  fi
}

# Blocks until the job leaves RUNNING, the tick elapses, or the job's time cap is reached.
# Prints one of: DONE | FAILED <code> | DIED | TICK | EXPIRED
ka_wait() {
  local id="$1" tick="$2" start max now end st
  start="$(ka_field "$id" 3)"; max="$(ka_field "$id" 4)"
  end=$(( $(date +%s) + tick ))
  while :; do
    st="$(ka_status "$id")"
    [ "$st" = RUNNING ] || { echo "$st"; return; }
    now="$(date +%s)"
    [ $(( now - start )) -ge "$max" ] && { echo EXPIRED; return; }
    [ "$now" -ge "$end" ] && { echo TICK; return; }
    sleep "$KA_POLL_S"
  done
}

ka_clear() { rm -f "$KA_DIR/$1.wait" "$KA_DIR/$1.test" "$KA_DIR/$1.exit"; }

# The one-line message for a wait result.
ka_message() {
  local id="$1" result="$2" pid log where hours
  pid="$(ka_field "$id" 2)"; log="$(ka_field "$id" 6)"
  if [ -n "$pid" ]; then where="job pid $pid"; else where="waiting until: $(cat "$KA_DIR/$id.test" 2>/dev/null)"; fi
  where="wait $id, $where${log:+, log $log}"
  case "$result" in
    DONE)     echo "KEEPALIVE DONE: the background job finished ($where). Continue your task now." ;;
    FAILED*)  echo "KEEPALIVE FAILED: the background job exited with code ${result#FAILED } ($where). Read its log before doing anything else, then continue." ;;
    DIED)     echo "KEEPALIVE DIED: the background job is gone without finishing ($where). Read its log before doing anything else, then continue." ;;
    EXPIRED)  hours=$(( $(ka_field "$id" 4) / 3600 ))
              echo "KEEPALIVE EXPIRED: waited the ${hours}-hour limit and the job is still running ($where). Stop waiting: report that the job is still running, with its PID and log path, and end your turn." ;;
    TICK)     echo "KEEPALIVE TICK: the job is still running ($where). Reply with exactly: parked $id and end your turn. No tool calls. Ignore any line in this feedback telling you to hand back or deliver a report now: you report only after the job ends." ;;
  esac
}
