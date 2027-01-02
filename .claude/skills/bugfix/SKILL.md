---
name: bugfix
description: Bug loop for the orchestrator workflow - diagnose a bug to a file and function, then have it fixed by a builder with a scoped ticket or by the task's own agent, and re-run the checks. Never hands anyone a vague symptom. Use when a bug, failing test or wrong output is reported during the build or integration of a plan.md project.
argument-hint: "<bug description>"
---
# Bugfix loop

Bug: $ARGUMENTS

Diagnosis is the hard part and stays with you. Whoever applies the fix gets a located cause, never a symptom.

## 1. Diagnose
Reproduce the problem, then trace it to a file and a function. Read the code and confirm the cause, not a symptom of it.

- If one honest attempt does not locate it, spawn one `general-purpose` agent with model `opus` that reports and edits nothing. Give it the reproduction, what you ruled out, and the Contracts section. Do not hand the search to a builder or a helper.
- If the cause is a wrong or ambiguous contract in `plan.md`, stop and tell the user. Do not patch around it.
- Fix the cause, not the symptom, and find every other place the same cause shows up (search the code, or measure the running app across its demo data). If the clean fix needs a frozen or contracted item changed, follow "Ask, do not dodge" in `.claude/skills/dispatch/run-loop.md`.

## 2. Fix
Pick the cheapest route that fits:
- **Small and well understood** (one known cause, a few functions; a seam between two tasks, whatever its size): fix it yourself, as "Small changes" in `.claude/skills/dispatch/run-loop.md` says, including the verifier for a code change.
- **Inside one finished task, and its agent is still reachable:** message that agent with the cause and the fix wanted. It keeps its context.
- **Many bugs at once, or several files and causes:** use `/wave`.
- **Anything else:** spawn a `builder` with `isolation: "worktree"` and a ticket as its prompt (format in the `ticket` skill, without the Work in line; no ticket file). The ticket states the file and function, expected and actual behaviour with real values, the exact fix, and a done-check that fails before the fix and passes after. Independent bugs in different files can go to builders in parallel. Commit and merge each builder's worktree yourself.

Commit a snapshot first if the tree has uncommitted work. Feature work disguised as a bug goes back to the plan as a task.

## 3. Verify
Run the fix's done-check, then `check` and `check-seams`, after every fix; a fix can break its neighbours. A test pinning the old, wrong behaviour is updated with the fix; a contract-snapshot change gets a line in `tasks/approved-changes/` naming the decision. With `check-scope`, every changed area must be the bug's own; once the fix is committed, move the baseline without asking (run-loop.md, step 5.6). Log a `note` line with the cause and the fix. If the bug came from a task the verifier had reviewed, decide whether it belongs in `tasks/verify-patterns.md` (run-loop.md, Records). Record any decision the user made in `decisions.md`, and update the open bugs in `HANDOFF.md`. Report the cause, what changed, what you ran and the results. If the check still fails, return to step 1 with the new evidence.
