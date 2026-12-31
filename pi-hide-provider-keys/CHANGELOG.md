# Changelog

## [0.1.1] - 2026-12-31

- Document that the extension only deletes `OPENAI_API_KEY`, `MINIMAX_API_KEY` and `MINIMAX_CN_API_KEY` from the Pi process environment. Commands started afterwards inherit that environment; the parent shell, config-file keys, and built-in provider registration are unchanged. Pi's public unregister API does not hide a built-in provider.

## [0.1.0] - 2026-12-30

First release.

- Remove `OPENAI_API_KEY`, `MINIMAX_API_KEY` and `MINIMAX_CN_API_KEY` from Pi's process environment so the direct OpenAI and MiniMax providers stay unavailable without changing the parent shell.
