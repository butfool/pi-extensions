import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import extension from "../src/index.ts";

function makeSessionDir() {
	return fs.mkdtempSync(path.join(os.tmpdir(), "mc-session-"));
}

function makePreparation() {
	return {
		firstKeptEntryId: "entry-keep",
		messagesToSummarize: [
			{ role: "user", content: "fix the login timeout in src/auth.ts", timestamp: 1 },
			{
				role: "assistant",
				content: [
					{ type: "text", text: "I'll inspect src/auth.ts" },
					{ type: "toolCall", id: "call-1", name: "read", arguments: { path: "src/auth.ts" } },
				],
				timestamp: 2,
			},
			{
				role: "toolResult",
				toolCallId: "call-1",
				toolName: "read",
				content: [{ type: "text", text: "source text ".repeat(100) }],
				isError: false,
				timestamp: 3,
			},
		],
		turnPrefixMessages: [],
		isSplitTurn: false,
		tokensBefore: 30000,
		previousSummary: undefined,
		fileOps: { read: new Set(["src/auth.ts"]), written: new Set(), edited: new Set() },
		settings: { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 },
	};
}

function makeHarness({ model, complete, entries = [], leafId = "leaf-1" }) {
	const handlers = new Map();
	const commands = new Map();
	const tools = new Map();
	extension({
		on(name, handler) {
			handlers.set(name, handler);
		},
		registerCommand(name, options) {
			commands.set(name, options);
		},
		registerTool(tool) {
			tools.set(tool.name, tool);
		},
	});
	const notices = [];
	const autocompleteFactories = [];
	const sessionDir = makeSessionDir();
	const state = { entries, leafId };
	const ctx = {
		model,
		thinkingLevel: "off",
		ui: {
			notify(message, level) {
				notices.push({ message, level });
			},
			addAutocompleteProvider(factory) {
				autocompleteFactories.push(factory);
			},
		},
		modelRegistry: {
			find(provider, id) {
				return model && model.provider === provider && model.id === id ? model : undefined;
			},
			async complete(...args) {
				if (!complete) throw new Error("unexpected model call");
				return await complete(...args);
			},
			async getApiKeyAndHeaders() {
				return { ok: true, apiKey: "test-key", headers: {} };
			},
		},
		sessionManager: {
			getLeafId: () => state.leafId,
			buildContextEntries: () => state.entries,
			getBranch: () => state.entries,
			getSessionDir: () => sessionDir,
		},
	};
	return { handlers, commands, tools, notices, autocompleteFactories, ctx, state, sessionDir };
}

const visionModel = { provider: "anthropic", id: "claude-test", input: ["text", "image"] };
const textModel = { provider: "deepseek", id: "deepseek-test", input: ["text"] };

function eventFor(overrides = {}) {
	return {
		type: "session_before_compact",
		preparation: makePreparation(),
		branchEntries: [],
		customInstructions: undefined,
		reason: "threshold",
		willRetry: false,
		signal: new AbortController().signal,
		...overrides,
	};
}

test.beforeEach(() => {
	const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-agent-"));
	process.env.PI_CODING_AGENT_DIR = agentDir;
	fs.mkdirSync(path.join(agentDir, "configs"), { recursive: true });
	fs.writeFileSync(
		path.join(agentDir, "configs", "multi-compact.json"),
		JSON.stringify({ shake: { minSavingsTokens: 0 } }),
	);
});

test("extension registers handlers, compact autocomplete, and recall tool", async () => {
	const h = makeHarness({ model: visionModel });
	assert.ok(h.handlers.has("session_before_compact"));
	assert.ok(h.handlers.has("context"));
	assert.ok(h.handlers.has("agent_settled"));
	assert.equal(h.commands.has("multi-compact"), false);
	assert.ok(h.tools.has("compact_recall"));
	await h.handlers.get("session_start")({ type: "session_start" }, h.ctx);
	assert.equal(h.autocompleteFactories.length, 1);
});

test("threshold on a vision model picks snapcompact and context injects image blocks", async () => {
	const h = makeHarness({ model: visionModel, leafId: "leaf-snap" });
	await h.handlers.get("session_start")({ type: "session_start" }, h.ctx);
	const result = await h.handlers.get("session_before_compact")(eventFor(), h.ctx);
	assert.equal(result.compaction.details.multiCompact.method, "snapcompact");
	const archive = result.compaction.details.multiCompact.archive;
	assert.ok(archive.frameFiles.length >= 1);
	assert.ok(fs.existsSync(path.join(h.sessionDir, archive.framesDir, archive.frameFiles[0])));

	const timestamp = "2026-12-29T12:00:00.000Z";
	h.state.entries = [
		{
			type: "compaction",
			id: "c1",
			timestamp,
			summary: result.compaction.summary,
			tokensBefore: result.compaction.tokensBefore,
			details: result.compaction.details,
		},
	];
	const contextEvent = {
		type: "context",
		messages: [
			{
				role: "compactionSummary",
				summary: result.compaction.summary,
				tokensBefore: result.compaction.tokensBefore,
				timestamp: new Date(timestamp).getTime(),
			},
			{ role: "user", content: "continue", timestamp: Date.now() },
		],
	};
	const contextResult = await h.handlers.get("context")(contextEvent, h.ctx);
	assert.ok(contextResult, "context hook returns modified messages");
	assert.equal(contextResult.messages[0].role, "user");
	assert.ok(contextResult.messages[0].content.some((block) => block.type === "image" && block.mimeType === "image/png"));
	assert.ok(contextResult.messages[0].content[0].text.includes("<archived-history>"));
	assert.equal(contextResult.messages[1].role, "user");

	h.ctx.model = textModel;
	h.state.leafId = "leaf-snap-text";
	const textResult = await h.handlers.get("context")(contextEvent, h.ctx);
	assert.equal(textResult.messages[0].role, "user");
	assert.ok(!textResult.messages[0].content.some((block) => block.type === "image"));
	assert.ok(textResult.messages[0].content[0].text.includes("fix the login timeout"));
});

