# Changelog

## [0.1.0] - 2026-12-23

First release.

- Names each Pi session once from the conversation: the title model returns `<CODE>: <Title>` with an English UpperCamelCase title, capped by `style.maxChars`.
- Applies the title to the Pi terminal title, the session name when `apply.sessionName` is set, and the Herdr tab label when running inside Herdr.
- Waits for the assistant reply before naming, defers low-signal and attachment-only prompts, and falls back to the user's topic or a configured prefix.
- Provides `/rename-title [text]` to generate or set a title, `/rename-title --show-config`, and `/rename-title --reset`.
