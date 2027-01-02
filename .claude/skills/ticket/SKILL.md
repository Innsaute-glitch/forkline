---
name: ticket
description: Compose a bounded, self-contained ticket (folder, files, signature, constraints, done-check, report file) and send it to a builder agent as its prompt. Use whenever work is about to be handed to a builder, by the orchestrator or by a task-owner.
argument-hint: "<what the ticket should do>"
---
# Ticket writer

Turn this request into one ticket: $ARGUMENTS

The ticket is a message, not a document: write it directly as the builder's prompt. Do not save it to a file or add it to `plan.md`.

```
Ticket N.M: <one-line goal>
Work in:        <absolute path to edit in, e.g. the task-owner's own worktree; omit when the builder gets its own worktree>
Files to touch: <exact paths, relative to Work in>
Must match:     <signature or shape, copied word for word from plan.md>
Change:         <what to write, precisely enough that no decision is left>
Constraints:    <what not to do>
Done-check:     <command to run, and the expected result>
Report to:      <absolute path for the builder's final reply; needed when a subagent sends the ticket and parks on it>
```

For a `[builder]` task from `plan.md`, the first line is `Task N: <one-line goal>` instead. That tells the builder to log, commit and write a task report.

Before handing it over, check that it is:
- **Bounded:** one goal and a few files. Split anything bigger.
- **Self-contained:** the builder remembers nothing. Paste the contract text; never write "as discussed".
- **Exact:** real paths, all inside the task's Owns.
- **Clean:** the change fixes the cause in the conventional way. A ticket never asks for a workaround around a contract or frozen item. Get the item changed first (the **No workarounds** rule in `CLAUDE.md`), then write the ticket.
- **Decided:** if you cannot state the signature, the logic or the shape, the ticket is not ready. Decide it first.
- **Explicit about display (UI tickets):** how each kind of value is shown, and which config key each label comes from.
- **Checkable:** a command with its expected output. If the check starts a server, give the port.

The builder runs on Haiku, which is right for any ticket that meets this checklist. Spawn it with `model: sonnet` only when the ticket needs a judgement about how something looks. A task-owner then waits on the Report to file as the `keepalive` skill says (`park.sh until 'test -f <file>'`). The orchestrator just waits for the completion notice: for a ticket, unlike a plan task, the builder's final reply is the result.
