# Forkline handoff

Read this first if you are a new session or a new agent. It should be enough to start work from a fresh clone. `README.md` covers what the project is and how to run it; this file covers how the project is kept working, and why it is the way it is.

**Keep this file current.** At the end of any piece of work, update [Current state](#current-state), [Open items](#open-items) and anything else that changed. Keep it safe to publish: it is in a public repository, so no private chat content, IP addresses or secrets.

## Current state

Last updated 2027-01-03.

- **Status:** v0 is finished. A real phone test through Lumiverse on Sonnet 5.5 passed (edits, regenerations, continue, stop mid-reply, reasoning display, cache reads, system prompt changes), but on engine 0.3.318, and it has not been repeated. Lumiverse and LumiAgent have not been tried since client tools and the simplification.
- **Simplification (2026-12-22):** contract version 13, merged into `main`. Every chat takes one route and Claude Code's added text is switched off with two env variables. 378 unit tests, the 8 live tests and all 23 regression checks passed (13 models served; the 3 Fable models skipped for credits). Check 2 (Haiku quoting its own first reply) misses now and then on identical requests: that is the model. Old config files still load.
- **Cache split (2026-12-26):** contract version 14. A system prompt whose end changes keeps its first part cached: automatically, or at the client's marker with the start flag `--manual-dynamic-cache`. Check 24 covers both. See Caching under "Things that were hard to learn".
- **Effort and thinking tokens (2026-12-27):** contract version 15. `reasoning: { effort }`, which Lumiverse sends, sets the effort. Thinking tokens go out as `reasoning_tokens`. Checked live on Haiku.
- **Five improvements (2026-12-27):** contract version 16: broken replies end as errors, no side traffic, a thinking signal, an immediate stop, and nothing deleted from the config folder but `forkline-tmp`. The gate, the seam tests and all 24 regression checks passed on 2026-12-27 (13 models served; the 3 Fable models need credits).
- **First change and short history cache (2026-12-27):** contract version 17. The log field `firstChange` says where a request first differs from the closest earlier one. The start flag `--short-history-cache` (off by default) caches the chat for 5 minutes instead of an hour. The gate and checks 19, 24 and 25 passed.
- **Thinking between tool steps (2027-01-02):** contract version 18. A reply that calls tools gets its signed thinking back on later steps. The gate and checks 14 and 20 passed, and 13 agent loops ran through the real Claude Code against a fake API that checks signatures as Anthropic documents. Live, check 26 passed on Haiku 5.5: 88 thinking tokens made the next prompt 89 larger. Opus 5.6 and Sonnet 5.6 thought for 28 and 36 tokens, which the check then skipped as too few. It now measures from 10 up. The owner ran the live checks before the merge and reports that they work. A review of the commit found a crash on arguments that are not JSON and a split that could change during a pause; both are fixed.
- **Keep all thinking (2027-01-02):** contract version 19. The start flag `--keep-all-thinking` (off by default) also keeps the thinking of replies without a call, in chats with tools. Checked against the fake API, and live by the owner before the merge (check 27).
- **Five known bugs fixed (2027-01-03):** contract version 20. The gate, the seam tests, the 8 live tests and 23 regression checks passed on Haiku 5.5. Checks 13, 22, 26 and 27, which call other models too, were not run again. The built server was also tried end to end on Haiku: the label fix, a stop string, a client that left, and a stop signal to the server during a reply, which was finished.
  - `data:image/jpg` goes on as `image/jpeg` (`image-type-corrected`), and `response_format: {"type":"text"}` is accepted.
  - Stopped and broken replies log their input and cache counts, with `output: null`.
  - A slow client no longer holds the slot, sets off the idle timer or blocks shutdown. See "Slow clients and shutdown".
  - The systemd service uses `KillMode=mixed`, so a running reply gets its 10 s. Tried with systemd user units and a stand-in for Claude Code, never on a real server. Ctrl+C still cuts a reply at once.
  - The docs say that `rateLimits` in `/health` is normally `null`. After a refusal at a usage limit it is filled, and stays until a newer reading or a restart.
- **Improvement research (2026-12-27):** `docs/improvements.md` has what was built, what is left, and what was dropped, with evidence.
- **Own entrypoint label:** start flag `--own-label`, off by default. See Open items.
- **Wave tooling:** `check`, `check:seams`, `check:scope` and the contract snapshot, in `tools/check/`. Baseline tag `scope-base` is local, at the simplification merge.
- **Client tools (2026-12-22):** merged into `main`. An agent loop over HTTP edited a made-up file on Haiku 5.5 and Sonnet 5.5. An existing config needs `"clientTools": true` added to its models by hand.
- **Engine:** Agent SDK 0.3.354, which bundles Claude Code 2.1.354. The pin is exact. A blocked IP address (403) still arrives as `auth-failed`, but the error now shows Claude Code's own text.
- **New models (2026-12-22):** `claude-opus-5-6` and `claude-sonnet-5-6` are in both configs. The default model is still `claude-sonnet-5-5`. A server with its own config file needs them added there.
- **Models:** Opus 4.5 retires on 2027-01-22. Remove it from the configs then.
- **Not done yet:** the VPS deployment. `deploy/` has never run on a real server.
- **License:** PolyForm Noncommercial 1.0.0. Say "source-available", never "open source".

## Rules from the owner

These are decisions, not suggestions. Don't change them without asking.

1. **Only the official, unmodified Claude Code binary talks to Anthropic.** No raw API calls, and no reading, refreshing or forwarding OAuth tokens in bridge code. The only exception is passing the token into the subprocess environment.
2. **Never put a patched or modified Claude Code binary in this repo, and never run one under Forkline.** This is what separates the project from tools that break the terms and risk account bans. On the developer side, reading the binary to understand it and running whatever tests a bug needs are fine.
3. **Send as-is, never silently change.** Forkline forwards what the client sent. Every change is a reported adjustment.
4. **Cache is the client's job.** Never reshape a request to improve caching. Two exceptions, which change no text the model reads: the cache split (owner, 2026-12-26) and the start flag `--short-history-cache` (owner, 2026-12-27).
5. **Rebuilding from the client's history is the core design.** There is no "flatten history into text" fallback anywhere.
6. **Single user. Text and the client's own tools; Claude Code's own tools stay off** (changed by the owner on 2026-12-22). Never offer this to other people.
7. **Reasoning is shown** when the model produces it.
8. **Never set `fallbackModel`.** Use full model ids. The guard accepts the requested id, or that id plus `-YYYYMMDD`, and nothing else.
9. **Never log** message content, the API key or the token. `debug.captureBodies` is the only exception, and it is off.
10. **Live calls:** Haiku (`claude-haiku-5-5`) freely, but keep prompts small. An agent once sent a 414k-token prompt, and that burned real limits. Other models only for the check that each model is served as requested, or with the owner's OK. Stop on a usage-limit error rather than retrying.
11. **Ask first** before anything costly or public: pushing, touching the VPS, or sending anything outside this machine.
12. **Never put private content in tracked files.** Fixtures are invented. No real chat text, character names, IP addresses or secrets.
13. **Keep public docs general.** Describe a general chat bridge. Don't present any one use as what it is for.
14. **Write plainly.** The owner dislikes stock AI phrasing, and specifically the word "caveats".

## Files you may not have

These are gitignored and exist only on the owner's machine. A fresh clone doesn't have them, and everything needed from them is summarised here.

| File | Contents |
|---|---|
| `CLAUDE.md` | Short agent rules. Loaded automatically on the owner's machine |
| `plan.md` | The full contract and task history |
| `plan-brief.md` | Decisions and measurements. Section 18 is the most current |
| `research-notes.md` | The original research log. Contains private details |
| `notes.md`, `tasks/` | Agent questions, task plans and reports, the task log, bug findings and contract approvals |
| `decisions.md` | One dated line per owner decision not in `plan.md` |
| `scripts/` | `log.sh`, which appends a line to `tasks/log.tsv` |
| `secrets/forkline.env` | `FORKLINE_API_KEY` and `FORKLINE_CLAUDE_TOKEN`. Never print it |
| `tools/captures/` | Private chat captures. Never open it |
| `reference/` | Cloned reference projects. Read any of them, but copy no code and don't change them |

If those files exist, add new findings to `plan-brief.md` as well as here. If they don't, this file is the record.

## Layout

| Path | Job |
|---|---|
| `src/translator/` | Request to `TranslatedRequest`: system split, trailing system move, blank handling, parameters, tools and tool history (`tools.ts`), adjustments. Pure |
| `src/transcript/` | `buildEntries` (history to transcript entries) and `buildLiveEntry` (the live message as the last entry). Pure |
| `src/router/` | Stores the chat in a per-request in-memory store, and remembers the thinking of tool steps (`thinking-memory.ts`). Case E, or D and A with `firstMessage: "plain"` |
| `src/runner/` | `run()`, the immediate stop (`stop-process.ts`), query options, the server that lists the client's tools (`client-tools.ts`), env allow-list, model guard, outcome mapping, rate limits, the private temp folder (`temp-files.ts`) |
| `src/stream/` | SSE and JSON output, stop scanner. No I/O |
| `src/http/` | Fastify server, bearer check, limiter, the request flow |
| `src/constants.ts` | The only place for adjustment names, headers, env var names and the SDK version |
| `src/errors.ts` | Error codes and statuses |
| `src/types.ts` | Shared types |
| `config/` | Dev and example configs. Models live only here |
| `fixtures/` | Invented requests, run events and golden output |
| `tools/regression/` | Live checks. Run before any engine upgrade |
| `tools/check/` | `check`, `check:scope` (probe of every layer against a baseline tag), worktree setup |
| `deploy/` | Install script, systemd unit, VPS runbook, and `TERMUX.md` for Android |
| `docs/improvements.md` | Research of 2026-12-27: bugs, possible gains, and what was checked and dropped |
| `docs/task-5-store-design.md` | The dropped session store: why, and when to revisit it |

Toolchain: Node 22 (`.nvmrc`), TypeScript ESM, so relative imports end in `.js`. Tests sit in a `test/` folder beside the code: `*.test.ts`, or `*.live.test.ts` for real calls. Golden tests read `fixtures/golden/`, never live config.

## Commands

```bash
npm test             # unit tests, free
npm run typecheck
npm run build
npm start            # dist/main.js, loads secrets/forkline.env, port 8800
npm run test:live    # real Haiku calls
npm run regression   # real calls, one per configured model. About 5 minutes, 51 runs
npm run check        # the free gate: typecheck, unit tests, build; prints failures, then PASS or FAIL
npm run check:seams  # the cross-module tests, run at each merge
npm run check:scope -- --label <name>   # where behaviour changed against the tag scope-base; never fails
npm run setup:worktree                  # first, in a fresh git worktree: links the untracked files in
```

`check` takes a machine-wide lock (`/tmp/forkline-check-<uid>.lock`), so parallel runs queue; with paths after `--` it narrows only the unit tests, and its PASS line says so. Its full output is in `.check-output/last.txt`. `check:scope` runs `tools/check/probe.ts` against the baseline tree (extracted with `git archive`) and the current tree, and compares each layer: the contract constants, `translate`, `route` and the seeded entries, the query options and env, `buildPrompt`, the SSE and JSON output, the HTTP handler with a fake run, and the real Claude Code request captured on 127.0.0.1 with a dummy token. It takes about 30 s (`--no-wire`: 10 s) and writes `tasks/scope/<name>.txt`, whose last line is `UNCHANGED` or `CHANGED n areas`. The baseline tag moves only with the owner's yes. `fixtures/contract/snapshot.json` pins every item in `src/constants.ts` and the error statuses; a change fails `check` unless `tasks/approved-changes/` approves that exact item with its new value. After an approved change, rewrite it with `UPDATE_CONTRACT_SNAPSHOT=1 npx vitest run src/test/contract-snapshot.test.ts`.

`npm run regression -- --only N`, `--skip N`, `--list`, `--record-baseline` and `--wrong N` are available. `--wrong N` proves a check can fail; add `--only N`, or the whole suite runs.

## Request flow

1. Check the bearer key, then `translate`. A failure returns its error as JSON.
2. The limiter takes a slot, or returns `queue-full` (503).
3. `router.route` returns a plan, with the chat stored. With `firstMessage: "seeded"` (the default) every chat is case E: the whole chat is stored and the live message is its last entry. With `"plain"` (the fallback) the live message is sent as a prompt: case D after a stored history, case A when there is none.
4. `run()` starts, and HTTP pulls the **first event before sending anything**:
   - `error`: send that status as JSON.
   - `started`, streaming: send 200, then stream the whole sequence.
   - `started`, non-streaming: wait for `toCompletion`, then use its real status.
   - no event, which means an abort: send nothing.
5. A stop match or a client disconnect aborts the `signal`.
6. One `finally` on every path releases the slot and writes one `request` log line. `onDone` doesn't fire on early paths, so nothing there may depend on it.

## Rules the code must keep

**Runner**
- The first event is `started` or `error`. Exactly one `finished` or `error` ends the run, except that an aborted run ends with no terminal event.
- `started` fires on the first `message_start`, after the model guard passes.
- `finished` fires only after the SDK iterator ends, about 30 ms after `result`. The 0.8 s it once took was telemetry, now switched off.
- Reply text comes **only** from `stream_event` deltas. Never read it from `assistant` or `result` messages.
- A good result's `result` field is never used as error text. A reply saying "No conversation found" once turned into an error that way.
- The runner never retries. A failed run leaves the user's message in the session, so a second run would send it twice. Claude Code retries API errors itself. Nothing in Forkline retries.

**Outcome mapping** (`src/runner/outcome.ts`) is ordered: the first match wins.
- Refusals come first, because a real refusal also sets `is_error: true`.
- `is_error: true` is an error whatever the subtype, and so is a non-`success` subtype, with one exception: the budget ending (below).
- **The budget ending** (owner's decision, 2026-12-12). With `outputLimit: "stop"` (the default) Forkline sets `maxBudgetUsd` to `REPLY_BUDGET_USD` (1e-9), so every run ends as `error_max_budget_usd` after the first response. That stops Claude Code before it can send an output-limit continuation. Such a result is a normal ending only when Forkline set the budget, a `message_start` arrived, the last main-thread `message_delta` has `end_turn`, `stop_sequence`, `max_tokens` or `tool_use`, and there was no assistant error frame or `<synthetic>` text. `max_tokens` finishes as `length`, even with no text (thinking used the limit); otherwise `stop`, or the empty-reply error with no text. Usage is the sum of the result's `modelUsage`: Claude Code's docs say `usage` leaves out the response that crossed the budget, while `modelUsage` includes it. A successful run that reached the model without ending on the budget logs `reply budget did not stop the run`, because its cut replies would be continued again. An unknown model is not a cause: Claude Code then guesses a price, and the budget still stops it.
- **A cut right as a tool call finishes.** Claude Code can close the response itself, with no stop reason (`message_stop` after a null). With the budget set and a call seen, that is `length`. A connection dropped at that point looks the same.
- `<synthetic>` text is never a reply.
- A successful result with no text is an error.
- An assistant error frame followed by a good reply doesn't count.

**Query options:** `maxBudgetUsd: 1e-9` with `outputLimit: "stop"`, `tools: []`, `skills: []`, `settingSources: []`, `mcpServers: {}`, `strictMcpConfig: true`, `verbatimPrompts: true`, `maxTurns: 1`, `permissionMode: 'dontAsk'`, `includePartialMessages: true`, and a custom system prompt with `snapshot: false`. Pass `sessionId` only for case A: the SDK rejects it with `resume` unless `forkSession` is set.

**Slow clients and shutdown** (`src/http/chat.ts`, `src/http/server.ts`).
- Never wait for a client to read. Every frame is written at once and Node holds what is unread, without a limit (owner's decision, 2027-01-03): about 1 MB for an 8k-token reply, 140 MB for the longest. Waiting stopped the run from being read, which set off the idle timer and kept the slot.
- So the `request` line is written when the run ends, not when the client has the reply. A client that drops out after that is logged as a 200 with no error.
- Shutdown gives runs and undelivered replies one shared 10 s, aborts what is left, waits up to 5 s for the runs and their processes to end, and closes every connection: about 15 s at the most. `TimeoutStopSec` in the unit is 30 s; raise it if these grow.

**Stopping.** `src/runner/stop-process.ts` finds the run's process through Node's `child_process` diagnostics channel, by the session id in its arguments, and sends SIGTERM on an abort, then SIGKILL if the process is still there 2 s later. The SIGKILL has to come from us: the SDK skips its own once someone else has signalled the process, and before 2027-01-03 one that ignored SIGTERM kept its slot for good. If the watcher finds nothing, the SDK's own two signals are left, after about 2 s and 7 s. Don't use the SDK's `spawnClaudeCodeProcess`: the SDK then leaves out `--await-initialize`, and on case E Claude Code answers before the system prompt arrives, with its own 8 KB prompt instead (measured on 0.3.354). `buildQueryOptions` captures would not show it if `run()` adds the option. After an engine upgrade, check that a one-word Haiku prompt still costs about 100 input tokens.

**A reply started again.** After an API error partway through the text, Claude Code sends the request again. `run()` ends with an error then, because the client already has the first part. During thinking or before any text the second attempt is kept.

**Case E** (every chat). The router stores `buildEntries(history)`, then `buildLiveEntry` as the **last** entry, carrying `queueSkipSlashCommands: true` and `queueSkipAttachments: true` (without them `/help` is answered locally and `/init` replaced) and a current timestamp. The runner resumes that session with `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1`, which Claude Code's docs describe for this purpose, and the prompt is an input stream that yields nothing. The two `queueSkip...` fields and the entry format are not documented.
- **Known limit** (accepted by the owner): Claude Code reads a few texts as its own markers. A live message that is only `[Request interrupted by user]`, `[Request interrupted by user for tool use]` or a `<bash-input>` block sends no request and ends in a 502, and a `<bash-stdout>` block gets "Continue from where you left off." added. The `"plain"` route sends them all as written.
- User messages next to each other reach the model as one user message with a blank line between them.

**Client tools** (contract version 12, `src/translator/tools.ts`, `src/runner/client-tools.ts`).
- Active only when the model has `clientTools`, `outputLimit` is `"stop"` and `firstMessage` is `"seeded"`. Otherwise tools are ignored and reported, and tool history is a 400.
- A hand-written in-process MCP server lists the tools (the SDK's `tool()` changes schemas), and `CLAUDE_AGENT_SDK_MCP_NO_PREFIX=1` (documented) keeps names bare. `dontAsk` refuses each call without running it, and the budget ending stops the run after one request. Don't use `allowedTools`, `canUseTool` or hooks.
- Claude Code silently drops tools it dislikes (a bad root schema drops all of them) and cuts descriptions over 4096. The translator refuses those, and the runner compares the tool list in `init` with what was sent.
- Claude Code silently repairs mismatched calls and results, so the translator refuses them.
- A request ending on tool results has `TOOL_RESULTS_NOTE` as the live message. Some text there can't be avoided, and it must be visible: with a zero-width character Haiku called the message blank in 12 of 20 replies, with the note in 0 of 20.
- Keep the last non-null `stop_reason`: after a cut inside a call a second `message_delta` carries null.
- The SDK's own way to hand a call back, a `PreToolUse` hook answering `defer`, works too, but a cut reply still needs the budget, so it would only add code.

**Thinking between tool steps** (`src/router/thinking-memory.ts`, contract version 18). The runner hands each complete reply to `plan.onReply`; the router keeps those that call tools and puts their blocks back when the calls come back.
- The API signs each thinking block for the system prompt, tools and messages before it, and refuses it (400) when any of that changed. So a block goes back only when a hash of all that is the same. The hash also has the model and the effort (Claude Code writes it into a message).
- The blocks sent must be an unbroken run: the oldest may be missing, none in between. Each remembers which one came before it.
- `TOOL_RESULTS_NOTE` stays in the history after every step that ended on tool results. It used to vanish on the next step, which changed the message before the thinking, and cost the cache there too.
- If the API refuses a block anyway, Claude Code sends the request again without any thinking (offline, 2 of 2, 0.4 s). Nothing shows that, not even the raw SDK messages, so a good reply proves nothing: check 26 compares prompt sizes. The refused block stays in the memory, so each later step would be refused once too, and `thinking-restored` only means that it was sent.
- Each reply is kept with the split its request had, and the router uses that split again when the thinking goes back. Leaving it to the splitter lost the thinking: it forgets after an hour, and another chat with the same system prompt can change its choice.
- With `--keep-all-thinking` (`config.keepAllThinking`) every reply of a request with tools is kept. One without a call has no id, so it is known by its text and everything before it. Two chats can share that, so each remembered reply also has a key of its own, which the next one points to. When a second chat gets the same reply under the same conditions, the first thinking stays and serves both. Claude Code sends `clear_thinking_20251015` with `keep: "all"` (seen on the wire for Opus 5.6 and Haiku 5.5), which Anthropic's docs describe as keeping every thinking block, also from before a new user message. Check 27 tests that live.
- Otherwise only replies that call tools are kept, with their text and arguments, for a day since last use and at most 20 million characters. Old ones go when the next request comes in. It is the one place that holds chat content between requests: memory only, never logged.
- A note the client moves to the end on each step leaves no thinking to keep. That can't be solved without changing what the client sent.

**Subprocess environment** is an allow-list: `PATH`, `HOME`, `LANG`, `TZ` and what Forkline sets (`src/runner/env.ts`). The ones that were there before the simplification were taken away in turn on 2026-12-22, and none is safe to drop: some change the request, and the rest have effects a local capture can't show. Not in Claude Code's docs: `CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO`, `CLAUDE_CODE_DISABLE_CURRENT_DATE`, `CLAUDE_CODE_DISABLE_REFUSAL_RETRY` and `CLAUDE_CODE_ENTRYPOINT`. The SDK's `env` option replaces the environment rather than merging it. Nothing named `FORKLINE_*` or `ANTHROPIC_*` may reach it.

**Temp files** (`src/runner/temp-files.ts`). While a run is going, the SDK keeps the chat in a `claude-resume-*` folder and deletes it when the subprocess exits, so a crash leaves it in plain text. Forkline points `TMPDIR` (its own) and `CLAUDE_CODE_TMPDIR` (the subprocess's) at `<configDir>/forkline-tmp`, and empties that folder at start and exit. It never looks at the layout inside: the old cleanup did, the SDK changed it, and nothing was removed. The folder is touched only after the port is taken, so a second start by mistake can't delete the running server's files. Two servers must not share a config folder.

**Own label** (`--own-label`, `config.ownLabel`, off by default) sets `CLAUDE_CODE_ENTRYPOINT=forkline`; off, the SDK sets `sdk-ts`. Nothing else in the request changes. Under the label Claude Code makes two empty folders per run in the temp folder; they stay until the next start or stop. `main.ts` refuses unknown start arguments.

**Cache split.** `src/router/cache-split.ts` picks how many leading system texts to cache on their own, the router puts that number in `RoutePlan.cacheSplit`, and `buildQueryOptions` places the SDK's marker there. It compares hashes with every request of the last hour (at most 200 different system prompts), whatever chat they belong to:
- A chat whose thinking goes back uses the split that thinking was made with, whatever the rules below say. Other chats with the same system prompt then take that split too, which can cost one cache write.
- The same texts as an earlier request go out with the same split, because the cache only fits a prompt that is cut the same way. Measured on Haiku: the same text split and then unsplit, or the other way round, read 0. So did a split prompt after an unsplit one that ended where the split is.
- Otherwise it takes the longest beginning that an earlier split left in the cache. With none, it takes the longest one it shares with an earlier request, since all is written anyway.
- A longer beginning is taken instead once the requests that shared it would together have saved what writing it once more costs. So a large steady part joins after a request or two, and a small one later.
- A first version kept one split per chat, told apart by the first message, and let it only shrink. One odd request then spoiled it for good, also for new chats. Don't go back to that.
- With `--manual-dynamic-cache` (`config.manualDynamicCache`) only the client's marker counts. The translator takes every marker message out before it looks at the chat.

**Adjustment header:** client field names can reach it through `<field>-ignored`, so values are made header-safe in `adjustmentsHeader`. An illegal value throws after the run has started.

## Things that were hard to learn

Each of these took measurement. Trust them over intuition, and re-measure after an engine upgrade.

**Removing the injected text.** Claude Code adds environment, model and date text once per session, right after the latest user message. `CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO=1` and `CLAUDE_CODE_DISABLE_CURRENT_DATE=1` switch it off, on every configured model (local captures) and live on the 13 that could be called. Neither is documented, so an update could drop them: checks 13 and 14 fail then.
- The older way, in `git show 1948c17:src/transcript/index.ts`, planted `environment`, `model` and `date` entries that had to match the machine and the model exactly. It works together with the variables, and is the first thing to try if they go.
- `CLAUDE_CODE_SIMPLE` and `--bare` don't accept `CLAUDE_CODE_OAUTH_TOKEN`. The `systemPrompt` options don't touch this text.
- System entries in the history use a `session_context` attachment, not `date`. A `date` entry made Claude Code announce a changed date when UTC and local dates differed.
- The billing and identity lines are in the system prompt, and this doesn't reach them.
- `CLAUDE_CODE_SKIP_PROMPT_HISTORY=1` (documented) removes the `[Image: source: <path>]` line beside an image and stops Claude Code writing transcripts.

**Made-up replies.** Where a stored history ends without a reply, or an assistant message is empty, Claude Code puts in an assistant turn saying `No response requested.` Case E avoids the first, and the translator drops empty assistant messages (`blank-assistant-dropped`).

**Caching.** It works on content, not sessions, so a rebuild gets the same hits a stored session would. On 17k tokens: regenerate 100%, next turn 82 to 84%, edit 47 to 48% (the system prompt only), changed system prompt 0%. This doesn't depend on the injected-text removal. An early research note said rebuilds cached only the system prompt; that couldn't be reproduced, and the reason is unknown.
- Claude Code puts one cache point at the end of the system prompt, so a change anywhere in it loses all of it. The SDK's `SYSTEM_PROMPT_DYNAMIC_BOUNDARY`, as an element of its own in the `systemPrompt` array, adds a second one there with the same 1 h lifetime. The text stays the same to the byte. Measured on Haiku with 9k tokens and a changed last system text: 8,889 of 8,993 read from cache with the marker, 0 without.
- The marker works only as an exact element of its own. Inside a longer text, or with a space or line break around it, it reaches the model as text. A second marker, or one at the very end, does nothing. Blank text after it is handled by Claude Code, and a 12-step tool loop still has 3 cache points, of the API's 4 (local captures). With tools, Haiku read 6,924 of 7,006 tokens with a changed last text.

- Depth matters more than change (Haiku, 9k tokens, next turn, 2 of 2): a constant note at depth 4 left 3,893 of 9,079 tokens cached, because it moves as the chat grows. A note at depth 0 left 9,042, even when its text changed every turn.
- Changing the effort mid-chat on the same model keeps the cache (Haiku, 2 of 2).
- `CLAUDE_CODE_MESSAGES_PROMPT_CACHE_TTL=5m` (undocumented) gives only the cache point in the messages a 5-minute lifetime; the system prompt keeps 1 h (captures and live on Haiku, 0.3.354). `0`, `off` and `none` change nothing, so caching of the messages alone can't be switched off this way. `--short-history-cache` sets it.
- With system messages after the latest user message, Claude Code's cache point is on the last of them. On Haiku the chat before them is still read from cache when they all change (6 setups, notes of 20 to 3,000 tokens, with and without tools). Not tested on Opus.
- One real evening on Opus 5.6 (2026-12-26, token counts only, 23 requests after the first): the marker split was read every time, but 22 of 23 wrote 17k to 36k tokens after it. In 12 of those the match went past the split, so something later differed. Nine look like rerolls (total within 41 tokens of the request before). The cause is unknown; `firstChange` was added to find it.

**Thinking on Opus 5.6** (one small run, 2026-12-26). `content_block_start` with a `thinking` block came at 3.3 s, then empty `thinking_delta`s and `system/thinking_tokens`, and the whole summary in one piece at 6.15 s, right before the text. Haiku 5.5 streamed its thinking bit by bit. Clients that time the thinking from the first reasoning text to the first reply text therefore showed 0 s on Opus 5.6. Since contract version 16 a zero-width space goes out when the thinking block opens (one Opus run: 1.4 s before the thinking text).

**System message positions.** In the request, a system message only exists right after a user message.
- One that follows a user message stays.
- One directly before a user message lands right after it.
- With no user message before it, Claude Code wraps it as a user message in `<system-reminder>` tags and adds `No response requested.`.
- Opus 4.7, 4.6, 4.5, Sonnet 4.6, 4.5 and Haiku 4.5 fold system entries into the user message in front of the live message. `claude-sonnet-5` wraps each entry in `<system-reminder>` tags.
- Twelve entry formats were tried and none keeps a slot directly before a user message without something worse. `system-position-changed` reports these cases.
- The position of a client's changing context depends on the client's preset, so never assume it is at the end.

**Short notes after the latest message can be ignored.** One short plain sentence alone in that slot: Haiku 1/5, Sonnet 5.5 0/5. With a `###` heading, 5/5 on both. In a block of 13 entries, 15/15. Two messages up, 15/15. More text in the same message helps, and the real environment block used to do that by accident. The owner decided to leave this: it is a model matter.

**Refusals.** Fable, Opus 5 and 5.5, Sonnet 5.5 and Haiku 5.5 have safety classifiers separate from the model. A refusal arrives as `model_refusal_no_fallback` plus `stop_reason: 'refusal'` plus `is_error: true`, with no text, and Forkline reports `content_filter`. `reasoning_extraction` fires when a preset asks for thinking or a plan in the reply; the fix is in the preset. The `model refused` log line has the category.

**Continue.** Lumiverse's real Continue action ends on the assistant reply, then a system nudge, with no user message. A resumed turn must end on a user message, so the translator keeps the reply in history and sends the last system message as the live prompt, reported as `continue-nudge-as-user`. A plain assistant prefill with nothing after it is still a 400. A zero-width user message plus the system nudge was tested instead: the API accepted it, but all 5 Haiku replies restarted with a new line and dropped the unfinished sentence, while the nudge as a user message mostly finished it. Lumiverse's Empty Send Nudge is a different path: a user message, which must not be blank or the chat ends on an assistant message and gets a 400.

**Lumiverse.**
- It treats `length` and `content_filter` as failed generations, and it fails a stream with no `finish_reason`. So stop-string matches end with `stop`.
- It reads a numeric `error.code` as the status.
- Its Claude tokenizer predates Opus 4.7, so it counts about 25 to 30% low.
- It can't resolve MagicDNS names, so it needs the Tailscale IP.
- It sends `model: "none"` until a model is picked.
- Chat prose has measured about 2.9 characters per token, so the usual divide-by-4 estimate is low.

## Testing without spending usage

To see the exact request Claude Code builds, point `ANTHROPIC_BASE_URL` at a throwaway server on `127.0.0.1` with a dummy `CLAUDE_CODE_OAUTH_TOKEN`. Record the body, return a 400, and forward nothing. `tools/regression/capture.ts` does this. Claude Code retries after a 400, so expect several identical requests. Never send the real token there. Claude Code can still contact the real api.anthropic.com beside the captured request, with the dummy token. For a fully local run use a network namespace with only loopback. Error handling also differs with `ANTHROPIC_BASE_URL` set. A capture isn't a real API call, so confirm anything important on Haiku afterwards.

Test with enough runs. Several conclusions here were wrong after one or two runs, and small invented notes behave differently from a client's real context.

## Decisions already made

Don't reopen these without new evidence.

| Decision | Why |
|---|---|
| No session store | Caching works on content, so a store adds nothing. See `docs/task-5-store-design.md` |
| TypeScript Agent SDK, not the CLI | Forking, reasoning and transcripts are public options there |
| SDK pinned at a current version | Older versions inject less, but can't use current models |
| `verbatimPrompts: true` | Otherwise `/help` is intercepted and `/init` is replaced by a hidden prompt |
| Whitespace-only history system entries dropped | The API returns 400. An empty `""` is kept |
| Short-note behaviour left as it is | A model matter. Sending notes as user text would change the client's role |
| `No response requested.` accepted | Only on the `"plain"` route. It comes from Claude Code |
| Runner never retries | A second run would duplicate the user's message |
| PolyForm Noncommercial | Blocks paid relays. A free relay is still barred by Anthropic's terms, not by the license |

## Open items

- **VPS deployment.** The owner follows `deploy/RUNBOOK.md`. Agents never connect to the VPS. Still unverified there: `setup-token` auth, the hardened unit with `KillMode=mixed` (a restart should let a running reply finish), and whether the injected text stays gone and the email reminder stays absent.
- **Termux.** `deploy/TERMUX.md` covers running on Android inside `proot-distro` Ubuntu. It ran there on 2026-12-26 with chats and an agent tool loop on Opus 5.6. The rest of this entry is from before that and has not been rechecked. It had never been run, so arm64, `proot` speed, the added text staying out inside `proot` and Android killing the process are all unknown. Plain Termux can't work because Claude Code has no Android build, and patching the binary to load there is ruled out by the owner's rule 2.
- **Planning instructions in a preset** trigger `reasoning_extraction`. The owner plans to rework theirs.
- **Fable models** ran a rebuilt chat for the first time on 2026-11-10: one small rebuilt chat each in check 13, with correct recall, plus a local capture showing no injected text for Fable 5.2 and 5.1. Nothing longer has been tried on them, and why the credits rejection stopped is unknown.
- **Never seen live:** a context-too-long error, a real usage-limit rejection, a refusal arriving mid-reply. The unit of `resetsAt` is assumed to be seconds.
- **Own entrypoint label (off by default).** Forkline normally leaves `CLAUDE_CODE_ENTRYPOINT` unset, so the SDK labels every request `sdk-ts`. Public A/B tests (anthropics/claude-code#97074) show `sdk-*` labels use the 5-hour window about 1.6 to 2.9 times as fast as interactive or custom labels; the weekly effect is small or absent. Anthropic hasn't said whether this is intended, and the label setting is undocumented. Unverified: whether the meter really drains slower for Forkline's cache-read-heavy chats, and the VPS. `CLAUDE_CODE_ENTRYPOINT_ON_REQUESTS` is read only for `claude-desktop-3p`; ignore it.
- **Session-title side requests:** on 2.1.354 a first message or a request with tools sends them on case E too. `CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1`, set on every run, stops them.
- **Refusal fallback** (measured 2026-12-11 on 2.1.345 with a local fake API and a dummy token, so without Anthropic's feature flags). After a refusal Claude Code sends the same turn to the same model once more (adding the `fallback-credit-2026-06-01` beta), and if that is refused too, it retries on another model. Offline that was `claude-opus-4-8`. The 2.1.345 changelog says cryptanalysis refusals go from Fable 5.2 to Fable 5.1 and from Opus 5.5 to Opus 5. Forkline turns the switch into `model-mismatch`, but only at the fallback's `message_start`, after that request was sent. `CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK=1` (or `CLAUDE_CODE_NO_MODEL_FALLBACK=1`) stops the switch, leaving one same-model retry. Adding `CLAUDE_CODE_DISABLE_REFUSAL_RETRY=1` leaves exactly one request, ending in `model_refusal_no_fallback`, which Forkline reports as `content_filter`. `CLAUDE_CODE_REFUSAL_FALLBACK_CATCH_ALL=0` alone changes nothing. Since 2026-12-11 Forkline sets `CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK=1` and `CLAUDE_CODE_DISABLE_REFUSAL_RETRY=1` on every run (owner's decision: a refusal should cost one request, like the other classifiers). The `model_refusal_fallback` handling and the model guard stay as a backstop. Unverified: Claude Code also knows `server-side-fallback-*` betas, where the API switches models inside one request. None was sent offline, and whether real flags turn it on, and whether these switches stop it, is unknown.
- **Engine findings** (2026-11-10, from reading the 2.1.322 binary, then local captures and a few Haiku calls). What is not marked as built is not in the code.
  - *Images.* An image over about 2000 px is resized and gets a size note that no switch removes.
  - *Older models: tried and rejected.* `CLAUDE_CODE_FORCE_MID_CONVERSATION_SYSTEM=1` makes Claude Code send real system messages to the models that fold them, but the API refused them for Haiku 4.5 and Claude Code fell back to folding after a wasted request. Don't use it.
  - *Output limit: built 2026-12-12 as the budget ending* (see Rules the code must keep). Measured first: no switch stops the three auto-continues; `UserPromptSubmit` doesn't fire for continuations; each continuation is a new request with a hidden `Output token limit hit. Resume directly…` reminder (4 requests per cut reply); abort doesn't stop them; SIGKILL at the cut is a race (wins on an idle host, lost 0/15 with Forkline's process starved). `maxBudgetUsd: 1e-9` gave 1 request in every offline run (idle, CPU-loaded, pinned, starved) and live on Haiku (`num_turns` 1 against 4). Lumiverse saves the partial text and shows its output-limit notice on `length`.
  - *No way found:* sampling parameters, and resuming inside an assistant reply.
- **Client tools: what is left.** Try LumiAgent on the phone. Tools stay off for Fable (untested) and for Opus and Sonnet 4.x and Haiku 4.5 (untested; the 4.5 models probably refuse a step after a tool call). `tool_choice` is ignored: Claude Code has no option for it, and forcing a call is a 400 on Opus 5.5, Sonnet 5.5 and Fable. Loading more tools mid-chat changes the tool list, so the cache starts over.
- **Claude Code's own web tools: not recommended.** WebSearch costs hidden side requests (about 15k tokens each), needs the budget ending off, and adds a "Sources:" list. WebFetch fetches model-chosen URLs from the host's IP, private addresses included.
- **The list of tools server** (`client-tools.ts`) speaks the MCP protocol by hand. The MCP SDK's own server class would replace about 45 lines, but the Agent SDK's changelog says a coming 0.3.x release moves from MCP SDK v1 to v2 (`@modelcontextprotocol/server`). Switch on that upgrade, and test tools again then either way.
- **Coming SDK changes** (its changelog): `settingsDelivery` and `mcpServers` delivery will default to `initialize`. Sending old assistant messages in the prompt stream is deprecated in favour of `resume`, which is what Forkline does.
- **Update the README** after deploying: the deploy note and "only tested with Lumiverse".

## Upgrading the engine

1. Change the exact pin in `package.json` and `SDK_VERSION` in `src/constants.ts`.
2. Run `npm run check:scope -- --label <name>` (free) and read the `wire-body` diffs: new injected text shows there first.
3. Run `npm run regression`. Check 14 fails if the injected text returns, check 6 if caching changes, and check 11 if the injected text grows.
4. If check 11 changed for an understood reason, run `--record-baseline`.
5. A new model needs `maxOutputTokens` in config, plus `foldsSystemMessages` if Claude Code folds its system messages, and `clientTools` once it is tested with tools.
6. Config fallbacks: if check 17 fails or chats get no reply (the stored live message), set `firstMessage: "plain"`, which also turns client tools off. If check 18 fails or every request ends in an error (the budget ending), set `outputLimit: "continue"`. If check 19 fails, start without `--own-label`. If check 23 fails, chats are being left on disk. If check 25 fails, start without `--short-history-cache`. If check 26 fails, tool steps go on without their thinking, as before contract version 18. If check 27 fails, start without `--keep-all-thinking`. If check 24 fails, start with `--manual-dynamic-cache` and send no marker: then nothing is split. Then fix the cause.
7. If check 14 fails, see "If Anthropic closes the injected-text workaround" in `docs/task-5-store-design.md`. A store is not the fix.

## Working style

- Read the code before changing it, and match its patterns. No features or refactors beyond the request.
- For a bug: reproduce it with a failing test, fix it, then run `npm test` and `npm run typecheck`. Use the regression suite for anything touching the runner, router or transcript.
- If a test result seems too good, check it with a harder case. Report results honestly, including ones that overturn an earlier claim.
- Scan for secrets before any push. Commit only when the owner asks.
