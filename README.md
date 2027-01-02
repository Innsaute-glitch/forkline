# Forkline

A small personal server that gives OpenAI-compatible chat clients access to Claude through your own Claude subscription.

Forkline exposes `/v1/chat/completions` and `/v1/models`. Each request is answered by the official Claude Code program, run through the [Claude Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk). Any client that speaks the OpenAI chat format can use it. It has been tested with [Lumiverse](https://github.com/prolix-oc/Lumiverse).

> Forkline is an independent project. It is not made by, endorsed by, or affiliated with Anthropic. "Claude" and "Claude Code" are Anthropic's trademarks.

## Before you use it

- **It is for one person, on their own account.** Anthropic's documentation says subscription limits assume ordinary, individual use, and that developers building products should use API keys. Don't offer a Forkline server to anyone else, and don't build a service on it.
- **Your usage draws on your subscription limits.** Long chats use them quickly.
- **It only ever runs the official, unmodified Claude Code binary.** Forkline contains no patched binaries, makes no direct calls to Anthropic, and doesn't read, refresh or forward OAuth tokens. The token you provide goes to the Claude Code process and nowhere else.
- **It depends on undocumented behaviour.** See [Known limitations](#known-limitations). A Claude Code update can break it, so the SDK version is pinned and there is a regression suite to run before any upgrade.

## How it works

OpenAI clients are stateless: they send the whole conversation every time. Claude Code is stateful: it resumes a session from a transcript. Forkline bridges the two.

```
client ──► HTTP server ──► translator ──► router ──► runner (Claude Code) ──► stream mapper ──► client
```

1. **Translator.** Splits the request into a system prompt, history and the latest user message, and notes anything it had to change.
2. **Router.** Rebuilds the whole chat, the latest message included, as a Claude Code session transcript, held in memory for that request. Claude treats earlier replies as its own turns.
3. **Runner.** Starts Claude Code with its own tools, skills, MCP servers and settings files turned off, in an empty folder, with a restricted environment. It checks that the model that answered is the one requested, and maps failures to clear errors.
4. **Stream mapper.** Turns the output into OpenAI chunks, streams reasoning as `delta.reasoning_content`, and enforces `stop` strings.

Forkline rebuilds every request and stores no chats. The one thing it remembers is a reply that calls tools (with `--keep-all-thinking`, any reply in a chat with tools), in memory only, so that the model's thinking can go back with the results: see [Tools](#tools). Prompt caching works on content, so a rebuild that sends the same bytes gets the same cache hits a stored session would. Measured on a 17k-token synthetic chat with Haiku 5.5:

| Action | Prompt read from cache |
|---|---|
| Regenerate (identical request) | 100% |
| Next turn, with extra context after the latest message | 84% |
| Edit an earlier message | 48% (the system prompt) |
| Change the system prompt | 0%, or most of what stands before the change with the [cache split](#cache-split) |

[docs/task-5-store-design.md](docs/task-5-store-design.md) explains why there is no session store, and when one would be worth adding.

## What it does

- Streaming and non-streaming chat completions.
- Visible reasoning, when the model produces it.
- `stop` strings, enforced on the visible text.
- Images in user messages, as base64 `data:` URLs of PNG, JPEG, GIF or WebP.
- The client's own tools: calls are returned to the client, and results sent back are passed on. See [Tools](#tools).
- `reasoning_effort` (or `reasoning: { "effort": ... }`) and `max_tokens` mapping.
- Token usage with cached and thinking tokens, in the OpenAI fields.
- Mid-conversation system messages, kept as real system messages.
- A model guard. If Claude Code serves a different model from the one requested, the request fails instead of quietly substituting.
- Real HTTP errors. The status is held until the model has actually started, so failures before any output are not disguised as a 200.
- Bearer key on every route, and a listen address limited to loopback or a Tailscale IP.
- No message content, API key or token in the logs.

## Nothing changes silently

Forkline forwards what the client sent. Anything it has to change is listed in the `X-Forkline-Adjustments` response header and in the log. Setting `adjustments` to `reject` in the config turns these into a 400 instead, except `system-header-added`, `environment-block-replaced`, `tools-normalized` and `tool-results-note-added`.

| Adjustment | Meaning |
|---|---|
| `system-header-added` | A short configurable header was added before the client's system text |
| `environment-block-replaced` | Claude Code's environment, model and date text was left out (see below) |
| `model-defaulted` | The requested model is unknown, so the default was used |
| `<field>-ignored` | A request field has no effect, for example `temperature-ignored` |
| `tools-ignored` | `tools` or `tool_choice` was ignored: the model has no `clientTools` in the config, or the list was empty |
| `tools-normalized` | The request has tools. Claude Code sorts them by name and reorders the top-level keys of each schema |
| `tool-strict-dropped` | A tool had `strict: true`, which Claude Code drops |
| `tool_choice-ignored` | `tool_choice` was not `auto`. The model still decides for itself |
| `tool-results-note-added` | `[End of tool results]` was added after the tool results a request ended on. It stays there on later steps |
| `thinking-restored` | The model's own thinking was put back in front of its earlier tool calls. See [Tools](#tools). It is added even with `adjustments` set to `reject` |
| `max-tokens-capped` | `max_tokens` was above the model's limit and was lowered |
| `effort-mapped` | A reasoning effort of `minimal` or `none` became `low` |
| `thinking-signal-added` | Streamed replies only, unless `thinkingDisplay` is `omitted`: if the model thinks, one invisible zero-width space is sent as the first piece of reasoning, so the client can show that thinking has begun |
| `trailing-system-moved` | System messages after the last user message were moved in the transcript |
| `system-position-changed` | A system message could not keep its exact position or role |
| `blank-user-dropped` | A blank user message in the history was removed, because the API rejects it |
| `blank-system-dropped` | A whitespace-only system message in the history was removed, for the same reason |
| `blank-assistant-dropped` | An assistant message in the history with no text and no tool call was removed. Claude Code would put a made-up reply there |
| `message-name-ignored` | A message's `name` was ignored: Claude has no such field |
| `image-detail-ignored` | An image's `detail` was ignored, unless it was `auto` |
| `image-type-corrected` | An image labelled `image/jpg` was sent as `image/jpeg`, with the data unchanged |
| `reasoning-replay-ignored` | Reasoning resent on an assistant message was ignored |
| `cache-marker-ignored` | A [cache marker](#cache-split) had no effect and was left out |
| `continue-nudge-as-user` | A system message after a final assistant message was sent as the user's message, so a client's Continue action works |

## Tools

Forkline passes the client's own tools to the model and returns the calls. The client runs them; Claude Code's own tools (files, shell, web) stay off, and nothing is ever run by Forkline.

- Works on models with `"clientTools": true` in the config. On others, tools are ignored and reported, as before. The example config turns it on for the models it was tested with: Opus 5.6, 5.5 and 5, Sonnet 5.6, 5.5 and 5, and Haiku 5.5. It also needs the default `outputLimit` and `firstMessage`.
- Each step of an agent is one request. In a test with 66 tools, about 95% of each later step was read from cache.
- The model keeps its thinking between steps. Clients can't send it back in a form the API accepts, so Forkline holds replies that call tools: the thinking, the text and the tool arguments, in memory only. They are removed at the first request after a day without use, or when Forkline stops.
  - A plan made in a plain reply ("here is the plan, shall I start?") loses its thinking, because that reply calls no tool. Start with `--keep-all-thinking` to keep the thinking of every reply in chats where the client sends tools. It costs more input tokens. Claude Code asks the API to keep all thinking in the prompt, also from before your latest message. `npm run regression -- --only 27` tests that against the real API. A reply cut at the length limit or by a stop string is left out. Chats without tools stay as they are.
  - The API ties thinking to everything before it. After an edit, or a change of system prompt, tools, model or effort, the thinking that came after that point is left out, and the chat goes on without it.
  - A note that your client moves to the end on every step counts as such a change, so no thinking is kept then. Leave the note where it was, or, if its text never changes, put it in the system prompt.
  - Thinking that is sent back counts as input tokens. The `thinkingRestored` field of each `request` log line says how many replies had theirs put back. If the API refuses it all the same, Claude Code sends the request again without it, and nothing in the log shows that.
- Tool calls and results in the history are passed on as real ones. Every call must be answered by the `tool` messages directly after it.
- A tool Claude Code would damage or drop is a 400 that names it: a description over 4096 characters, a schema without `"type": "object"` at the root or with `anyOf`, `oneOf` or `allOf` there, or a repeated name.
- `tool_choice` has no effect.

## What Claude Code adds to the prompt

Claude Code adds its own text to every session. On Claude Code 2.1.354 with a `setup-token` login:

| Text | Where | Status |
|---|---|---|
| A billing metadata line | First system block | Stays |
| `You are a Claude agent, built on Anthropic's Claude Agent SDK.` | Second system block | Stays |
| Environment details: folder, OS, shell, no tools | After the latest user message | Left out |
| Model name and knowledge cutoff | After the latest user message | Left out |
| Today's date | After the latest user message | Left out |

The environment text lands right after the latest message, where it can distract the model. Forkline turns it off with two Claude Code environment variables. That saves about 360 tokens per request and leaves your latest message as the last thing the model reads, apart from any system messages your client put there.

As a result the model doesn't know the date, its working folder, or its exact model name. If your prompt needs the date, have your client supply it.

## Requirements

- Node.js 22 (`.nvmrc` holds the exact version)
- A Claude subscription and a token from `claude setup-token`
- Linux. It is tested on x64. It has also run on an Android phone through Termux, with less testing: see [deploy/TERMUX.md](deploy/TERMUX.md)

## Quick start

```bash
git clone <this repository> forkline
cd forkline
npm ci
npm run build
```

Create `secrets/forkline.env`, which git ignores:

```bash
FORKLINE_API_KEY=<any random string, at least 16 characters>
FORKLINE_CLAUDE_TOKEN=<output of "claude setup-token">
```

Start the server. It reads `config/forkline.dev.json` and listens on `127.0.0.1:8800`:

```bash
npm start
```

Check that it answers:

```bash
source secrets/forkline.env
curl http://127.0.0.1:8800/v1/chat/completions \
  -H "Authorization: Bearer $FORKLINE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"claude-haiku-5-5","messages":[{"role":"user","content":"Say hello."}]}'
```

Then point your client at `http://127.0.0.1:8800/v1` with the same key.

### Stopping the server

`Ctrl+C` in a terminal also reaches Claude Code, so a running reply ends at once. The systemd service in `deploy/` signals only the server: a running reply gets 10 s to finish before it is cut off, and stopping takes about 15 s at the most.

## Configuration

Set `FORKLINE_CONFIG` to the path of a JSON file. `config/forkline.example.json` shows every field in use except `systemHeader`, which is optional.

| Field | Purpose |
|---|---|
| `listen` | Host and port. The host must be loopback or a Tailscale address |
| `models` | The model list, each with `id` and `claudeModel` |
| `defaultModel` | Used when the client sends an unknown model |
| `systemHeader` | Text added before the client's system prompt |
| `thinkingDisplay` | `summarized` or `omitted` |
| `defaultEffort` | Used when the client sends no reasoning effort |
| `adjustments` | `report` or `reject` |
| `outputLimit` | `stop` (default) or `continue`. `stop` ends a reply that reaches `max_tokens` after one request. It works by setting a near-zero `maxBudgetUsd`, which makes Claude Code stop after each response. `continue` is a fallback in case an engine update breaks that |
| `firstMessage` | `seeded` (default) or `plain`. How the latest message of any chat reaches Claude Code: stored with the rest of the chat, or sent as a prompt. `plain` is a fallback in case an engine update breaks the default, and turns client tools off |
| `concurrency` | Limits on running and queued requests |
| `timeouts` | Idle and overall time limits |
| `limits` | Request body size |
| `paths` | The Claude Code working folder and config folder. Give each running Forkline its own config folder: temporary chat files live there and are cleared at start and stop |
| `retention` | Unused. Accepted so that older config files still load |
| `debug.captureBodies` | Logs request bodies, including chat text. Leave it off |

Each model can also set these:

| Field | Purpose |
|---|---|
| `maxOutputTokens` | The model's output limit, used to report `max-tokens-capped` |
| `marketingName`, `knowledgeCutoff` | Unused. Accepted so that older config files still load |
| `foldsSystemMessages` | Set for models where Claude Code turns system messages into user text |
| `clientTools` | Set to `true` for models that may use the client's tools. See [Tools](#tools) |

### Start flags

Pass them after `--`; they can be combined. Forkline refuses to start on any argument it doesn't know, so a mistyped flag can't go unnoticed.

| Flag | Effect |
|---|---|
| `--own-label` | Names Forkline as the client on each request. See below |
| `--manual-dynamic-cache` | Splits the system prompt for caching at your own marker instead of automatically. See [Cache split](#cache-split) |
| `--short-history-cache` | Keeps the chat in the cache for 5 minutes instead of an hour. See [Short history cache](#short-history-cache) |
| `--keep-all-thinking` | In chats with tools, gives the model the thinking of all its replies back, not only of those that call a tool. See [Tools](#tools) |

#### Own label

`--own-label` makes Claude Code name Forkline as the client on each request (`forkline`) instead of the Agent SDK's default `sdk-ts`. It is off unless you pass it:

```bash
npm start -- --own-label
```

Why it exists: public tests ([anthropics/claude-code#97074](https://github.com/anthropics/claude-code/issues/97074)) found that requests labelled `sdk-ts` or `sdk-cli` use the 5-hour usage window about 1.6 to 2.9 times as fast as other labels for the same tokens. The weekly window showed little or no difference. Anthropic hasn't said whether that is intended, and the label setting is undocumented, so it stays off by default and using it is your call.

What it changes:
- The label, in the request's user-agent, billing line and metadata. Nothing else in the request changes.
- Claude Code makes empty folders for each request in Forkline's temp folder. They are removed when Forkline starts or stops.

## API

| Route | Purpose |
|---|---|
| `POST /v1/chat/completions` | Chat, streaming or not |
| `GET /v1/models` | The configured models |
| `GET /health` | Status, active and queued requests, and `rateLimits` |

`rateLimits` is normally `null`: with the default `outputLimit: "stop"`, successful replies bring no subscription usage. A request refused at a usage limit, or for missing usage credits, can fill it. With `"continue"` replies may fill it too, but that has not been tried against the real service. An entry stays until a newer one or a restart, so it can say `rejected` long after requests work again: see its `updatedAt`.

Every route needs `Authorization: Bearer <FORKLINE_API_KEY>`. Errors look like this, with `code` holding the HTTP status:

```json
{ "error": { "message": "...", "type": "usage-limit", "code": 429 } }
```

## Known limitations

**Undocumented behaviour**
- Rebuilding sessions relies on the SDK's `sessionStore` option, which is marked alpha, and on a transcript format that isn't documented.
- The two variables that turn off the environment text aren't documented. If an update drops them, the text comes back and costs about 360 tokens per request. Chats keep working, and the regression suite catches it.
- With the default `firstMessage`, Claude Code reads a few texts as its own markers. A latest message that is only `[Request interrupted by user]`, `[Request interrupted by user for tool use]` or a `<bash-input>` block fails with a 502, and `<bash-stdout>` gets a line added.

**Model behaviour**
- Fable 5.2, Fable 5.1, Fable 5, Opus 5.5, Opus 5, Sonnet 5.5 and Haiku 5.5 have safety classifiers that can decline harmless requests. The client sees `finish_reason: content_filter` and no reply. The log has a `model refused` line with the category.
- `reasoning_extraction` is a common cause. It fires on prompts that ask the model to write its thinking or plan into the reply. Remove that instruction, and use the reasoning Forkline already streams.
- A short note arriving alone after the latest message can be ignored. In testing, a one-sentence note in that position was often missed, while a block of 13 entries was used every time. Headings help. On a chat's first message with no system prompt at all, Haiku 5.5 ignored even a headed note there; with a system prompt it used it every time.

**Message layout**
- In the request, a system message can only sit right after a user message. One placed directly before a user message lands just after it, and `system-position-changed` reports this.
- On Opus 4.7 and earlier, Sonnet 4.6 and 4.5, and Haiku 4.5, Claude Code turns system messages into user text in front of the latest message.
- A system message with no user message before it in the history (rare: after a dropped blank user message) is sent as user text. With `firstMessage: "plain"` that happens on a first message too, and Claude Code adds an assistant turn saying `No response requested.` there and between two user messages.
- User messages next to each other reach the model as one, with a blank line between them.

**Parameters and models**
- `temperature`, `top_p`, `seed` and other sampling fields have no effect. Claude Code offers no such controls.
- `n` above 1, any `response_format` other than `{"type": "text"}` and assistant prefill are rejected with a 400. So is tool history on a model without `clientTools`.
- Claude Code can't resume partway through a reply. A client's Continue action asks the model to carry on instead, so a sentence cut off mid-word may not join perfectly.
- A reply that reaches `max_tokens` ends there with `finish_reason: length`, after one request, and thinking counts towards the limit. If thinking uses the whole limit, the reply is empty. With `outputLimit: "continue"`, Claude Code instead continues up to three times (each a new request) and the reply then ends in an error.
- Remote image URLs are never fetched.
- Claude Code shrinks an image larger than about 2000 pixels on a side and adds a line of text with its original and new size. No setting turns that off, and Forkline doesn't report it. Resize the image first if that matters.
- Fable models need usage credits. Without them, requests return a 429.
- Compaction is off, so a chat that outgrows the context window should fail with a clear error. It is never silently rewritten. This hasn't been tested end to end.

**Clients**
- Client token counters can read low. Claude 4.7 and later models use a tokenizer that produces about 30% more tokens for the same text.
- Forkline has only been tested with Lumiverse.

### Where to put context that changes

Clients often add extra context that changes between turns, such as retrieved notes. Everything after a change in the prompt has to be rewritten to the cache, so placement matters. Measured on a 17k-token synthetic chat with Haiku 5.5:

| Placement | Cached, same context | Cached, one entry changed |
|---|---|---|
| With the system prompt | 100% | 0% |
| After the first message | 100% | 47% |
| After the latest message | 84% | 84% |
| After the previous user message | 47% | 47% |

These figures are without the cache split below, which helps the first row.

Constant context works best near the top. Context that changes suits the end, where the cost stays flat as a chat grows.

### Cache split

Claude Code normally caches the system prompt as one piece, so a change near its end throws all of it away. Forkline marks where the changing part begins, and the part before it stays cached. The text the model reads is the same either way.

- **Automatic (the default).** Forkline compares the system messages of each request with those of the last hour and splits where they start to differ. The first request with a change still writes everything; later ones read the steady part from cache. If the steady part grows or is edited, the split moves as soon as the saving pays for writing it once more, so a small steady text can take several requests to join. In a test with a 6k-token system prompt and a different last message each time, the third and later requests read over 99% from cache. Without the split it is 0%.
- **By hand, with `--manual-dynamic-cache`.** Send a system message that holds only `__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__`, after the constant part, with the changing part right after it and before the first message of the chat. It works from the first request. Without a marker nothing is split. A marker that has no effect, because it stands elsewhere or the flag is missing, is left out and reported as `cache-marker-ignored`.

The split falls between system messages, never inside one, so a client that joins its whole system prompt into one message gets none. The chat itself comes after the system prompt, so it is still written again whenever the changing part changes. For the automatic split Forkline keeps hashes of system messages in memory, never the text, and forgets them after an hour or a restart. In a chat whose thinking goes back to the model, the split stays as it was when that thinking was made. With `--manual-dynamic-cache` your marker decides, so moving it leaves out the thinking made before the move. The `cacheSplit` field of each `request` log line has the number of system messages before the split, Forkline's own header included, or `null`.

### Short history cache

A cached hour costs 2 times the input price to write, and a cached 5 minutes 1.25 times. If most requests rewrite the chat anyway, for example because entries before it keep changing, `--short-history-cache` makes that cheaper. Only the chat gets the 5 minutes; the system prompt keeps its hour, and the text sent is the same. Each use within 5 minutes renews it. If you usually take longer than 5 minutes between requests and the chat does stay cached, leave it off. The Claude Code variable behind it isn't documented; if an update drops it, the hour comes back.

### Finding what breaks the cache

The `firstChange` field of each `request` log line says where a request first differs from the closest one of the last hour. Everything after that place is written to the cache again. It holds a position, never text:

| Value | Meaning |
|---|---|
| `none` | The same request again |
| `system 19/24` | The 19th of 24 system messages, Forkline's own header included |
| `message 37/41 (user)` | The 37th message of the chat. On a normal next turn this is near the end |
| `note 1/2 after the latest message` | A system message after your latest message |
| `end` | The same as an earlier request, which went on longer |
| `null` | Nothing close enough in the last hour, or a different model or tool list |

## Deployment

The `deploy/` folder holds an install script, a hardened systemd unit and a runbook for a VPS on Tailscale. Follow [deploy/RUNBOOK.md](deploy/RUNBOOK.md). The pack has passed syntax and unit checks but has not yet been run on a real server.

To run it on an Android phone beside your client, with no server, see [deploy/TERMUX.md](deploy/TERMUX.md). It has run there, but not every check in that guide has been done.

Never expose Forkline to the public internet. It drives a program on your server with your subscription.

## Development

```bash
npm test             # unit tests, no Claude calls
npm run typecheck
npm run test:live    # real calls on Haiku
npm run regression   # real calls, including one per configured model
```

`test:live` and `regression` use your subscription. Run the regression suite before changing the SDK version in `package.json`. It checks the behaviour this project depends on, including that Claude Code's own text stays out and that no chat text is left on disk.

| Path | Contents |
|---|---|
| `src/translator/` | OpenAI request to internal form |
| `src/transcript/` | Session transcript entries |
| `src/router/` | Stores the chat for one request and chooses how it starts |
| `src/runner/` | Runs Claude Code, guards and error mapping |
| `src/stream/` | SSE and JSON output, stop strings |
| `src/http/` | Server, auth, queue |
| `tools/regression/` | Live checks against the real engine |
| `fixtures/` | Invented requests and expected output |
| `deploy/` | Install script, systemd unit, runbook |

Tested with Agent SDK 0.3.354, which bundles Claude Code 2.1.354.

## License

Forkline is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). Personal, hobby and other noncommercial use is allowed, including changing and sharing the code under the same terms. Commercial use is not allowed. This is not an open source license in the usual sense.

The license covers Forkline's own code. The Claude Agent SDK and Claude Code have their own terms, and Anthropic's terms apply to how you use your account whatever this license allows.

Required Notice: Copyright 2026 Innsaute-Glitch
