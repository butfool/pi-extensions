# Changelog

## [0.1.1] - 2026-11-03

- Publish through npm trusted publishing, so the release carries a provenance statement.

## [0.1.0] - 2026-11-03

First release.

- Copies the resume command to the clipboard when an interactive Pi run quits.
- Rebuilds the command with the same quoting and `--session-dir` handling Pi uses for the line it prints.
- Leaves the clipboard untouched for ephemeral runs and non-interactive modes.
