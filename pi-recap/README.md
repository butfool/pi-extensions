# @butcool/pi-recap

Auto-recap card for Pi. When a TUI session sits idle for a configurable number of minutes, the extension summarizes the active conversation branch with a separate model call and injects the result into the transcript as a dimmed, capped-height card.

## Behaviour

Idle is tracked from the last agent activity (`before_agent_start`, `agent_settled`). Every 30 seconds the extension checks:

1. The agent is idle (`ctx.isIdle()`).
2. No recap has fired yet in this idle period; activity resets the flag.
3. Elapsed time since the last activity is at least `idleMinutes`.
4. The branch holds at least 4 message entries.
5. The last message-bearing branch entry is not already a `recap` entry, so reopening a session that ended with a recap does not fire another one.

A recap uses only the active branch context, including the compaction summary. Before the session is converted to LLM messages, `!` shell output is removed, so the command and its exit status can be summarized without sending the command output. The transcript sent to the model keeps user and assistant text, each message truncated to 2000 characters, tool names with arguments truncated to 200 characters, and pairs each tool result with its call to record `returned` / `tool error` without copying result content. Bash tool calls additionally carry a recorded exit code when available and up to three `N passed/failed/skipped` counts from the end of the output, treated as hints rather than verdicts. The conversation is capped at 24000 characters, keeping the most recent tail.

The prompt asks for one plain-text paragraph of one or two sentences under 40 words, in the language of the user's most recent message: what is being worked on, then the current state or next step. The stored summary is collapsed to one paragraph and capped at 400 characters. The card sits on the `customMessageBg` background with one row of vertical padding: an `accent` bold `Recap` label and the generation date and time in `dim`, a blank row, then the summary in `customMessageText`. The collapsed view wraps the paragraph to terminal width (or truncates each line when `wrap` is `false`), capped at five visible rows; the expanded view renders it as Markdown. The summary and its timestamp are stored as a `recap` entry via `pi.appendEntry`.

Generation runs through `ctx.modelRegistry.streamSimple` with `reasoning: "low"` and `cacheRetention: "none"`. An in-flight request is aborted when a new agent run starts, the session shuts down, or the user navigates the session tree with `/tree`. A finished summary is discarded if the session leaf changed while it was generating. `/recap` replaces an automatic recap that is already running; an automatic recap does not start, and does not abort, while a manual recap is in flight. The cost is recorded with `pi.appendUsage` under the `recap` kind.

## Commands

```text
/recap                generate and inject a recap now
/recap-idle <minutes> set the idle threshold in minutes (persisted)
```

## Configuration

Config file: `~/.pi/agent/configs/recap.json` (or `$PI_CODING_AGENT_DIR/configs/recap.json`), created on the first `/recap-idle` write and read on every tick, generation, and card render.

```json
{
  "idleMinutes": 3,
  "model": { "provider": "anthropic", "id": "claude-haiku-4-5" },
  "wrap": true
}
```

| Option | Type | Default | Notes |
| --- | --- | --- | --- |
| `idleMinutes` | number | `3` | Minutes of inactivity before an auto-recap fires. Set via `/recap-idle`. |
| `model` | `{ provider: string, id: string }` | session model | Optional override. If omitted or unavailable with working credentials, the current session model is used. |
| `wrap` | boolean | `true` | Wrap the collapsed card at terminal width. Set to `false` to truncate each line instead. |

No environment variables are read.

## Install

```bash
pi install ./pi-recap
```

Or add the directory to `packages` in `~/.pi/agent/settings.json`.

## Development

```bash
npm install
npm run typecheck
npm test
```

`npm test` runs `tests/recap.test.mjs` through `node --test`, which loads `src/index.ts` with Node's built-in type stripping.

## License

MIT. The source is derived from `@nicknisi/pi-recap` 0.2.0 by Nick Nisi.
