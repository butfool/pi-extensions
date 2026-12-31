# Changelog

## [0.1.3] - 2026-12-31

- Drop the `CODE` prefix from generated titles: the title is now the bare English UpperCamelCase name, and a legacy `<CODE>: ` or icon prefix returned by a model is parsed and discarded.

## [0.1.2] - 2026-12-31

- Run `/rename-title` in the background: the command returns immediately instead of waiting for the agent to become idle, so renames can overlap a running conversation.

## [0.1.1] - 2026-12-31

- Generate titles through Pi's model registry with cancellation and timeouts.
- Preserve manual titles during background generation and allow unfinished automatic attempts to retry after reopening a session.
- Keep title history across session branches, bound historical text processing, and recognize Chinese and other unspaced replies.
- Clear Herdr tab labels only when this extension set them.
- Read global configuration from Pi's active agent directory and honor project trust.

## [0.1.0] - 2026-12-23

First release.

- Names each Pi session once from the conversation: the title model returns `<CODE>: <Title>` with an English UpperCamelCase title, capped by `style.maxChars`.
- Applies the title to the Pi terminal title, the session name when `apply.sessionName` is set, and the Herdr tab label when running inside Herdr.
- Waits for the assistant reply before naming, defers low-signal and attachment-only prompts, and falls back to the user's topic or a configured prefix.
- Provides `/rename-title [text]` to generate or set a title, `/rename-title --show-config`, and `/rename-title --reset`.
