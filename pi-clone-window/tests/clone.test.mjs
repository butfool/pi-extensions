import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { SessionManager } from "@earendil-works/pi-coding-agent";

import {
	childArgv,
	cloneSessionFile,
	customSessionDir,
	herdrInvocation,
	locateTerminal,
	parseArgs,
} from "../src/clone.ts";

const here = {
	space: { id: "space-1", name: "ANYTHING", tabs: [] },
	tab: { id: "tab-1", name: "1", terminals: [] },
	pane: "pane-1",
};

const layout = {
	spaces: [
		{
			id: "space-1",
			name: "ANYTHING",
			tabs: [
				{
					id: "tab-1",
					name: "1",
					terminals: [{ terminal: "t9s", pane: "pane-1" }],
				},
			],
		},
	],
};

test("parseArgs opens a tab when no placement is given", () => {
	assert.deepEqual(parseArgs(""), { placement: "tab" });
	assert.deepEqual(parseArgs("Name996"), { placement: "tab", name: "Name996" });
});

test("parseArgs reads a placement, a multi-word name, and the task", () => {
	assert.deepEqual(parseArgs("right Review auth"), { placement: "right", name: "Review auth" });
	assert.deepEqual(parseArgs("down Review auth -- inspect the login bug"), {
		placement: "down",
		name: "Review auth",
		task: "inspect the login bug",
	});
});

test("parseArgs accepts the placement a shortcut command forces", () => {
	assert.deepEqual(parseArgs("Name996", "right"), { placement: "right", name: "Name996" });
	assert.deepEqual(parseArgs("", "tab"), { placement: "tab" });
});

test("parseArgs treats a word that is not a placement as the tab name", () => {
	assert.deepEqual(parseArgs("beside"), { placement: "tab", name: "beside" });
});

test("parseArgs keeps the words after a placement as the name and requires a space name", () => {
	assert.deepEqual(parseArgs("right beside"), { placement: "right", name: "beside" });
	assert.throws(() => parseArgs("space"), /A space needs a name/);
	assert.throws(() => parseArgs("", "space"), /A space needs a name/);
});

test("locateTerminal returns the space, tab, and pane of the running terminal", () => {
	assert.deepEqual(locateTerminal(layout, "t9s"), {
		space: layout.spaces[0],
		tab: layout.spaces[0].tabs[0],
		pane: "pane-1",
	});
	assert.throws(() => locateTerminal(layout, "missing"), /Herdr has no terminal missing/);
});

test("herdrInvocation names a new tab and leaves focus where it is", () => {
	const invocation = herdrInvocation(here, { placement: "tab", name: "Name996" }, ["pi", "--session", "child.jsonl"]);
	assert.equal(invocation.command, "tab.new");
	assert.deepEqual(invocation.args, [
		"--space",
		"space-1",
		"--name",
		"Name996",
		"--argv",
		'["pi","--session","child.jsonl"]',
		"--focus",
		"false",
	]);
});

test("herdrInvocation names a new space", () => {
	const invocation = herdrInvocation(
		here,
		{ placement: "space", name: "Review auth" },
		["pi", "--session", "child.jsonl"],
	);
	assert.equal(invocation.command, "space.new");
	assert.deepEqual(invocation.args, [
		"--name",
		"Review auth",
		"--argv",
		'["pi","--session","child.jsonl"]',
		"--focus",
		"false",
	]);
});

test("herdrInvocation splits the current pane without naming the tab", () => {
	const invocation = herdrInvocation(here, { placement: "right", name: "Name996" }, ["pi", "--session", "child.jsonl"]);
	assert.equal(invocation.command, "pane.split");
	assert.deepEqual(invocation.args.slice(0, 4), ["--direction", "right", "--pane", "pane-1"]);
	assert.equal(invocation.args.includes("--name"), false);
});

test("childArgv keeps a leading @ task in the prompt", () => {
	assert.deepEqual(childArgv("child.jsonl", undefined, "@review this change"), [
		"pi", "--session", "child.jsonl", " @review this change",
	]);
});

