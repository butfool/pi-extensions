#!/usr/bin/env python3
"""End-to-end smoke test for the packaged extension.

Starts the real Pi TUI inside a temporary agent directory, opens /model-ui, and
checks how configured thinking levels render in the model list and inspector.
"""

from __future__ import annotations

import json
import os
import re
import sys
import tempfile
import time
from pathlib import Path

import pexpect

PACKAGE_ROOT = Path(__file__).resolve().parent.parent
ANSI = re.compile(
    r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)"
    r"|\x1b\[[0-9;?]*[A-Za-z]"
    r"|\x1b[()][A-Za-z0-9]"
)

MODELS = [
    {"id": "reasoned", "name": "Reasoned", "reasoning": True},
    {"id": "plain", "name": "Plain", "reasoning": True},
    {
        "id": "clamped",
        "name": "Clamped",
        "reasoning": True,
        "thinkingLevelMap": {
            "off": None,
            "minimal": None,
            "low": "low",
            "medium": None,
            "high": "high",
        },
    },
]

MAGPIE_MODELS = [
    {"id": "cursor", "name": "Auto · Cursor", "reasoning": False},
    {"id": "smart", "name": "Smart · routing group", "reasoning": False},
    {"id": "minimax", "name": "MiniMax-M3 · MiniMax (China)", "reasoning": False},
    {"id": "free", "name": "Beam Free · OpenCode Zen Free", "reasoning": False},
]

CASES = [
    {
        "name": "configured level renders in the list and as a slider",
        "model": "probe/reasoned",
        "expected": ["Reasoned [medium]", "THINKING  medium", "━"],
        "forbidden": [],
    },
    {
        "name": "model without a configured level stays bare",
        "model": "probe/plain",
        "expected": ["Plain"],
        "forbidden": ["THINKING"],
    },
    {
        "name": "unsupported configured level reports the clamped value",
        "model": "probe/clamped",
        "expected": ["Clamped [high]", "THINKING  high", "(configured medium)"],
        "forbidden": [],
    },
    {
        "name": "Magpie Cursor group renders its models",
        "model": "magpie/cursor",
        "expected": ["MAGPIE", "Cursor", "Auto · Cursor"],
        "forbidden": ["MiniMax-M3", "Beam Free"],
    },
    {
        "name": "Magpie MiniMax group renders its models",
        "model": "magpie/minimax",
        "expected": ["MAGPIE", "MiniMax (China)", "MiniMax-M3"],
        "forbidden": ["Auto · Cursor", "Beam Free"],
    },
    {
        "name": "Magpie OpenCode group renders its models",
        "model": "magpie/free",
        "expected": ["MAGPIE", "OpenCode Zen Free", "Beam Free"],
        "forbidden": ["Auto · Cursor", "MiniMax-M3"],
    },
    {
        "name": "Magpie routing group displays Router first",
        "model": "magpie/smart",
        "expected": ["MAGPIE", "Router", "Smart · routing group"],
        "forbidden": [],
    },
    {
        "name": "without Magpie provider, sections are omitted",
        "model": "probe/reasoned",
        "include_magpie": False,
        "expected": ["probe", "PROVIDERS  1"],
        "forbidden": ["Magpie", "Local"],
    },
    {
        "name": "long model list scrolls the highlighted model into view",
        "model": "probe/model-00",
        "include_magpie": False,
        "models": [{"id": f"model-{index:02d}", "name": f"Model {index:02d}", "reasoning": False} for index in range(30)],
        "rows": 24,
        "keys": ["\x1b[C", *(["\x1b[B"] * 29)],
        "expected": ["Model 29", "probe / model-29"],
        "forbidden": [],
    },
]


def strip_ansi(text: str) -> str:
    return ANSI.sub("", text)


def write_agent(agent_dir: Path, include_magpie: bool = True, models: list[dict] | None = None) -> None:
    agent_dir.mkdir(parents=True, exist_ok=True)
    providers = {
        "probe": {
            "name": "Probe",
            "baseUrl": "http://127.0.0.1:9/v1",
            "api": "openai-completions",
            "apiKey": "probe-key",
            "models": models or MODELS,
        }
    }
    if include_magpie:
        providers["magpie"] = {
            "name": "Magpie",
            "baseUrl": "http://127.0.0.1:9/v1",
            "api": "openai-completions",
            "apiKey": "magpie-key",
            "models": MAGPIE_MODELS,
        }
    catalog = {"providers": providers}
    settings = {
        "quietStartup": True,
        "defaultProjectTrust": "always",
        "defaultProvider": "probe",
        "defaultModel": (models or MODELS)[0]["id"] if models else "reasoned",
        "theme": "dark",
        "packages": [str(PACKAGE_ROOT)],
        "modelThinkingLevels": {
            "probe/reasoned": "medium",
            "probe/clamped": "medium",
        },
    }
    for name, payload in (("models.json", catalog), ("settings.json", settings)):
        (agent_dir / name).write_text(f"{json.dumps(payload, indent=2)}\n", encoding="utf-8")


