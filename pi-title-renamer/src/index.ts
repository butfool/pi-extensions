import type {
	ExtensionAPI,
	ExtensionCommandContext,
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

type RenameCommandContext = ExtensionContext &
	Partial<Pick<ExtensionCommandContext, "waitForIdle">>;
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

/**
 * Pi reads `/new` on the raw submitted text, exactly as written, and its own
 * slash-command table spells the command with no alias. Matching that text is
 * what keeps this in step with the command pi actually dispatches.
 */
function isNewSessionCommand(text: string): boolean {
	return text.trim() === "/new";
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

function scheduleTitleReapply(ctx: ExtensionContext, title: string): void {
	for (const delayMs of TITLE_REAPPLY_DELAYS_MS) {
		const timer = setTimeout(() => {
			try {
				if (ctx.hasUI) {
					ctx.ui.setTitle(title);
				}
			} catch {
				// Delayed reapply can race with session reload/replacement; ignore stale ctx errors.
			}
		}, delayMs);
		(timer as { unref?: () => void }).unref?.();
	}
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

async function applyTitle(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	config: TitleRenamerConfig,
	title: string,
	manual: boolean,
	warnings: string[],
): Promise<boolean> {
	let applied = false;
	if (config.apply.terminalTitle && ctx.hasUI) {
		ctx.ui.setTitle(title);
		scheduleTitleReapply(ctx, title);
		const herdrWarning = await renameHerdrTab(pi, title);
		if (herdrWarning) {
			warnings.push(herdrWarning);
		}
		applied = true;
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
): Promise<{
	text?: string | undefined;
	resolvedModel?: string | undefined;
	error?: string | undefined;
}> {
	let resolvedModel: string | undefined;
	let lastError: string | undefined;

	for (let attempt = 1; attempt <= TITLE_GENERATION_ATTEMPTS; attempt++) {
		try {
			const generated = await generateTitle(ctx, config, namingContext);
			resolvedModel = generated.resolvedModel;
			if (generated.text.trim()) {
				return { text: generated.text, resolvedModel };
			}
			lastError = "Title-renamer model returned an empty response.";
		} catch (error) {
			lastError = error instanceof Error ? error.message : String(error);
		}

		if (lastError && NON_RETRYABLE_GENERATION_ERROR.test(lastError)) {
			break;
		}
	}

	return { resolvedModel, error: lastError };
}

async function renameFromModel(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	config: TitleRenamerConfig,
	manual: boolean,
	namingContextOptions?: NamingContextOptions,
	currentPrompt?: string,
): Promise<RenameResult> {
	const warnings: string[] = [];
	let resolvedModel: string | undefined;
	let title: string | undefined;
	const namingContext = collectNamingContext(
		ctx,
		config,
		namingContextOptions,
		currentPrompt,
	);

	const generated = await generateTitleWithRetry(ctx, config, namingContext);
	resolvedModel = generated.resolvedModel;
	if (generated.text) {
		title = sanitizeCandidate(generated.text, config, warnings);
	}

	if (!title) {
		warnings.push(
			generated.error
				? `Title generation failed: ${generated.error}`
				: "Generated title was unusable; using fallback title.",
		);
		title = fallbackTitle(config, ctx, warnings, namingContext);
	}

	const applied = title
		? await applyTitle(pi, ctx, config, title, manual, warnings)
		: false;
	return { title, warnings, resolvedModel, applied };
}

async function renameFromText(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	config: TitleRenamerConfig,
	text: string,
): Promise<RenameResult> {
	const warnings: string[] = [];
	// Manual titles are user-owned: keep the text as written instead of
	// forcing it into the generated UpperCamelCase shape.
	const title = sanitizeCandidate(text, config, warnings, "literal");
	if (!title) {
		return { warnings, applied: false };
	}
	const applied = await applyTitle(pi, ctx, config, title, true, warnings);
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
			autoRenamed,
			title: result.title,
			model: config.model,
			resolvedModel: result.resolvedModel,
			manual,
			warnings: result.warnings,
		}),
	);
}

type SessionBranch = Parameters<typeof blocksAutoRename>[0];

interface AutoRenameGate {
	config: TitleRenamerConfig;
	warnings: string[];
}

interface AutoTitleState {
	config: TitleRenamerConfig;
	warnings: string[];
	prompt: string;
	hasImages: boolean;
	lowSignal: boolean;
	attachmentOnly: boolean;
	claimed: boolean;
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
	const loaded = loadConfig(ctx.cwd);
	const config = loaded.config;
	if (!config.enabled || !config.auto) {
		return undefined;
	}
	if (blocksAutoRename(ctx.sessionManager.getBranch() as SessionBranch)) {
		return undefined;
	}
	return { config, warnings: loaded.warnings };
}

/**
 * Recording the claim before generation starts is what keeps one automatic
 * rename per session while generation runs concurrently with the turn. A second
 * prompt arriving mid-generation already sees the recorded state, a `/reload` in
 * that window cannot lose it, and the entry stays in the session that owns it.
 * The entry carries no title, so `getLatestTitleToReapply` skips it and only the
 * completed result is restored at `session_start`.
 */
function claimAutoRename(pi: ExtensionAPI, config: TitleRenamerConfig): void {
	appendTitleRenamerState(
		pi,
		makeTitleRenamerState({
			autoRenamed: true,
			model: config.model,
			manual: false,
			warnings: [],
		}),
	);
}

/**
 * A rename runs detached from the agent run that started it, so it can outlive a
 * session replacement. Every write it makes goes through here: a stale
 * extension ctx throws on any property access.
 */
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
	const generated = await generateTitleWithRetry(ctx, state.config, namingContext);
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

async function applyAutoResult(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	state: AutoTitleState,
	result: AutoModelAttempt,
): Promise<boolean> {
	if (!result.title) {
		return false;
	}
	const warnings = [...state.warnings, ...result.warnings];
	const applied = await applyTitle(
		pi,
		ctx,
		state.config,
		result.title,
		false,
		warnings,
	);
	notifyWarnings(ctx, warnings);
	recordResult(
		pi,
		state.config,
		{
			title: result.title,
			warnings,
			resolvedModel: result.resolvedModel,
			applied,
		},
		false,
		true,
	);
	return true;
}

async function applyAutoFallback(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	state: AutoTitleState,
	namingContext: NamingContext,
	failureWarnings: string[],
	resolvedModel?: string,
): Promise<void> {
	const warnings = [...state.warnings, ...failureWarnings];
	const title = fallbackTitle(state.config, ctx, warnings, namingContext);
	const applied = title
		? await applyTitle(pi, ctx, state.config, title, false, warnings)
		: false;
	notifyWarnings(ctx, warnings);
	recordResult(
		pi,
		state.config,
		{ title, warnings, resolvedModel, applied },
		false,
		true,
	);
}

async function handleCommand(
	pi: ExtensionAPI,
	args: string,
	ctx: RenameCommandContext,
): Promise<void> {
	await ctx.waitForIdle?.();
	const loaded = loadConfig(ctx.cwd);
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
			"Title renamer auto state reset. The next eligible agent_end can rename again.",
		);
		return;
	}

	const result = trimmed
		? await renameFromText(pi, ctx, config, trimmed)
		: await renameFromModel(pi, ctx, config, true);
	const warnings = [...loaded.warnings, ...result.warnings];
	notifyWarnings(ctx, warnings);
	recordResult(pi, config, { ...result, warnings }, true, false);
	if (result.title && result.applied) {
		notifyInfo(ctx, `Title renamed: ${result.title}`);
	} else if (!result.title) {
		notifyWarnings(ctx, ["No title was applied."]);
	}
}

