# Wave brief (read fully before starting)

You fix one group of approved findings. Your task entry in `plan.md` names the group, its files, the regression tests and what you share with other groups. Your agent rules still apply. This brief adds what is different in a fix wave. <Any project rule the wave lifts, e.g. "behaviour-preserving" is lifted only for the findings in your group.>

## Read first
1. Your task entry in `plan.md`.
2. `tasks/bugs/INDEX.md`: your group's section.
3. `decisions.md`: a decision there overrides a finding's Fix idea.
4. Each finding's full entry (Where / Repro / Expected / Fix idea) and its repro test in `tasks/bugs/repro/`.

## Fixing
- Fix each finding at its cause, as its decision says, and in every other place inside your files where the same cause shows up. A fix that needs a file outside your Owns is a question.
- Per finding: its repro passes after the fix. Copy it to `tests/regress/<ID>.<ext>` (fix the imports) so `check` keeps it. A finding with no repro gets a test that fails before the fix and passes after.
- Keep each regression test minimal and scoped to its finding: the fewest steps that show the defect, and one or two assertions on the exact wrong value or behaviour. No broad journeys, and no re-testing of other features.
- A test that asserts the old, wrong behaviour of one of your findings is updated in the same change and listed in your report.
- <What may change: e.g. user-visible strings where a fix needs it. What may only be added, never renamed or removed: settings keys, message types, storage shapes. List every addition in your report.>

## Ask before being creative
Decide ordinary fix details yourself. Stop and ask about a finding when its fix would:
- go beyond its decision or Fix idea: a new feature, UI or setting, or a different approach you think is better;
- touch a file outside your Owns;
- need a frozen item changed (your agent rules say how to ask);
- or when the finding turns out not to be a bug, or its entry is wrong.

Leave that finding unfixed and carry on with the rest while you wait.

## Report
Your usual report, with this at the top, per finding: fixed / question / not a bug, the cause in one line, the files and functions changed, and the test that proves it.
