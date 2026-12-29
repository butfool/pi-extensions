import path from "node:path";
import type { Model } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TitleRenamerConfig } from "./config.ts";
import type { NamingContext } from "./context.ts";
import { toPascalCase } from "./sanitize.ts";

export type ParsedModelSpec =
	| { kind: "inherit" }
	| { kind: "explicit"; provider: string; modelId: string };

export interface GeneratedTitle {
	text: string;
	resolvedModel: string;
}

export function parseModelSpec(model: string): ParsedModelSpec {
	const trimmed = model.trim();
	if (trimmed === "inherit") {
		return { kind: "inherit" };
	}

	const separatorIndex = trimmed.indexOf("/");
	if (separatorIndex <= 0 || separatorIndex === trimmed.length - 1) {
		throw new Error(
			`Invalid title-renamer model ${JSON.stringify(model)}; expected "inherit" or "provider/model-id".`,
		);
	}

	return {
		kind: "explicit",
		provider: trimmed.slice(0, separatorIndex),
		modelId: trimmed.slice(separatorIndex + 1),
	};
}

function formatModelName(model: Model<any>): string {
	return `${model.provider}/${model.id}`;
}

function resolveModel(
	ctx: ExtensionContext,
	config: TitleRenamerConfig,
): Model<any> {
	const parsed = parseModelSpec(config.model);
	if (parsed.kind === "inherit") {
		if (!ctx.model) {
			throw new Error(
				"No current Pi model is available for title-renamer model: inherit.",
			);
		}
		return ctx.model;
	}

	const model = ctx.modelRegistry.find(parsed.provider, parsed.modelId);
	if (!model) {
		throw new Error(
			`Title-renamer model not found: ${parsed.provider}/${parsed.modelId}.`,
		);
	}
	return model;
}

const FALLBACK_SCAN_LINES = 8;

function stripInlineTags(value: string): string {
	return value.replace(/<[^<>]*>/g, " ");
}