async function runRenameCommand(
	pi: ExtensionAPI,
	args: string,
	ctx: RenameCommandContext,
	dedupe: RenameCommandDedupe,
	source: RenameCommandSource,
): Promise<void> {
	const raw = formatRawRenameCommand(args);
	if (isDuplicateRenameCommand(dedupe, raw, source)) {
		return;
	}

	dedupe.active.add(raw);
	try {
		await handleCommand(pi, args, ctx);
	} finally {
		dedupe.active.delete(raw);
		dedupe.recent = { raw, source, completedAt: Date.now() };
	}
}

type ReapplyTimer = ReturnType<typeof setTimeout> & { unref?: () => void };

function clearReapplyTimer(timer: ReapplyTimer | undefined): void {
	if (timer) {
		clearTimeout(timer);
	}
}

function reapplyPersistedTitle(ctx: ExtensionContext): void {
	try {
		const config = loadConfig(ctx.cwd).config;
		if (!config.apply.terminalTitle || !ctx.hasUI) {
			return;
		}
		const title = getLatestTitleToReapply(
			ctx.sessionManager.getBranch() as Parameters<
				typeof getLatestTitleToReapply
			>[0],
		);
		if (title) {
			scheduleTitleReapply(ctx, title);
		}
	} catch {
		// Reapply can race with reload/session replacement; stale contexts are ignored.
	}
}

