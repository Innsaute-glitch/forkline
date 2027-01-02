# Run loop: launch, watch, verify, merge

Shared by `/dispatch` (tasks from the plan) and `/wave` (tasks from a list of findings). By the time you read this, the work is numbered tasks in `plan.md`. Each task has an Owns line (its files), and the tasks are grouped into batches. This file runs one batch at a time.

You are the orchestrator. Agents write and test the code, and the `verifier` reviews each task's diff. Your part is what no single agent can do: dividing the work, guarding the contracts, reading across tasks, and catching the bugs that sit between them. You do not rerun the agents' tests.

## Talking to the user
- Report each finding and decision, with its reason, as the step that produced it finishes, not only at the end. Flag calls you made on the user's behalf and offer the alternative.
- When you give options with a recommendation and the user does not answer one, your recommendation stands. Say it as the choice taken so the user can object. Keep a short "still waiting on you" list for real decisions and remind the user of it.
- **What silence approves.** After you have asked, silence approves an ordinary choice or a change to a frozen item, during planning or during fixes. Record it in `decisions.md` as "(no objection)". Silence never approves a **contract change** or a **costly or public action** (paid calls, pushing, publishing). Those need an explicit yes. A **baseline move** is not a question at all: you make it yourself (step 5.6) and report it.

## Records
- `tasks/log.tsv`, written through `scripts/log.sh`: the record of task state. There is one log per project; agents in worktrees write to it too.
- `decisions.md`: append-only, one dated line per decision the user made that is not in `plan.md` (`2026-11-21  RV-2: retry limit raised from 3 to 5 (user)`). Add the line the moment the decision is made. A reversal is a new line, never an edit.
- `tasks/task-N.progress.md`: each owner's running notes, kept from the start, in its worktree. A resumed or replacement agent continues from it.
- `tasks/task-N.report.md` (the owner's, in its worktree) and `tasks/task-N.verify.txt` (the verifier's, in the main checkout).
- `tasks/verify-patterns.md`: the traps this project has fallen into, which the verifier reads before every review. You are its only writer.
  - **When to add a line:** a bug got past a verifier review and was caught later (at a merge, by you, by the user, by a bug hunt wave), and its cause is a pattern that could come back elsewhere.
  - **The line:** the pattern in general words, the bug ID as an example, and where in this codebase it tends to sit.
  - **No line for:** one-off slips.
  - **Limit:** at most 20 lines. When it is full, merge similar lines or drop the one that has not recurred.
- `HANDOFF.md`: your note to the next orchestrator session. It holds state only, at most 25 lines, each under about 200 characters. You are its only writer. Overwrite it after every merge, after a bugfix, and before you stop for any reason:
  - **Where:** branch, batch in progress, its base commit.
  - **In flight:** each running agent (task, kind, worktree path) and each parked job (id, PID, log).
  - **Open:** bugs and questions, with what has been ruled out.
  - **Next:** the one step you were about to take.
  - **Read first:** files beyond `plan.md` and `decisions.md` the next session needs.

  Decisions go in `decisions.md`, per-agent state in progress files, and finished tasks in the log, never in HANDOFF.

## Ask, do not dodge
The **No workarounds** rule in the project's `CLAUDE.md` binds you too: when the clean fix needs a contract or frozen item changed, ask the user for it (the item, the change, why). When an agent raises one, answer by getting the decision, never with "work around it", and watch for dodges in agents' reports.

## Small changes: do them yourself
A task or fix that is small and well understood is not worth an agent: one known cause, a few functions, at most about an hour of work. Starting an agent re-derives context you already have. Do it in the main checkout on the working branch, under the same rules as an owner:
- fix at the cause;
- add a small regression test that fails before and passes after;
- `check` (and `check-scope`, if the project has one) must PASS;
- add an approved-changes line for each frozen item;
- give it a task number in the log and commit it.

A code change still gets the `verifier` (step 4, with the base being the commit before yours). A docs or mechanical change does not. Then move the baseline (step 5.6). Use agents for work that is large, parallel, or needs a long focused context.

## Usage limits
When the user says usage is near its limit (default thresholds: 90% = start no new agents, 99% = stop all agents), stop at that point:
1. Tell each running agent to bring its progress file up to date.
2. Then stop it and log `stopped` for its task.
3. Put the list in HANDOFF.

Stopping an agent kills its helpers, background checks and parked waits; its edits stay in its worktree. When you resume it with SendMessage, tell it those are gone and that it should re-run its checks itself.

