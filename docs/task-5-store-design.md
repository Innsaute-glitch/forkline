# Task 5 archive: the session store we didn't build

Dropped on 2026-11-05. This keeps the design, the evidence and the conditions for revisiting it.

## What it was
A SQLite store for Claude Code sessions, plus an index of message hashes. A request matching stored history would resume a session (case B) or fork it (case C) rather than rebuild it (case D). The aim was cheap regenerations and edits. It also brought per-session locks, retention and cleanup of local copies.

## Why it was dropped
Prompt caching works on content, not on sessions. A rebuild that sends the same bytes gets the same cache hits as a stored session, so the store had nothing to add. Measured on Haiku 5.5, 17k-token synthetic chat, SDK 0.3.318, `setup-token`, plain rebuilds, one run each:

| Action | Injected text removed | Injected text present |
|---|---|---|
| Regenerate (identical request) | 100% cached | 100% cached |
| Next turn, extra context moved | 84% | 82% |
| Edit, recent or early | 48% (system prompt only) | 47% |
| Changed system prompt | 0% | 0% |

Sonnet 5.5 showed the same pattern in the phone test log. Dropping it also means no chat copies in a database, and much less undocumented behaviour to depend on.

An earlier claim that the environment-block removal caused this caching was wrong: the table shows caching is the same either way. Earlier research measured a rebuilt turn caching only the system prompt (about 2,950 tokens written on a 3k chat). That wasn't reproduced here, and the reason wasn't found. The older test used a normal login and a different setup.

## If Anthropic closes the injected-text workaround
**The store is not the fix.** Claude Code's environment, model and date text is switched off with two undocumented variables (since 2026-12-22; before that, with planted entries). If they stop working the text returns at the end of each request, which is confusing but harmless to caching (right-hand column), and costs about 360 tokens per request. Regression checks 13 and 14 will fail, and that is the signal.

Try these first, in order:
1. The planted entries, from `git show 1948c17:src/transcript/index.ts` (`buildSeedEntries`) and the router of that commit.
2. Check whether new SDK options or documented settings cover it.
3. Stay on the last SDK version that works, for as long as its models are served.

## When the store would be worth revisiting
- Regression check 6 fails: repeat requests stop being cached, so rebuilds become expensive.
- Sessions start to hold something a rebuild can't recreate. Rebuilt history is text only.
- Claude Code stops accepting seeded transcripts through `sessionStore`, which `@alpha` allows at any time. A store of real sessions would then be the only way to carry history, and rebuilding, the core of this project, would need replacing.

Measure first: run the cache test above before and after. The store only helps if it sends different bytes from a rebuild, or if rebuilds stop working.

## Known risks of the design
- Lumiverse's normal turns can never continue a stored session, because it moves extra context to the new end each turn. Only regenerations and edits would use it.
- Fork cut point: the last entry before the live user entry, or the same user message is sent twice. Never verified live. The SDK's guidance agrees: fork at the kept turn's last chain entry.
- `route` must run under the lock, and failed runs must not be indexed. Seed sessions as `fork` and promote them in `record`.
- `finished` already waits for the SDK iterator, so entries are stored before `record`.
- A store keeps private chat text on disk, so it needs retention.

## Still in the code
Nothing. The B and C cases, `lockKey`, the limiter's lock path and `router.record` were removed on 2026-12-22; commit `1948c17` still has them.

The original contract text and task entry are in this file's git history.
