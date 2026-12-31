# Changelog

## [0.4.2] - 2026-12-31

- Strip `!` shell output before converting the session to LLM messages, so command output is not sent to the recap model.
- Abort an in-flight recap on `/tree` navigation and drop the result if the session leaf changed.
- Let `/recap` replace an automatic recap, and keep an in-flight manual recap when the idle timer fires.
- Cap each transcript message, the conversation sent to the model, and the stored and displayed summary.

## [0.4.1] - 2026-12-29

- Register the `recap` entry renderer when the extension loads instead of in `session_start`, so existing recap cards survive `/reload`, where Pi rebuilds the transcript before emitting `session_start`.

## [0.4.0] - 2026-12-29

- Show the date alongside the time in the recap card label (`toLocaleString()` instead of `toLocaleTimeString()`).

## [0.3.0] - 2026-12-29

- Restyle the recap card: one row of vertical padding on the `customMessageBg` panel, the `Recap` label in bold accent color with the time in `dim` and no `session only` suffix, a blank row before the body, and the summary in `customMessageText` instead of `dim`.

## [0.2.0] - 2026-12-29

- Shorten the recap to a single paragraph of one or two sentences under 40 words, written in the language of the user's most recent message, instead of five labeled lines.
- Wrap the collapsed card at terminal width by default; `wrap: false` in `recap.json` restores line truncation.

## [0.1.0] - 2026-12-29

First release in this repository.

- Imported the source of `@nicknisi/pi-recap` 0.2.0 by Nick Nisi, with the side-model helpers vendored so the package has no dependency outside the Pi host packages.
- Injects a dimmed `recap` card into the transcript after `idleMinutes` (default 3) of inactivity, showing up to five lines collapsed and the full Markdown when expanded.
- Provides `/recap` to generate a recap on demand and `/recap-idle <minutes>` to change the idle threshold.
- Reads `idleMinutes`, `model`, and `wrap` from `~/.pi/agent/configs/recap.json`.