## 1. Before a batch
- **Batch rules:** no task in a batch depends on another in the same batch; tasks in a batch **own disjoint files**; no two share an exclusive resource (a GPU, a port). Tasks that need the same file go into later batches, one after another, so a merge never has to combine edits to one file.
- **Size it to the machine.** Heavy runs (full checks, browser matrices) queue on the shared lock. On a VM or WSL, measure free RAM on the host (e.g. through `powershell.exe`), not inside the VM, whose own view overstates it.
- **Shared state:** for each task, list what it shares with another task in the batch beyond its own files: a store or storage key, a message, an order of effects (which step runs before which), a cache or a global. Make sure both task entries carry a `Shared:` line naming the other task and what each does to it. If one task's change depends on the other's order or result, put them in different batches or merge them into one task. You divided the work, so you are the one placed to see these.
- **Snapshot:** commit the working tree on the working branch (a feature branch, never main), leaving out files the user keeps private. Agents' worktrees start from this commit; uncommitted work is invisible to them. This commit is the batch's **base**: put its hash in HANDOFF and log a `note`.
- Show the user the batch in a few lines and say that `tasks/log.tsv` shows progress.

## 2. Launch
Spawn every task of the batch in one turn, each with `isolation: "worktree"`:
- `[owner]` task: a `task-owner`, prompt `Task N`, plus any priorities the user gave. If the entry has a `Model:` line, pass that model.
- `[builder]` task: a `builder`. Its prompt is the ticket itself, in the `ticket` skill's format with `Task N:` as the first line. Write it straight into the prompt from the plan entry and the Contracts; do not save it to a file or copy it back into `plan.md`.
- Older plans tag `[sonnet]` (an owner) and `[haiku]` (a builder). Read them the same way.
- The skill that brought you here may add a line (`/wave` adds the brief).

Agents remember nothing of this conversation. Whatever they need must be in `plan.md`, `CLAUDE.md`, `decisions.md`, a brief or the prompt (for a builder, the ticket). The agent definitions already carry the working rules (ask, no workarounds, send questions to main), so do not repeat them in prompts.

## 3. While the batch runs
Do only what catches bugs or unblocks an agent:
- **Questions:** agents send each `question` or `blocked` to you by SendMessage and log it. Answer by fixing the plan entry and messaging the agent, or ask the user if a contract must change. Log every answer as a `note`, including ones you settle by fixing code yourself, so the question does not look open later.
- **Assumptions:** pass an `assumption` that affects another running task to that task's agent.
- **Before telling the user something is still open,** search `git log --all` and the code, not only the log: a fix may have landed while a `question` line stayed open.
- **Probes for risky cores:** for a task whose numbers could look believable but be wrong, work out by hand what one or two awkward inputs should give. You use these at the merge.
- **Otherwise wait.** An idle orchestrator costs nothing. If a long job is yours to wait on, use the `keepalive` skill.

A completion notice is not a result. A task has reported when the log has its `built` line and its report exists. A notice without them means the agent:
- stopped on a question;
- is parked on a long job: never ping it;
- was cut off: it may have logged `stopped`. Resume it with SendMessage; do not re-spawn the task;
- or failed.

Read the log, then act. If an agent cannot be reached any more (a new session), spawn a new one of the same kind **without** isolation, with the prompt `Task N. Resume in worktree <path>`. It works only in that worktree and starts from the progress file. A builder keeps no progress file: send it the ticket again, with that worktree as its `Work in`. An agent that has logged nothing for far longer than its task warrants gets one status message.

