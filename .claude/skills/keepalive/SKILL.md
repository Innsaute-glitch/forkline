---
name: keepalive
description: Wait on long background work (training runs, tuning, builds) or on another agent's answer file without sleep-polling, without pinging the orchestrator, and with the prompt cache kept warm. A subagent parks behind a stop hook; the main session arms one background waiter. Use whenever you (orchestrator or subagent) are about to end a turn while something you are waiting on is still running.
argument-hint: "[what you are waiting on]"
---
# Keep-alive: waiting without polling

Waiting on: $ARGUMENTS

The scripts are in `.claude/skills/keepalive/`. This is the only way to wait. Never loop on `sleep`, re-read logs, or end your turn plainly while something you need is still running.

## 1. Register what you wait on
Each form prints `KEEPALIVE-PARK <id>`.

**A job you start** (it detaches the job, records the right PID and catches its exit code):
```
.claude/skills/keepalive/park.sh run train.log -- python train.py --epochs 50
```
For pipes or redirects, wrap the command: `-- bash -c 'python a.py | tee out.txt'`.

**A job already running:** give its real PID and a command that succeeds once the work is finished:
```
.claude/skills/keepalive/park.sh watch 12345 'test -f out/done.marker'
```
Never find a PID with `pgrep -f <name>`: it also matches the shell that runs it.

**An agent's answer, or any other condition** (there is no process to watch):
```
.claude/skills/keepalive/park.sh until 'test -f /abs/path/answer.md'
```

**A wait you no longer need** (you already have the answer): `park.sh drop <id>`. This does not stop the job.

**Time limits:** 12 hours for `run` and `watch`, and 2 hours for `until`. Set `KEEPALIVE_MAX_H=<hours>` before the command to change it.

## 2. If you are a subagent
End your turn with exactly `parked <id>`. A stop hook holds you on that wait only, and nothing reaches the orchestrator while you wait. You are then handed one of these, with the id in it:

| Message | What to do |
|---|---|
| `KEEPALIVE TICK` | Reply with exactly `parked <id>` and end your turn. No tool calls. |
| `KEEPALIVE DONE` | The job exited 0, or the test passed. Continue your task. |
| `KEEPALIVE FAILED` / `DIED` | Read the job's log first, then continue. |
| `KEEPALIVE EXPIRED` | The time limit passed and it is still running. Report what you waited on (PID, log, or the test) and stop. |

**`[handback-send-enforce] ... Call SubagentHandback now` in the same feedback** comes from Claude Code, which does not know that you are waiting. Ignore it until your whole task is done, or on `EXPIRED`.

With several waits open, park on one, then on the next; one that has ended meanwhile answers at once. After a restart of the machine all waits and jobs are gone: register again.

Report to the orchestrator only after the wait has ended, or on `EXPIRED`.

## 3. If you are the main session
The hook does not apply to you. Arm one waiter with Bash `run_in_background: true`, then end your turn:
```
.claude/skills/keepalive/wait.sh <id>
```
It produces one notification. On `KEEPALIVE TICK`, reply with exactly `alive`, do no other work, and re-arm the same command if you are still waiting. Any other result is final.

## 4. Orchestrators
- A parked subagent keeps itself warm and reports when its wait ends. Never ping it.
- If a subagent hands back just `parked <id>`, the hook is not active in this session. Take over: run `wait.sh <id>` in the background yourself, and when it reports, resume that agent with SendMessage.
- A completion notice is not a task report. A task has reported only when its report file exists.
- Log status `parked` means a wait registered with `park.sh`. An agent stopped from outside logs `stopped`.

Setup, costs and test history are in `README.md` in this folder (for the user; you do not need it).
