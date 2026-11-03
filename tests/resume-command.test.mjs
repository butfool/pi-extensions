import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { formatResumeCommand, quoteIfNeeded } from "../src/index.ts";

const sessionFile = path.join(mkdtempSync(path.join(os.tmpdir(), "pi-copy-resume-")), "session.jsonl");
writeFileSync(sessionFile, "");

function manager(overrides = {}) {
	return {
		getSessionId: () => "0f9c1e2a",
		getSessionDir: () => "/Users/me/.pi/agent/sessions",
		getSessionFile: () => sessionFile,
		isPersisted: () => true,
		usesDefaultSessionDir: () => true,
		...overrides,
	};
}

test("quoteIfNeeded leaves plain shell arguments alone", () => {
	assert.equal(quoteIfNeeded("/Users/me/.pi/agent/sessions"), "/Users/me/.pi/agent/sessions");
	assert.equal(quoteIfNeeded("/tmp/pi/sessions:1@host~"), "/tmp/pi/sessions:1@host~");
	assert.equal(quoteIfNeeded("~"), "~");
});

test("quoteIfNeeded quotes arguments a shell would split or expand", () => {
	assert.equal(quoteIfNeeded("/Users/me/My Sessions"), "'/Users/me/My Sessions'");
	assert.equal(quoteIfNeeded("/Users/me/$HOME"), "'/Users/me/$HOME'");
	assert.equal(quoteIfNeeded(""), "''");
});

test("quoteIfNeeded escapes apostrophes inside the single quotes", () => {
	assert.equal(quoteIfNeeded("/Users/me/Bob's sessions"), "'/Users/me/Bob'\\''s sessions'");
});

test("formatResumeCommand rebuilds the command for a persisted session in the default directory", () => {
	assert.equal(formatResumeCommand(manager()), "pi --session 0f9c1e2a");
});

test("formatResumeCommand adds --session-dir when the session lives elsewhere", () => {
	assert.equal(
		formatResumeCommand(
			manager({ usesDefaultSessionDir: () => false, getSessionDir: () => "/Users/me/My Sessions" }),
		),
		"pi --session-dir '/Users/me/My Sessions' --session 0f9c1e2a",
	);
});

test("formatResumeCommand stays quiet for a session that was never written", () => {
	assert.equal(formatResumeCommand(manager({ isPersisted: () => false })), undefined);
	assert.equal(formatResumeCommand(manager({ getSessionFile: () => undefined })), undefined);
	assert.equal(
		formatResumeCommand(manager({ getSessionFile: () => path.join(os.tmpdir(), "not-there.jsonl") })),
		undefined,
	);
});
