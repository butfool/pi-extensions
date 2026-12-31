import type {
	ExtensionAPI,
	ExtensionContext,
	SessionStartEvent,
} from "@earendil-works/pi-coding-agent";
import { loadConfig, type TitleRenamerConfig } from "./config.ts";
import {
	assistantReplySnapshot,
	collectNamingContext,
	DEFERRED_TITLE_MIN_WORDS,
	isAttachmentOnlyTitleInput,
	isLowSignalTitleInput,
	type AssistantReplySnapshot,
	type NamingContext,
	type NamingContextOptions,
} from "./context.ts";
import { buildFallbackTitle, generateTitle } from "./generator.ts";
import { sanitizeLiteralTitle, sanitizeTitle } from "./sanitize.ts";
import {
	appendTitleRenamerState,
	blocksAutoRename,
	getLatestTitleToReapply,
	makeTitleRenamerState,
} from "./state.ts";

interface RenameResult {
	title?: string | undefined;
	warnings: string[];
	resolvedModel?: string | undefined;
	applied: boolean;
}

type RenameCommandSource = "command" | "input";

interface RenameCommandDedupe {
	active: Set<string>;
	recent?: {
		raw: string;
		source: RenameCommandSource;
		completedAt: number;
	};
}

const RENAME_COMMAND_NAME = "rename-title";
const RENAME_COMMAND_TEXT = `/${RENAME_COMMAND_NAME}`;
const COMMAND_DEDUPLICATION_MS = 500;
const TITLE_REAPPLY_DEBOUNCE_MS = 25;
const TITLE_REAPPLY_DELAYS_MS = [0, 50, 250, 1000, 3000] as const;
const RESET_AWARE_NAMING_CONTEXT: NamingContextOptions = {
	afterLatestReset: true,
};

/**
 * herdr's plugin runs asynchronously on its own events, so a label written just
 * before `session_shutdown` can still be waiting on the lock when the process
 * exits. Waiting here keeps the clear from being dropped, and the pass behind it
 * needs the tab to be unlabeled before it starts. A herdr that never answers
 * costs one timeout, once per session end.
 */
const HERDR_CLEAR_SETTLE_MS = 1500;

function notifyWarnings(
	ctx: ExtensionContext,
	warnings: readonly string[],
): void {
	if (!ctx.hasUI) {
		return;
	}
	for (const warning of warnings) {
		ctx.ui.notify(warning, "warning");
	}
}

function notifyInfo(ctx: ExtensionContext, message: string): void {
	if (ctx.hasUI) {
		ctx.ui.notify(message, "info");
	}
}

function parseRawRenameCommand(text: string): { args: string } | undefined {
	const match = text.trim().match(/^\/rename-title(?:\s+([\s\S]*))?$/);
	if (!match) {
		return undefined;
	}
	return { args: match[1] ?? "" };
}

function formatRawRenameCommand(args: string): string {
	const trimmed = args.trim();
	return trimmed ? `${RENAME_COMMAND_TEXT} ${trimmed}` : RENAME_COMMAND_TEXT;
}

function isDuplicateRenameCommand(
	dedupe: RenameCommandDedupe,
	raw: string,
	source: RenameCommandSource,
): boolean {
	if (dedupe.active.has(raw)) {
		return true;
	}
	return !!(
		dedupe.recent &&
		dedupe.recent.raw === raw &&
		dedupe.recent.source !== source &&
		Date.now() - dedupe.recent.completedAt <= COMMAND_DEDUPLICATION_MS
	);
}

const HERDR_TAB_RENAME_TIMEOUT_MS = 5_000;

/**
 * Herdr derives a tab's name from the pane's OSC terminal title, but it only
 * re-reads that title on the events its `herdr-automatic-rename` plugin
 * subscribes to, and writing a title is not one of them (`pane.updated` is the
 * event herdr raises for a title change; the plugin does not hook it). A rename
 * made while the agent was idle therefore left the tab untouched until the next
 * agent status change, and a tab ever renamed by hand stays opted out of
 * herdr's naming for good. Renaming the tab here makes it follow this title at
 * once, whatever herdr's own bookkeeping thinks. Outside a herdr pane this is a
 * no-op.
 */
