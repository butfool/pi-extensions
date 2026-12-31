/**
 * Regression tests for the naming layer of pi-title-renamer.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import {
	assistantReplySnapshot,
	collectNamingContext,
	collectUserMessages,
	isAttachmentOnlyTitleInput,
	isLowSignalTitleInput,
} from "../src/context.ts";
import { buildFallbackTitle, buildPrompt } from "../src/generator.ts";
import titleRenamer from "../src/index.ts";
import { sanitizeLiteralTitle, sanitizeTitle, toPascalCase } from "../src/sanitize.ts";

process.env.PI_CODING_AGENT_DIR = fs.mkdtempSync(
	path.join(os.tmpdir(), "pi-title-renamer-agent-"),
);
delete process.env.HERDR_ENV;

const MAX_CHARS = 30;

function pascal(input: string, maxChars = MAX_CHARS): string | undefined {
	const result = sanitizeTitle(input, { maxChars });
	return result.ok ? result.title : undefined;
}

function literal(input: string, maxChars = MAX_CHARS): string | undefined {
	const result = sanitizeLiteralTitle(input, { maxChars });
	return result.ok ? result.title : undefined;
}

function makeProject(config?: unknown): string {
	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pi-title-renamer-cwd-"));
	if (config !== undefined) {
		fs.mkdirSync(path.join(cwd, ".pi"), { recursive: true });
		fs.writeFileSync(
			path.join(cwd, ".pi", "title-renamer.json"),
			JSON.stringify(config),
		);
	}
	return cwd;
}

type CommandHandler = (args: string, ctx: unknown) => Promise<void>;
type EventHandler = (event: unknown, ctx: unknown) => Promise<unknown> | unknown;

interface ExecCall {
	command: string;
	args: string[];
}

interface FakePi {
	on: (event: string, handler: unknown) => void;
	registerCommand: (name: string, options: { handler: CommandHandler }) => void;
	appendEntry: (customType: string, data: unknown) => void;
	getSessionName: () => string | undefined;
	setSessionName: (name: string) => void;
	exec: (
		command: string,
		args: string[],
	) => Promise<{ code: number; stdout: string; stderr: string; killed: boolean }>;
	commands: Map<string, CommandHandler>;
	events: Map<string, EventHandler[]>;
	entries: Array<{ customType: string; data: unknown }>;
	sessionNames: string[];
	execCalls: ExecCall[];
}

function makePi(
	exec?: FakePi["exec"],
): FakePi {
	const commands = new Map<string, CommandHandler>();
	const events = new Map<string, EventHandler[]>();
	const entries: Array<{ customType: string; data: unknown }> = [];
	const sessionNames: string[] = [];
	const execCalls: ExecCall[] = [];
	return {
		on: (event, handler) => {
			const handlers = events.get(event) ?? [];
			handlers.push(handler as EventHandler);
			events.set(event, handlers);
		},
		registerCommand: (name, options) => {
			commands.set(name, options.handler);
		},
		appendEntry: (customType, data) => {
			entries.push({ customType, data });
		},
		getSessionName: () => sessionNames.at(-1),
		setSessionName: (name) => {
			sessionNames.push(name);
		},
		exec: async (command, args) => {
			execCalls.push({ command, args });
			return exec
				? await exec(command, args)
				: { code: 0, stdout: "", stderr: "", killed: false };
		},
		commands,
		events,
		entries,
		sessionNames,
		execCalls,
	};
}

function makeCtx(cwd: string, getBranch: () => unknown[] = () => []) {
	const titles: string[] = [];
	const notifications: Array<{ message: string; type: string }> = [];
	return {
		cwd,
		hasUI: true,
		isProjectTrusted: () => true,
		model: undefined,
		signal: new AbortController().signal,
		ui: {
			setTitle: (title: string) => {
				titles.push(title);
			},
			notify: (message: string, type: string) => {
				notifications.push({ message, type });
			},
		},
		sessionManager: { getBranch, getEntries: getBranch, getSessionName: () => undefined },
		titles,
		notifications,
	};
}

/**
 * Project the recorded title entries into session history for subsequent prompts.
 */
function stateBranch(pi: FakePi): unknown[] {
	return pi.entries.map((entry) => ({
		type: "custom",
		customType: entry.customType,
		data: entry.data,
	}));
}

