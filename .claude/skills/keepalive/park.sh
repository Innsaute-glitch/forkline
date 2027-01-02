#!/usr/bin/env bash
# Register a long background job so the keepalive hook (hold.sh) or waiter (wait.sh) can watch it.
#
#   park.sh run <logfile> -- <command> [args...]
#       Start the command fully detached, output to <logfile>. Finished = it exits 0.
#       For pipes or redirects, wrap it:  park.sh run train.log -- bash -c 'python a.py | tee out.txt'
#
#   park.sh watch <pid> '<done-test>'
#       Watch a job that is already running. <done-test> is a shell command that succeeds once the
#       work is finished (e.g. 'test -f out/done.marker'); it runs in the current directory.
#
#   park.sh until '<done-test>'
#       Wait for a condition with no process to watch, e.g. an agent's answer file:
#       park.sh until 'test -f /abs/path/answer.md'. It only ends when the test succeeds or time runs out.
#
#   park.sh drop <id>
#       Withdraw a wait you no longer need. It does not stop the job.
#
# Prints "KEEPALIVE-PARK <id>". The time cap is KEEPALIVE_MAX_H hours (default 12; 2 for until).
. "$(dirname "$0")/lib.sh"

usage() { sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }

mkdir -p "$KA_DIR" && chmod 700 "$KA_DIR" || { echo "park.sh: cannot create $KA_DIR" >&2; exit 1; }
# Clear waits left behind by agents that were killed: anything an hour past its own time cap.
for w in "$KA_DIR"/*.wait; do
  [ -f "$w" ] || continue; old="$(basename "$w" .wait)"
  [ $(( $(date +%s) - $(ka_field "$old" 3) )) -gt $(( $(ka_field "$old" 4) + 3600 )) ] && { ka_clear "$old"; ka_log "GC $old"; }
done
id="$(printf '%x%04x%04x' "$(date +%s)" "$RANDOM" "$RANDOM")"
mode="$1"; shift
if [ "$mode" = drop ]; then
  [ -n "$1" ] && [ -f "$KA_DIR/$1.wait" ] || { echo "park.sh: no open wait with id $1" >&2; exit 1; }
  ka_clear "$1"; ka_log "DROP $1"; echo "dropped $1"; exit 0
fi
default_h=12; [ "$mode" = until ] && default_h=2
max=$(( ${KEEPALIVE_MAX_H:-$default_h} * 3600 ))

case "$mode" in
  run)
    log="$1"; shift
    [ "$1" = "--" ] && shift
    [ -n "$log" ] && [ $# -gt 0 ] || usage
    case "$log" in /*) ;; *) log="$PWD/$log" ;; esac
    # The wrapper records its own PID (the launcher's PID is not the job's) and the job's exit code.
    setsid nohup bash -c 'base=$1; log=$2; shift 2; echo $$ > "$base.pid"; "$@" > "$log" 2>&1; echo $? > "$base.exit"' \
      _ "$KA_DIR/$id" "$log" "$@" >/dev/null 2>&1 &
    for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$KA_DIR/$id.pid" ] && break; sleep 0.3; done
    pid="$(cat "$KA_DIR/$id.pid" 2>/dev/null)"; rm -f "$KA_DIR/$id.pid"
    [ -n "$pid" ] || { echo "park.sh: the job did not start" >&2; exit 1; }
    ;;
  watch)
    pid="$1"; test_cmd="$2"; log=""
    [ -n "$pid" ] && [ -n "$test_cmd" ] || usage
    kill -0 "$pid" 2>/dev/null || { echo "park.sh: no running process with PID $pid" >&2; exit 1; }
    printf '%s\n' "$test_cmd" > "$KA_DIR/$id.test"
    ;;
  until)
    pid=""; test_cmd="$1"; log=""
    [ -n "$test_cmd" ] || usage
    printf '%s\n' "$test_cmd" > "$KA_DIR/$id.test"
    ;;
  *) usage ;;
esac

printf '%s\n%s\n%s\n%s\n%s\n%s\n' "$mode" "$pid" "$(date +%s)" "$max" "$PWD" "$log" > "$KA_DIR/$id.wait"
ka_log "PARK $id mode=$mode pid=$pid"
echo "KEEPALIVE-PARK $id"
if [ -n "$pid" ]; then echo "job pid $pid${log:+, log $log}"; else echo "waiting until: $test_cmd"; fi
echo "Subagent: end your turn now with exactly: parked $id"
echo "Main session: run  $(dirname "$0")/wait.sh $id  in the background, then end your turn."