test("handoff uses the configured LLM path and is skipped on overflow", async () => {
	let completeCalls = 0;
	const h = makeHarness({
		model: textModel,
		leafId: "leaf-handoff",
		complete: async (model, context, options) => {
			completeCalls++;
			assert.equal(model.provider, "deepseek");
			assert.equal(options.cacheRetention, "none");
			assert.match(context.messages[0].content[0].text, /Handoff document|handoff document/i);
			return {
				role: "assistant",
				content: [{ type: "text", text: "## Goal\nFix the login timeout\n## Next Steps\n1. Run tests" }],
				stopReason: "stop",
				usage: { input: 100, output: 50, totalTokens: 150, cost: { input: 0, output: 0, total: 0 } },
				provider: "deepseek",
				model: "deepseek-test",
				api: "openai-completions",
				timestamp: Date.now(),
			};
		},
	});
	await h.handlers.get("session_start")({ type: "session_start" }, h.ctx);
	const result = await h.handlers.get("session_before_compact")(
		eventFor({ customInstructions: "handoff keep exact test names" }),
		h.ctx,
	);
	assert.equal(completeCalls, 1);
	assert.equal(result.compaction.details.multiCompact.method, "handoff");
	assert.match(result.compaction.summary, /## Goal/);
	assert.equal(result.compaction.usage.totalTokens, 150);

	const overflow = await h.handlers.get("session_before_compact")(
		eventFor({ reason: "overflow", customInstructions: "handoff" }),
		h.ctx,
	);
	assert.equal(overflow.cancel, true);
	assert.equal(completeCalls, 1);
	assert.ok(h.notices.some((n) => n.message.includes("skipped on overflow")));
});

test("overflow with a text model falls back to mechanical shake without a model call", async () => {
	const h = makeHarness({ model: textModel, leafId: "leaf-shake" });
	await h.handlers.get("session_start")({ type: "session_start" }, h.ctx);
	const result = await h.handlers.get("session_before_compact")(
		eventFor({ reason: "overflow" }),
		h.ctx,
	);
	assert.equal(result.compaction.details.multiCompact.method, "shake");
	assert.match(result.compaction.summary, /Mechanical compaction \(shake\)/);
	assert.match(result.compaction.summary, /read\(src\/auth\.ts\) -> ok/);
});

test("pinned unavailable modes and focus on shake cancel with an error", async () => {
	const h = makeHarness({ model: textModel, leafId: "leaf-pinned" });
	await h.handlers.get("session_start")({ type: "session_start" }, h.ctx);
	const unavailable = await h.handlers.get("session_before_compact")(
		eventFor({ reason: "manual", customInstructions: "snapcompact" }),
		h.ctx,
	);
	assert.equal(unavailable.cancel, true);
	assert.ok(h.notices.some((n) => n.level === "error" && n.message.includes("requires a vision-capable model")));

	const badFocus = await h.handlers.get("session_before_compact")(
		eventFor({ reason: "manual", customInstructions: "shake focus here" }),
		h.ctx,
	);
	assert.equal(badFocus.cancel, true);
	assert.ok(h.notices.some((n) => n.message.includes("does not take focus instructions")));
});

test("config methodOrder and warnings apply without a control command", async () => {
	const agentDir = process.env.PI_CODING_AGENT_DIR;
	fs.mkdirSync(path.join(agentDir, "configs"), { recursive: true });
	fs.writeFileSync(
		path.join(agentDir, "configs", "multi-compact.json"),
		JSON.stringify({ methodOrder: ["shake", "bogus"], shake: { minSavingsTokens: 0 } }),
	);
	const h = makeHarness({ model: visionModel, leafId: "leaf-config" });
	await h.handlers.get("session_start")({ type: "session_start" }, h.ctx);
	assert.ok(h.notices.some((n) => n.level === "warning" && n.message.includes("unknown method")));
	const result = await h.handlers.get("session_before_compact")(eventFor({ reason: "threshold" }), h.ctx);
	assert.equal(result.compaction.details.multiCompact.method, "shake");
});

test("enabled false leaves compaction to Pi", async () => {
	const agentDir = process.env.PI_CODING_AGENT_DIR;
	fs.writeFileSync(
		path.join(agentDir, "configs", "multi-compact.json"),
		JSON.stringify({ enabled: false, shake: { minSavingsTokens: 0 } }),
	);
	const h = makeHarness({ model: visionModel, leafId: "leaf-disabled" });
	await h.handlers.get("session_start")({ type: "session_start" }, h.ctx);
	const result = await h.handlers.get("session_before_compact")(eventFor({ reason: "threshold" }), h.ctx);
	assert.equal(result, undefined);
});