async function waitFor(
	predicate: () => boolean,
	timeoutMs = 2000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!predicate()) {
		if (Date.now() > deadline) {
			throw new Error("timed out waiting for the rename to finish");
		}
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

function appliedTitles(pi: FakePi): string[] {
	return pi.entries
		.map((entry) => (entry.data as { title?: string }).title)
		.filter((title): title is string => !!title);
}

test("generated titles become English UpperCamelCase", () => {
	assert.equal(pascal("Debug page not found"), "DebugPageNotFound");
	assert.equal(pascal("debug page not found"), "DebugPageNotFound");
	assert.equal(pascal("debugPageNotFound"), "DebugPageNotFound");
	assert.equal(pascal("DebugPageNotFound"), "DebugPageNotFound");
	assert.equal(pascal("fix_bug-in: the 'path.py' loader"), "FixBugInThePathPyLoader");
	assert.equal(pascal("HTTPServerError"), "HTTPServerError");
	assert.equal(pascal("```\nDebugPageNotFound\n```"), "DebugPageNotFound");
	assert.equal(
		pascal("DebugPageNotFound\n\nThe 404 route crashes."),
		"DebugPageNotFound",
	);
	assert.equal(pascal("给 pi iwhale 渠道新增模型"), "PiIwhale");
	assert.equal(toPascalCase("give the 404 page a title"), "GiveThe404PageATitle");
});

test("non-Latin text has no PascalCase rendering", () => {
	assert.equal(pascal("中文标题"), undefined);
	assert.equal(pascal("   "), undefined);
	assert.equal(toPascalCase("修复登录页"), "");
});

test("PascalCase truncates on word boundaries", () => {
	assert.equal(pascal("Alpha bravo charlie delta", 12), "AlphaBravo");
	assert.equal(pascal("DebugPageNotFound", 5), "Debug");
	assert.equal(pascal("DebugPageNotFound", 17), "DebugPageNotFound");
});

test("generated titles keep CODE before the PascalCase title and drop an icon", () => {
	assert.equal(pascal("BUG: DebugPageNotFound"), "BUG: DebugPageNotFound");
	assert.equal(pascal("bug: debug page not found"), "BUG: DebugPageNotFound");
	assert.equal(pascal("🐛 BUG: DebugPageNotFound"), "BUG: DebugPageNotFound");
	assert.equal(pascal("🐛: BUG: debug page not found"), "BUG: DebugPageNotFound");
	assert.equal(pascal("🐛：bug：debug page not found"), "BUG: DebugPageNotFound");
	assert.equal(pascal("BUG: DebugPageNotFound", 5), "BUG: Debug");
	assert.equal(pascal("123456789: DebugPageNotFound"), "12345678: DebugPageNotFound");
});

test("a card whose title has no PascalCase rendering is rejected", () => {
	assert.deepEqual(sanitizeTitle("🐛 BUG: 修复登录页", { maxChars: MAX_CHARS }), {
		ok: false,
		reason: "Title is empty after sanitization.",
	});
	assert.deepEqual(sanitizeTitle("🐛 BUG:", { maxChars: MAX_CHARS }), {
		ok: false,
		reason: "Title is empty after sanitization.",
	});
});

test("manual titles keep the text as written", () => {
	assert.equal(literal("修复登录页"), "修复登录页");
	assert.equal(literal("Debug page not found"), "Debug page not found");
	assert.equal(literal("我的 Fix: 404 page"), "我的 Fix: 404 page");
	assert.equal(literal("  padded title  "), "padded title");
	assert.equal(literal("   "), undefined);
	assert.equal(literal("BUG: DebugPageNotFound"), "BUG: DebugPageNotFound");
});

test("manual titles still drop markdown wrappers and control characters", () => {
	assert.equal(literal("`Fix the 404 page`"), "Fix the 404 page");
	assert.equal(literal("**Fix the 404 page**"), "Fix the 404 page");
	assert.equal(literal("- Fix the 404 page"), "Fix the 404 page");
	assert.equal(literal("\u001b[31mFix the 404 page\u001b[0m"), "Fix the 404 page");
	assert.equal(literal("a".repeat(40), 10), "a".repeat(10));
});

test("fallback prefers a usable topic, then the prefix", () => {
	const config = loadConfig(makeProject()).config;
	assert.equal(config.fallback.useProjectName, true);

	assert.equal(
		buildFallbackTitle(config, "/tmp/EmptyAgent", {
			userMessages: ["Please fix the broken page not found error"],
		}),
		"Please fix the broken page not found error",
	);
	assert.equal(
		pascal(
			buildFallbackTitle(config, "/tmp/EmptyAgent", {
				userMessages: ["Please fix the broken page not found error"],
			}) as string,
		),
		// "Error" overflows the 30 character budget and is dropped as a whole
		// word instead of being cut in half.
		"PleaseFixTheBrokenPageNotFound",
	);

	// CJK topics cannot become PascalCase, so they fall through to the prefix.
	const prefixOnly = { ...config, fallback: { useProjectName: false, prefix: "Pi" } };
	assert.equal(buildFallbackTitle(prefixOnly, "/tmp/EmptyAgent", {}), "Pi");
	assert.equal(
		buildFallbackTitle(prefixOnly, "/tmp/EmptyAgent", {
			userMessages: ["帮我修复这个页面的问题"],
		}),
		"Pi",
	);
	assert.equal(
		pascal(
			buildFallbackTitle(config, "/tmp/EmptyAgent", {
				userMessages: ["帮我修复这个页面的问题"],
			}) as string,
		),
		"PiEmptyAgent",
	);
});

test("the fallback topic is scored across every collected user message", () => {
	const config = loadConfig(makeProject()).config;
	assert.equal(
		buildFallbackTitle(config, "/tmp/EmptyAgent", {
			userMessages: ["/tmp/a/b", "Fix the broken page not found error"],
		}),
		"Fix the broken page not found error",
	);
});

test("config keeps only the remaining style options and ignores legacy keys", () => {
	const defaults = loadConfig(makeProject());
	assert.deepEqual(defaults.config.style, { maxChars: 30 });
	assert.equal(defaults.config.input.userTurnLimit, 5);
	assert.deepEqual(defaults.warnings, []);

	const legacy = loadConfig(
		makeProject({
			style: {
				language: "zh",
				maxChars: 20,
				includeProject: true,
				separator: "｜",
			},
			input: {
				includeFirstUserMessage: false,
				includeFirstAssistantMessage: true,
			},
		}),
	);
	assert.deepEqual(legacy.config.style, { maxChars: 20 });
	assert.equal(legacy.config.input.userTurnLimit, 5);
	assert.deepEqual(legacy.warnings, []);
});

test("untrusted project configuration cannot choose the title provider", () => {
	const cwd = makeProject({ model: "other/title-model" });
	assert.equal(loadConfig(cwd).config.model, "other/title-model");
	assert.equal(loadConfig(cwd, { projectTrusted: false }).config.model, "inherit");
});

test("config accepts an explicit userTurnLimit and rejects a non-positive one", () => {
	const custom = loadConfig(makeProject({ input: { userTurnLimit: 2 } }));
	assert.equal(custom.config.input.userTurnLimit, 2);
	assert.deepEqual(custom.warnings, []);

	const invalid = loadConfig(makeProject({ input: { userTurnLimit: 0 } }));
	assert.equal(invalid.config.input.userTurnLimit, 5);
	assert.equal(invalid.warnings.length, 1);
});

const TITLE_RENAMER_RESET_ENTRY = {
	type: "custom",
	customType: "title-renamer-state",
	data: {
		autoRenamed: false,
		manual: true,
		reset: true,
		triggeredAt: "2026-01-01T00:00:00.000Z",
		model: "inherit",
		warnings: [],
	},
};

function userEntry(text: string) {
	return {
		type: "message",
		message: { role: "user", content: [{ type: "text", text }] },
	};
}

function assistantEntry(text: string) {
	return {
		type: "message",
		message: { role: "assistant", content: [{ type: "text", text }] },
	};
}

test("naming context collects user prompts only, up to the turn limit", () => {
	const branch = [
		userEntry("first"),
		assistantEntry("reply one"),
		userEntry("second"),
		{ type: "custom", customType: "unrelated", data: {} },
		userEntry("third"),
	];

	assert.deepEqual(collectUserMessages(branch, 5), ["first", "second", "third"]);
	assert.deepEqual(collectUserMessages(branch, 2), ["first", "second"]);
	assert.deepEqual(collectUserMessages(branch, 1), ["first"]);
	assert.deepEqual(collectUserMessages(branch.slice(2), 5), ["second", "third"]);
	assert.deepEqual(collectUserMessages([], 5), []);
});

test("user prompt collection strips skill blocks and skips empty prompts", () => {
	const branch = [
		userEntry('<skill name="specool-specify">\nbig block\n</skill>\nReal question'),
		userEntry("   "),
		userEntry("Second question"),
	];
	assert.deepEqual(collectUserMessages(branch, 5), [
		"Real question",
		"Second question",
	]);
});

test("user prompt collection can start after the most recent reset", () => {
	const branch = [
		userEntry("before reset"),
		TITLE_RENAMER_RESET_ENTRY,
		userEntry("after reset"),
	];
	assert.deepEqual(collectUserMessages(branch, 5), [
		"before reset",
		"after reset",
	]);
	assert.deepEqual(
		collectUserMessages(branch, 5, { afterLatestReset: true }),
		["after reset"],
	);
});

test("the retired trigger key is ignored without a warning", () => {
	const legacy = loadConfig(makeProject({ trigger: "first-agent-end" }));
	assert.equal(legacy.config.auto, true);
	assert.deepEqual(legacy.warnings, []);
});

test("the current prompt joins the collected context up to the turn limit", () => {
	const config = loadConfig(makeProject()).config;
	const branch = [
		userEntry("first"),
		assistantEntry("reply one"),
		userEntry("second"),
		userEntry("third"),
		userEntry("fourth"),
		userEntry("fifth"),
	];
	const emptyBranch = { getBranch: () => [] };
	const ctx = {
		cwd: "/tmp/EmptyAgent",
		model: undefined,
		sessionManager: { getBranch: () => branch },
	};

	const full = collectNamingContext(ctx, config, undefined, "sixth");
	assert.deepEqual(full.userMessages, [
		"first",
		"second",
		"third",
		"fourth",
		"fifth",
	]);
	assert.equal(full.userMessages?.length, config.input.userTurnLimit);

	const fresh = collectNamingContext(
		{ ...ctx, sessionManager: emptyBranch },
		config,
		undefined,
		"first",
	);
	assert.deepEqual(fresh.userMessages, ["first"]);
	assert.deepEqual(
		collectNamingContext({ ...ctx, sessionManager: emptyBranch }, config)
			.userMessages,
		[],
	);
});

const DEFERRED_REPLY =
	"I carefully inspected the router configuration, reproduced the failing request, traced the missing handler through the dispatch path, updated the page lookup logic, and verified that the repaired endpoint now renders correctly while all existing routes still resolve as expected after the change.";

function assistantMessage(
	text: string,
	stopReason = "stop",
	thinking?: string,
) {
	return {
		role: "assistant",
		content: [
			...(thinking ? [{ type: "thinking", thinking }] : []),
			{ type: "text", text },
		],
		stopReason,
	};
}

async function emitAssistantReply(
	pi: FakePi,
	ctx: unknown,
	text: string,
	thinking?: string,
): Promise<void> {
	await emit(
		pi,
		"message_update",
		{
			type: "message_update",
			message: assistantMessage(text, "pending", thinking),
			assistantMessageEvent: { type: "text_start" },
		},
		ctx,
	);
	await emit(
		pi,
		"message_end",
		{
			type: "message_end",
			message: assistantMessage(text, "stop", thinking),
		},
		ctx,
	);
}

test("the automatic rename waits for the assistant reply and defers its context retry", async () => {
	const cwd = makeProject({ fallback: { useProjectName: false, prefix: "Pi" } });
	const pi = makePi();
	const ctx = makeCtx(cwd, () => stateBranch(pi));
	titleRenamer(pi as never);

	assert.equal(pi.events.has("agent_end"), false);
	assert.equal(pi.events.has("message_update"), true);
	assert.equal(pi.events.has("message_end"), true);

	await emit(
		pi,
		"before_agent_start",
		{
			type: "before_agent_start",
			prompt: "Please fix the broken page not found error",
		},
		ctx,
	);
	assert.deepEqual(appliedTitles(pi), []);

	await emitAssistantReply(pi, ctx, DEFERRED_REPLY);
	await waitFor(() => appliedTitles(pi).length > 0);
	assert.equal(ctx.titles[0], "PleaseFixTheBrokenPageNotFound");

	assert.deepEqual(appliedTitles(pi), ["PleaseFixTheBrokenPageNotFound"]);
	assert.equal(pi.entries.length, 1);
	assert.equal(pi.entries.at(-1)?.data.autoRenamed, true);
});

test("a second prompt does not generate another automatic title", async () => {
	const cwd = makeProject({ fallback: { useProjectName: false, prefix: "Pi" } });
	const pi = makePi();
	const ctx = makeCtx(cwd, () => stateBranch(pi));
	titleRenamer(pi as never);

	await emit(
		pi,
		"before_agent_start",
		{ type: "before_agent_start", prompt: "fix the broken page" },
		ctx,
	);
	await emitAssistantReply(pi, ctx, DEFERRED_REPLY);
	await waitFor(() => appliedTitles(pi).length > 0);
	const entriesAfterFirstPrompt = pi.entries.length;

	await emit(
		pi,
		"before_agent_start",
		{ type: "before_agent_start", prompt: "now add a test for it" },
		ctx,
	);
	await emitAssistantReply(pi, ctx, DEFERRED_REPLY);

	assert.equal(pi.entries.length, entriesAfterFirstPrompt);
	assert.deepEqual(appliedTitles(pi), ["FixTheBrokenPage"]);
});

test("a title-less claim from an older release can retry, and uses Pi's registry", async () => {
	const pi = makePi();
	const ctx = {
		...makeCtx(makeProject(), () => stateBranch(pi)),
		model: { provider: "test", id: "naming" },
		modelRegistry: {
			streamSimple(model: { id: string }, context: { messages: unknown[] }) {
				assert.equal(model.id, "naming");
				assert.equal(context.messages.length, 1);
				return { result: async () => assistantMessage("BUG: RepairSettingsPage") };
			},
		},
	};
	pi.appendEntry("title-renamer-state", {
		autoRenamed: true, manual: false, model: "inherit", triggeredAt: new Date().toISOString(),
	});
	titleRenamer(pi as never);
	await emit(pi, "before_agent_start", { prompt: "Fix the broken settings page" }, ctx);
	await emitAssistantReply(pi, ctx, DEFERRED_REPLY);
	await waitFor(() => appliedTitles(pi).length === 1);
	assert.deepEqual(appliedTitles(pi), ["BUG: RepairSettingsPage"]);
});

test("manual rename aborts an automatic request before it can write a title", async () => {
	const pi = makePi();
	let requestSignal: AbortSignal | undefined;
	const response = Promise.withResolvers<ReturnType<typeof assistantMessage>>();
	const ctx = {
		...makeCtx(makeProject(), () => stateBranch(pi)),
		model: { provider: "test", id: "naming" },
		modelRegistry: {
			streamSimple(_model: unknown, _context: unknown, options: { signal: AbortSignal }) {
				requestSignal = options.signal;
				return { result: () => response.promise };
			},
		},
	};
	titleRenamer(pi as never);
	await emit(pi, "before_agent_start", { prompt: "Fix the broken settings page" }, ctx);
	await emitAssistantReply(pi, ctx, DEFERRED_REPLY);
	assert.equal(requestSignal?.aborted, false);
	await pi.commands.get("rename-title")!("Manual Title", ctx);
	assert.equal(requestSignal?.aborted, true);
	response.resolve(assistantMessage("BUG: LateAutomaticTitle"));
	await waitFor(() => appliedTitles(pi).length > 0);
	await new Promise(resolve => setImmediate(resolve));
	assert.deepEqual(appliedTitles(pi), ["Manual Title"]);
});

test("reapply timers from an old title cannot overwrite a newer title", async () => {
	const pi = makePi();
	const ctx = makeCtx(makeProject());
	titleRenamer(pi as never);
	const rename = pi.commands.get("rename-title")!;
	await rename("First Title", ctx);
	await rename("Current Title", ctx);
	await waitFor(() => appliedTitles(pi).includes("Current Title"));
	ctx.titles.length = 0;
	await new Promise(resolve => setTimeout(resolve, 70));
	assert.ok(ctx.titles.length > 0);
	assert.ok(ctx.titles.every(title => title === "Current Title"));
});

test("a long Chinese reply counts toward deferred naming", () => {
	const reply = "我检查了这个项目的配置文件，发现导航栏隐藏了设置页面的入口。我已经修正了相关配置，并用自动测试确认修复成功。";
	assert.ok((assistantReplySnapshot(assistantMessage(reply))?.words ?? 0) > 10);
});

test("the prompt carries every collected user message and no assistant text", () => {
	const config = loadConfig(makeProject()).config;
	const prompt = buildPrompt(
		{
			projectName: "EmptyAgent",
			cwd: "/tmp/EmptyAgent",
			userMessages: ["first prompt", "second prompt"],
		},
		config,
	);

	assert.match(prompt, /User messages, oldest first:/);
	assert.match(prompt, /\[1\] first prompt/);
	assert.match(prompt, /\[2\] second prompt/);
	assert.ok(!/assistant/i.test(prompt));
});

test("the prompt asks for CODE in front of the title and no icon", () => {
	const config = loadConfig(makeProject()).config;
	const prompt = buildPrompt(
		{ projectName: "EmptyAgent", userMessages: ["fix parser"] },
		config,
	);
	assert.match(prompt, /<CODE>: <Title>/);
	assert.match(prompt, /Example: BUG: DebugPageNotFound/);
	assert.ok(!prompt.includes("🐛"));
	assert.match(prompt, /Do not prefix the line with an emoji/);
});

test("the prompt omits the user section when no prompt was collected", () => {
	const config = loadConfig(makeProject()).config;
	const prompt = buildPrompt({ projectName: "EmptyAgent", userMessages: [] }, config);
	assert.ok(!prompt.includes("User messages"));
	assert.match(prompt, /Project: EmptyAgent/);
});

test("model-based /rename-title falls back to the prefix when no model is available", async () => {
	const cwd = makeProject({ fallback: { useProjectName: false, prefix: "Pi" } });
	const pi = makePi();
	const ctx = makeCtx(cwd);
	titleRenamer(pi as never);
	const handler = pi.commands.get("rename-title");
	assert.ok(handler);

	await handler("", ctx);
	await waitFor(() => appliedTitles(pi).includes("Pi"));

	assert.ok(ctx.titles.length > 0);
	assert.ok(ctx.titles.every((title) => title === "Pi"));
	assert.equal(pi.entries.at(-1)?.data.title, "Pi");
});

test("manual /rename-title <text> is applied verbatim", async () => {
	const cwd = makeProject({ fallback: { useProjectName: false, prefix: "Pi" } });
	const pi = makePi();
	const ctx = makeCtx(cwd);
	titleRenamer(pi as never);
	const handler = pi.commands.get("rename-title");
	assert.ok(handler);

	await handler("修复登录页", ctx);
	await waitFor(() => ctx.titles.at(-1) === "修复登录页");

	await handler("debug page not found", ctx);
	await waitFor(() => ctx.titles.at(-1) === "debug page not found");
});

test("/rename-title returns at once and generates alongside a running conversation", async () => {
	const cwd = makeProject({ fallback: { useProjectName: false, prefix: "Pi" } });
	const pi = makePi();
	const response = Promise.withResolvers<ReturnType<typeof assistantMessage>>();
	const ctx = {
		...makeCtx(cwd),
		model: { provider: "test", id: "naming" },
		// Pi hands command handlers a waitForIdle that resolves when the agent run
		// settles. A mid-run rename must not depend on it.
		waitForIdle: () => new Promise<void>(() => {}),
		modelRegistry: {
			streamSimple() {
				return { result: () => response.promise };
			},
		},
	};
	titleRenamer(pi as never);
	const handler = pi.commands.get("rename-title");
	assert.ok(handler);

	let returned = false;
	const call = handler("", ctx).then(() => {
		returned = true;
	});
	await call;
	assert.equal(returned, true);
	assert.deepEqual(appliedTitles(pi), []);

	response.resolve(assistantMessage("BUG: ConcurrentRename"));
	await waitFor(() => appliedTitles(pi).includes("BUG: ConcurrentRename"));
	assert.equal(ctx.titles.at(-1), "BUG: ConcurrentRename");
});

test("a low-signal prompt waits for a substantial assistant reply before generating", async () => {
	const cwd = makeProject({ fallback: { useProjectName: false, prefix: "Pi" } });
	const pi = makePi();
	const ctx = makeCtx(cwd, () => stateBranch(pi));
	titleRenamer(pi as never);

	await emit(
		pi,
		"before_agent_start",
		{ type: "before_agent_start", prompt: "hello" },
		ctx,
	);
	await emitAssistantReply(pi, ctx, "Hello there.");
	assert.deepEqual(appliedTitles(pi), []);

	await emitAssistantReply(pi, ctx, DEFERRED_REPLY);
	await waitFor(() => appliedTitles(pi).length > 0);
	assert.deepEqual(appliedTitles(pi), ["Hello"]);
	assert.equal(ctx.titles[0], "Hello");
});

test("an empty text_start waits for the first non-empty text delta", async () => {
	const cwd = makeProject({ fallback: { useProjectName: false, prefix: "Pi" } });
	const pi = makePi();
	const ctx = makeCtx(cwd, () => stateBranch(pi));
	titleRenamer(pi as never);

	await emit(
		pi,
		"before_agent_start",
		{
			type: "before_agent_start",
			prompt: "Please fix the broken page",
		},
		ctx,
	);
	await emit(
		pi,
		"message_update",
		{
			type: "message_update",
			message: assistantMessage("", "pending"),
			assistantMessageEvent: { type: "text_start" },
		},
		ctx,
	);
	assert.equal(pi.entries.length, 0);

	await emit(
		pi,
		"message_update",
		{
			type: "message_update",
			message: assistantMessage("I will patch the page lookup.", "pending"),
			assistantMessageEvent: { type: "text_delta" },
		},
		ctx,
	);
	assert.equal(pi.entries.length, 0);

	await emit(
		pi,
		"message_end",
		{
			type: "message_end",
			message: assistantMessage(DEFERRED_REPLY),
		},
		ctx,
	);
	await waitFor(() => appliedTitles(pi).length > 0);
	assert.deepEqual(appliedTitles(pi), ["PleaseFixTheBrokenPage"]);
});

test("conversation context includes assistant text and thinking and skips failed replies", () => {
	const config = loadConfig(makeProject()).config;
	const branch = [
		userEntry("Please fix the broken parser"),
		{
			type: "message",
			message: {
				role: "assistant",
				stopReason: "stop",
				content: [
					{ type: "thinking", thinking: "Inspect the parser entry point" },
					{ type: "text", text: "I will patch the parser" },
				],
			},
		},
		{
			type: "message",
			message: {
				role: "assistant",
				stopReason: "error",
				content: [{ type: "text", text: "failed attempt" }],
			},
		},
		userEntry("Add a regression test"),
	];
	const naming = collectNamingContext(
		{
			cwd: "/tmp/EmptyAgent",
			model: undefined,
			sessionManager: { getBranch: () => branch },
		},
		config,
		undefined,
		"Keep the public API unchanged",
		{ text: "The parser now handles empty input", thinking: "Check the edge case" },
	);

	assert.match(naming.conversationContext ?? "", /Inspect the parser entry point/);
	assert.match(naming.conversationContext ?? "", /I will patch the parser/);
	assert.match(naming.conversationContext ?? "", /Keep the public API unchanged/);
	assert.match(naming.conversationContext ?? "", /Check the edge case/);
	assert.match(
		naming.conversationContext ?? "",
		/The parser now handles empty input/,
	);
	assert.ok(!(naming.conversationContext ?? "").includes("failed attempt"));
});

test("conversation context keeps the opening anchor and stays bounded", () => {
	const config = loadConfig(makeProject()).config;
	const branch = [
		userEntry("opening request about the import pipeline"),
		assistantEntry("old reply one"),
		assistantEntry("old reply two"),
		assistantEntry("old reply three"),
		assistantEntry("old reply four"),
		userEntry("middle request"),
		assistantEntry("middle reply"),
		userEntry("latest request"),
		assistantEntry("latest reply"),
	];
	const naming = collectNamingContext(
		{
			cwd: "/tmp/EmptyAgent",
			model: undefined,
			sessionManager: { getBranch: () => branch },
		},
		config,
	);
	const context = naming.conversationContext ?? "";
	assert.match(context, /opening request about the import pipeline/);
	assert.match(context, /latest request/);
	assert.ok(!context.includes("old reply one"));

	const longBranch = [
		userEntry("start ".repeat(1000)),
		assistantEntry("middle ".repeat(1000)),
		userEntry("end ".repeat(1000)),
	];
	const longNaming = collectNamingContext(
		{
			cwd: "/tmp/EmptyAgent",
			model: undefined,
			sessionManager: { getBranch: () => longBranch },
		},
		config,
	);
	assert.ok((longNaming.conversationContext ?? "").length <= 2000);
});

test("low-signal and attachment-only inputs are recognized", () => {
	assert.equal(isLowSignalTitleInput("hi"), true);
	assert.equal(isLowSignalTitleInput("Thanks!"), true);
	assert.equal(isLowSignalTitleInput("123"), true);
	assert.equal(isLowSignalTitleInput("fix the parser"), false);
	assert.equal(
		isAttachmentOnlyTitleInput('fix this <IMG id="1" />', true),
		true,
	);
	assert.equal(
		isAttachmentOnlyTitleInput('fix this <IMG id="1" />', false),
		false,
	);
	assert.equal(
		isAttachmentOnlyTitleInput("implement authentication", true),
		false,
	);
	const snapshot = assistantReplySnapshot({
		role: "assistant",
		stopReason: "error",
		content: [{ type: "text", text: "not counted" }],
	});
	assert.equal(snapshot?.usable, false);
	assert.equal(snapshot?.words, 0);
});

test("the prompt uses OMP conversation context when present", () => {
	const config = loadConfig(makeProject()).config;
	const prompt = buildPrompt(
		{
			projectName: "EmptyAgent",
			conversationContext:
				"<chat>\n<user>\nfix parser\n</user>\n<assistant>\n<think>\ninspect parser\n</think>\nI will patch it\n</assistant>\n</chat>",
		},
		config,
	);
	assert.match(prompt, /Conversation context, oldest first:/);
	assert.match(prompt, /inspect parser/);
	assert.match(prompt, /I will patch it/);
	assert.ok(!prompt.includes("User messages"));
});
async function emit(
	pi: FakePi,
	event: string,
	payload: unknown,
	ctx: unknown,
): Promise<void> {
	for (const handler of pi.events.get(event) ?? []) {
		await handler(payload, ctx);
	}
}

const HERDR_BIN = process.env.HERDR_BIN_PATH ?? "herdr";

function tabRenameCalls(pi: FakePi, label: string): ExecCall[] {
	return pi.execCalls.filter(
		(call) =>
			call.args[0] === "tab" && call.args[1] === "rename" && call.args[3] === label,
	);
}

test("/new clears the herdr tab label instead of leaving the old title", async () => {
	process.env.HERDR_ENV = "1";
	process.env.HERDR_TAB_ID = "w1:t9";
	const pi = makePi();
	const ctx = makeCtx(makeProject());
	try {
		titleRenamer(pi as never);
		await pi.commands.get("rename-title")!("Owned Label", ctx);
		await waitFor(() => appliedTitles(pi).includes("Owned Label"));
		await emit(pi, "session_shutdown", { reason: "new" }, ctx);
		assert.deepEqual(tabRenameCalls(pi, ""), [
			{ command: HERDR_BIN, args: ["tab", "rename", "w1:t9", ""] },
		]);
	} finally {
		delete process.env.HERDR_ENV;
		delete process.env.HERDR_TAB_ID;
	}
});

test("a session that never renamed the Herdr tab leaves its label alone", async () => {
	process.env.HERDR_ENV = "1";
	process.env.HERDR_TAB_ID = "w1:t9";
	const pi = makePi();
	const ctx = makeCtx(makeProject());
	try {
		titleRenamer(pi as never);
		await emit(pi, "session_shutdown", {}, ctx);
		assert.deepEqual(tabRenameCalls(pi, ""), []);
	} finally {
		delete process.env.HERDR_ENV;
		delete process.env.HERDR_TAB_ID;
	}
});

test("a resumed session keeps the tab label and restores its title", async () => {
	process.env.HERDR_ENV = "1";
	process.env.HERDR_TAB_ID = "w1:t9";
	const cwd = makeProject({ fallback: { useProjectName: false, prefix: "Pi" } });
	const pi = makePi();
	const ctx = makeCtx(cwd, () => stateBranch(pi));
	try {
		titleRenamer(pi as never);
		const handler = pi.commands.get("rename-title");
		assert.ok(handler);
		await handler("ResumedTitle", ctx);
		await waitFor(() => appliedTitles(pi).includes("ResumedTitle"));
		pi.execCalls.length = 0;
		ctx.titles.length = 0;

		await emit(pi, "session_start", { type: "session_start", reason: "resume" }, ctx);
		await new Promise((resolve) => setTimeout(resolve, 50));

		assert.deepEqual(tabRenameCalls(pi, ""), []);
		// The reapply is scheduled on a short timer and repeated at 0/50/250/1000/
		// 3000ms, so the wait above catches the first of them.
		assert.ok(ctx.titles.length > 0);
		assert.equal(ctx.titles[0], "ResumedTitle");
	} finally {
		delete process.env.HERDR_ENV;
		delete process.env.HERDR_TAB_ID;
	}
});

test("outside a herdr pane no tab is touched", async () => {
	const pi = makePi();
	const ctx = makeCtx(makeProject());
	titleRenamer(pi as never);
	await emit(pi, "input", { type: "input", text: "/new" }, ctx);
	await emit(pi, "session_shutdown", {}, ctx);
	assert.deepEqual(tabRenameCalls(pi, ""), []);
});
