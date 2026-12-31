# @butcool/pi-title-renamer

Automatically name each Pi session from its conversation. The generated title is applied to the Pi terminal title, optionally to the session name, and to the Herdr tab label when running inside Herdr.

## Title format

The title model returns one line in the form `<CODE>: <Title>`.

- `CODE` is 2 to 6 uppercase ASCII letters or digits naming the subject at a glance, such as `BUG` or `OCR`.
- `Title` is English UpperCamelCase ASCII, for example `DebugPageNotFound`, and is capped by `style.maxChars`.
- No emoji or other icon prefix is used. An older icon prefix is parsed and dropped.

## Commands

```text
/rename-title                 generate a title from the conversation
/rename-title <text>          set the title to <text> verbatim
/rename-title --show-config   show the merged config, config paths, and warnings
/rename-title --reset         allow another automatic rename in this session
```

Every `/rename-title` form runs in the background: the command returns at once and never waits for the agent to become idle, so it can be used while a conversation run is still in progress. Results and failures arrive as notifications. A rename that changes the title cancels an in-flight automatic attempt and holds off further automatic naming until it finishes.

## Configuration

The global configuration is `title-renamer.json` in Pi's active agent directory. In a trusted project, `<cwd>/.pi/title-renamer.json` can override the global values. Defaults:

```json
{
  "enabled": true,
  "auto": true,
  "model": "inherit",
  "apply": {
    "terminalTitle": true,
    "sessionName": false,
    "overwriteSessionName": false
  },
  "style": {
    "maxChars": 30
  },
  "input": {
    "userTurnLimit": 5,
    "includeCwd": true,
    "includeModel": false
  },
  "generation": {
    "timeoutMs": 15000
  },
  "fallback": {
    "useProjectName": true,
    "prefix": "Pi"
  }
}
```

`model` is `"inherit"` or `"<provider>/<model-id>"`.

## Naming behaviour

- Automatic naming runs after the assistant starts replying, so the title model sees the conversation context and opening reply. Completed names apply across branches of the session. `/rename-title --reset` allows another automatic name, and an interrupted attempt can retry after reopening. A manual rename cancels the pending automatic attempt.
- Low-signal prompts (greetings, thanks, bare numbers) and attachment-only prompts skip the first model pass. If the assistant produces enough reply text, naming is retried from the conversation context before using the fallback title.
- When generation fails, the fallback title prefers a usable topic from the user's prompt, then the prefix plus the project name when `fallback.useProjectName` is enabled, then the prefix alone.
- Inside a Herdr pane, the extension also renames the Herdr tab directly and clears labels it set when the session ends or is replaced.
- A persisted title is restored at `session_start`.

## Install

```bash
pi install ./pi-title-renamer
```

Or add the directory to `packages` in `~/.pi/agent/settings.json`.

## Development

```bash
npm install
npm run typecheck
npm run test
```
