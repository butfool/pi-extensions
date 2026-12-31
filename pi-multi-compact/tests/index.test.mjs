import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { OPENAI_CODEX_MODELS } from "@earendil-works/pi-ai/providers/openai-codex.models";
import { stream } from "@earendil-works/pi-ai/api/openai-codex-responses";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { convertToLlm, sessionEntryToContextMessages } from "@earendil-works/pi-coding-agent";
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

function makeHarness({ model, complete, entries = [], leafId = "leaf-1", settings = {} }) {
	const handlers = new Map();
	const commands = new Map();
	const tools = new Map();
	extension({
		on(name, handler) {
			handlers.set(name, handler);
		},
		getSettings: () => settings,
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
		getSystemPrompt: () => "Project instructions",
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
			streamSimple(...args) {
				return { result: async () => {
					if (!complete) throw new Error("unexpected model call");
					return complete(...args);
				} };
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
const codexModel = OPENAI_CODEX_MODELS["gpt-6.2-sol"];
const magpieModel = {
	...codexModel,
	provider: "magpie",
	api: "openai-responses",
	id: "codex/gpt-6.2-sol",
	baseUrl: "http://127.0.0.1:3425/v1",
};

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

test("Codex V2 compacts through the Pi adapter and replays a persisted checkpoint", async () => {
	const model = codexModel;
	const item = { type: "compaction", id: "cmp_test", encrypted_content: "opaque-test-checkpoint" };
	const requests = [];
	const complete = (model, context, options) => stream(model, normalizeContext(context), {
		...options,
		apiKey: `test.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "test-account" } })).toString("base64url")}.test`,
		fetch: async (url, init) => {
			assert.equal(url, "https://chatgpt.com/backend-api/codex/responses");
			assert.equal(new Headers(init.headers).get("chatgpt-account-id"), "test-account");
			const body = typeof init.body === "string" ? init.body : zstdDecompressSync(init.body).toString();
			requests.push(JSON.parse(body));
			const events = [
				{ type: "response.output_item.done", item },
				{ type: "response.completed", response: { id: "resp_test", status: "completed" } },
			];
			return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
				headers: { "content-type": "text/event-stream" },
			});
		},
	}).result();
	const h = makeHarness({ model, complete });
	const result = await h.handlers.get("session_before_compact")(eventFor(), h.ctx);
	assert.equal(result.compaction.details.multiCompact.method, "remote", JSON.stringify(h.notices));
	assert.deepEqual(requests[0].input.at(-1), { type: "compaction_trigger" });
	assert.ok(requests[0].input.some((item) => item.type === "function_call_output"));
	assert.equal(result.compaction.firstKeptEntryId, "entry-keep");

	const entry = JSON.parse(JSON.stringify({
		...result.compaction,
		type: "compaction",
		id: "saved-compact",
		timestamp: "2026-12-30T12:00:00.000Z",
	}));
	const reopened = makeHarness({ model, complete, entries: [entry] });
	const [summary] = convertToLlm(sessionEntryToContextMessages(entry));
	const prefix = { role: "developer", content: [{ type: "input_text", text: "Project instructions" }] };
	const tail = { role: "user", content: [{ type: "input_text", text: "Keep working" }] };
	const payload = {
		model: model.id,
		input: [prefix, { role: "user", content: [{ type: "input_text", text: summary.content[0].text }] }, tail],
	};
	const replay = await reopened.handlers.get("before_provider_request")({ payload }, reopened.ctx);
	assert.deepEqual(replay.input, [prefix, requests[0].input.find((item) => item.role === "user"), item, tail]);

	const blocked = makeHarness({ model, complete, entries: [entry], settings: { images: { blockImages: true } } });
	assert.equal(await blocked.handlers.get("before_provider_request")({ payload }, blocked.ctx), undefined);

	const repeated = await reopened.handlers.get("session_before_compact")(eventFor({ branchEntries: [entry] }), reopened.ctx);
	assert.equal(repeated.compaction.details.multiCompact.method, "remote");
	assert.deepEqual(requests[1].input.filter((input) => input.type === "compaction"), [item]);

	const event = eventFor({ branchEntries: [entry] });
	event.preparation.previousSummary = entry.summary;
	event.preparation.messagesToSummarize.unshift({
		role: "user",
		content: [{ type: "image", data: "fixture", mimeType: "image/png" }],
		timestamp: 0,
	});
	const blockedResult = await blocked.handlers.get("session_before_compact")(event, blocked.ctx);
	assert.equal(blockedResult.compaction.details.multiCompact.remote.imagesBlocked, true);
	assert.equal(requests[2].input.some((input) => input.type === "compaction"), false);
	assert.ok(JSON.stringify(requests[2].input).includes("Image reading is disabled."));
	assert.ok(!JSON.stringify(requests[2].input).includes("input_image"));

	reopened.ctx.model = textModel;
	assert.equal(await reopened.handlers.get("before_provider_request")({ payload }, reopened.ctx), undefined);
	assert.match(entry.summary, /fix the login timeout/);
});

test("Magpie Codex uses unary compaction and replays the native checkpoint only on the same route", async (t) => {
	const requests = [];
	const item = { type: "compaction", id: "magpie-test", encrypted_content: "opaque-native-checkpoint" };
	let checkpoint = item;
	const h = makeHarness({ model: magpieModel });
	h.ctx.modelRegistry.getApiKeyAndHeaders = async () => ({
		ok: true,
		apiKey: "test-gateway-key",
		headers: { "x-test-header": "configured" },
		baseUrl: "http://127.0.0.1:3426/v1/",
	});
	t.mock.method(globalThis, "fetch", async (url, init) => {
		assert.equal(String(url), "http://127.0.0.1:3426/v1/responses/compact");
		assert.equal(init.headers.get("authorization"), "Bearer test-gateway-key");
		assert.equal(init.headers.get("x-test-header"), "configured");
		const body = JSON.parse(init.body);
		requests.push(body);
		return Response.json({
			object: "response.compaction",
			output: [...body.input.filter((item) => item.role === "user"), checkpoint],
			usage: { input_tokens: 60, output_tokens: 10, input_tokens_details: { cached_tokens: 5 } },
		});
	});

	const compact = h.handlers.get("session_before_compact");
	const result = await compact(eventFor({ customInstructions: "remote" }), h.ctx);
	assert.equal(result.compaction?.details.multiCompact.method, "remote", JSON.stringify(h.notices));
	assert.equal(requests[0].model, magpieModel.id);
	assert.ok(requests[0].input.some((item) => item.type === "function_call_output"));
	assert.ok(!requests[0].input.some((item) => item.type === "compaction_trigger"));
	assert.equal(result.compaction.usage.totalTokens, 70);
	assert.equal(result.compaction.usage.input, 55);

	const entry = JSON.parse(JSON.stringify({
		...result.compaction, type: "compaction", id: "magpie-compaction", timestamp: "2026-12-30T12:00:00.000Z",
	}));
	h.state.entries = [entry];
	const [summary] = convertToLlm(sessionEntryToContextMessages(entry));
	const summaryItem = { role: "user", content: [{ type: "input_text", text: summary.content[0].text }] };
	const tail = { role: "user", content: [{ type: "input_text", text: "Continue" }] };
	const replay = h.handlers.get("before_provider_request");
	const payload = { model: magpieModel.id, input: [summaryItem, tail] };
	assert.deepEqual((await replay({ payload }, h.ctx)).input.slice(-2), [item, tail]);
	assert.equal(await replay({ payload }, { ...h.ctx, model: { ...magpieModel, baseUrl: "https://other-gateway.example/v1" } }), undefined);
	assert.equal(await replay({ payload: { ...payload, model: codexModel.id } }, { ...h.ctx, model: codexModel }), undefined);

	const repeated = await compact(eventFor({ customInstructions: "remote", branchEntries: [entry] }), h.ctx);
	assert.equal(repeated.compaction.details.multiCompact.method, "remote");
	assert.ok(requests[1].input.some((input) => input.type === "compaction" && input.encrypted_content === item.encrypted_content));

	checkpoint = { ...item, encrypted_content: "magpie1:local-summary" };
	assert.deepEqual(await compact(eventFor({ customInstructions: "remote" }), h.ctx), { cancel: true });
	assert.ok(h.notices.some((notice) => notice.message.includes("native Codex compaction item")));
});

test("an incomplete Codex compaction falls through unless remote is pinned", async () => {
	const model = codexModel;
	const h = makeHarness({
		model,
		complete: async (model, context, options) => {
			options.onPayload({ model: model.id, input: [] });
			options.onProviderStreamEvent({
				type: "response.output_item.done",
				item: { type: "compaction", encrypted_content: "truncated-stream" },
			});
			return { stopReason: "stop" };
		},
	});
	const fallback = await h.handlers.get("session_before_compact")(eventFor({ reason: "manual" }), h.ctx);
	assert.equal(fallback.compaction.details.multiCompact.method, "snapcompact");
	const pinned = await h.handlers.get("session_before_compact")(eventFor({ customInstructions: "remote" }), h.ctx);
	assert.deepEqual(pinned, { cancel: true });
	assert.ok(h.notices.some((notice) => notice.message.includes("exactly one compaction item")));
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
