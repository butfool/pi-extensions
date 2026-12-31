import type { Api, Context, Model, Usage } from "@earendil-works/pi-ai";
import { prepareResponsesPrompt } from "@earendil-works/pi-ai/api/openai-responses-shared";
import { calculateCost } from "@earendil-works/pi-ai/models";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import {
	convertToLlm,
	sessionEntryToContextMessages,
	type compact,
	type CompactionEntry,
	type CompactionResult,
	type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { contentToText } from "./messages.ts";
import { buildShakeCompaction } from "./shake.ts";
import { isMultiCompactDetails, type MultiCompactDetails, type ShakeConfig } from "./types.ts";

type Item = Record<string, unknown>;
type CompactionItem = Item & { type: "compaction" | "compaction_summary"; encrypted_content: string };
type Preparation = Parameters<typeof compact>[0];
type RemoteRequest = {
	context: Context;
	registry: ExtensionContext["modelRegistry"];
	previous: Item[] | undefined;
	hasPreviousText: boolean;
	signal: AbortSignal;
};
type RemoteResult = { items: Item[]; usage?: Usage | undefined };

const RETAINED_USER_BYTES = 64_000;
const REMOTE_TIMEOUT_MS = 300_000;
const RESPONSES_TOOL_PROVIDERS = new Set(["openai", "openai-codex", "opencode", "magpie"]);

function remoteTarget(model: Model<Api> | undefined) {
	if (isCodexRemoteModel(model)) return { kind: "codex" as const, route: "openai-codex", model };
	if (!isMagpieCodexModel(model) || !URL.canParse(model.baseUrl)) return;
	const base = new URL(model.baseUrl);
	const isHttp = base.protocol === "http:" || base.protocol === "https:";
	if (!isHttp || base.username || base.password || base.search || base.hash) return;
	return { kind: "magpie" as const, route: `magpie:${base.href.replace(/\/+$/, "")}`, model };
}

export function supportsRemoteCompaction(model: Model<Api> | undefined): boolean {
	return remoteTarget(model) !== undefined;
}

function isMagpieCodexModel(model: Model<Api> | undefined): model is Model<"openai-responses"> {
	return model?.provider === "magpie" && model.api === "openai-responses" && /^codex\/.+/.test(model.id);
}

function isCodexRemoteModel(model: Model<Api> | undefined): model is Model<"openai-codex-responses"> {
	return model?.provider === "openai-codex" && model.api === "openai-codex-responses" &&
		/^https:\/\/chatgpt\.com\/backend-api(?:\/codex(?:\/responses)?)?\/?$/.test(model.baseUrl);
}

function isRecord(value: unknown): value is Item {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isItemList(value: unknown): value is Item[] {
	return Array.isArray(value) && value.every(isRecord);
}

function isUserItem(item: Item): boolean {
	return (item.type === undefined || item.type === "message") && item.role === "user";
}

function isCompactionItem(item: Item): item is CompactionItem {
	return (item.type === "compaction" || item.type === "compaction_summary") &&
		typeof item.encrypted_content === "string" && item.encrypted_content.length > 0;
}

function remoteItems(entry: CompactionEntry | null | undefined, route: string, blockImages: boolean): Item[] | undefined {
	const details = entry?.details;
	if (!isMultiCompactDetails(details) || details.multiCompact.method !== "remote") return undefined;
	const remote = details.multiCompact.remote;
	if ((remote?.route ?? "openai-codex") !== route) return undefined;
	if (blockImages && remote?.imagesBlocked !== true) return undefined;
	const items = remote?.items;
	if (!isItemList(items) || !items.some(isCompactionItem)) return undefined;
	return items;
}

export function replayRemoteCompaction(
	payload: unknown,
	ctx: Pick<ExtensionContext, "model" | "sessionManager">,
	blockImages: boolean,
): Item | undefined {
	const target = remoteTarget(ctx.model);
	if (!target || !isRecord(payload) || payload.model !== target.model.id || !isItemList(payload.input)) return;
	const input = payload.input;
	const [entry] = ctx.sessionManager.buildContextEntries();
	if (entry?.type !== "compaction") return;
	const items = remoteItems(entry, target.route, blockImages);
	if (!items) return;

	const summary = convertToLlm(sessionEntryToContextMessages(entry)).find((message) => message.role === "user");
	if (!summary) return;
	const text = contentToText(summary.content);
	const index = input.findIndex((item) => {
		if (!isUserItem(item) || !Array.isArray(item.content) || item.content.length !== 1) return false;
		const [block] = item.content;
		return isRecord(block) && block.type === "input_text" && block.text === text;
	});
	if (index === -1) return;
	return { ...payload, input: [...input.slice(0, index), ...items, ...input.slice(index + 1)] };
}

function retainUserItems(input: Item[], hasPreviousText: boolean): Item[] {
	let remaining = RETAINED_USER_BYTES;
	const retained: Item[] = [];
	const userItems = input.filter(isUserItem);
	for (const item of userItems.slice(hasPreviousText ? 1 : 0).reverse()) {
		const bytes = Buffer.byteLength(JSON.stringify(item));
		if (bytes > remaining) continue;
		remaining -= bytes;
		retained.push(item);
	}
	return retained.reverse();
}

function insertCheckpoint<T extends object>(input: T[], previous: Item[] | undefined): (T | Item)[] {
	if (!previous) return input;
	// Keep the leading developer prompt ahead of the previous checkpoint.
	const firstHistoryItem = input.findIndex((item) =>
		!("role" in item) || (item.role !== "developer" && item.role !== "system"));
	const index = firstHistoryItem === -1 ? input.length : firstHistoryItem;
	return [...input.slice(0, index), ...previous, ...input.slice(index)];
}

async function requestCodexCompaction(
	model: Model<"openai-codex-responses">,
	{ context, registry, previous, hasPreviousText, signal }: RemoteRequest,
): Promise<RemoteResult> {
	let retained: Item[] = [];
	const output: Item[] = [];
	let completed = false;
	const result = await registry.complete(model, context, {
		signal,
		transport: "sse",
		cacheRetention: "none",
		onPayload(payload) {
			if (!isRecord(payload) || !isItemList(payload.input)) throw new Error("Pi did not produce a Codex Responses input");
			const history = insertCheckpoint(payload.input, previous);
			retained = retainUserItems(history, hasPreviousText);
			return { ...payload, input: [...history, { type: "compaction_trigger" }] };
		},
		onProviderStreamEvent(event) {
			if (!isRecord(event)) return;
			const isCompletionEvent = event.type === "response.completed" || event.type === "response.done";
			if (isCompletionEvent && isRecord(event.response)) {
				const { status } = event.response;
				if (status === undefined || status === "completed") completed = true;
			}
			if (event.type === "response.output_item.done" && isRecord(event.item) && isCompactionItem(event.item)) {
				output.push({ ...event.item, type: "compaction" });
			}
		},
	});
	signal.throwIfAborted();
	if (result.stopReason !== "stop") {
		throw new Error(result.errorMessage ?? `Codex remote compaction ended with ${result.stopReason}`);
	}
	if (!completed || output.length !== 1) {
		throw new Error("Codex did not return a complete response with exactly one compaction item");
	}
	return { items: [...retained, ...output], usage: result.usage };
}

function responsesUsage(model: Model<"openai-responses">, raw: unknown): Usage | undefined {
	if (!isRecord(raw) || typeof raw.input_tokens !== "number" || typeof raw.output_tokens !== "number") return;
	const inputDetails = raw.input_tokens_details;
	const cached = isRecord(inputDetails) && typeof inputDetails.cached_tokens === "number" ? inputDetails.cached_tokens : 0;
	const usage: Usage = {
		input: raw.input_tokens - cached,
		output: raw.output_tokens,
		cacheRead: cached,
		cacheWrite: 0,
		totalTokens: raw.input_tokens + raw.output_tokens,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
	calculateCost(model, usage);
	return usage;
}

async function requestMagpieCompaction(
	model: Model<"openai-responses">,
	{ context, registry, previous, hasPreviousText, signal }: RemoteRequest,
): Promise<RemoteResult> {
	const auth = await registry.getApiKeyAndHeaders(model);
	if (!auth.ok) throw new Error(`Magpie authentication failed: ${auth.error}`);
	const base = (auth.baseUrl ?? model.baseUrl).replace(/\/+$/, "");
	const endpoint = new URL(`${base}/responses/compact`);
	if (endpoint.protocol !== "http:" && endpoint.protocol !== "https:") throw new Error("Invalid Magpie gateway URL");

	const headers = new Headers({ "content-type": "application/json", accept: "application/json" });
	if (auth.apiKey) headers.set("authorization", `Bearer ${auth.apiKey}`);
	for (const [key, value] of Object.entries({ ...model.headers, ...auth.headers })) {
		if (value === null) headers.delete(key);
		else headers.set(key, value);
	}

	const { input } = prepareResponsesPrompt(model, normalizeContext(context), RESPONSES_TOOL_PROVIDERS, {
		supportsMidConvoSystemMessages: model.compat?.supportsMidConvoSystemMessages ?? false,
	});
	const response = await fetch(endpoint, {
		method: "POST",
		headers,
		redirect: "error",
		signal,
		body: JSON.stringify({ model: model.id, input: insertCheckpoint(input, previous) }),
	});
	if (!response.ok) {
		await response.body?.cancel();
		throw new Error(`Magpie /responses/compact returned HTTP ${response.status}`);
	}
	const payload: unknown = await response.json();
	if (!isRecord(payload) || payload.object !== "response.compaction" || !isItemList(payload.output)) {
		throw new Error("Magpie did not return a Responses compaction object");
	}
	const checkpoints = payload.output.filter(isCompactionItem);
	const [checkpoint] = checkpoints;
	if (!checkpoint || checkpoints.length !== 1 || checkpoint.encrypted_content.startsWith("magpie1:")) {
		throw new Error("Magpie did not return exactly one native Codex compaction item");
	}
	return {
		items: [...retainUserItems(payload.output, hasPreviousText), checkpoint],
		usage: responsesUsage(model, payload.usage),
	};
}

export async function buildRemoteCompaction(
	preparation: Preparation,
	previousEntry: CompactionEntry | null | undefined,
	ctx: Pick<ExtensionContext, "getSystemPrompt" | "model" | "modelRegistry">,
	shakeConfig: ShakeConfig,
	signal: AbortSignal,
	blockImages: boolean,
): Promise<CompactionResult<MultiCompactDetails>> {
	const target = remoteTarget(ctx.model);
	if (!target) throw new Error("requires a Codex subscription model via OpenAI or Magpie");
	const { model, route } = target;
	if (preparation.isSplitTurn) throw new Error("requires a compaction boundary between user turns");
	signal.throwIfAborted();

	const previous = remoteItems(previousEntry, route, blockImages);
	const messages = convertToLlm(preparation.messagesToSummarize);
	if (blockImages) {
		for (const [index, message] of messages.entries()) {
			if ((message.role !== "user" && message.role !== "toolResult") || !Array.isArray(message.content)) continue;
			const content = message.content.map(block => block.type === "image"
				? { type: "text" as const, text: "Image reading is disabled." }
				: block);
			messages[index] = { ...message, content };
		}
	}
	const previousText = previous ? undefined : preparation.previousSummary;
	if (previousText) {
		messages.unshift({ role: "user", content: previousText, timestamp: 0 });
	}
	const request: RemoteRequest = {
		context: { systemPrompt: ctx.getSystemPrompt(), messages },
		registry: ctx.modelRegistry,
		previous,
		hasPreviousText: Boolean(previousText),
		signal: AbortSignal.any([signal, AbortSignal.timeout(REMOTE_TIMEOUT_MS)]),
	};
	const result = target.kind === "codex"
		? await requestCodexCompaction(target.model, request)
		: await requestMagpieCompaction(target.model, request);
	request.signal.throwIfAborted();

	const fallback = buildShakeCompaction(preparation, shakeConfig).compaction;
	return {
		summary: `# Codex remote compaction\n\nText checkpoint for other providers:\n\n${fallback.summary}`,
		firstKeptEntryId: preparation.firstKeptEntryId,
		tokensBefore: preparation.tokensBefore,
		...(result.usage ? { usage: result.usage } : {}),
		details: {
			multiCompact: {
				method: "remote",
				model: `${model.provider}/${model.id}`,
				remote: { items: result.items, route, ...(blockImages ? { imagesBlocked: true } : {}) },
			},
		},
	};
}
