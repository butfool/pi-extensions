import * as fs from "node:fs";
import * as path from "node:path";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { getLatestCompactionEntry, type ExtensionAPI, type ExtensionContext, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { wrapCompactAutocomplete } from "./complete.ts";
import { cloneConfig, loadConfig } from "./config.ts";
import type { MultiCompactConfig, SnapcompactArchive } from "./types.ts";
import { buildHandoffCompaction } from "./handoff.ts";
import { createIdleCompactor } from "./idle.ts";
import { isVisionModel, modelLabel, truncateMiddle } from "./messages.ts";
import { registerRecallTool } from "./recall.ts";
import { buildRemoteCompaction, replayRemoteCompaction, supportsRemoteCompaction } from "./remote.ts";
import { buildShakeCompaction } from "./shake.ts";
import {
	archiveFromDetails,
	buildArchiveContent,
	buildSnapcompactCompaction,
	latestArchiveSource,
	leavesHeadroom,
} from "./snapcompact.ts";
import { buildSoftCompaction } from "./soft.ts";
import { buildCompactionPlan } from "./strategy.ts";

const FRAME_DIR_PATTERN = /^[A-Za-z0-9._-]+$/;
const FRAME_FILE_PATTERN = /^frame-\d{3,}\.png$/;

function withPreviousArchiveSource<T extends { previousSummary?: string }>(
	preparation: T,
	branchEntries: SessionEntry[],
): T {
	const source = latestArchiveSource(branchEntries);
	if (!source) return preparation;
	const archived = truncateMiddle(source, 60_000).text;
	const previous = preparation.previousSummary?.trim();
	const previousSummary = previous
		? `${previous}\n\n[Earlier snapcompact archive source]\n${archived}`
		: `[Earlier snapcompact archive source]\n${archived}`;
	return { ...preparation, previousSummary } as T;
}

export function archiveFramePath(sessionDir: string, archive: SnapcompactArchive, filename: string): string | undefined {
	if (!FRAME_FILE_PATTERN.test(filename)) return undefined;
	const parts = archive.framesDir.split(/[\\/]+/);
	if (parts.length !== 2 || parts[0] !== "multi-compact-frames" || !parts[1] || !FRAME_DIR_PATTERN.test(parts[1])) {
		return undefined;
	}
	const framesAbs = path.resolve(sessionDir, parts[0], parts[1]);
	const filePath = path.resolve(framesAbs, filename);
	return filePath.startsWith(framesAbs + path.sep) ? filePath : undefined;
}

export default function multiCompact(pi: ExtensionAPI) {
	let currentConfig: MultiCompactConfig = cloneConfig(loadConfig().config);
	const notifiedWarnings = new Set<string>();
	let indexedLeaf: string | null = null;
	const archives = new Map<number, SnapcompactArchive>();
	const idle = createIdleCompactor(() => {
		currentConfig = loadConfig().config;
		return currentConfig;
	});

	const notifyWarnings = (ctx: Pick<ExtensionContext, "ui">, warnings: string[], sourcePath: string): void => {
		for (const warning of warnings) {
			const key = `${sourcePath}:${warning}`;
			if (notifiedWarnings.has(key)) continue;
			notifiedWarnings.add(key);
			ctx.ui.notify(`multi-compact (${sourcePath}): ${warning}`, "warning");
		}
	};

	const loadCurrentConfig = (ctx: Pick<ExtensionContext, "ui">): MultiCompactConfig => {
		const loaded = loadConfig();
		currentConfig = loaded.config;
		notifyWarnings(ctx, loaded.warnings, loaded.path);
		return loaded.config;
	};

	const reindexArchives = (ctx: Pick<ExtensionContext, "sessionManager">): void => {
		const leafId = ctx.sessionManager.getLeafId();
		if (indexedLeaf === leafId) return;
		indexedLeaf = leafId;
		archives.clear();
		for (const entry of ctx.sessionManager.buildContextEntries()) {
			if (entry.type !== "compaction") continue;
			const archive = archiveFromDetails(entry.details);
			if (!archive) continue;
			const timestamp = new Date(entry.timestamp).getTime();
			if (Number.isFinite(timestamp)) archives.set(timestamp, archive);
		}
	};

	const readFrame = (
		ctx: Pick<ExtensionContext, "sessionManager">,
		archive: SnapcompactArchive,
		filename: string,
	): Buffer | undefined => {
		const filePath = archiveFramePath(ctx.sessionManager.getSessionDir(), archive, filename);
		if (!filePath) return undefined;
		try {
			return fs.readFileSync(filePath);
		} catch {
			return undefined;
		}
	};

	pi.on("session_start", async (_event, ctx) => {
		indexedLeaf = null;
		archives.clear();
		notifiedWarnings.clear();
		loadCurrentConfig(ctx);
		idle.cancel();
		idle.setPromptOpen(false);
		ctx.ui.addAutocompleteProvider?.(wrapCompactAutocomplete);
	});

	pi.on("session_shutdown", async () => {
		idle.cancel();
		archives.clear();
		indexedLeaf = null;
	});

	pi.on("agent_start", async () => {
		idle.cancel();
	});

	pi.on("input", async () => {
		idle.cancel();
	});

	pi.on("ui_prompt_start", async () => {
		idle.setPromptOpen(true);
	});

	pi.on("ui_prompt_end", async () => {
		idle.setPromptOpen(false);
	});

	pi.on("agent_settled", async (_event, ctx) => {
		idle.arm(ctx, loadCurrentConfig(ctx));
	});

	pi.on("session_before_compact", async (event, ctx) => {
		idle.cancel();
		const config = loadCurrentConfig(ctx);
		const model = ctx.model ?? undefined;
		const plan = buildCompactionPlan({
			customInstructions: event.customInstructions,
			reason: event.reason,
			model: {
				label: modelLabel(model),
				vision: isVisionModel(model),
				codexRemote: supportsRemoteCompaction(model),
			},
			config,
		});
		if (!plan.enabled) return;
		if (plan.error) {
			ctx.ui.notify(`multi-compact: ${plan.error}`, "error");
			return { cancel: true };
		}

		for (const method of plan.order) {
			try {
				if (method === "remote") {
					const compaction = await buildRemoteCompaction(
						withPreviousArchiveSource(event.preparation, event.branchEntries),
						getLatestCompactionEntry(event.branchEntries),
						ctx,
						config.shake,
						event.signal,
					);
					ctx.ui.notify("multi-compact: Codex remote compaction completed", "info");
					return { compaction };
				}
				if (method === "shake") {
					const built = buildShakeCompaction(event.preparation, config.shake);
					if (!plan.pinned && built.savingsTokens < config.shake.minSavingsTokens) {
						ctx.ui.notify(
							`multi-compact: shake saved only ${built.savingsTokens} tokens (< ${config.shake.minSavingsTokens}); trying next method`,
							"info",
						);
						continue;
					}
					ctx.ui.notify(
						`multi-compact: shake checkpoint (${built.oldTokens.toLocaleString()} -> ${built.summaryTokens.toLocaleString()} tokens)`,
						"info",
					);
					return { compaction: built.compaction };
				}
				if (method === "snapcompact") {
					const limits = model?.inputLimits;
					const built = await buildSnapcompactCompaction(
						event.preparation,
						event.branchEntries,
						config.snapcompact,
						ctx.sessionManager.getSessionDir(),
						new Date(),
						{
							contextWindow: model?.contextWindow,
							reserveTokens: event.preparation.settings?.reserveTokens,
							resize: limits?.images?.resize,
							maxImages: limits?.images?.maxPerRequest,
						},
					);
					const stats = built.archive.stats;
					ctx.ui.notify(
						`multi-compact: snapcompact archived ${stats.totalChars.toLocaleString()} chars into ${stats.frames} frame${stats.frames === 1 ? "" : "s"} (~${built.summaryTokens.toLocaleString()} tokens)${stats.truncatedChars > 0 ? `, dropped ${stats.truncatedChars.toLocaleString()} chars` : ""}`,
						"info",
					);
					// Oh My Pi's progress guard: a threshold pass that leaves the context above 80% of the
					// trigger has not made room, so the next configured method runs instead.
					const tokensAfter = Math.max(0, event.preparation.tokensBefore - built.oldTokens) + built.summaryTokens;
					if (
						event.reason === "threshold" &&
						!plan.pinned &&
						!leavesHeadroom(tokensAfter, model?.contextWindow, event.preparation.settings?.reserveTokens)
					) {
						ctx.ui.notify(
							`multi-compact: snapcompact leaves ${tokensAfter.toLocaleString()} tokens, above the 80% recovery band; trying next method`,
							"info",
						);
						continue;
					}
					return { compaction: built.compaction };
				}
				if (method === "handoff") {
					const compaction = await buildHandoffCompaction(
						withPreviousArchiveSource(event.preparation, event.branchEntries),
						ctx,
						config.handoff,
						plan.focus,
						event.signal,
					);
					ctx.ui.notify("multi-compact: handoff document generated", "info");
					return { compaction };
				}
				if (method === "soft") {
					const compaction = await buildSoftCompaction(
						withPreviousArchiveSource(event.preparation, event.branchEntries),
						ctx,
						config.soft,
						plan.focus,
						event.signal,
					);
					ctx.ui.notify("multi-compact: soft structured summary generated", "info");
					return { compaction };
				}
			} catch (error) {
				if (event.signal.aborted) return { cancel: true };
				const message = error instanceof Error ? error.message : String(error);
				ctx.ui.notify(`multi-compact: ${method} failed: ${message}`, "warning");
				if (plan.pinned) return { cancel: true };
			}
		}

		if (!plan.pinned) {
			ctx.ui.notify("multi-compact: all configured methods failed; compaction cancelled", "error");
		}
		return { cancel: true };
	});

	pi.on("before_provider_request", (event, ctx) => replayRemoteCompaction(event.payload, ctx));

	pi.on("context", async (event, ctx) => {
		reindexArchives(ctx);
		if (archives.size === 0) return;
		const vision = isVisionModel(ctx.model ?? undefined);
		const imageLimits = ctx.model?.inputLimits;
		const liveImages = event.messages.reduce((count, message) => {
			if (message.role === "compactionSummary") return count;
			const content = (message as { content?: unknown }).content;
			if (!Array.isArray(content)) return count;
			return count + content.filter((block) => block?.type === "image").length;
		}, 0);
		const imageCaps = [imageLimits?.images?.maxPerRequest, imageLimits?.images?.maxPerMessage].filter(
			(value): value is number => typeof value === "number" && value > 0,
		);
		const maxImages =
			imageCaps.length > 0 ? Math.max(0, Math.min(...imageCaps) - liveImages) : undefined;
		// Half of pi's own request-byte ceiling, matching Oh My Pi's frame payload budget.
		const requestBudget =
			typeof imageLimits?.maxRequestBytes === "number" && imageLimits.maxRequestBytes > 0
				? Math.floor(imageLimits.maxRequestBytes / 2)
				: undefined;
		const frameDataBudget = Math.min(
			currentConfig.snapcompact.maxFrameDataBytes,
			requestBudget ?? Number.POSITIVE_INFINITY,
		);
		let changed = false;
		const messages = event.messages.map((message) => {
			if (message.role !== "compactionSummary") return message;
			const timestamp = (message as { timestamp?: number }).timestamp;
			const archive = typeof timestamp === "number" ? archives.get(timestamp) : undefined;
			if (!archive) return message;
			changed = true;
			const blocks = buildArchiveContent(archive, {
				vision,
				textFallbackChars: currentConfig.snapcompact.textFallbackChars,
				maxFrameDataBytes: frameDataBudget,
				...(maxImages === undefined ? {} : { maxImages }),
				readFrame: (filename) => readFrame(ctx, archive, filename),
			});
			return {
				role: "user",
				content: blocks,
				timestamp: timestamp ?? Date.now(),
			} as unknown as AgentMessage;
		});
		return changed ? { messages } : undefined;
	});

	registerRecallTool(pi);
}
