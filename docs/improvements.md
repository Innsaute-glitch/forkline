# Improvements: what we looked for, and what we found

Research from 2026-12-27, on Agent SDK 0.3.354 (Claude Code 2.1.354). It covered the SDK's options, Claude Code's settings and changelogs, what Lumiverse sends and reads, other bridges, and Forkline's own code.

How each item was checked:
- **Live**: real calls on Haiku 5.5.
- **Offline**: the real Claude Code program against a fake API in a sandbox without network.
- **Read**: from code or documentation only.

## Built

- **Lumiverse's effort setting now works.** On a Custom connection it sends `reasoning: { effort }`, which Forkline ignored, so every chat ran at `defaultEffort`. Live: low gave 0 thinking tokens, max gave 736 and 1,171 (2 runs each).
- **Thinking tokens are reported**, as `usage.completion_tokens_details.reasoning_tokens`.

- **A reply that broke halfway now ends as an error.** When the API failed partway, Claude Code started again and Forkline sent half a reply plus a whole new one, marked as complete. Offline, 3 of 3 now end with "Claude's reply broke off before it was finished". Claude Code's second, unreadable request is switched off too.
- **Two misleading errors have clear text:** a dropped connection (was `Reached maximum budget ($1e-9)`) and a refused sign-in or blocked address (was `Claude Code is not signed in`). A full context window now ends as `length`.
- **Replies are about 1.4 s shorter**, with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`. Live medians of 8 runs: start of reply 1.93 s to 1.38 s, end after the last text 0.86 s to 0.03 s. It also turns off Anthropic's remote feature flags.
- **A sign of life while the model thinks:** a zero-width space as the first piece of reasoning, reported as `thinking-signal-added`. In one live run on Opus 5.6 it came 1.4 s before the thinking text. Not yet seen in Lumiverse itself.
- **Stop stops at once.** Live, Claude Code ended 11 to 18 ms after a stop (4 of 4); it was 2.8 s.
- **Nothing but Forkline's own temp folder is deleted from `configDir`.** It used to delete `projects` there, which in `~/.claude` holds Claude Code's transcripts and project memory.

## Bugs to fix

### 1. `/health` has no usage figures
- **Cause:** the setting that ends each run after one reply also stops the usage event. Live: 0 of 24 replies had it.
- **Fix:** correct the docs, or ask Claude Code through the SDK's experimental usage request. That needs the owner's yes, because it makes Claude Code call the usage endpoint.

### 2. Stopping the server can cut a running reply
- The 10 s wait is lost when the whole process group is signalled, as Ctrl+C does (offline, 6 of 6). The systemd unit's `KillMode=control-group` should do the same (read). `mixed` should fix it; test it on the VPS.
- A client that stops reading can block shutdown (offline, 2 of 2, rare).

## Gains worth having

### 3. `response_format` with a JSON schema
- **How:** `CLAUDE_CODE_EXTRA_BODY` (documented) can carry the API's own `output_config.format`. Live: valid JSON as normal text, one request, 3 of 3.
- `json_object` has no match and stays refused. `{"type":"text"}` is refused today for no reason.
- **Effort** small to medium. **Risk** medium: the variable can override anything, so Forkline must fill it from a fixed list. Only useful if a client needs it.
- The same route carries stop strings to the API (live), which would let Claude stop by itself.

### 4. Why the cache missed, and what it saved
- The API can say why a request missed the cache. With the real id of the previous reply it answered `system_changed` (live, 2 of 2). Forkline sends an invented id today.
- A small command could sum up cache use per model and day from the log. Stopped replies log no usage yet, so that comes first.
- **Effort** small to medium. **Risk** low. **Rules:** none; no text changes.

### 5. Shorter silence when Claude is overloaded
- Claude Code tries 11 times over about 3 minutes before giving up, and nothing shows it (offline). `CLAUDE_CODE_MAX_RETRIES=5` would give up after about 18 s (estimated from the timings). Logging each try is tiny. The number is the owner's choice.

## Smaller points to work on

Offline or read, unless marked.

**Behaviour**
- **Stopped and broken replies log no usage**, so any savings total would be wrong. `message_start` already has the input and cache numbers.
- **`data:image/jpg` is refused** with a 400; only `image/jpeg` passes. One such image in the history blocks the whole chat. Accepting it is a change to report.
- **`response_format: {"type":"text"}` is refused**, though it asks for what happens anyway.
- **`tool_choice: "none"` still offers the tools.** It is reported as ignored. The owner's choice.
- **A slow client holds the slot and the idle timer.** Same cause as the blocked shutdown in item 2: the wait for the client ignores the abort.
- **Paid credits in use** are reported by Claude Code in the usage event and dropped. `/health` could show them once item 1 is solved.

**Error texts to improve**

| Today | Should also say |
|---|---|
| `missing or invalid API key` | Use the `FORKLINE_API_KEY` value as the client's key |
| `no route for GET /x` | The base URL should end in `/v1` |
| `request body is too large` | The limit, and that images are the likely cause |
| `assistant prefill is not supported` | Send a user message, or use the client's Continue |
| `tools are not supported` | Only this model lacks them (`clientTools` in the config) |
| `Prompt is too long` | Lower the client's context size or start a new chat |
| `model returned an empty reply` | Regenerate to try again |
| `Claude Code ended without a result` | A message that is only a Claude Code marker gets no reply; add some words |
| `process exited with code 143` or `broke off`, at a shutdown | Forkline is restarting |
| `server is busy` | Wait for the running reply, or raise `concurrency` |
| `message intercepted as a Claude Code command` | Reword the message |

**Old code**
- The `mirror_error` branch in `src/runner/run.ts` can't happen any more. Harmless.

**Tools and checks**
- `tools/regression/capture.ts` let Claude Code contact Anthropic with the dummy token. The traffic switch leaves only its settings and policy requests; a sandbox without network stops those too.
- Add a check that requests still ask for the 1-hour cache.
- The SDK's `runSessionStoreConformance` could test our in-memory store before an engine upgrade.

**Docs to correct**
- README: the example config "shows every field", but `systemHeader` is missing.
- README: `timeouts` is called an overall limit, which holds only until the reply starts.
- README and `HANDOFF.md`: `/health` usage (item 1).
- `deploy/TERMUX.md`: `firstByteMs` is the first frame, not the first text.
- `deploy/forkline.service`: its comment promises the 10 s wait (item 2).
- Runbook, "Adding a model": leaves out `clientTools` and `foldsSystemMessages`. The installer also keeps the old config, so new models don't arrive with an upgrade.

## Settings in Lumiverse that keep the cache

The cache works from the start of the request up to the first difference. Anything that changes, or moves as the chat grows, makes everything after it be written again.

Live, a 9k-token chat, next turn, the same in 2 of 2 runs:

| Note position | Read from cache | Written again |
|---|---|---|
| No note | 8,981 | 17 |
| Depth 4, text never changes | 3,893 | 5,182 |
| Depth 0, text never changes | 9,042 | 34 |
| Depth 0, text changes every turn | 9,042 | 35 |

From Lumiverse's code (read):
- **Safe for changing text:** author's note at depth 0; lorebook "At Depth" 0 with the system role; "After Main"; prompt blocks placed after the history.
- **Not safe:** depth 1 or more (4 is the default); "Before Main", which is in the system prompt; the positions around the author's note and the example messages, which land near the first message.
- Trimming the oldest messages every turn also loses the history. Use a context anchor, and turn Message Limit off.
- A short plain note at depth 0 is often ignored by the model. Give it a heading.
- Databank text without `{{databank}}`, and fallback or Cortex memory, go into the system prompt, so a change there loses the history too.
- Cache numbers should show in Lumiverse if the connection's provider is "OpenAI" with Forkline's URL. Custom shows none. Not tried.
- Start Reply With, assistant prefill, audio and images on assistant messages end in a 400.

## Checked and dropped

- **Changing effort mid-chat:** keeps the cache on the same model (live on Haiku, 2 of 2).
- **Starting Claude Code ahead of time:** a prepared process can't take a rebuilt chat, and parking one saved about 45 ms.
- **Keeping history cached when text before it changes:** impossible without moving the text. The cache is a prefix match.
- **The SDK's `outputFormat`:** adds a tool and its own instructions. Item 3 is better.
- **Upgrading to 0.3.358:** nothing to gain, nothing breaks. Requests are the same.
- **Speeding up Forkline itself:** it adds about 5 ms on a 500-message chat, and doesn't hold text back.
- **`CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`, the retry watchdog, thirteen other "disable" variables:** harmful or no gain.
- **Starting Claude Code ourselves (`spawnClaudeCodeProcess`) to stop it faster:** the SDK then leaves out a flag, and Claude Code's own 8 KB prompt replaced ours. Forkline watches the process instead.
- **`interrupt()`:** never answered, because our input to Claude Code is already closed.
- **Ideas from other bridges** that call Anthropic directly, patch the program or serve several people: against the rules.

## Still open

- **`sdk-ts` label:** public evidence for the 5-hour effect grew, and Anthropic hasn't answered. A fair test costs roughly 6 to 24% of a 5-hour window.
- **Not covered:** LumiAgent, Termux, the VPS, long chats on Fable, memory and disk use, and clients other than Lumiverse. The settings keys were read by name only.
