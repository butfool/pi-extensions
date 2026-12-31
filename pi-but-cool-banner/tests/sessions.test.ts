import assert from "node:assert/strict";
import { mkdir, mkdtemp, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listRecentSessions, selectRecentSessions } from "../src/sessions.ts";
import { displayText } from "../src/text.ts";

const timestamp = (offset: number) => new Date(Date.UTC(2026, 11, 29, 0, offset));

test("recent sessions are scoped to this working directory and never use first messages as titles", () => {
  const cwd = "/work/pi-extensions";
  const sessions = [
    { id: "old", cwd, name: "oldest", modified: timestamp(0) },
    { id: "last", cwd, name: "old", modified: timestamp(1) },
    { id: "current", cwd, name: "already open", modified: timestamp(7) },
    { id: "unnamed", cwd, firstMessage: "do not show this", modified: timestamp(6) },
    { id: "other", cwd: "/work/other-project", name: "other project", modified: timestamp(8) },
    { id: "unknown", cwd: "", name: "missing working directory", modified: timestamp(9) },
    { id: "second", cwd, name: "second", modified: timestamp(2) },
    { id: "new", cwd, name: "\x1b[31m最近\x1b[0m\n会话", modified: timestamp(3) },
    { id: "blank", cwd, name: "\t\r\n", modified: timestamp(4) },
  ].map((session) => ({ ...session, path: "/sessions/" + session.id + ".jsonl" }));
  assert.deepEqual(selectRecentSessions(sessions, cwd, "current").map(({ title, path }) => [title, path]), [
    ["最近 会话", "/sessions/new.jsonl"],
    ["second", "/sessions/second.jsonl"],
    ["old", "/sessions/last.jsonl"],
    ["oldest", "/sessions/old.jsonl"],
  ]);
});

test("display text strips terminal styling, controls and bidi overrides without removing emoji joins", () => {
  assert.equal(displayText("\x1b[36m  开场\n👩‍💻\x1b[0m\u202E\r \tBanner  "), "开场 👩‍💻 Banner");
});

test("recent sessions appear progressively, newest named sessions first", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-banner-sessions-"));
  const cwd = join(root, "project");
  const agentDir = join(root, "agent");
  await mkdir(cwd);
  const sessionDir = join(agentDir, "sessions", `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`);
  await mkdir(sessionDir, { recursive: true });
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  try {
    for (let index = 0; index < 12; index++) {
      const id = `session-${String(index).padStart(2, "0")}`;
      const named = index === 0 || index === 11;
      const lines = [
        JSON.stringify({ type: "session", version: 3, id, timestamp: "2026-12-31T00:00:00.000Z", cwd }),
        ...(named ? [JSON.stringify({ type: "session_info", id: "name", parentId: null, timestamp: "2026-12-31T00:00:00.000Z", name: index === 11 ? "newest named" : "older named" })] : []),
      ];
      const path = join(sessionDir, `${id}.jsonl`);
      await writeFile(path, `${lines.join("\n")}\n`);
      const modified = new Date(Date.UTC(2026, 11, 31, 0, index));
      await utimes(path, modified, modified);
    }
    const progress: string[][] = [];
    const sessions = await listRecentSessions(cwd, "current", new AbortController().signal, (partial) => {
      progress.push(partial.map((session) => session.title));
    });
    assert.ok(progress.length > 0);
    assert.deepEqual(sessions.map((session) => session.title), ["newest named", "older named"]);
    assert.deepEqual(progress.at(-1), ["newest named", "older named"]);
    assert.ok(progress.some((titles) => titles[0] === "newest named" || titles[0] === "older named"));
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
  }
});
