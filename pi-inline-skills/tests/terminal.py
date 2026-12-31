import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import time

import pexpect
import pyte


class PiTerminal:
    def __init__(self, mode, root, extra_args=()):
        self.screen = pyte.Screen(140, 45)
        self.stream = pyte.Stream(self.screen)
        self.process = pexpect.spawn(
            "pi",
            ["--no-session", "--offline", "--no-mcp", "--no-context-files", "--no-skills",
             "--tui-mode", mode, "--skill", str(root / "skills"), *extra_args],
            cwd=str(root / "work"),
            env={**os.environ, "PI_CODING_AGENT_DIR": str(root / "agent")},
            encoding="utf-8",
            dimensions=(45, 140),
            timeout=90,
        )
        self.checks = 0

    def capture(self, seconds):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            try:
                data = self.process.read_nonblocking(65536, timeout=0.1)
            except pexpect.TIMEOUT:
                continue
            self.stream.feed(data)
        return "\n".join(self.screen.display)

    def wait_for(self, predicate, timeout=12):
        deadline = time.monotonic() + timeout
        text = ""
        while time.monotonic() < deadline:
            text = self.capture(0.2)
            if predicate(text):
                return text
        raise AssertionError("Terminal expectation timed out:\n" + text)

    def check(self, condition, text):
        assert condition, text
        self.checks += 1

    def clear_input(self):
        self.process.send("\x03")
        self.capture(0.3)

    def test_completion(self):
        self.process.send("请使用 $find-do")
        text = self.wait_for(lambda text: "find-docs" in text)
        self.check("Retrieves up-to-date documentation" in text, text)
        self.process.send("\t")
        text = self.wait_for(
            lambda text: "请使用 $find-docs" in text and "Retrieves up-to-date" not in text
        )
        self.check("请使用 $find-docs" in text, text)
        self.clear_input()

    def test_empty_marker_lists_every_skill(self):
        self.process.send("请使用 $")
        text = self.wait_for(lambda text: all(name in text for name in ("auto-research", "find-docs", "simplify")))
        self.check("Automatic web research workflow" in text, text)
        self.clear_input()

    def test_fuzzy(self):
        self.process.send("请使用 $docs")
        text = self.wait_for(lambda text: "find-docs" in text)
        self.check("请使用 $docs" in text, text)
        self.process.send("\t")
        text = self.wait_for(lambda text: "请使用 $find-docs" in text)
        self.check("请使用 $find-docs" in text, text)
        self.clear_input()

    def test_slash_completion(self):
        self.process.send("请使用 /skill:find-do")
        self.process.send("\t")
        text = self.wait_for(lambda text: "请使用 /skill:find-docs" in text)
        self.check("请使用 /skill:find-docs" in text, text)
        self.clear_input()

    def test_marker_blocks_file_completion(self):
        # No skill matches, so the popup stays closed instead of falling through
        # to path completion.
        self.process.send("请使用 $zzzz")
        self.wait_for(lambda text: "请使用 $zzzz" in text, timeout=10)
        text = self.capture(0.6)
        self.check("skills/find-docs" not in text, text)
        self.check("(1/" not in text, text)
        self.clear_input()

    def test_reload(self):
        self.process.send("/reload\r")
        self.wait_for(lambda text: "Reloaded" in text)
        self.process.send("请使用 $doc")
        text = self.wait_for(lambda text: "find-docs" in text)
        self.check("find-docs" in text, text)
        self.clear_input()


class FixtureModel(BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for delta, finish in [({"content": "Fixture response."}, None), ({}, "stop")]:
            chunk = {"id": "fixture", "model": "test", "choices": [
                {"index": 0, "delta": delta, "finish_reason": finish},
            ]}
            self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
        self.wfile.write(b"data: [DONE]\n\n")

    def log_message(self, *_args):
        pass


def write_fixtures(root, port):
    agent_dir = root / "agent"
    agent_dir.mkdir()
    (root / "work").mkdir()
    (agent_dir / "settings.json").write_text(json.dumps({
        "quietStartup": True,
        "defaultProvider": "fixture",
        "defaultModel": "test",
        "packages": [str(Path(__file__).resolve().parent.parent)],
    }))
    (agent_dir / "models.json").write_text(json.dumps({"providers": {"fixture": {
        "baseUrl": f"http://127.0.0.1:{port}/v1",
        "api": "openai-completions",
        "apiKey": "local-test",
        "models": [{"id": "test", "name": "Local test"}],
    }}}))
    for name, description in [
        ("auto-research", "Automatic web research workflow"),
        ("find-docs", "Retrieves up-to-date documentation"),
        ("simplify", "Simplifies example code"),
    ]:
        directory = root / "skills" / name
        directory.mkdir(parents=True)
        (directory / "SKILL.md").write_text(
            f"---\nname: {name}\ndescription: {description}\n---\nUse the test fixture.\n"
        )


def run(root):
    for mode in ["fullscreen", "regular"]:
        terminal = PiTerminal(mode, root)
        try:
            terminal.wait_for(lambda text: "0.0%/" in text)
            terminal.test_completion()
            terminal.test_empty_marker_lists_every_skill()
            terminal.test_fuzzy()
            terminal.test_slash_completion()
            terminal.test_marker_blocks_file_completion()
            terminal.test_reload()
            print(f"Passed {terminal.checks} completion assertions in {mode} mode.")
        finally:
            terminal.process.terminate(force=True)

    # Submitting starts a model turn, so each marker shape gets a fresh process that
    # is stopped as soon as the skill card is on screen.
    for mode in ["fullscreen", "regular"]:
        checks = 0
        for marker, name in [("请使用$find-docs", "find-docs"), ("请使用/skill:simplify", "simplify")]:
            terminal = PiTerminal(mode, root, ("--no-tools",))
            try:
                terminal.wait_for(lambda text: "0.0%/" in text)
                terminal.process.send(marker)
                terminal.wait_for(lambda text: marker in text)
                terminal.process.send("\r")
                text = terminal.wait_for(
                    lambda text: f"[skill] {name}" in text or f"Skill {name}" in text
                )
                assert name in text, text
                assert marker in text, text
                checks += 1
            finally:
                terminal.process.terminate(force=True)
        print(f"Passed {checks} submission assertions in {mode} mode.")

if __name__ == "__main__":
    with TemporaryDirectory(prefix="pi-inline-skills-") as directory, ThreadingHTTPServer(("127.0.0.1", 0), FixtureModel) as model:
        root = Path(directory)
        write_fixtures(root, model.server_port)
        server_thread = Thread(target=model.serve_forever, daemon=True)
        server_thread.start()
        try:
            run(root)
        finally:
            model.shutdown()
            server_thread.join()