## 4. Verify each task as it reports
Verify as soon as a task logs `built`; do not wait for the batch. The owner's `launched` line gives its worktree path and branch, and the owner has committed its work there.
1. **Who reviews.** A docs or mechanical task (renames, moved text, generated data) gets no verifier: read its report and log `done`. For a code task, spawn the `verifier` with the prompt `verify task N - worktree <path>, base <batch base hash>`. Use Sonnet for routine tasks and `model: opus` for risky ones (state, undo, rendering, concurrency, shared contracts). Do not describe the work to it; for a `[builder]` task, paste the ticket unchanged below that line, since it is written nowhere else. Do not rerun the task's tests: the owner ran them before `built`, and its report states the `check` result. Tests run again only at the merge.
2. **Changed layout:** also send a `helper` with `model: sonnet`. It takes screenshots at the plan's widths in the task's worktree and compares them with the reference shots (or the baseline's), then returns one line per panel: same / changed as intended / looks wrong, with the screenshot path. Open only the panels it flags.
3. **Read `tasks/task-N.verify.txt`.** For each concern, reason it out yourself: read the code around the area it names and walk the sequence. Then decide:
   - not a problem (say why);
   - a defect, whose cause and fix you work out and send to the owner;
   - a question for the user.

   Finding the exact cause and the fix is your part, not the verifier's.
   Pass the file's `Design choices:` lines on to the user in your report of the task (briefly, newest round only), so they can check choices nobody asked them about.
4. **Defect:** send the owner the defect, the fix you decided on and the verify file path by SendMessage. It fixes, reruns its tests, commits and logs `built` again. Re-check with the **same verifier** by SendMessage ("re-check, new head <hash>"; it appends a round to the verify file): it keeps its context and the cache. **There is no limit on rounds:** keep going with the same verifier until no concern is left open (each one fixed, or judged not a problem by you in step 4.3). It already holds the diff, so a re-check is cheap. If the same defect keeps coming back after its fixes, the task is too big or too hard for its owner: split it, or hand it to a new owner with `model: opus` that resumes in the same worktree, and note that in HANDOFF.
5. **Approvals:** check that every line in `tasks/approved-changes/task-N.tsv` names a real `decisions.md` line, and that each test the owner changed follows from a decision. With `check-scope`, every area in the report's Scope section must be inside the task's Owns and explained.
6. Log `done` for task N with the verify line.

Follow-ups on a finished task go to the same agent by SendMessage, which keeps its context.

## 5. Merge (when every task of the batch is `done`)
Never merge while agents of the batch are still working: each merge moves the base under the others.
1. **Merge in task order.** In the main checkout on the working branch, with a clean tree (commit your own records first), run `git merge --no-ff <task branch>` for each task. Tasks in a batch own disjoint files, so there should be no conflicts. A conflict means two tasks touched one file. Stop, find out how, resolve it by hand, and note it in HANDOFF: the batch was divided wrong.
2. **Rebuild** if build output is tracked, then run `check`, `check-seams` and `check-scope --label batch-<name>` yourself, in the foreground. They print only failures. If they take more than 10 minutes, start them with `park.sh run` and wait with the `keepalive` skill. A failure is a merge bug: fix it through `/bugfix` before going on.
3. **Seams first.** Take the `Shared:` lines. For each one, read both tasks' changes together and walk one sequence that runs through both. Then read the merged diff where tasks meet: each stub that was replaced, each shared shape as written and as read, each risky core. Have a helper run your probes against the real code. Two branches that each pass alone can still break each other here, and you are the one placed to catch it. Fix a seam bug yourself, whatever its size (it belongs to neither owner), with a small regression test, and note it in HANDOFF. A bug inside one task's own scope goes back to its owner, or through `/bugfix`.
4. **Scope.** Read `tasks/scope/batch-<name>.txt`. Every changed area must sit inside one task's Owns and be explained in its report. An area no task explains is a merge bug or a missed interaction: investigate before going on.
5. **Main path.** For a UI project, send a helper to run the main user path in a browser and return what it saw.
6. **Move the baseline** (projects with one). Do it without asking, once `check` and `check-seams` PASS and every changed area is explained. The same applies after a small change or a bugfix.
   - **Not while a batch is running.** All worktrees share the tag, so moving it would make running agents' `check-scope` report changes that are not theirs. The batch's own merge covers the change.
   - **Commit first.** The tag goes on the committed, checked state. If you fixed anything since the last `check-scope`, run it again.
   - **Move:** keep the old tag as `<tag>-vN` (next free N), then point `<tag>` at the current commit.
   - **Confirm:** `check-scope` must now say `UNCHANGED`.
   - **Record:** log a `note` with the old and new hashes, and tell the user in a few lines what the move took in, grouped by task or finding.

   Never move it over an area nobody has explained. Investigate that area first, and ask the user only if you cannot settle whether the change was intended. Approved-changes files of the merged tasks may be removed after the move, since the new baseline holds those changes.
7. **Clean up.** Replace stubs, and regenerate fixtures or cached data that real output now supersedes. Log a `note` with the merge result and overwrite HANDOFF. Remove merged worktrees once the user agrees and no agent is still in them.

Then start the next batch at step 1.

## 6. Contract changes
- **An addition** (a new optional field, a new function) you may make yourself: edit the Contracts section, bump its version, update `CLAUDE.md`, and message every running agent it affects.
- **A change to or removal of an existing item** needs the user's explicit yes first. Record it in `decisions.md`.

Never change a contract silently.

## 7. Independent review (after the last batch)
If a task has a numerically risky core, spawn one reviewer (`general-purpose`, `model: opus`) that reports and edits nothing.
- It re-implements that core from the Contracts section alone, without reading the implementation, and compares its numbers with the real code on the demo inputs and a few seeds.
- For a UI, it also checks that every displayed number means what its label says and that panels agree with each other.
- Ask it for a ranked list (severity, file and line, evidence, suggested fix), plus what it checked and found correct.

Fix the findings through `/bugfix` or `/wave`. Skip this step when no task is numerically risky.

## 8. Report
Tell the user:
- what works, what was fixed and what failed;
- the open issues;
- the assumptions agents made that they should know about;
- the approved contract and frozen-item changes;
- the final state of `check`, `check-seams` and (if any) `check-scope`.
