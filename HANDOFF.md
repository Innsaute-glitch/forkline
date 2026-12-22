# Forkline handoff

Read this first if you are a new session or a new agent. It should be enough to start work from a fresh clone. `README.md` covers what the project is and how to run it; this file covers how the project is kept working, and why it is the way it is.

**Keep this file current.** At the end of any piece of work, update [Current state](#current-state), [Open items](#open-items) and anything else that changed. Keep it safe to publish: it is in a public repository, so no private chat content, IP addresses or secrets.

## Current state

Last updated 2026-12-22.

- **Status:** v0 is finished and passed a real phone test through Lumiverse on Sonnet 5.5: edits, swipes, continue, stop mid-reply, reasoning display, cache reads and system prompt changes. That test was on engine 0.3.318 and has not been repeated since.
- **Own entrypoint label (2026-12-13):** start flag `--own-label`, off by default. Merged into `main` (f35ae3e) after three verifier rounds (last: no concerns): 319 unit tests pass, and regression checks 9, 11, 17 and the new 19 pass (19 makes one live Haiku call without and one with the label: 112 input tokens both ways). See Open items.
- **Wave tooling (2026-12-13):** `check`, `check:seams`, `check:scope` and the contract snapshot, in `tools/check/`. Baseline tag `scope-base` (local; moved to the 0.3.354 upgrade commit on 2026-12-22). Merged into `main` (988fa65) and pushed; the merged branches are deleted.
- **Client tools (2026-12-22): built on the local branch `client-tools`, not merged.** Contract version 12. 395 unit tests; `check:scope` shows no change for requests without tools; the regression run passes except check 2, a known Haiku miss (it fails now and then on identical requests). An agent loop over HTTP edited a made-up card on Haiku 5.5 and Sonnet 5.5. Not tried yet: Lumiverse and LumiAgent themselves. An existing config needs `"clientTools": true` added to its models by hand.
- **Unit tests (2026-12-14):** `npm run check` passes: 349 unit tests in 18 files, typecheck and build. That is the 319 from the own label plus 30 contract-snapshot and seam tests from the wave tooling. Passes again after the 0.3.354 upgrade (2026-12-22).
- **Live tests at last run (2026-12-22, engine 0.3.354):** 9 live tests passing. Regression: 17 of 19 passed. Check 11 failed only on the billing line's version number (input tokens unchanged: first message 112, rebuilt 124), and its baseline was recorded again. Check 2 (Haiku 5.5 quoting its own greeting) missed once, then passed 8 of 8; the old engine missed 3 of 12, and both engines send that request byte for byte the same, so it is the model. Check 13 served 13 models as requested, Opus 5.6 and Sonnet 5.6 included (the 3 Fable models skipped for credits).
- **Live tests before that (2026-12-13, engine 0.3.346, before the own label):** 9 live tests passing. Regression: 17 of 18 passed. Check 11 failed only on the billing line's version number (input tokens unchanged: first message 112, rebuilt 124), and its baseline was recorded again. Check 13 served 11 models as requested (the 3 Fable models skipped for credits). On 2026-12-12 (engine 0.3.345) Haiku 4.5 once answered "No." instead of recalling the password in check 13, then recalled it 8 of 8 times, so that was the model.
- **Engine:** Agent SDK 0.3.354, which bundles Claude Code 2.1.354. The pin is exact. Upgraded from 0.3.346 on 2026-12-22 to stay current. Claude Code's environment data gained `hasNoTools`, and without it in the seed every request got an `# Environment update` saying "You have no tools that can run commands...". `buildSeedEntries` now seeds `hasNoTools: true`. With that, `check:scope` shows seeded requests differ from 2.1.346 only in the billing line's version and the user-agent (the unseeded `"plain"` first message carries the new sentence).
- **New models (2026-12-22):** `claude-opus-5-6` and `claude-sonnet-5-6` are in both configs, with the name and cutoff Claude Code reports. The default model is still `claude-sonnet-5-5`. A server with its own config file needs them added there.
- **Engine before that:** Agent SDK 0.3.346, upgraded from 0.3.345 on 2026-12-13 to stay current; nothing in it was needed. A local capture of first-message, rebuilt and case A chats showed the same messages, system blocks, tools and request count as 2.1.345. Only the billing line's version, the user-agent and a new `cc_entrypoint` field in the request's `metadata.user_id` changed; that field is not prompt text and costs no tokens. One fix may help on the VPS: an API refusal for another reason, such as a blocked IP address, no longer looks like a sign-in failure, so it should stop showing as `auth-failed` ("Claude Code is not signed in"). Not seen live. Before that: 0.3.345 was taken for the 2.1.339 fix of the first message after a resume sometimes being sent, and counted, twice.
- **Models:** Opus 4.5 retires on 2027-01-22. Remove it from the configs then.
- **Not done yet:** the VPS deployment. `deploy/` has never run on a real server.
- **License:** PolyForm Noncommercial 1.0.0. Say "source-available", never "open source".

## Rules from the owner

These are decisions, not suggestions. Don't change them without asking.

1. **Only the official, unmodified Claude Code binary talks to Anthropic.** No raw API calls, and no reading, refreshing or forwarding OAuth tokens in bridge code. The only exception is passing the token into the subprocess environment.
2. **Never put a patched or modified Claude Code binary in this repo, and never run one under Forkline.** This is what separates the project from tools that break the terms and risk account bans. On the developer side, reading the binary to understand it and running whatever tests a bug needs are fine.
3. **Send as-is, never silently change.** Forkline forwards what the client sent. Every change is a reported adjustment.
4. **Cache is the client's job.** Never reshape a request to improve caching.
5. **Rebuilding from the client's history is the core design.** There is no "flatten history into text" fallback anywhere.
6. **Single user. Text and the client's own tools; Claude Code's own tools stay off** (changed by the owner on 2026-12-22). Never offer this to other people.
7. **Reasoning is shown** when the model produces it.
8. **Never set `fallbackModel`.** Use full model ids. The guard accepts the requested id, or that id plus `-YYYYMMDD`, and nothing else.
9. **Never log** message content, the API key or the token. `debug.captureBodies` is the only exception, and it is off.
10. **Live calls:** Haiku (`claude-haiku-5-5`) freely, but keep prompts small. An agent once sent a 414k-token prompt, and that burned real limits. Other models only for the check that each model is served as requested, or with the owner's OK. Stop on a usage-limit error rather than retrying.
11. **Ask first** before anything costly or public: pushing, touching the VPS, or sending anything outside this machine.
12. **Never put private content in tracked files.** Fixtures are invented. No real chat text, character names, IP addresses or secrets.
13. **Keep the README general.** Roleplay is the owner's own use case, so public docs describe a general chat bridge.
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
| `reference/` | Cloned reference projects. Never open `reference/SillyTavern-ClaudeSubscription/`, which is AGPL. `reference/Lumiverse/` is read-only, for checking client behaviour; copy nothing |

If those files exist, add new findings to `plan-brief.md` as well as here. If they don't, this file is the record.

## Layout

| Path | Job |
|---|---|
| `src/translator/` | Request to `TranslatedRequest`: system split, trailing system move, blank handling, parameters, tools and tool history (`tools.ts`), adjustments. Pure |
| `src/transcript/` | `buildEntries` (history to transcript entries) and `buildSeedEntries` (the injected-text replacement). Pure |
| `src/router/` | Picks case A, D or E, seeds a per-request in-memory store, works out seed facts |
| `src/runner/` | `run()`, query options, the server that lists the client's tools (`client-tools.ts`), env allow-list, model guard, outcome mapping, rate limits, transcript cleanup |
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
3. `router.route` returns a plan, with the session seeded: case D for a history with a user or assistant message, case E for a first message (`firstMessage: "seeded"`, the default) or a request that ends on tool results, case A only for a first message with `firstMessage: "plain"`.
4. Take `plan.lockKey` if it isn't null. It is always null today.
5. `run()` starts, and HTTP pulls the **first event before sending anything**:
   - `error` with `session-stale`: route again with `forceRebuild` and run once more.
   - any other `error`: send that status as JSON.
   - `started`, streaming: send 200, then stream the whole sequence.
   - `started`, non-streaming: wait for `toCompletion`, then use its real status.
   - no event, which means an abort: send nothing.
6. A stop match or a client disconnect aborts the `signal`.
7. `router.record` is a no-op today.
8. One `finally` on every path releases the slot and writes one `request` log line. `onDone` doesn't fire on early paths, so nothing there may depend on it.

## Rules the code must keep

**Runner**
- The first event is `started` or `error`. Exactly one `finished` or `error` ends the run, except that an aborted run ends with no terminal event.
- `started` fires on the first `message_start`, after the model guard passes.
- `finished` fires only after the SDK iterator ends, because the last transcript entries arrive 0.8 to 0.9 s after `result`.
- Reply text comes **only** from `stream_event` deltas. Never read it from `assistant` or `result` messages.
- A good result's `result` field is never used as error text. A reply saying "No conversation found" once turned into an error that way.
- The runner never retries. A failed run leaves the user's message in the session, so a second run would send it twice. Claude Code retries API errors itself. The only retry is the `session-stale` reroute, on a fresh session.

**Outcome mapping** (`src/runner/outcome.ts`) is ordered: the first match wins.
- Refusals come first, because a real refusal also sets `is_error: true`.
- `is_error: true` is an error whatever the subtype, and so is a non-`success` subtype, with one exception: the budget ending (below).
- **The budget ending** (owner's decision, 2026-12-12). With `outputLimit: "stop"` (the default) Forkline sets `maxBudgetUsd` to `REPLY_BUDGET_USD` (1e-9), so every run ends as `error_max_budget_usd` after the first response. That stops Claude Code before it can send an output-limit continuation. Such a result is a normal ending only when Forkline set the budget, a `message_start` arrived, the last main-thread `message_delta` has `end_turn`, `stop_sequence`, `max_tokens` or `tool_use`, and there was no assistant error frame or `<synthetic>` text. `max_tokens` finishes as `length`, even with no text (thinking used the limit); otherwise `stop`, or the empty-reply error with no text. Usage then comes from the stream (`message_start` input and cache, `message_delta` output), because the budget result reports 0 output tokens. A successful run that reached the model without ending on the budget logs `reply budget did not stop the run`: Claude Code may not price that model, so its cut replies would be continued again.
- `<synthetic>` text is never a reply.
- A successful result with no text is an error.
- An assistant error frame followed by a good reply doesn't count.

**Query options:** `maxBudgetUsd: 1e-9` with `outputLimit: "stop"`, `tools: []`, `skills: []`, `settingSources: []`, `mcpServers: {}`, `strictMcpConfig: true`, `verbatimPrompts: true`, `maxTurns: 1`, `permissionMode: 'dontAsk'`, `includePartialMessages: true`, and a custom system prompt with `snapshot: false`. Pass `sessionId` only for case A: the SDK rejects it with `resume` unless `forkSession` is set.

**Case E** (a first message). The router stores `buildEntries(history)` (system entries only), the seeds, then `buildLiveEntry` as the **last** entry, carrying `queueSkipSlashCommands: true` and `queueSkipAttachments: true` (without them `/help` is answered locally and `/init` replaced) and a current timestamp (Claude Code ignores one older than 6 hours). The runner resumes that session with `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1`, set for E only (on a rebuilt chat ending without a reply it would start a turn of its own), and the prompt is an input stream that yields nothing.

**Client tools** (contract version 12, `src/translator/tools.ts`, `src/runner/client-tools.ts`).
- Active only when the model has `clientTools`, `outputLimit` is `"stop"` and `firstMessage` is `"seeded"`. Otherwise tools are ignored and reported, and tool history is a 400.
- A hand-written in-process MCP server lists the tools (the SDK's `tool()` changes schemas), and `CLAUDE_AGENT_SDK_MCP_NO_PREFIX=1` keeps names bare. `dontAsk` refuses each call without running it, and the budget ending stops the run after one request. Don't use `allowedTools`, `canUseTool` or hooks.
- Claude Code silently drops tools it dislikes (a bad root schema drops all of them) and cuts descriptions over 4096. The translator refuses those, and the runner compares the tool list in `init` with what was sent.
- Claude Code silently repairs mismatched calls and results, so the translator refuses them.
- A request ending on tool results is case E with `TOOL_RESULTS_NOTE` as the live message. Some text there can't be avoided, and it must be visible: with a zero-width character Haiku called the message blank in 12 of 20 replies, with the note in 0 of 20.
- Keep the last non-null `stop_reason`: after a cut inside a call a second `message_delta` carries null.
- The environment seed keeps `hasNoTools: true` even with tools.

**Subprocess environment** is an allow-list: `PATH`, `HOME`, `LANG`, `TZ` and what Forkline sets. Forkline sets the token, the config folder, `DISABLE_AUTOUPDATER`, `CLAUDE_CODE_DISABLE_ATTACHMENTS`, `ENABLE_CLAUDEAI_MCP_SERVERS=false`, `DISABLE_COMPACT`, the two refusal switches, `CLAUDE_CODE_DISABLE_TERMINAL_TITLE`, and the output cap when one is set. The SDK's `env` option replaces the environment rather than merging it. Nothing named `FORKLINE_*` or `ANTHROPIC_*` may reach it.

**Own label** (`--own-label`, `config.ownLabel`, off by default). Off, nothing on the wire changes: no `CLAUDE_CODE_ENTRYPOINT` in the env (the SDK sets `sdk-ts`) and no `scratchpadDirectory` in the environment seed. On, `buildQueryOptions` sets `CLAUDE_CODE_ENTRYPOINT=forkline` for cases D and E only (A has no seeds; C forks under a new id), and the router seeds `scratchpadDirectory` with exactly the path Claude Code computes (`claudeTempProjectDir`/`scratchpadPath` in `src/transcript/index.ts`). Both halves go together: the label without the seed injects the scratchpad paragraph, so `main.ts` refuses the flag when the path can't be seeded (no uid, or a work folder path over 200 characters). Under the label Claude Code makes an empty `<id>/scratchpad` folder per session id, two per run and one id never seen by Forkline; `removeScratchpadFolders` clears them at every startup (flag or not), and after each run with the flag (its own, plus any older than an hour; the deadline only covers the wait for the first reply, so it can't bound a run). `main.ts` refuses unknown start arguments.

**Adjustment header:** client field names can reach it through `<field>-ignored`, so values are made header-safe in `adjustmentsHeader`. An illegal value throws after the run has started.

## Things that were hard to learn

Each of these took measurement. Trust them over intuition, and re-measure after an engine upgrade.

**Removing the injected text.** Claude Code adds environment, model and date text once per session, right after the latest user message. It decides by comparing the structured `attachment` data in the transcript, not the text. So `buildSeedEntries` adds its own `environment`, `model` and `date` entries, and Claude Code adds nothing.
- The `rendered` field replaces what the model sees. It can't be empty, because that falls back to the default text, and spaces get a 400 from the API, so it holds one zero-width character.
- `renderedRole` only picks the role where the model allows it. It is not what makes this work.
- The data must match exactly: real working directory, platform, shell, OS version, `hasNoTools: true` (since 2.1.354), today's local date, and the model's id, `marketingName` and `knowledgeCutoff`. A mismatch is safe: Claude Code injects again, and a wrong folder adds an `# Environment update` message.
- `shell` is `zsh` if `zsh` is anywhere on `PATH`, otherwise `bash`, because the allow-list withholds `SHELL`.
- Seeded system entries use a `session_context` attachment, not `date`. A `date` entry made Claude Code announce a changed date when UTC and local dates differed.
- A first message is case E, seeded like a rebuilt chat with the live message stored last. Seeding case A the old way, with the live message sent as a prompt, would add a made-up `No response requested.` turn; case A remains only as the `"plain"` fallback.
- The billing and identity lines are in the system prompt, and this doesn't reach them.

**Caching.** It works on content, not sessions, so a rebuild gets the same hits a stored session would. On 17k tokens: swipe 100%, next turn 82 to 84%, edit 47 to 48% (the system prompt only), changed preset 0%. This doesn't depend on the injected-text removal. An early research note said rebuilds cached only the system prompt; that couldn't be reproduced, and the reason is unknown.

**System message positions.** In the request, a system message only exists right after a user message.
- One that follows a user message stays.
- One directly before a user message lands right after it.
- With no user message before it, Claude Code wraps it as a user message in `<system-reminder>` tags and adds `No response requested.`.
- Opus 4.7, 4.6, 4.5, Sonnet 4.6, 4.5 and Haiku 4.5 fold system entries into the user message in front of the live message. `claude-sonnet-5` wraps each entry in `<system-reminder>` tags.
- Twelve entry formats were tried and none keeps a slot directly before a user message without something worse. `system-position-changed` reports these cases.
- The lorebook's position depends on the client's preset, so never assume it is at the end.

**Short notes after the latest message can be ignored.** One short plain sentence alone in that slot: Haiku 1/5, Sonnet 5.5 0/5. With a `###` heading, 5/5 on both. In a 13-entry lorebook, 15/15. Two messages up, 15/15. More text in the same message helps, and the real environment block used to do that by accident. The owner decided to leave this: it is a model matter.

**Refusals.** Fable, Opus 5 and 5.5, Sonnet 5.5 and Haiku 5.5 have safety classifiers separate from the model. A refusal arrives as `model_refusal_no_fallback` plus `stop_reason: 'refusal'` plus `is_error: true`, with no text, and Forkline reports `content_filter`. `reasoning_extraction` fires when a preset asks for thinking or a plan in the reply; the fix is in the preset. The `model refused` log line has the category.

**Continue.** Lumiverse's real Continue action ends on the assistant reply, then a system nudge, with no user message. A resumed turn must end on a user message, so the translator keeps the reply in history and sends the last system message as the live prompt, reported as `continue-nudge-as-user`. A plain assistant prefill with nothing after it is still a 400. A zero-width user message plus the system nudge was tested instead: the API accepted it, but all 5 Haiku replies began "Mira's voice trailed off" and dropped the sentence, while the nudge as a user message mostly finished it. Lumiverse's Empty Send Nudge is a different path: a user message, which must not be blank or the chat ends on an assistant message and gets a 400.

**Lumiverse.**
- It treats `length` and `content_filter` as failed generations, and it fails a stream with no `finish_reason`. So stop-string matches end with `stop`.
- It reads a numeric `error.code` as the status.
- Its Claude tokenizer predates Opus 4.7, so it counts about 25 to 30% low.
- It can't resolve MagicDNS names, so it needs the Tailscale IP.
- It sends `model: "none"` until a model is picked.
- Roleplay text runs about 2.9 characters per token, so the usual divide-by-4 estimate is low.

**Local files.** Resumed sessions run from `/tmp/claude-resume-*`, which the SDK removes once the subprocess exits, so a folder stays if Forkline dies first. The server clears its own at startup. Case A leaves a transcript under `<configDir>/projects`, which the runner deletes after the run and again 10 s later, because an aborted process takes about 3 s to exit.

## Testing without spending usage

To see the exact request Claude Code builds, point `ANTHROPIC_BASE_URL` at a throwaway server on `127.0.0.1` with a dummy `CLAUDE_CODE_OAUTH_TOKEN`. Record the body, return a 400, and forward nothing. `tools/regression/capture.ts` does this. Claude Code retries after a 400, so expect several identical requests. Never send the real token there. A capture isn't a real API call, so confirm anything important on Haiku afterwards.

Test with enough runs. Several conclusions here were wrong after one or two runs, and small invented notes behave differently from a real lorebook.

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
| `No response requested.` accepted | Only chats with no greeting, and it comes from Claude Code |
| Runner never retries | A second run would duplicate the user's message |
| PolyForm Noncommercial | Blocks paid relays. A free relay is still barred by Anthropic's terms, not by the license |

## Open items

- **VPS deployment.** The owner follows `deploy/RUNBOOK.md`. Agents never connect to the VPS. Still unverified there: `setup-token` auth, the hardened unit, and whether the injected text stays gone and the email reminder stays absent.
- **Termux.** `deploy/TERMUX.md` covers running on Android inside `proot-distro` Ubuntu. It has never been run, so arm64, `proot` speed, seeds matching inside `proot` and Android killing the process are all unknown. Plain Termux can't work because Claude Code has no Android build, and patching the binary to load there is ruled out by the owner's rule 2.
- **The owner's main preset** has planning instructions that trigger `reasoning_extraction`. They plan to rework it.
- **Fable models** ran the seeded path for the first time on 2026-11-10: one small rebuilt chat each in check 13, with correct recall, plus a local capture showing no injected text for Fable 5.2 and 5.1. Nothing longer has been tried on them, and why the credits rejection stopped is unknown.
- **Never seen live:** a context-too-long error, a real usage-limit rejection, a refusal arriving mid-reply. The unit of `resetsAt` is assumed to be seconds.
- **A whitespace-only assistant entry** in history has no rule. It may get a 400.
- **Own entrypoint label (built 2026-12-13, off by default).** Forkline normally leaves `CLAUDE_CODE_ENTRYPOINT` unset, so the SDK labels every request `sdk-ts`. Public A/B tests (anthropics/claude-code#97074) show `sdk-*` labels use the 5-hour window about 1.6 to 2.9 times as fast as interactive or custom labels; the weekly effect is small or absent. Anthropic hasn't said whether this is intended, and the label setting is undocumented. `--own-label` sets `forkline` on cases D and E. Any non-SDK label makes Claude Code add a scratchpad paragraph (about 800 characters) as an `# Environment update`, so the router seeds `scratchpadDirectory` (`/tmp/claude-<uid>/<workDir, non-alphanumerics as dashes>/<sessionId>/scratchpad`) when the flag is on. Case A has no seeds, so it keeps `sdk-ts` (owner's decision). Unverified: whether the meter really drains slower for Forkline's cache-read-heavy chats, and the VPS. `CLAUDE_CODE_ENTRYPOINT_ON_REQUESTS` is read only for `claude-desktop-3p`; ignore it.
- **Session-title side requests:** they fire only on a first message sent as a prompt (case A, now only with `firstMessage: "plain"`; case E sends none). On 2.1.345 a local capture shows two side requests beside the main call, one before and one after it. `CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1` stops both, and Forkline sets it on every run since 2026-12-11.
- **Refusal fallback** (measured 2026-12-11 on 2.1.345 with a local fake API and a dummy token, so without Anthropic's feature flags). After a refusal Claude Code sends the same turn to the same model once more (adding the `fallback-credit-2026-06-01` beta), and if that is refused too, it retries on another model. Offline that was `claude-opus-4-8`. The 2.1.345 changelog says cryptanalysis refusals go from Fable 5.2 to Fable 5.1 and from Opus 5.5 to Opus 5. Forkline turns the switch into `model-mismatch`, but only at the fallback's `message_start`, after that request was sent. `CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK=1` (or `CLAUDE_CODE_NO_MODEL_FALLBACK=1`) stops the switch, leaving one same-model retry. Adding `CLAUDE_CODE_DISABLE_REFUSAL_RETRY=1` leaves exactly one request, ending in `model_refusal_no_fallback`, which Forkline reports as `content_filter`. `CLAUDE_CODE_REFUSAL_FALLBACK_CATCH_ALL=0` alone changes nothing. Since 2026-12-11 Forkline sets `CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK=1` and `CLAUDE_CODE_DISABLE_REFUSAL_RETRY=1` on every run (owner's decision: a refusal should cost one request, like the other classifiers). The `model_refusal_fallback` handling and the model guard stay as a backstop. Unverified: Claude Code also knows `server-side-fallback-*` betas, where the API switches models inside one request. None was sent offline, and whether real flags turn it on, and whether these switches stop it, is unknown.
- **Engine findings** (2026-11-10, from reading the 2.1.322 binary, then local captures and a few Haiku calls). The first-message route is now built; the rest is not in the code and needs the owner's decision.
  - *First-message route: built 2026-12-11 as case E* (owner's decision D1: first messages only; rebuilt chats unchanged; `firstMessage: "plain"` as the fallback). Built without `CLAUDE_CODE_SKIP_PROMPT_HISTORY`, which is still the owner's open decision D4: the wire is the same with or without it, and Claude Code then appends its own entries to the per-request store, as on case D. Note use: a note after the first message is used 5/5 with a character prompt, but 0/5 with only "Answer in one short sentence." (the old route used it 5/5 only because it moved the note in front of the message as a `<system-reminder>` user turn plus `No response requested.`). Original finding: with `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1`, a seeded transcript of `[environment, model, date seeds, live user entry]` and an input stream that ends at once, Claude Code sends the user message and the fillers and nothing else: no environment text, no `No response requested.`, no title request. Live on Haiku a first message cost 112 input tokens against 425. The live entry must be last, and must carry `queueSkipSlashCommands: true` and `queueSkipAttachments: true` or slash commands are dispatched again. A system entry placed before it lands after it as a real system message.
  - *Image line.* Today an image in the latest message is saved under the temp folder and a text block `[Image: source: <path>]` is added to the prompt, unreported. `CLAUDE_CODE_SKIP_PROMPT_HISTORY=1` removes both, and also stops Claude Code writing to the session store, which Forkline doesn't read. Images in history are not affected. An image over about 2000 px is resized and gets a size note that no switch removes.
  - *Older models: tried and rejected.* `CLAUDE_CODE_FORCE_MID_CONVERSATION_SYSTEM=1` makes Claude Code send real system messages to the models that fold them, but the API refused them for Haiku 4.5 and Claude Code fell back to folding after a wasted request. Don't use it.
  - *Output limit: built 2026-12-12 as the budget ending* (see Rules the code must keep). Measured first: no switch; `UserPromptSubmit` doesn't fire for continuations; each continuation is a new request with a hidden `Output token limit hit. Resume directly…` reminder (4 requests per cut reply); abort doesn't stop them; SIGKILL at the cut is a race (wins on an idle host, lost 0/15 with Forkline's process starved). `maxBudgetUsd: 1e-9` gave 1 request in every offline run (idle, CPU-loaded, pinned, starved) and live on Haiku (`num_turns` 1 against 4). Lumiverse saves the partial text and shows its output-limit notice on `length`.
  - *Output limit, earlier note (2.1.322).* No switch stops the three auto-continues. The first cut-off shows as a `message_delta` with `stop_reason: "max_tokens"` before any continuation, so the runner could stop there and report `length`. Measured on Haiku: an abort at that point is not instant, and Claude Code still streamed about 2 s of a continuation, so the runner must stop reading rather than rely on the abort.
  - *Re-measured on 2.1.345 (2026-12-11): still works.* Local captures match the plan's table: one request, `user` then the fillers, no environment text, no side requests, `/help` as written, Haiku 4.5 folding as before, and the store unchanged after the run. Live on Haiku 5.5: 112, 123 and 109 input tokens (against 455 on case A today), `num_turns` 1.
  - *Plan.* `plan.md` (gitignored) holds the plan for these items, contract version 11. D1 (first-message route) is built. D2/D3 (cut-off replies) are built with the budget ending. D4 and D5 (images) are open. The v0 plan is `tasks/plan-v0.md`.
  - *No way found:* sampling parameters, and resuming inside an assistant reply.
- **Client tools: what is left.** Try LumiAgent on the phone. Tools stay off for Fable (untested) and for Opus and Sonnet 4.x and Haiku 4.5 (untested; the 4.5 models probably refuse a step after a tool call). `tool_choice` is ignored: Claude Code has no option for it, and forcing a call is a 400 on Opus 5.5, Sonnet 5.5 and Fable. Loading more tools mid-chat changes the tool list, so the cache starts over.
- **Claude Code's own web tools: not recommended.** WebSearch costs hidden side requests (about 15k tokens each), needs the budget ending off, and adds a "Sources:" list. WebFetch fetches model-chosen URLs from the host's IP, private addresses included.
- **The idle timer** keeps running while a slow client holds the stream, so a stall over 90 s would report `no output from Claude Code`.
- **Unused code left in place:** the `retention` config, `lockKey` and the limiter's lock path, the B and C route cases, and `router.record`.
- **Update the README** after deploying: the deploy note and "only tested with Lumiverse".

## Upgrading the engine

1. Change the exact pin in `package.json` and `SDK_VERSION` in `src/constants.ts`.
2. Run `npm run check:scope -- --label <name>` (free) and read the `wire-body` diffs: new injected text shows there first. If there is any, capture a `firstMessage: "plain"` run and compare the `environment` entry Claude Code stores with `buildSeedEntries`; a new field there is the likely cause.
3. Run `npm run regression`. Check 14 fails if the injected text returns, check 6 if caching changes, and check 11 if the injected text grows.
4. If check 11 changed for an understood reason, run `--record-baseline`.
5. A new model needs `marketingName`, `knowledgeCutoff` and `maxOutputTokens` in config, plus `foldsSystemMessages` if Claude Code folds its system messages.
6. Two routes depend on Claude Code internals and each has a config fallback. If check 17 fails (first message), set `firstMessage: "plain"`. If check 18 fails or every request ends in an error (the budget ending), set `outputLimit: "continue"`. If check 19 fails (the scratchpad paragraph is back under the own label), start without `--own-label`. Then fix the cause.
7. If check 14 fails, see "If Anthropic closes the injected-text workaround" in `docs/task-5-store-design.md`. A store is not the fix.

## Working style

- Read the code before changing it, and match its patterns. No features or refactors beyond the request.
- For a bug: reproduce it with a failing test, fix it, then run `npm test` and `npm run typecheck`. Use the regression suite for anything touching the runner, router or transcript.
- If a test result seems too good, check it with a harder case. Report results honestly, including ones that overturn an earlier claim.
- Scan for secrets before any push. Commit only when the owner asks.