test("childArgv passes the session, the name, and the task to pi", () => {
	assert.deepEqual(childArgv("child.jsonl", "Name996", "inspect the login bug"), [
		"pi",
		"--session",
		"child.jsonl",
		"--name",
		"Name996",
		"inspect the login bug",
	]);
	assert.deepEqual(childArgv("child.jsonl", undefined, undefined), ["pi", "--session", "child.jsonl"]);
});

test("childArgv passes a custom session directory and keeps a dash task literal", () => {
	assert.deepEqual(childArgv("child.jsonl", "Name996", "- inspect", "/tmp/My Sessions"), [
		"pi",
		"--session-dir",
		"/tmp/My Sessions",
		"--session",
		"child.jsonl",
		"--name",
		"Name996",
		"--",
		"- inspect",
	]);
	assert.deepEqual(childArgv("child.jsonl", undefined, "--help"), [
		"pi",
		"--session",
		"child.jsonl",
		"--",
		"--help",
	]);
});

function createParentSession(cwd, sessionDir) {
	const manager = SessionManager.create(cwd, sessionDir);
	manager.appendMessage({ role: "user", content: "hello", timestamp: Date.now() });
	return manager;
}

function readHeader(sessionFile) {
	return JSON.parse(readFileSync(sessionFile, "utf8").split("\n")[0]);
}

function withAgentDir(agentDir, run) {
	const previous = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = agentDir;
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

test("customSessionDir returns only a non-default session directory", () => {
	assert.equal(
		customSessionDir({
			getCwd: () => "/work",
			getSessionDir: () => "/custom sessions",
			getCustomSessionDir: () => "/custom sessions",
		}),
		"/custom sessions",
	);
	assert.equal(
		customSessionDir({
			getCwd: () => "/work",
			getSessionDir: () => "/default sessions",
			getCustomSessionDir: () => undefined,
		}),
		undefined,
	);
	assert.equal(
		customSessionDir({
			getCwd: () => "/work",
			getSessionDir: () => "/custom sessions",
			usesDefaultSessionDir: () => false,
		}),
		"/custom sessions",
	);
});

test("cloneSessionFile keeps a custom session directory and the current cwd", () => {
	const base = mkdtempSync(path.join(os.tmpdir(), "pi-clone-window-"));
	try {
		withAgentDir(path.join(base, "agent"), () => {
			const headerCwd = path.join(base, "header-cwd");
			const currentCwd = path.join(base, "current-cwd");
			const customDir = path.join(base, "custom sessions");
			mkdirSync(headerCwd);
			mkdirSync(currentCwd);

			const parent = createParentSession(headerCwd, customDir);
			const parentFile = parent.getSessionFile();
			assert.ok(parentFile);

			const cloneFile = cloneSessionFile({ sessionManager: parent, cwd: currentCwd });
			assert.equal(path.dirname(cloneFile), path.resolve(customDir));
			const header = readHeader(cloneFile);
			assert.equal(header.parentSession, parentFile);
			assert.equal(header.cwd, path.resolve(currentCwd));
		});
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

test("cloneSessionFile puts a default-directory clone in the current cwd's session directory", () => {
	const base = mkdtempSync(path.join(os.tmpdir(), "pi-clone-window-"));
	try {
		withAgentDir(path.join(base, "agent"), () => {
			const headerCwd = path.join(base, "header-cwd");
			const currentCwd = path.join(base, "current-cwd");
			mkdirSync(headerCwd);
			mkdirSync(currentCwd);

			const parent = createParentSession(headerCwd);
			const expectedDir = SessionManager.create(currentCwd).getSessionDir();
			const cloneFile = cloneSessionFile({ sessionManager: parent, cwd: currentCwd });
			assert.equal(path.dirname(cloneFile), path.resolve(expectedDir));
			assert.equal(readHeader(cloneFile).cwd, path.resolve(currentCwd));
		});
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});
