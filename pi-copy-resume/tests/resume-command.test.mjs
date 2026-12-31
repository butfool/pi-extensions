import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { formatResumeCommand, quoteIfNeeded } from "../src/index.ts";

const tempRoots = [];

after(() => {
	for (const root of tempRoots) {
		rmSync(root, { recursive: true, force: true });
	}
});

function tempDir(prefix = "pi-copy-resume-") {
	const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
	tempRoots.push(dir);
	return dir;
}

function sessionFileIn(dir) {
	const file = path.join(dir, "session.jsonl");
	writeFileSync(file, "");
	return file;
}

function manager(overrides = {}) {
	const sessionDir = tempDir();
	const sessionFile = sessionFileIn(sessionDir);
	return {
		getSessionId: () => "0f9c1e2a",
		getSessionDir: () => sessionDir,
		getSessionFile: () => sessionFile,
		isPersisted: () => true,
		getCustomSessionDir: () => undefined,
		usesDefaultSessionDir: () => true,
		...overrides,
	};
}

function withAgentDir(value, run) {
	const previous = process.env.PI_CODING_AGENT_DIR;
	if (value === undefined) {
		delete process.env.PI_CODING_AGENT_DIR;
	} else {
		process.env.PI_CODING_AGENT_DIR = value;
	}
	try {
		return run();
	} finally {
		if (previous === undefined) {
			delete process.env.PI_CODING_AGENT_DIR;
		} else {
			process.env.PI_CODING_AGENT_DIR = previous;
		}
	}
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
	withAgentDir(undefined, () => {
		assert.equal(formatResumeCommand(manager()), "pi --session 0f9c1e2a");
	});
});

test("formatResumeCommand adds --session-dir when the session lives in a custom directory", () => {
	withAgentDir(undefined, () => {
		const dir = tempDir("pi-copy-resume-sessions-");
		const file = sessionFileIn(dir);
		assert.equal(
			formatResumeCommand(
				manager({
					getSessionDir: () => dir,
					getSessionFile: () => file,
					getCustomSessionDir: () => dir,
					usesDefaultSessionDir: () => false,
				}),
			),
			`pi --session-dir ${dir} --session 0f9c1e2a`,
		);
	});
});

test("formatResumeCommand quotes a custom session directory with spaces or apostrophes", () => {
	withAgentDir(undefined, () => {
		const spaced = tempDir("pi copy resume sessions ");
		const spacedFile = sessionFileIn(spaced);
		assert.equal(
			formatResumeCommand(
				manager({
					getSessionDir: () => spaced,
					getSessionFile: () => spacedFile,
					getCustomSessionDir: () => spaced,
					usesDefaultSessionDir: () => false,
				}),
			),
			`pi --session-dir '${spaced}' --session 0f9c1e2a`,
		);

		const apostropheRoot = tempDir();
		const apostropheDir = path.join(apostropheRoot, "Bob's sessions");
		mkdirSync(apostropheDir);
		const apostropheFile = sessionFileIn(apostropheDir);
		assert.equal(
			formatResumeCommand(
				manager({
					getSessionDir: () => apostropheDir,
					getSessionFile: () => apostropheFile,
					getCustomSessionDir: () => apostropheDir,
					usesDefaultSessionDir: () => false,
				}),
			),
			`pi --session-dir '${apostropheDir.replaceAll("'", "'\\''")}' --session 0f9c1e2a`,
		);
	});
});

test("formatResumeCommand adds --agent-dir when the agent directory is not ~/.pi/agent", () => {
	withAgentDir("/Users/me/My Agent", () => {
		assert.equal(
			formatResumeCommand(manager()),
			"pi --agent-dir '/Users/me/My Agent' --session 0f9c1e2a",
		);
	});
	withAgentDir(path.join(os.homedir(), ".pi", "agent"), () => {
		assert.equal(formatResumeCommand(manager()), "pi --session 0f9c1e2a");
	});
});

test("formatResumeCommand uses the session file path when the file is outside the session directory", () => {
	withAgentDir(undefined, () => {
		const sessionDir = tempDir("pi-copy-resume-sessions-");
		const external = sessionFileIn(tempDir("pi-copy-resume-external "));
		assert.equal(
			formatResumeCommand(
				manager({
					getSessionDir: () => sessionDir,
					getSessionFile: () => external,
				}),
			),
			`pi --session '${external}'`,
		);
	});
});

test("formatResumeCommand combines custom dirs with an external session path in Pi's order", () => {
	withAgentDir("/Users/me/My Agent", () => {
		const sessionDir = tempDir("pi copy resume sessions ");
		const external = sessionFileIn(tempDir("pi-copy-resume-elsewhere "));
		assert.equal(
			formatResumeCommand(
				manager({
					getSessionDir: () => sessionDir,
					getSessionFile: () => external,
					getCustomSessionDir: () => sessionDir,
					usesDefaultSessionDir: () => false,
				}),
			),
			`pi --agent-dir '/Users/me/My Agent' --session-dir '${sessionDir}' --session '${external}'`,
		);
	});
});

test("formatResumeCommand falls back to usesDefaultSessionDir on older session managers", () => {
	withAgentDir(undefined, () => {
		const dir = tempDir("pi copy resume fallback ");
		const file = sessionFileIn(dir);
		assert.equal(
			formatResumeCommand(
				manager({
					getSessionDir: () => dir,
					getSessionFile: () => file,
					getCustomSessionDir: undefined,
					usesDefaultSessionDir: () => false,
				}),
			),
			`pi --session-dir '${dir}' --session 0f9c1e2a`,
		);
	});
});

test("formatResumeCommand stays quiet for a session that was never written", () => {
	withAgentDir(undefined, () => {
		assert.equal(formatResumeCommand(manager({ isPersisted: () => false })), undefined);
		assert.equal(formatResumeCommand(manager({ getSessionFile: () => undefined })), undefined);
		assert.equal(
			formatResumeCommand(manager({ getSessionFile: () => path.join(os.tmpdir(), "not-there.jsonl") })),
			undefined,
		);
	});
});
