# keepalive: notes for the user

`SKILL.md` is what agents read. This file holds setup, costs and test history, which agents do not need.

## Setup (once)
The subagent path needs three settings. Without them it degrades as noted below.
```json
"hooks": {"SubagentStop": [{"hooks": [{"type": "command",
  "command": "$HOME/.claude/skills/keepalive/hold.sh", "timeout": 3600}]}]},
"subagentPromptCacheTtl": "1h",
"env": {"CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS": "3900000"}
```
All three are set in `~/.claude/settings.json` (checked 2026-11-23).
- **Hook missing:** subagents are not held. The orchestrator take-over in SKILL.md section 4 applies.
- **Stall timeout not raised:** Claude Code fails a subagent that is idle for 600 s, so the hook ticks every 9 minutes instead of every 50. It still works, at about five times the tick cost.
- **`subagentPromptCacheTtl` missing:** subagents use a 5-minute cache, so a long hold stays silent but the cache is cold when the job ends.

## Files
- `park.sh`: registers a wait. Modes: `run`, `watch` and `until` (for an agent waiting on another agent's answer file).
- `hold.sh`: the SubagentStop hook. It holds a subagent whose last message says `parked <id>`, on that wait. Any other subagent passes at once.
- `wait.sh`: the main session's background waiter.
- `lib.sh`: shared helpers and the state-file format.
- State is in `/tmp/claude-keepalive-<uid>/`. `hold.log` there shows each hold, its tick length and its result.

## Costs
- The 1-hour cache makes every subagent cache write cost 2× base instead of 1.25×. Set globally, that applies to every subagent in every project; you chose that on 2026-11-21. Set it per project instead if the cost shows up.
- A tick is one cached read of the agent's context (0.1× base). A cold restart costs about 19 ticks, so after roughly 16 hours of ticking it is cheaper to let the cache expire. Hence the 12-hour default limit.
- The raised stall timeout also means a truly stuck subagent, in any project, takes about 65 minutes instead of 10 to be failed by the harness.

## Test history
- The stall-timeout variable and the cache setting are undocumented. They were found in, and tested on, Claude Code 2.1.322 (12 Nov 2026): a Haiku subagent held 50 minutes, then read 44,704 tokens from cache and wrote 203. Re-test after a Claude Code update.
- Tested with one 50-minute tick. Many consecutive ticks over several hours are not yet tested.
- 2026-11-23: `until` mode tested live (Sonnet owner parked on a Haiku helper's answer file): held 3 min, released with DONE 3 s after the file appeared, no early hand-back.

## Known limits
- An agent that waits but ends its turn without `parked <id>` is not held.
- `until` mode cannot tell that the agent it waits on died without writing its file. Helpers and builders are told to always write it, even on failure. If one crashes, the parked owner waits until the 2-hour cap.
- `park.sh` clears waits left behind by killed agents (an hour past their cap) each time it runs.
