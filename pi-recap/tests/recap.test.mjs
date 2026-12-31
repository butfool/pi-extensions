import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import extension, {
	MAX_INPUT_CHARS,
	MAX_MESSAGE_CHARS,
	MAX_SUMMARY_CHARS,
	buildConversation,
	clipSummary,
	conversationForRecap,
	promptForModel,
	recapBodyLines,
} from "../src/index.ts";

const tempRoots = [];

after(() => {
	for (const root of tempRoots) rmSync(root, { recursive: true, force: true });
});

function withAgentDir(run) {
	const dir = mkdtempSync(path.join(os.tmpdir(), "pi-recap-"));
	tempRoots.push(dir);
	const previous = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = dir;
	return Promise.resolve()
		.then(run)
		.finally(() => {
			if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
			else process.env.PI_CODING_AGENT_DIR = previous;
		});
}

test("shell output is stripped before conversion", () => {
	const conversation = conversationForRecap([
		{
			role: "bashExecution",
			command: "cat secrets.env",
			output: "TOKEN=super-secret",
			exitCode: 0,
			cancelled: false,
			truncated: false,
			timestamp: 1,
		},
		{ role: "user", content: "continue", timestamp: 2 },
	]);

	assert.match(conversation, /Ran `cat secrets\.env`/);
	assert.doesNotMatch(conversation, /TOKEN=super-secret/);
	assert.match(conversation, /\(no output\)/);
});

test("conversation input is capped to the recent tail", () => {
	const messages = [];
	for (let index = 0; index < 30; index++) {
		messages.push({
			role: "user",
			content: `message-${index} ${"x".repeat(MAX_MESSAGE_CHARS)}`,
			timestamp: index,
		});
	}
	const conversation = buildConversation(messages);
	assert.ok(conversation.length <= MAX_INPUT_CHARS);
	assert.match(conversation, /^\[earlier conversation omitted\]/);
	assert.match(conversation, /message-29/);
	assert.doesNotMatch(conversation, /message-0 /);
	assert.ok(!conversation.includes("x".repeat(MAX_MESSAGE_CHARS)));
});

test("the side model budget preserves the recent multibyte transcript", () => {
	const prompt = promptForModel("设置页面".repeat(2000) + "最后一条", {
		contextWindow: 2048,
		inputLimits: { maxRequestBytes: 4000 },
	});
	assert.ok(Buffer.byteLength(prompt) <= 2048 - 512);
	assert.ok(prompt.includes("最后一条"));
	assert.ok(!prompt.includes("�"));
	assert.ok(recapBodyLines("with a short terminal ".repeat(20), 18).length <= 5);
});

test("visible summaries collapse and stay within the character cap", () => {
	const summary = clipSummary(`  first line\n\n${"word ".repeat(200)}  `);
	assert.equal(summary.includes("\n"), false);
	assert.ok(summary.length <= MAX_SUMMARY_CHARS);
	assert.ok(summary.endsWith("…"));
});

function messageEntry(id, parentId, message) {
	return {
		type: "message",
		id,
		parentId,
		timestamp: new Date(0).toISOString(),
		message,
	};
}

function harness(options = {}) {
	const handlers = new Map();
	const commands = new Map();
	const entries = [];
	let leafId = "leaf-1";
	const branch = [
		messageEntry("m1", null, { role: "user", content: "start the recap work", timestamp: 1 }),
		messageEntry("m2", "m1", {
			role: "assistant",
			content: [{ type: "text", text: "working on it" }],
			timestamp: 2,
		}),
		messageEntry("m3", "m2", { role: "user", content: "keep going", timestamp: 3 }),
		messageEntry("m4", "m3", {
			role: "assistant",
			content: [{ type: "text", text: "still working" }],
			timestamp: 4,
		}),
	];

	const pending = [];
	const pi = {
		on(name, handler) {
			handlers.set(name, handler);
		},
		registerCommand(name, spec) {
			commands.set(name, spec);
		},
		registerEntryRenderer() {},
		appendEntry(type, data) {
			entries.push({ type, data });
		},
		appendUsage() { leafId = "usage-entry"; },
	};

	extension(pi);

	const ctx = {
		mode: "tui",
		isIdle: () => true,
		model: { provider: "test", id: "model" },
		modelRegistry: {
			find() {
				return undefined;
			},
			async getApiKeyAndHeaders() {
				return { ok: false };
			},
			streamSimple(_model, request) {
				const prompt = request.messages[0].content[0].text;
				let resolve;
				const result = new Promise((done) => {
					resolve = done;
				});
				pending.push({
					prompt,
					finish(text) {
						resolve({
							stopReason: "stop",
							content: [{ type: "text", text }],
							usage: { totalTokens: 1, cost: { total: 0 } },
							provider: "test",
							model: "model",
						});
					},
				});
				return { result: () => result };
			},
		},
		sessionManager: {
			getBranch: () => branch,
			getLeafId: () => leafId,
		},
		ui: { notify() {} },
	};

	return {
		handlers,
		commands,
		entries,
		pending,
		ctx,
		setLeaf(id) {
			leafId = id;
		},
		...options,
	};
}

