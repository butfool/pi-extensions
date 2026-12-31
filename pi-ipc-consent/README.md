# pi-ipc-consent

A script running inside a Pi session can ask the operator for consent and block until the answer comes back. The answer returns to the script, not to the model; the transcript also shows a display-only entry with the answer, which never enters the model's context.

## How a script asks

Pi injects `PI_SESSION_ID` into every command its shell tools run. The socket for that session is:

```text
~/.cache/pi-ipc-consent/consent-$PI_SESSION_ID.sock
```

Send one JSON line and leave the connection open. The extension answers with one JSON line and closes the connection. Do not half-close the write side: on a macOS unix socket, `shutdown(SHUT_WR)` makes the local read return EOF before the answer arrives.

```json
{
  "requestId": "7f3a",
  "sessionId": "<PI_SESSION_ID>",
  "app": "upone-ideploy-usage",
  "title": "Run production query",
  "message": "SELECT Id FROM corporation_info WHERE Id = 137\nsource: bj_esop_rds  basename: esop",
  "options": [
    { "label": "Run", "description": "Send this SQL to the production database" },
    { "label": "Refuse", "description": "Do not run it; the script exits" }
  ],
  "payloadHash": "sha256:<hex>",
  "timeoutSeconds": -1
}
```

```json
{"requestId": "7f3a", "option": "Run", "payloadHash": "sha256:<hex>"}
```

`app`, `title`, `message`, and `options` are the caller's. `app` is required and names the calling application, at most 60 characters; the panel and the transcript record show it so the operator can tell who is asking. The extension takes it as the caller's own claim and checks nothing beyond its type and length. `options` holds 2 to 8 entries; each `label` is unique and at most 60 characters, and `description` is optional. `timeoutSeconds` is optional: omit it for the 120-second default, pass `-1` to wait with no time limit, or a positive integer number of seconds. `option` in the reply is the chosen label, or `null` when the operator presses Escape, the dialog times out, or the request is rejected. A rejected request still carries the `requestId` the caller sent, with an empty `payloadHash`. `payloadHash` is echoed back unchanged on an accepted request, so the script can check that the consent covers the exact payload it is about to send. A connection that cannot be opened means no consent. The request line is limited to 64 KiB. If the script disconnects, or the session reloads or ends, a panel that is still open is dismissed and the waiting connection is closed. A socket that another live listener already owns is not replaced.

## What the operator sees

A panel in the input area, not a yes/no prompt. The first line says an external script is waiting and shows the seconds left, or `不限时` when the caller passed `-1`. Under it is the name the caller reported, the project name and the first eight characters of the session id, then the caller's title, then the message, then the options with their descriptions. The selector keys move and confirm (`tui.select.up`, `tui.select.down`, `tui.select.confirm`, `tui.select.cancel`, so a remap applies), and the option's number chooses it directly. The hint line shows the keys currently bound. The terminal reports the wait as a permission prompt.

The message is rendered as markdown, so a caller that puts its statement in a ```sql fence gets the transcript's own syntax highlighting; long code lines wrap at the panel width. The message area is as tall as the terminal allows instead of a fixed row count, so a long SQL is shown whole on a normal screen. A message taller than the panel scrolls with `tui.select.pageUp`/`pageDown`; the title row shows the visible slice (`3–14/40`), and the hint names those keys only while there is something to scroll. On a terminal too short for the full frame the panel drops its divider and blank rows rather than squeezing the message under four rows.

The panel is drawn only in the TUI. In any other mode the reply is `option: null`. After the panel closes, the transcript shows the decision in full inside a rounded border, laid out like the panel: the title and answer (`外部脚本确认 · <app> · <title> → <option>`, or `未授权`), project, session and request id, working directory, the caller's message rendered as markdown, every option with the chosen one marked, and the payload hash. The entry is stored as a custom session entry, so it stays out of the model's context.

## What it does not do

The extension holds no credentials and judges nothing about the request. It only asks and reports the answer. A process running as the same user can still act without asking; this extension makes the operator's consent reachable, it does not confine the model.
