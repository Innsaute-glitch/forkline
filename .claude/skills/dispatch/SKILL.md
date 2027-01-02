---
name: dispatch
description: Build an approved plan.md - run its tasks in parallel batches, each agent in its own git worktree, have each finished task reviewed by the verifier, merge each batch and check where tasks meet, then run an independent review. Use when plan.md and CLAUDE.md exist and the user approves the plan or asks to build, start, run or continue the tasks.
argument-hint: "[task numbers, default: all]"
---
# Dispatch: build phase

Precondition: `plan.md` and `CLAUDE.md` exist and the user has approved them. If not, tell the user to run `/kickoff` and stop. For a list of bugs or findings to fix, or a design rollout, the user wants `/wave` instead.

Scope: $ARGUMENTS (empty = every task without a `done` line in `tasks/log.tsv`).

**Read `run-loop.md` in this skill's folder now, in full.** It is the procedure: records, talking to the user, launching, verifying, merging, seams. This file only turns the plan into batches.

## 1. Where things stand
Read `HANDOFF.md` if it exists, then `decisions.md`, `plan.md` and `tasks/log.tsv`. Where the handoff and the log disagree, the log is right. The last status of each task means:
- `done`: finished and verified. Skip it.
- `built` with no `done` after it: needs its verify (run-loop step 4).
- `verify` with no `done` after it: the review already ran. Read `tasks/task-N.verify.txt` and go on from run-loop step 4.3; do not start another verifier.
- `launched` with nothing after it, or `stopped`: interrupted. Resume its agent by SendMessage, or start a new one in the same worktree (run-loop step 3, last paragraph). It continues from `tasks/task-N.progress.md` there.
- `parked`: a job or wait may still be running. Check the id, PID and log path in that line before starting anything again.
- `blocked` or `question`: needs your answer first.
- `assumption` or `note`: not a state. Use the last status before them.

## 2. Batches
Order the remaining tasks by `Depends on:` and group them as the plan's Batches section says, then check each batch against the batch rules in run-loop step 1. Fix the grouping where the plan and the rules disagree, and tell the user why.

## 3. Run
For each batch, run run-loop steps 1 to 5. After the last batch, run steps 7 and 8.
