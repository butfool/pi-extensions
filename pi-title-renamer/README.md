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

## Configuration

Configuration is read from `~/.pi/agent/title-renamer.json` and, when present, `<cwd>/.pi/title-renamer.json`, with project values merged over global values. Defaults:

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

- Automatic naming runs once per session, after the assistant starts replying, so the title model sees the conversation context and opening reply. A session that was already named is not named again automatically until `/rename-title --reset`.
- Low-signal prompts (greetings, thanks, bare numbers) and attachment-only prompts skip the first model pass. If the assistant produces enough reply text, naming is retried from the conversation context before using the fallback title.
- When generation fails, the fallback title prefers a usable topic from the user's prompt, then the prefix plus the project name when `fallback.useProjectName` is enabled, then the prefix alone.
- Inside a Herdr pane, the extension also renames the Herdr tab directly and clears the tab label when the session ends or a new session starts.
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
