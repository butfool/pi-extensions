# Changelog

## [0.6.1] - 2026-12-31

- Request lines are framed by bytes and decoded as UTF-8 only after the line is complete, so a multi-byte character split across writes is kept and the 64 KiB limit counts bytes.
- `session_shutdown` and a client disconnect dismiss a panel that is still waiting, and the waiting connection is closed with the session.
- A live socket for the same session is not replaced. Closing a server removes the socket file only when that server still owns it.
- The panel stays within the rows the terminal leaves it, including when option descriptions are long.

## [0.6.0] - 2026-12-30

- The request line requires `app`: the calling application names itself (non-empty, at most 60 characters), and the panel and the transcript record show it (`请求来自 <app> · …`, `外部脚本确认 · <app> · <title> → <option>`), so the operator can tell which application is asking. The value is the caller's own claim and is not verified; a request without it is rejected.

## [0.5.0] - 2026-12-22

- The request line accepts an optional `timeoutSeconds`: omit it for the 120-second default, pass `-1` to wait without a time limit (the panel shows `不限时` and starts no countdown), or a positive integer number of seconds. Other values are rejected as an invalid request.

## [0.4.0] - 2026-12-21

- After the panel closes, the transcript shows the decision in full inside a rounded border, laid out like the panel: title and answer, project, session and request id, working directory, the caller's message as markdown, every option with the chosen one marked, and the payload hash. It is stored as a custom session entry, so it never enters the model's context.

## [0.3.0] - 2026-12-21

- The message is rendered as markdown through pi-tui (`Markdown`), so a caller that puts its statement in a ```sql fence gets the transcript's own syntax highlighting; long code lines wrap at the panel width.
- The message area is as tall as the terminal allows instead of a fixed 12 rows, so a long SQL is shown whole on a normal screen.
- A message taller than the panel scrolls with `tui.select.pageUp`/`pageDown`; the title row shows the visible slice (`3–14/40`), and the hint names those keys only while there is something to scroll.
- On a terminal too short for the full frame the panel drops its divider and blank rows rather than squeezing the message under four rows.
- A rejected request still carries the caller's `requestId`, with an empty `payloadHash`.

## [0.2.0] - 2026-12-10

- The caller supplies the title, the detail, and the options. The reply is the chosen label, or null when the operator cancels or the dialog times out.
- The panel names the session, shows the request, and puts each option's consequence under its label.

## [0.1.0] - 2026-12-10

- Ask the operator for consent over a per-session unix socket, so a script running inside a Pi session can block on the operator's answer before it acts.