async function renameHerdrTab(
	pi: ExtensionAPI,
	title: string,
): Promise<string | undefined> {
	if (process.env.HERDR_ENV !== "1") {
		return undefined;
	}
	const tabId = process.env.HERDR_TAB_ID;
	if (!tabId) {
		return undefined;
	}

	try {
		const result = await pi.exec(
			process.env.HERDR_BIN_PATH ?? "herdr",
			["tab", "rename", tabId, title],
			{ timeout: HERDR_TAB_RENAME_TIMEOUT_MS },
		);
		if (result.killed) {
			return "Herdr tab rename timed out; the terminal title was still applied.";
		}
		if (result.code !== 0) {
			const detail = result.stderr.trim() || `exit code ${result.code}`;
			return `Herdr tab rename failed: ${detail}`;
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return `Herdr tab rename failed: ${message}`;
	}
	return undefined;
}

/**
 * Clear the tab's label instead of writing one. An empty label is the only form
 * `herdr-automatic-rename` reads back as "nobody named this tab", and it lifts
 * that tab's `enabled: false` opt-out on the next pass (see `ar_name_eligible`)
 * before naming the tab from its own rules again. That is what makes a name this
 * extension wrote recoverable at all: the plugin compares a label against its
 * own computed name, and a mismatch is a hand rename that opts the tab out for
 * good. Used when a session ends or starts, so the tab stops carrying the title
 * of work that is no longer running in it.
 */
async function clearHerdrTabLabel(pi: ExtensionAPI): Promise<void> {
	if (process.env.HERDR_ENV !== "1") {
		return;
	}
	const tabId = process.env.HERDR_TAB_ID;
	if (!tabId) {
		return;
	}

	try {
		const result = await pi.exec(
			process.env.HERDR_BIN_PATH ?? "herdr",
			["tab", "rename", tabId, ""],
			{ timeout: HERDR_TAB_RENAME_TIMEOUT_MS },
		);
		if (result.killed || result.code !== 0) {
			const detail = result.killed
				? "timed out"
				: result.stderr.trim() || `exit code ${result.code}`;
			process.stderr.write(`title-renamer: herdr tab label clear failed: ${detail}\n`);
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		process.stderr.write(`title-renamer: herdr tab label clear failed: ${message}\n`);
	}
	// The plugin's reconcile runs on `tab.renamed`, on a lock, and takes a full
	// snapshot pass. A `/name` answer is read almost immediately after the
	// submitted text, so a label still standing here lands in the answer's
	// prompt context.
	await new Promise((resolve) => setTimeout(resolve, HERDR_CLEAR_SETTLE_MS));
}

function createTitleApplication(pi: ExtensionAPI) {
	const timers = new Set<ReturnType<typeof setTimeout>>();
	let ownsHerdrLabel = false;
	let herdrOperation = Promise.resolve();

	function cancelReapply(): void {
		for (const timer of timers) clearTimeout(timer);
		timers.clear();
	}

	function restore(ctx: ExtensionContext, title: string): void {
		cancelReapply();
		for (const delay of TITLE_REAPPLY_DELAYS_MS) {
			const timer = setTimeout(() => {
				timers.delete(timer);
				ignoreStaleContext(() => ctx.ui.setTitle(title));
			}, delay);
			timers.add(timer);
			timer.unref();
		}
	}

	async function apply(
		ctx: ExtensionContext,
		config: TitleRenamerConfig,
		title: string,
		manual: boolean,
		warnings: string[],
		signal: AbortSignal,
	): Promise<boolean> {
		signal.throwIfAborted();
		let applied = false;
		if (config.apply.terminalTitle && ctx.hasUI) {
			ctx.ui.setTitle(title);
			restore(ctx, title);
			applied = true;

			if (process.env.HERDR_ENV === "1" && process.env.HERDR_TAB_ID) {
				herdrOperation = herdrOperation.then(async () => {
					if (signal.aborted) return;
					const warning = await renameHerdrTab(pi, title);
					if (warning) warnings.push(warning);
					else ownsHerdrLabel = true;
				});
				await herdrOperation;
				signal.throwIfAborted();
			}
		}

		if (config.apply.sessionName) {
			const currentSessionName = pi.getSessionName();
			if (manual || config.apply.overwriteSessionName || !currentSessionName) {
				pi.setSessionName(title);
				applied = true;
			} else {
				warnings.push(
					"Session name already exists; set apply.overwriteSessionName to true to overwrite during auto rename.",
				);
			}
		}
		return applied;
	}

	async function clearOwnedLabel(): Promise<void> {
		await herdrOperation;
		if (!ownsHerdrLabel) return;
		ownsHerdrLabel = false;
		await clearHerdrTabLabel(pi);
	}

	return { apply, cancelReapply, clearOwnedLabel, restore };
}

type ApplyTitle = ReturnType<typeof createTitleApplication>["apply"];

type SanitizeMode = "pascal" | "literal";

function sanitizeCandidate(
	candidate: string | undefined,
	config: TitleRenamerConfig,
	warnings: string[],
	mode: SanitizeMode = "pascal",
): string | undefined {
	if (!candidate) {
		return undefined;
	}
	const sanitize = mode === "literal" ? sanitizeLiteralTitle : sanitizeTitle;
	const sanitized = sanitize(candidate, {
		maxChars: config.style.maxChars,
	});
	if (sanitized.ok) {
		return sanitized.title;
	}
	warnings.push(sanitized.reason ?? "Title could not be sanitized.");
	return undefined;
}

function fallbackTitle(
	config: TitleRenamerConfig,
	ctx: ExtensionContext,
	warnings: string[],
	namingContext = collectNamingContext(ctx, config),
): string | undefined {
	const fallback = sanitizeCandidate(
		buildFallbackTitle(config, ctx.cwd, namingContext),
		config,
		warnings,
	);
	if (!fallback) {
		warnings.push(
			"No fallback title could be produced; leaving terminal title unchanged.",
		);
	}
	return fallback;
}

const TITLE_GENERATION_ATTEMPTS = 2;
const NON_RETRYABLE_GENERATION_ERROR =
	/timed out|aborted|No API key|model not found|Invalid title-renamer model|No current Pi model/i;

async function generateTitleWithRetry(
	ctx: ExtensionContext,
	config: TitleRenamerConfig,
	namingContext: NamingContext,
	signal: AbortSignal,
): Promise<{ text?: string; resolvedModel?: string; error?: string }> {
	let lastError: string | undefined;
	for (let attempt = 1; attempt <= TITLE_GENERATION_ATTEMPTS; attempt++) {
		signal.throwIfAborted();
		try {
			return await generateTitle(ctx, config, namingContext, signal);
		} catch (error) {
			signal.throwIfAborted();
			lastError = error instanceof Error ? error.message : String(error);
			if (NON_RETRYABLE_GENERATION_ERROR.test(lastError)) break;
		}
	}
	return lastError === undefined ? {} : { error: lastError };
}

async function renameFromModel(
	applyTitle: ApplyTitle,
	ctx: ExtensionContext,
	config: TitleRenamerConfig,
	signal: AbortSignal,
): Promise<RenameResult> {
	const warnings: string[] = [];
	const namingContext = collectNamingContext(ctx, config);
	const generated = await generateTitleWithRetry(ctx, config, namingContext, signal);
	let title = sanitizeCandidate(generated.text, config, warnings);
	if (!title) {
		warnings.push(
			generated.error
				? `Title generation failed: ${generated.error}`
				: "Generated title was unusable; using fallback title.",
		);
		title = fallbackTitle(config, ctx, warnings, namingContext);
	}

	const applied = title ? await applyTitle(ctx, config, title, true, warnings, signal) : false;
	return { title, warnings, resolvedModel: generated.resolvedModel, applied };
}

async function renameFromText(
	applyTitle: ApplyTitle,
	ctx: ExtensionContext,
	config: TitleRenamerConfig,
	text: string,
	signal: AbortSignal,
): Promise<RenameResult> {
	const warnings: string[] = [];
	const title = sanitizeCandidate(text, config, warnings, "literal");
	if (!title) return { warnings, applied: false };
	const applied = await applyTitle(ctx, config, title, true, warnings, signal);
	return { title, warnings, applied };
}

function recordResult(
	pi: ExtensionAPI,
	config: TitleRenamerConfig,
	result: RenameResult,
	manual: boolean,
	autoRenamed: boolean,
): void {
	appendTitleRenamerState(
		pi,
		makeTitleRenamerState({
			autoRenamed: result.applied && autoRenamed,
			title: result.applied ? result.title : undefined,
			model: config.model,
			resolvedModel: result.resolvedModel,
			manual,
			warnings: result.warnings,
		}),
	);
}

interface AutoRenameGate {
	config: TitleRenamerConfig;
	warnings: string[];
}

interface AutoTitleState {
	config: TitleRenamerConfig;
	warnings: string[];
	prompt: string;
	controller: AbortController;
	lowSignal: boolean;
	attachmentOnly: boolean;
	inFlight: boolean;
	initialAttempted: boolean;
	contextAttempted: boolean;
	deferred: boolean;
	replyWords: number;
	lastAssistant?: AssistantReplySnapshot | undefined;
	lastFailure?:
		| { error?: string | undefined; warnings: string[] }
		| undefined;
}

interface AutoModelAttempt {
	title?: string | undefined;
	warnings: string[];
	resolvedModel?: string | undefined;
	error?: string | undefined;
}

function autoRenameGate(ctx: ExtensionContext): AutoRenameGate | undefined {
	const { config, warnings } = loadConfig(ctx.cwd, { projectTrusted: ctx.isProjectTrusted() });
	const terminal = config.apply.terminalTitle && ctx.hasUI;
	const session = config.apply.sessionName &&
		(config.apply.overwriteSessionName || !ctx.sessionManager.getSessionName());
	if (!config.enabled || !config.auto || (!terminal && !session)) return;
	if (blocksAutoRename(ctx.sessionManager.getEntries())) return;
	return { config, warnings };
}

function ignoreStaleContext(action: () => void): void {
	try {
		action();
	} catch {
		// The session was reloaded or replaced while the rename was in flight.
	}
}

function autoFailureWarnings(failure: {
	error?: string | undefined;
	warnings: string[];
}): string[] {
	const warnings = [...failure.warnings];
	warnings.push(
		failure.error
			? `Title generation failed: ${failure.error}`
			: "Generated title was unusable; using fallback title.",
	);
	return warnings;
}

async function tryAutoModel(
	ctx: ExtensionContext,
	state: AutoTitleState,
	namingContext: NamingContext,
): Promise<AutoModelAttempt> {
	const warnings: string[] = [];
	const generated = await generateTitleWithRetry(ctx, state.config, namingContext, state.controller.signal);
	const title = generated.text
		? sanitizeCandidate(generated.text, state.config, warnings)
		: undefined;
	return {
		title,
		warnings,
		resolvedModel: generated.resolvedModel,
		error: generated.error,
	};
}

async function commitAutoTitle(
	pi: ExtensionAPI,
	applyTitle: ApplyTitle,
	ctx: ExtensionContext,
	state: AutoTitleState,
	result: AutoModelAttempt,
): Promise<void> {
	const signal = state.controller.signal;
	signal.throwIfAborted();
	const warnings = [...state.warnings, ...result.warnings];
	const applied = result.title
		? await applyTitle(ctx, state.config, result.title, false, warnings, signal)
		: false;
	signal.throwIfAborted();
	notifyWarnings(ctx, warnings);
	recordResult(pi, state.config, { ...result, warnings, applied }, false, true);
}

async function handleCommand(
	pi: ExtensionAPI,
	args: string,
	ctx: ExtensionContext,
	applyTitle: ApplyTitle,
	signal: AbortSignal,
): Promise<void> {
	signal.throwIfAborted();
	const loaded = loadConfig(ctx.cwd, { projectTrusted: ctx.isProjectTrusted() });
	const config = loaded.config;
	const trimmed = args.trim();

	if (trimmed === "--show-config") {
		notifyWarnings(ctx, loaded.warnings);
		notifyInfo(
			ctx,
			JSON.stringify(
				{ config, paths: loaded.paths, warnings: loaded.warnings },
				null,
				2,
			),
		);
		return;
	}

	if (trimmed === "--reset") {
		appendTitleRenamerState(
			pi,
			makeTitleRenamerState({
				autoRenamed: false,
				model: config.model,
				manual: true,
				reset: true,
				warnings: ["Automatic title rename state reset."],
			}),
		);
		notifyInfo(
			ctx,
			"Title renamer auto state reset. The next eligible turn can rename again.",
		);
		return;
	}

	const result = trimmed
		? await renameFromText(applyTitle, ctx, config, trimmed, signal)
		: await renameFromModel(applyTitle, ctx, config, signal);
	signal.throwIfAborted();
	const warnings = [...loaded.warnings, ...result.warnings];
	notifyWarnings(ctx, warnings);
	recordResult(pi, config, { ...result, warnings }, true, false);
	if (result.title && result.applied) {
		notifyInfo(ctx, `Title renamed: ${result.title}`);
	} else if (!result.title) {
		notifyWarnings(ctx, ["No title was applied."]);
	}
}

export default function titleRenamer(pi: ExtensionAPI): void {
	const title = createTitleApplication(pi);
	const commandDedupe: RenameCommandDedupe = { active: new Set() };
	let pendingReapply: ReturnType<typeof setTimeout> | undefined;
	let manual: AbortController | undefined;
	let autoState: AutoTitleState | undefined;

	function cancelAuto(): void {
		autoState?.controller.abort();
		autoState = undefined;
	}

	function cancelReapply(): void {
		clearTimeout(pendingReapply);
		pendingReapply = undefined;
		title.cancelReapply();
	}

	function startAttempt(ctx: ExtensionContext, state: AutoTitleState, contextual: boolean): void {
		state.inFlight = true;
		if (contextual) state.contextAttempted = true;
		else state.initialAttempted = true;

		void (async () => {
			const namingContext = collectNamingContext(
				ctx, state.config, RESET_AWARE_NAMING_CONTEXT, state.prompt, state.lastAssistant,
			);
			const result = await tryAutoModel(ctx, state, namingContext);
			if (state.controller.signal.aborted) return;
			if (result.title || contextual) {
				const warnings = result.title ? result.warnings : [
					...(state.lastFailure ? autoFailureWarnings(state.lastFailure) : []),
					...autoFailureWarnings(result),
				];
				const resolvedTitle = result.title ?? fallbackTitle(state.config, ctx, warnings, namingContext);
				await commitAutoTitle(pi, title.apply, ctx, state, { ...result, title: resolvedTitle, warnings });
				if (autoState === state) autoState = undefined;
				return;
			}

			state.lastFailure = result;
			state.deferred = true;
			state.inFlight = false;
			if (state.replyWords >= DEFERRED_TITLE_MIN_WORDS) startAttempt(ctx, state, true);
		})().catch((error: unknown) => {
			if (autoState !== state) return;
			autoState = undefined;
			const message = error instanceof Error ? error.message : String(error);
			ignoreStaleContext(() => notifyWarnings(ctx, [`Title renamer: ${message}`]));
		});
	}

	/**
	 * Start the rename in the background so the command returns immediately and
	 * runs alongside any in-flight agent run. Results arrive through notifications.
	 */
	function runCommand(args: string, ctx: ExtensionContext, source: RenameCommandSource): void {
		const raw = formatRawRenameCommand(args);
		if (isDuplicateRenameCommand(commandDedupe, raw, source)) return;
		const controller = new AbortController();
		const modifiesTitle = args.trim() !== "--show-config";
		if (modifiesTitle) {
			cancelAuto();
			manual?.abort();
			manual = controller;
			clearTimeout(pendingReapply);
			pendingReapply = undefined;
		}

		commandDedupe.active.add(raw);
		void (async () => {
			try {
				await handleCommand(pi, args, ctx, title.apply, controller.signal);
			} catch (error) {
				if (!controller.signal.aborted) {
					const message = error instanceof Error ? error.message : String(error);
					ignoreStaleContext(() => notifyWarnings(ctx, [`Title renamer: ${message}`]));
				}
			} finally {
				if (manual === controller) manual = undefined;
				commandDedupe.active.delete(raw);
				commandDedupe.recent = { raw, source, completedAt: Date.now() };
			}
		})();
	}

	pi.on("session_start", (event: SessionStartEvent, ctx: ExtensionContext) => {
		cancelAuto();
		cancelReapply();
		if (event.reason === "new") return;
		pendingReapply = setTimeout(() => {
			pendingReapply = undefined;
			ignoreStaleContext(() => {
				if (!ctx.hasUI || !loadConfig(ctx.cwd, { projectTrusted: ctx.isProjectTrusted() }).config.apply.terminalTitle) return;
				const previousTitle = getLatestTitleToReapply(ctx.sessionManager.getEntries());
				if (previousTitle) title.restore(ctx, previousTitle);
			});
		}, TITLE_REAPPLY_DEBOUNCE_MS);
		pendingReapply.unref();
	});

	// OMP starts naming when the assistant begins replying, so the title model
	// sees the user's goal together with the assistant's reasoning and opening
	// reply instead of the prompt alone. Low-signal and attachment-only prompts
	// skip the first pass and wait for enough assistant words before retrying.
	pi.on("before_agent_start", (event, ctx) => {
		if (!("prompt" in event) || manual) return;
		const hasImages = Boolean(event.images?.length);
		const existing = autoState;
		if (existing) {
			if (existing.inFlight) {
				return;
			}
			existing.prompt = event.prompt;
			existing.lowSignal = isLowSignalTitleInput(event.prompt);
			existing.attachmentOnly = isAttachmentOnlyTitleInput(
				event.prompt,
				hasImages,
			);
			if (!existing.lowSignal && !existing.attachmentOnly) {
				existing.deferred = false;
				existing.initialAttempted = false;
				existing.contextAttempted = false;
				existing.replyWords = 0;
				existing.lastAssistant = undefined;
				existing.lastFailure = undefined;
			}
			return;
		}
		const gate = autoRenameGate(ctx);
		if (!gate) {
			return;
		}
		autoState = {
			config: gate.config,
			warnings: gate.warnings,
			prompt: event.prompt,
			controller: new AbortController(),
			lowSignal: isLowSignalTitleInput(event.prompt),
			attachmentOnly: isAttachmentOnlyTitleInput(event.prompt, hasImages),
			inFlight: false,
			initialAttempted: false,
			contextAttempted: false,
			deferred: false,
			replyWords: 0,
		};
	});

	pi.on("message_update", (event, ctx) => {
		const state = autoState;
		if (
			!state ||
			state.inFlight ||
			state.initialAttempted ||
			state.deferred
		) {
			return;
		}
		const kind = event.assistantMessageEvent?.type;
		if (
			kind !== "text_start" &&
			kind !== "text_delta" &&
			kind !== "toolcall_start"
		) {
			return;
		}
		const snapshot = assistantReplySnapshot(event.message);
		if (!snapshot?.usable || state.lowSignal || state.attachmentOnly) {
			return;
		}
		const hasContent = !!snapshot.text || !!snapshot.thinking;
		if (!hasContent && kind !== "toolcall_start") {
			return;
		}
		state.lastAssistant = snapshot;
		startAttempt(ctx, state, false);
	});

	pi.on("message_end", (event, ctx) => {
		const state = autoState;
		if (!state) {
			return;
		}
		const snapshot = assistantReplySnapshot(event.message);
		if (!snapshot?.usable) {
			return;
		}
		state.lastAssistant = snapshot;
		state.replyWords += snapshot.words;
		if (state.lowSignal || state.attachmentOnly) {
			if (
				!state.inFlight &&
				!state.contextAttempted &&
				state.replyWords >= DEFERRED_TITLE_MIN_WORDS
			) {
				startAttempt(ctx, state, true);
			}
			return;
		}
		if (!state.initialAttempted && !state.inFlight) {
			startAttempt(ctx, state, false);
			return;
		}
		if (
			state.deferred &&
			!state.inFlight &&
			!state.contextAttempted &&
			state.replyWords >= DEFERRED_TITLE_MIN_WORDS
		) {
			startAttempt(ctx, state, true);
		}
	});

	pi.on("session_tree", () => {
		cancelAuto();
		manual?.abort();
	});

	pi.on("session_shutdown", async () => {
		cancelAuto();
		manual?.abort();
		cancelReapply();
		await title.clearOwnedLabel();
	});

	pi.on("input", async (event, ctx) => {
		const parsed = parseRawRenameCommand(event.text);
		if (!parsed) return { action: "continue" };
		runCommand(parsed.args, ctx, "input");
		return { action: "handled" };
	});

	pi.registerCommand(RENAME_COMMAND_NAME, {
		description: "Generate, set, inspect, or reset the Pi terminal title",
		handler: async (args, ctx) => {
			runCommand(args, ctx, "command");
		},
	});
}
