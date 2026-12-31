# @butcool/pi-copy-resume

Copy the `pi --session <id>` resume command to the clipboard when Pi exits.

## What it solves

Pi ends an interactive run with a line like:

```text
To resume this session: pi --session 1f2c0a7e-...
```

That line arrives after the terminal is restored, when the transcript is already scrolled away. This extension puts the same command on the clipboard during shutdown, so the next run can be started by pasting it.

## Install

```bash
pi install npm:@butcool/pi-copy-resume
```

Requires Pi 1.8.0 or newer; the copied command matches Pi 1.11 and 1.12.

## Behaviour

- Copies on quit in interactive mode, for a session that was written to disk.
- The copied text is identical to the command Pi prints: it includes `--agent-dir` when the config directory is not `~/.pi/agent`, `--session-dir` when the session directory is not the default, and the full session file path when the session file lies outside the session directory. Arguments a shell would split or expand are single-quoted.
- Ephemeral runs (`--no-session`), runs that never wrote a turn, and non-interactive modes (print, JSON, RPC) leave the clipboard untouched.
- Prints a dim `Resume command copied to clipboard` line immediately before Pi's own resume line, so both appear together after the screen is restored.

Clipboard writes go through Pi's own clipboard support: the native pasteboard on macOS, `xclip` or `wl-copy` on Linux, PowerShell on WSL, `termux-clipboard-set` on Termux, and OSC 52 in addition when Pi detects a remote session. `PI_CLIPBOARD_OSC52=1` forces OSC 52.

## Development

```bash
npm install
npm run typecheck
npm test                                   # unit tests for the command builder
uv run --with pexpect python tests/clipboard_exit_test.py
```

The end-to-end script needs `models.json` and `auth.json` in `~/.pi/agent`, network access for one model turn per case, and it overwrites the system clipboard while it runs. It starts the real TUI in a temporary agent directory with this package installed, quits it, and compares the clipboard against the resume line Pi printed.

Two variables change what that script runs against:

| Variable | Default | Effect |
|---|---|---|
| `PI_COPY_RESUME_TEST_MODEL` | `owner/o-minimax-m3.1-flash` | The model every case prompts |
| `PI_COPY_RESUME_INSTALL_SOURCE` | this working tree | Passed to `pi install`, so `npm:@butcool/pi-copy-resume@0.1.2` exercises the published tarball |

## Release

Pushing to `main` publishes through npm trusted publishing (OIDC) with provenance; the repository holds no token. A push only publishes when the version in `package.json` is not on the registry yet:

```bash
npm version patch --no-git-tag-version
# update CHANGELOG.md
git commit -am "release: v0.1.2"
git push
```

## License

MIT
