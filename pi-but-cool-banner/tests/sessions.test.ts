import assert from "node:assert/strict";
import { test } from "node:test";
import { selectRecentSessions } from "../src/sessions.ts";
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