function looksLikePath(value: string): boolean {
	const trimmed = value.trim();
	if (!trimmed) {
		return false;
	}
	if (/^[A-Za-z]:[\\/][^\n]+$/.test(trimmed) || /^\\\\[^\n]+$/.test(trimmed)) {
		return true;
	}
	if (/^[~.]?\/[^\n]+$/.test(trimmed)) {
		return (trimmed.match(/\//g) ?? []).length >= 2;
	}
	return false;
}

function looksLikeCode(value: string): boolean {
	const trimmed = value.trim();
	if (!trimmed) {
		return true;
	}
	const codeChars = (trimmed.match(/[{}();=<>[\]#$%^&*|\\]/g) ?? []).length;
	return codeChars / trimmed.length > 0.25;
}

function cleanFallbackLine(line: string): string {
	const trimmed = line.trim();
	if (!trimmed || looksLikePath(trimmed)) {
		return trimmed;
	}
	return stripInlineTags(trimmed)
		.replace(/^\/[\w:-]+\s+/, "")
		.replace(/^[#>*+\-\d.)\s]+/, "")
		.replace(/[`"'“”‘’*_~]/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

function scoreFallbackLine(line: string): number {
	if (!line || looksLikePath(line) || looksLikeCode(line)) {
		return -1;
	}
	let score = 1;
	if (/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(line)) {
		score += 2;
	}
	if (/\s/.test(line)) {
		score += 1;
	}
	if (Array.from(line).length >= 4) {
		score += 1;
	}
	return score;
}

function fallbackTopicFromUserMessages(
	messages: readonly string[] | undefined,
): string | undefined {
	if (!messages?.length) {
		return undefined;
	}
	const lines = messages
		.flatMap((message) => message.split(/[\r\n]+/))
		.map(cleanFallbackLine)
		.filter(Boolean)
		.slice(0, FALLBACK_SCAN_LINES);
	if (lines.length === 0) {
		return undefined;
	}

	let best = lines[0] as string;
	let bestScore = scoreFallbackLine(best);
	for (const line of lines.slice(1)) {
		const lineScore = scoreFallbackLine(line);
		if (lineScore > bestScore) {
			best = line;
			bestScore = lineScore;
		}
	}

	return bestScore > 0 ? best : undefined;
}

export function buildFallbackTitle(
	config: TitleRenamerConfig,
	cwd: string,
	input: Pick<NamingContext, "userMessages"> = {},
): string | undefined {
	const projectName = path.basename(cwd).trim();
	const prefix = config.fallback.prefix.trim();
	const project = config.fallback.useProjectName ? projectName : "";

	// The topic may be in a non-Latin script and unusable as a PascalCase name,
	// so every candidate has to survive `toPascalCase` before it is returned.
	const candidates = [
		fallbackTopicFromUserMessages(input.userMessages),
		`${prefix}${project}`,
		prefix,
	];
	for (const candidate of candidates) {
		if (candidate && toPascalCase(candidate)) {
			return candidate;
		}
	}
	return undefined;
}

export function buildPrompt(input: NamingContext, config: TitleRenamerConfig): string {
	const lines = [
		"Name this Pi conversation. The result is used as the terminal tab title and session name.",
		"Output rules:",
		"- Output exactly one line in the form `<CODE>: <Title>`.",
		"- Do not prefix the line with an emoji or any other icon.",
		"- CODE: 2 to 6 uppercase ASCII letters or digits naming the subject at a glance; reuse a word from the title when one fits, for example BUG, OCR, or TTL.",
		"- Title: write it in English, even when the conversation is in another language.",
		"- Title: use UpperCamelCase (PascalCase): English words concatenated with no separator, each word starting with an uppercase letter.",
		"- Title: use ASCII letters only, for example DebugPageNotFound.",
		"- Title: no spaces, punctuation, separators, quotes, underscores, or Markdown.",
		`- Title maximum characters: ${config.style.maxChars}.`,
		"- Prefer 2 to 4 words that name the concrete task.",
		"- Example: BUG: DebugPageNotFound",
		"- Base the name on the user's goal; any reply or reasoning in the conversation helps disambiguate it.",
		"- Do not explain the name.",
	];

	lines.push("", "Context:");
	if (input.projectName) {
		lines.push(`Project: ${input.projectName}`);
	}
	if (input.cwd) {
		lines.push(`Cwd: ${input.cwd}`);
	}
	if (input.model) {
		lines.push(`Current model: ${input.model}`);
	}
	if (input.conversationContext) {
		lines.push("", "Conversation context, oldest first:", input.conversationContext);
	} else if (input.userMessages?.length) {
		lines.push("", "User messages, oldest first:");
		input.userMessages.forEach((message, index) => {
			lines.push(`[${index + 1}] ${message}`);
		});
	}

	return lines.join("\n");
}

function createLinkedAbortController(parentSignal: AbortSignal | undefined): {
	controller: AbortController;
	dispose: () => void;
} {
	const controller = new AbortController();
	const abort = () => controller.abort();
	if (parentSignal?.aborted) {
		abort();
	} else {
		parentSignal?.addEventListener("abort", abort, { once: true });
	}

	return {
		controller,
		dispose: () => parentSignal?.removeEventListener("abort", abort),
	};
}

export async function generateTitle(
	ctx: ExtensionContext,
	config: TitleRenamerConfig,
	input: NamingContext,
): Promise<GeneratedTitle> {
	const model = resolveModel(ctx, config);
	// Read the signal before the first await. The automatic rename starts just
	// before the agent run does, and `ctx.signal` is still undefined then; reading
	// it later would adopt the run's signal and tie a title call that is meant to
	// outlive the run to the run's abort.
	const signal = ctx.signal;
	const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
	if (!auth.ok) {
		throw new Error(auth.error);
	}
	if (!auth.apiKey) {
		throw new Error(
			`No API key available for title-renamer model ${formatModelName(model)}.`,
		);
	}

	const { complete } = await import("@earendil-works/pi-ai");
	const { controller, dispose } = createLinkedAbortController(signal);
	let timeout: ReturnType<typeof setTimeout> | undefined;
	const timeoutPromise = new Promise<never>((_resolve, reject) => {
		timeout = setTimeout(() => {
			controller.abort();
			reject(
				new Error(
					`Title generation timed out after ${config.generation.timeoutMs}ms.`,
				),
			);
		}, config.generation.timeoutMs);
		(timeout as { unref?: () => void }).unref?.();
	});

	const response = await Promise.race([
		complete(
			model,
			{
				messages: [
					{
						role: "user" as const,
						content: [
							{ type: "text" as const, text: buildPrompt(input, config) },
						],
						timestamp: Date.now(),
					},
				],
			},
			{
				apiKey: auth.apiKey,
				headers: auth.headers,
				signal: controller.signal,
			},
		),
		timeoutPromise,
	]).finally(() => {
		if (timeout) {
			clearTimeout(timeout);
		}
		dispose();
	});

	const text = response.content
		.filter(
			(content): content is { type: "text"; text: string } =>
				content.type === "text",
		)
		.map((content) => content.text)
		.join("\n")
		.trim();

	if (!text) {
		throw new Error("Title-renamer model returned an empty response.");
	}

	return {
		text,
		resolvedModel: formatModelName(model),
	};
}
