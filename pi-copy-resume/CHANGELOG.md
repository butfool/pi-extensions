# Changelog

## [0.1.2] - 2026-12-31

- Matches the resume command printed by Pi 1.11 and 1.12: adds `--agent-dir` for a custom agent directory, adds `--session-dir` for a custom session directory, and resumes a session file outside its session directory by full path.
- Shell-quotes every argument, including session file paths and custom directories.

## [0.1.1] - 2026-11-03

- Publish through npm trusted publishing, so the release carries a provenance statement.

## [0.1.0] - 2026-11-03

First release.

- Copies the resume command to the clipboard when an interactive Pi run quits.
- Rebuilds the command with the same quoting and `--session-dir` handling Pi uses for the line it prints.
- Leaves the clipboard untouched for ephemeral runs and non-interactive modes.
