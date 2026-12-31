#!/usr/bin/env python3
"""End-to-end check of the clipboard behaviour in a real Pi run.

Every case installs the package from this directory into a temporary agent
directory and starts Pi against a real model. The TUI cases write one turn so
the session file exists, quit, and assert that the clipboard holds exactly the
resume command Pi printed. The remaining cases assert that the clipboard keeps
its previous content.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import pexpect

PACKAGE_ROOT = Path(__file__).resolve().parent.parent
SOURCE_AGENT_DIR = Path.home() / ".pi" / "agent"
MODEL = os.environ.get("PI_COPY_RESUME_TEST_MODEL", "owner/o-minimax-m3.1-flash")
PROMPT = "Reply with exactly: ZIPPY-OK"
REPLY = "ZIPPY-OK"
SENTINEL = "clipboard-sentinel"
NOTICE = "Resume command copied to clipboard"
ANSI = re.compile(
    r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)"
    r"|\x1b\[[0-9;?]*[A-Za-z]"
    r"|\x1b[()][A-Za-z0-9]"
    r"|\x1b[=>]"
)
RESUME_LINE = re.compile(r"To resume this session:[ \t]*(?:\r?\n)?(pi [^\r\n]*)")
PROVIDER_RETRY_LIMIT = 3


def strip_ansi(text: str) -> str:
    return ANSI.sub("", text)


def clipboard_read() -> str:
    if sys.platform == "darwin":
        return subprocess.run(["pbpaste"], check=True, capture_output=True, text=True).stdout
    if os.environ.get("WAYLAND_DISPLAY"):
        return subprocess.run(
            ["wl-paste", "--no-newline", "--type", "text"],
            check=True,
            capture_output=True,
            text=True,
        ).stdout
    return subprocess.run(
        ["xclip", "-selection", "clipboard", "-out"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout


def clipboard_write(text: str) -> None:
    if sys.platform == "darwin":
        subprocess.run(["pbcopy"], input=text, text=True, check=True)
        return
    if os.environ.get("WAYLAND_DISPLAY"):
        subprocess.run(["wl-copy", text], check=True)
        return
    subprocess.run(["xclip", "-selection", "clipboard"], input=text, text=True, check=True)


def spawn_tui(agent_dir: Path, work_dir: Path, flags: list[str]):
    return pexpect.spawn(
        "pi",
        [
            "--model",
            MODEL,
            "--thinking",
            "off",
            "--no-approve",
            "--no-tools",
            "--offline",
            *flags,
            PROMPT,
        ],
        cwd=str(work_dir),
        env={**os.environ, "PI_CODING_AGENT_DIR": str(agent_dir), "TERM": "xterm-256color"},
        dimensions=(40, 120),
        encoding="utf-8",
        timeout=180,
    )


def finish(child) -> str:
    """Wait for the reply, quit with Ctrl+D, and return what Pi wrote afterwards."""
    child.expect(REPLY, timeout=180)
    child.send("\x04")
    child.expect(pexpect.EOF, timeout=180)
    child.close()
    return strip_ansi(child.before or "")


def prepare() -> tuple[Path, Path]:
    agent_dir = Path(tempfile.mkdtemp(prefix="pi-copy-resume-agent-"))
    for name in ("models.json", "auth.json"):
        shutil.copy(SOURCE_AGENT_DIR / name, agent_dir / name)
    work_dir = Path(tempfile.mkdtemp(prefix="pi-copy-resume-work-"))
    # Default to this working tree; point PI_COPY_RESUME_INSTALL_SOURCE at a
    # published package, such as npm:@butcool/pi-copy-resume, to exercise that one.
    source = os.environ.get("PI_COPY_RESUME_INSTALL_SOURCE", str(PACKAGE_ROOT))
    install = subprocess.run(
        ["pi", "install", source],
        cwd=work_dir,
        env={**os.environ, "PI_CODING_AGENT_DIR": str(agent_dir)},
        capture_output=True,
        text=True,
    )
    if install.returncode != 0:
        raise SystemExit(f"pi install failed:\n{install.stdout}\n{install.stderr}")
    return agent_dir, work_dir


def case_tui(agent_dir: Path, work_dir: Path, tui_mode: str) -> str:
    clipboard_write(SENTINEL)
    child = spawn_tui(agent_dir, work_dir, ["--tui-mode", tui_mode])
    try:
        transcript = finish(child)
    finally:
        child.close(force=True)
    if child.exitstatus != 0:
        raise AssertionError(f"pi exited with {child.exitstatus}\n{transcript}")
    match = RESUME_LINE.search(transcript)
    if match is None:
        raise AssertionError(f"Pi printed no resume command\n{transcript}")
    printed = match.group(1).strip()
    notice_index = transcript.find(NOTICE)
    if notice_index == -1:
        raise AssertionError(f"no clipboard notice in\n{transcript}")
    if notice_index > match.start():
        raise AssertionError(f"notice printed after the resume line\n{transcript}")
    copied = clipboard_read().strip()
    if copied != printed:
        raise AssertionError(f"clipboard holds {copied!r}, Pi printed {printed!r}")
    return printed


def case_own_session_dir(agent_dir: Path, work_dir: Path, session_dir: Path) -> str:
    clipboard_write(SENTINEL)
    child = spawn_tui(agent_dir, work_dir, ["--tui-mode", "regular", "--session-dir", str(session_dir)])
    try:
        transcript = finish(child)
    finally:
        child.close(force=True)
    if child.exitstatus != 0:
        raise AssertionError(f"pi exited with {child.exitstatus}\n{transcript}")
    match = RESUME_LINE.search(transcript)
    if match is None:
        raise AssertionError(f"Pi printed no resume command\n{transcript}")
    printed = match.group(1).strip()
    copied = clipboard_read().strip()
    if copied != printed:
        raise AssertionError(f"clipboard holds {copied!r}, Pi printed {printed!r}")
    return printed


def case_print_mode(agent_dir: Path, work_dir: Path) -> str:
    clipboard_write(SENTINEL)
    # Pipes rather than a pty: print mode under a pty waits for a keystroke.
    result = subprocess.run(
        ["pi", "--model", MODEL, "--no-approve", "--no-tools", "--offline", "-p", PROMPT],
        cwd=work_dir,
        env={**os.environ, "PI_CODING_AGENT_DIR": str(agent_dir)},
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise AssertionError(f"print mode exited with {result.returncode}\n{result.stderr}")
    if clipboard_read().strip() != SENTINEL:
        raise AssertionError(f"print mode touched the clipboard: {clipboard_read()!r}")
    return strip_ansi(result.stdout)


def case_ephemeral(agent_dir: Path, work_dir: Path) -> None:
    clipboard_write(SENTINEL)
    child = spawn_tui(agent_dir, work_dir, ["--no-session"])
    try:
        transcript = finish(child)
    finally:
        child.close(force=True)
    if child.exitstatus != 0:
        raise AssertionError(f"ephemeral run exited with {child.exitstatus}\n{transcript}")
    if NOTICE in transcript:
        raise AssertionError(f"ephemeral run claimed a copy\n{transcript}")
    if clipboard_read().strip() != SENTINEL:
        raise AssertionError(f"ephemeral run touched the clipboard: {clipboard_read()!r}")


def with_provider_retry(case, *args):
    """Repeat a case when the upstream model provider fails; other failures propagate."""
    for attempt in range(1, PROVIDER_RETRY_LIMIT + 1):
        try:
            return case(*args)
        except (AssertionError, pexpect.exceptions.ExceptionPexpect) as error:
            text = str(error)
            if attempt == PROVIDER_RETRY_LIMIT or "API error" not in text:
                raise
            print(f"provider failure, retrying ({attempt}/{PROVIDER_RETRY_LIMIT}): {text.splitlines()[0]}")


def main() -> None:
    agent_dir, work_dir = prepare()
    print(f"agent dir {agent_dir}\nwork dir {work_dir}")
    for tui_mode in ("regular", "fullscreen"):
        printed = with_provider_retry(case_tui, agent_dir, work_dir, tui_mode)
        print(f"tui {tui_mode}: clipboard holds {printed}")
    spaced_dir = Path(tempfile.mkdtemp(prefix="pi copy resume sessions "))
    try:
        printed = with_provider_retry(case_own_session_dir, agent_dir, work_dir, spaced_dir)
        print(f"tui with own session dir: clipboard holds {printed}")
        with_provider_retry(case_print_mode, agent_dir, work_dir)
        print("print mode: clipboard untouched")
        with_provider_retry(case_ephemeral, agent_dir, work_dir)
        print("ephemeral run: clipboard untouched")
    finally:
        shutil.rmtree(agent_dir, ignore_errors=True)
        shutil.rmtree(work_dir, ignore_errors=True)
        shutil.rmtree(spaced_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