test("/recap stores a capped summary", async () => {
	await withAgentDir(async () => {
		const app = harness();
		const run = app.commands.get("recap").handler("", app.ctx);
		await Promise.resolve();
		assert.equal(app.pending.length, 1);
		app.pending[0].finish(`${"summary ".repeat(80)}`);
		await run;
		assert.equal(app.entries.length, 1);
		assert.ok(app.entries[0].data.summary.length <= MAX_SUMMARY_CHARS);
	});
});

test("tree navigation during an in-flight recap drops the result", async () => {
	await withAgentDir(async () => {
		const app = harness();
		const run = app.commands.get("recap").handler("", app.ctx);
		await Promise.resolve();
		assert.equal(app.pending.length, 1);
		app.setLeaf("leaf-2");
		await app.handlers.get("session_tree")({ type: "session_tree", newLeafId: "leaf-2", oldLeafId: "leaf-1" }, app.ctx);
		app.pending[0].finish("Should not be stored.");
		await run;
		assert.equal(app.entries.length, 0);
	});
});

async function waitForPending(app, count) {
	for (let attempt = 0; attempt < 50; attempt++) {
		if (app.pending.length >= count) return;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	assert.fail(`expected ${count} recap requests, saw ${app.pending.length}`);
}

function writeIdleConfig() {
	const configDir = path.join(process.env.PI_CODING_AGENT_DIR, "configs");
	mkdirSync(configDir, { recursive: true });
	writeFileSync(path.join(configDir, "recap.json"), JSON.stringify({ idleMinutes: 0.0001 }));
}

test("manual recap wins over an in-flight automatic recap", async (t) => {
	await withAgentDir(async () => {
		writeIdleConfig();
		t.mock.timers.enable({ apis: ["setInterval", "Date"] });
		const app = harness();
		await app.handlers.get("session_start")({ type: "session_start" }, app.ctx);
		t.mock.timers.tick(30_000);
		await waitForPending(app, 1);

		const manual = app.commands.get("recap").handler("", app.ctx);
		await waitForPending(app, 2);
		app.pending[0].finish("automatic recap");
		app.pending[1].finish("manual recap");
		await manual;
		await new Promise((resolve) => setTimeout(resolve, 20));

		assert.equal(app.entries.length, 1);
		assert.equal(app.entries[0].data.summary, "manual recap");
		await app.handlers.get("session_shutdown")({ type: "session_shutdown" }, app.ctx);
		t.mock.timers.reset();
	});
});

test("automatic recap does not replace an in-flight manual recap", async (t) => {
	await withAgentDir(async () => {
		writeIdleConfig();
		t.mock.timers.enable({ apis: ["setInterval", "Date"] });
		const app = harness();
		await app.handlers.get("session_start")({ type: "session_start" }, app.ctx);

		const manual = app.commands.get("recap").handler("", app.ctx);
		await waitForPending(app, 1);
		t.mock.timers.tick(30_000);
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.equal(app.pending.length, 1);

		app.pending[0].finish("manual recap");
		await manual;
		assert.equal(app.entries.length, 1);
		assert.equal(app.entries[0].data.summary, "manual recap");
		await app.handlers.get("session_shutdown")({ type: "session_shutdown" }, app.ctx);
		t.mock.timers.reset();
	});
});