def read_until(child: pexpect.spawn, needle: str, timeout: float = 30.0) -> str:
    chunks: list[str] = []
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            chunks.append(child.read_nonblocking(65536, timeout=0.2))
        except pexpect.TIMEOUT:
            continue
        except pexpect.EOF:
            break
        if needle in strip_ansi("".join(chunks)):
            break
    return "".join(chunks)


def capture(child: pexpect.spawn, seconds: float) -> str:
    chunks: list[str] = []
    deadline = time.time() + seconds
    while time.time() < deadline:
        try:
            chunks.append(child.read_nonblocking(65536, timeout=0.2))
        except pexpect.TIMEOUT:
            continue
        except pexpect.EOF:
            break
    return "".join(chunks)


def run_picker(agent_dir: Path, work_dir: Path, model: str, rows: int = 40, keys: list[str] | None = None, columns: int = 120) -> str:
    env = dict(os.environ, PI_CODING_AGENT_DIR=str(agent_dir))
    child = pexpect.spawn(
        "pi",
        [
            "--model", model,
            "--no-session",
            "--offline",
            "--no-mcp",
            "--no-skills",
            "--no-context-files",
        ],
        cwd=str(work_dir),
        env=env,
        dimensions=(rows, columns),
        encoding="utf-8",
        timeout=30,
    )
    try:
        startup = read_until(child, "0.0%/", timeout=10)
        capture(child, 0.5)
        child.send("/model-ui\r")
        picker = read_until(child, "MODEL STUDIO")
        picker += capture(child, 1.0)
        for key in keys or []:
            child.send(key)
            picker += capture(child, 0.15)
        picker += capture(child, 0.5)
        child.send("\x1b")
        capture(child, 0.5)
        child.send("\x03")
        capture(child, 0.5)
    finally:
        child.close(force=True)
    return strip_ansi(startup + picker)


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="pi-model-picker-") as tmp:
        root = Path(tmp)
        failures = 0
        for index, case in enumerate(CASES):
            case_root = root / f"case-{index}"
            agent_dir = case_root / "agent"
            work_dir = case_root / "work"
            work_dir.mkdir(parents=True)
            write_agent(agent_dir, case.get("include_magpie", True), case.get("models"))
            text = run_picker(agent_dir, work_dir, case["model"], case.get("rows", 40), case.get("keys"))
            problems = [f"missing {item!r}" for item in case["expected"] if item not in text]
            problems += [f"unexpected {item!r}" for item in case["forbidden"] if item in text]
            if problems:
                failures += 1
                print(f"FAIL  {case['name']}: {', '.join(problems)}")
                print("\n".join(text.splitlines()[-30:]))
            else:
                print(f"PASS  {case['name']}")

        project = root / "project-default" / "work"
        project_settings = project / ".pi" / "settings.json"
        project_settings.parent.mkdir(parents=True)
        project_settings.write_text(json.dumps({"theme": "dark"}), encoding="utf-8")
        agent = project.parent / "agent"
        write_agent(agent, include_magpie=False)
        result = run_picker(agent, project, "probe/plain", keys=["\x1b[115;6u"])
        project_saved = json.loads(project_settings.read_text(encoding="utf-8"))
        global_saved = json.loads((agent / "settings.json").read_text(encoding="utf-8"))
        if (project_saved.get("defaultModel"), project_saved.get("defaultProvider"), project_saved.get("theme"), global_saved.get("defaultModel")) == ("plain", "probe", "dark", "reasoned"):
            print("PASS  project save preserves unrelated settings and the global default")
        else:
            failures += 1
            print(f"FAIL  project save did not persist the scoped default: {project_saved}")
            print("\n".join(result.splitlines()[-30:]))

        narrow = run_picker(agent, project, "probe/plain", rows=14, columns=52, keys=["\t", "i"])
        if "MODEL STUDIO" in narrow and "Inspector" in narrow:
            print("PASS  a small terminal exposes the compact inspector")
        else:
            failures += 1
            print("FAIL  compact inspector is unavailable in a small terminal")
            print("\n".join(narrow.splitlines()[-30:]))

        return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
