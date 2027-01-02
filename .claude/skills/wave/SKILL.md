---
name: wave
description: Fix a list of bugs or findings on an existing plan.md project (or roll out an approved design) in waves - one entry and repro per finding, decisions taken with the user, findings grouped by shared cause into tasks that own disjoint files, then each wave run, verified, merged and seam-checked like a dispatch batch, and the baseline moved automatically. Use when bug hunts, audits, reviews or the user produce a list of things to fix, or when a chosen design is to be applied across many panels.
argument-hint: "[findings file(s), or 'design']"
---
# Wave: fixing a list on an existing codebase

Input: $ARGUMENTS (findings files such as `tasks/bugs/*.md`, a review report, or `design`).

You are the orchestrator. This skill turns a list of findings into tasks. Running them is the same as a dispatch batch: **read `.claude/skills/dispatch/run-loop.md` now, in full.** Its rules apply throughout, including what silence approves.

## 1. One entry per finding
Every finding has:
- an ID (`PAR-3`, `RV-2`, `UI-4.12`);
- an entry with **Where** (file and function), **Repro** (a failing test path, or steps with real values), **Expected** and **Fix idea**.

A finding without a repro gets one before it is fixed: a test that fails now, in `tasks/bugs/repro/<ID>.test.*`. A helper can write these from the entry. Merge duplicates into the first ID.

## 2. Decide (planning, before any fix starts)
Write `tasks/bugs/INDEX.md` and settle every finding with the user in one message:
- **Not fixed now:** the ID and the decision (skip, not a bug, parked, later proposal), each told to the user with its reason.
- **Real choices:** a fix that changes behaviour, wording the user sees, a new setting or a frozen item. Give the options and your recommendation. Silence keeps your recommendation.
- **Rules with numbers** (business rules, limits, thresholds, timings):
  - list every code path the rule touches and say how each option treats each one;
  - prefer one rule that behaves the same on every path;
  - check that a drawback is not shared by all options;
  - lead with the end values the user will see.
- **Contract changes:** these need an explicit yes before the wave starts. Do not plan a fix around a contract change that is not yet approved.

Record each answer in `decisions.md`.

## 3. Group into tasks
- **One group per cause:** findings that share a cause go in one group, so one agent fixes the cause once.
- **Files:** each group owns whole files. Groups that need the same file go into different waves, one after another. A group that depends on another group's fix goes in a later wave too.
- **Shared state:** run-loop step 1 applies. Write a `Shared:` line into both groups' entries.
- **Wave size:** keep a wave to what the machine can run. The full `check` takes a lock, so many groups mean a long queue.

Each group becomes the next free task number, with an entry in `plan.md` under Tasks:
```
### Task N: <wave>/<group letter> <name>   [owner]
Model:       <only if not the default sonnet>
Owns:        <files>; tests/regress/<ID>.* for each finding below
Produces:    <each finding ID fixed at its cause, each with a regression test that fails before and passes after>
Does NOT:    <other groups' files; anything a "Not fixed now" line covers>
Shared:      <state shared with another group: which group, what each does to it; or "none">
Group:       tasks/bugs/INDEX.md, section <...>; decisions in decisions.md
Done-check:  every <ID> regression test passes; `check` PASS; `check-scope` changes only areas inside Owns
```
The entry is the single source for the group. The owner, the verifier and you all read it, so nothing about the group lives only in a prompt.

Fill `brief-template.md` (in this skill's folder) into `tasks/wave-brief.md` **once per project**. A rule for one wave goes into that wave's task entries, not into a new brief file.

## 4. Baseline
A wave needs `check-scope` and a baseline tag. If the project has none, propose creating the tag at the current head; that needs an explicit yes. Before the wave starts, `check` must PASS and `check-scope` must say `UNCHANGED`, so every change it reports later belongs to the wave. If it does not say `UNCHANGED`, the baseline is behind: trace each area to the commit, task or decision that explains it, then move it (step 6).

## 5. Run
Run each wave as a batch, using run-loop steps 1 to 5. Small groups you fix yourself (run-loop, "Small changes"). The launch prompt for each group is:
`Task N. Read tasks/wave-brief.md fully first.`

## 6. Move the baseline (after each merge)
This is run-loop step 5.6: move it yourself, without asking, once every changed area is explained. In your message to the user, group the changed areas by finding and include any seam you investigated.

## 7. Report
- Per finding: fixed, question, not a bug or deferred, with the test that proves it.
- Then the merge and `check` results, the baseline move, what is left for the next wave, and the questions still waiting on the user.

## Design-led waves (`design`)
A redesign cannot be split until the look is decided, so it runs in two phases.

**1. Define (one agent, no parallel work).** A designer agent (`general-purpose`, `model: opus` unless the user picks otherwise) works with the user's references to produce a design contract:
- token names and values;
- a spec per component (sizes, states, spacing);
- a reference screenshot per panel at the plan's widths.

It changes only the design-token file and a scratch preview. When the user approves it, add it to the Contracts section as a "Design" part, bump the version, and record the approval in `decisions.md`.

**2. Apply (a wave).**
- Group by panel or component, not by bug. Each group owns its panels' markup and style files.
- The tokens file belongs to you during this phase.
- Each task gets the layout check from run-loop step 4: a Sonnet helper compares screenshots with the reference shots.
- `check-scope` will show nearly every panel as changed. What matters is that each group's changes stay inside its own panels.
- The baseline moves after the merge, as in step 6.