export default function titleRenamer(pi: ExtensionAPI): void {
	const commandDedupe: RenameCommandDedupe = { active: new Set() };
	let pendingReapply: ReapplyTimer | undefined;

	let autoState: AutoTitleState | undefined;

	const clearAutoState = (state: AutoTitleState): void => {
		if (autoState === state) {
			autoState = undefined;
		}
	};

	const reportAutoError = (ctx: ExtensionContext, error: unknown): void => {
		const message = error instanceof Error ? error.message : String(error);
		ignoreStaleContext(() =>
			notifyWarnings(ctx, [
				`Title renamer skipped after an internal error: ${message}`,
			]),
		);
	};

	const startContextAttempt = (ctx: ExtensionContext): void => {
		const state = autoState;
		if (!state || state.inFlight || state.contextAttempted) {
			return;
		}
		if (!state.claimed) {
			state.claimed = true;
			claimAutoRename(pi, state.config);
		}
		state.inFlight = true;
		state.contextAttempted = true;
		state.deferred = true;
		void (async () => {
			const namingContext = collectNamingContext(
				ctx,
				state.config,
				RESET_AWARE_NAMING_CONTEXT,
				state.prompt,
				state.lastAssistant,
			);
			const result = await tryAutoModel(ctx, state, namingContext);
			if (await applyAutoResult(pi, ctx, state, result)) {
				state.inFlight = false;
				clearAutoState(state);
				return;
			}
			const failureWarnings = [
				...(state.lastFailure
					? autoFailureWarnings(state.lastFailure)
					: []),
				...autoFailureWarnings({
					error: result.error,
					warnings: result.warnings,
				}),
			];
			await applyAutoFallback(
				pi,
				ctx,
				state,
				namingContext,
				failureWarnings,
				result.resolvedModel,
			);
			state.inFlight = false;
			clearAutoState(state);
		})().catch((error) => {
			state.inFlight = false;
			reportAutoError(ctx, error);
			clearAutoState(state);
		});
	};

	const startInitialAttempt = (ctx: ExtensionContext): void => {
		const state = autoState;
		if (
			!state ||
			state.inFlight ||
			state.initialAttempted ||
			state.lowSignal ||
			state.attachmentOnly
		) {
			return;
		}
		if (!state.claimed) {
			state.claimed = true;
			claimAutoRename(pi, state.config);
		}
		state.inFlight = true;
		state.initialAttempted = true;
		void (async () => {
			const namingContext = collectNamingContext(
				ctx,
				state.config,
				RESET_AWARE_NAMING_CONTEXT,
				state.prompt,
				state.lastAssistant,
			);
			const result = await tryAutoModel(ctx, state, namingContext);
			if (await applyAutoResult(pi, ctx, state, result)) {
				state.inFlight = false;
				clearAutoState(state);
				return;
			}
			state.lastFailure = {
				error: result.error,
				warnings: result.warnings,
			};
			state.deferred = true;
			state.inFlight = false;
			if (
				state.replyWords >= DEFERRED_TITLE_MIN_WORDS &&
				!state.contextAttempted
			) {
				startContextAttempt(ctx);
			}
		})().catch((error) => {
			state.inFlight = false;
			reportAutoError(ctx, error);
			clearAutoState(state);
		});
	};

	const schedulePersistedTitleReapply = (ctx: ExtensionContext): void => {
		clearReapplyTimer(pendingReapply);
		pendingReapply = setTimeout(() => {
			pendingReapply = undefined;
			reapplyPersistedTitle(ctx);
		}, TITLE_REAPPLY_DEBOUNCE_MS) as ReapplyTimer;
		pendingReapply.unref?.();
	};

	pi.on("session_start", (event: SessionStartEvent, ctx: ExtensionContext) => {
		autoState = undefined;
		// A brand-new session is empty, so there is nothing to restore. Every other
		// reason restored a session that carries its own persisted title.
		if (event.reason !== "new") {
			schedulePersistedTitleReapply(ctx);
			return;
		}
		clearReapplyTimer(pendingReapply);
		pendingReapply = undefined;
	});

	// OMP starts naming when the assistant begins replying, so the title model
	// sees the user's goal together with the assistant's reasoning and opening
	// reply instead of the prompt alone. Low-signal and attachment-only prompts
	// skip the first pass and wait for enough assistant words before retrying.
	pi.on("before_agent_start", (event, ctx) => {
		const hasImages = Array.isArray(event.images) && event.images.length > 0;
		const existing = autoState;
		if (existing) {
			if (existing.inFlight) {
				return;
			}
			existing.prompt = event.prompt;
			existing.hasImages = hasImages;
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
			hasImages,
			lowSignal: isLowSignalTitleInput(event.prompt),
			attachmentOnly: isAttachmentOnlyTitleInput(event.prompt, hasImages),
			claimed: false,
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
		startInitialAttempt(ctx);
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
				startContextAttempt(ctx);
			}
			return;
		}
		if (!state.initialAttempted && !state.inFlight) {
			startInitialAttempt(ctx);
			return;
		}
		if (
			state.deferred &&
			!state.inFlight &&
			!state.contextAttempted &&
			state.replyWords >= DEFERRED_TITLE_MIN_WORDS
		) {
			startContextAttempt(ctx);
		}
	});

	pi.on("session_shutdown", async () => {
		clearReapplyTimer(pendingReapply);
		autoState = undefined;
		pendingReapply = undefined;
		// The tab label was already cleared by the `input` hook that dispatched
		// `/new`; this is the backstop for every other way a session ends, `/quit`
		// and Ctrl+D included, where nothing else would touch the label.
		await clearHerdrTabLabel(pi);
	});

	pi.on("input", async (event, ctx) => {
		const parsed = parseRawRenameCommand(event.text);
		if (!parsed) {
			// A new session starts empty, and the tab label still names the work the
			// previous session was doing. Clearing it here covers the two ways in:
			// `/new` written into the editor, and the new-session keybinding, which
			// dispatches the command without ever becoming editor text. Awaiting the
			// clear keeps it ahead of the session replacement that would otherwise
			// race it, and it is a no-op outside a herdr pane.
			if (isNewSessionCommand(event.text)) {
				await clearHerdrTabLabel(pi);
			}
			return { action: "continue" };
		}

		autoState = undefined;
		try {
			await runRenameCommand(pi, parsed.args, ctx, commandDedupe, "input");
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (ctx.hasUI) {
				ctx.ui.notify(
					`Title renamer input fallback failed: ${message}`,
					"warning",
				);
			}
		}
		return { action: "handled" };
	});

	pi.registerCommand(RENAME_COMMAND_NAME, {
		description: "Generate, set, inspect, or reset the Pi terminal title",
		handler: async (args, ctx) => {
			autoState = undefined;
			try {
				await runRenameCommand(pi, args, ctx, commandDedupe, "command");
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				if (ctx.hasUI) {
					ctx.ui.notify(`Title renamer command failed: ${message}`, "warning");
				}
			}
		},
	});
}
