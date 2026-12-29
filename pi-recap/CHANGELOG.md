# Changelog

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
