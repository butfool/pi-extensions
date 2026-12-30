import { isMethodName, METHODS, type MethodName, type MultiCompactConfig } from "./types.ts";

export type CompactionReason = "manual" | "threshold" | "overflow";

export interface ModelCapabilities {
	label: string;
	vision: boolean;
	codexRemote?: boolean;
}

export interface PlanCompactionInput {
	customInstructions?: string | undefined;
	reason: CompactionReason;
	model: ModelCapabilities;
	config: MultiCompactConfig;
}

export interface ParsedInstructions {
	mode?: MethodName | undefined;
	focus?: string | undefined;
	error?: string | undefined;
}

export interface CompactionPlan {
	enabled: boolean;
	pinned: boolean;
	mode?: MethodName | undefined;
	focus?: string | undefined;
	order: MethodName[];
	skipped: { method: MethodName; reason: string }[];
	error?: string | undefined;
}

/** Parse `/compact <mode> [focus]` arguments. A non-mode first token is focus text. */
export function parseInstructions(customInstructions: string | undefined): ParsedInstructions {
	const trimmed = (customInstructions ?? "").trim();
	if (!trimmed) return {};
	const spaceIndex = trimmed.search(/\s/);
	const first = spaceIndex === -1 ? trimmed : trimmed.slice(0, spaceIndex);
	const rest = spaceIndex === -1 ? "" : trimmed.slice(spaceIndex + 1).trim();
	const candidate = first.toLowerCase();
	if (!isMethodName(candidate)) {
		return { focus: trimmed };
	}
	if ((candidate === "shake" || candidate === "snapcompact" || candidate === "remote") && rest) {
		return {
			mode: candidate,
			error: `/compact ${candidate} does not take focus instructions`,
		};
	}
	return rest ? { mode: candidate, focus: rest } : { mode: candidate };
}

export function isHandoffUsableForReason(reason: CompactionReason): boolean {
	return reason !== "overflow";
}

export function methodUnavailableReason(
	method: MethodName,
	input: Pick<PlanCompactionInput, "reason" | "model">,
): string | undefined {
	if (method === "remote" && !input.model.codexRemote) {
		return "requires a Codex subscription model via OpenAI or Magpie";
	}
	if (method === "snapcompact" && !input.model.vision) {
		return `requires a vision-capable model (${input.model.label} cannot read images)`;
	}
	if (method === "handoff" && !isHandoffUsableForReason(input.reason)) {
		return "skipped on overflow recovery because the overflowing history cannot be replayed to a model";
	}
	return undefined;
}

export function buildCompactionPlan(input: PlanCompactionInput): CompactionPlan {
	const enabled = input.config.enabled;
	const parsed = parseInstructions(input.customInstructions);
	if (parsed.error) {
		return { enabled, pinned: true, mode: parsed.mode, order: [], skipped: [], error: parsed.error };
	}

	// Directed instructions (no mode token) are an LLM summary request.
	if (!parsed.mode && parsed.focus) {
		return {
			enabled,
			pinned: false,
			focus: parsed.focus,
			order: ["soft"],
			skipped: [],
		};
	}

	if (!enabled) {
		return { enabled: false, pinned: false, order: [], skipped: [] };
	}

	if (parsed.mode) {
		const reason = methodUnavailableReason(parsed.mode, input);
		if (reason) {
			return {
				enabled,
				pinned: true,
				mode: parsed.mode,
				focus: parsed.focus,
				order: [],
				skipped: [{ method: parsed.mode, reason }],
				error: `/compact ${parsed.mode}: ${reason}`,
			};
		}
		return {
			enabled,
			pinned: true,
			mode: parsed.mode,
			focus: parsed.focus,
			order: [parsed.mode],
			skipped: [],
		};
	}

	const configured = input.config.methodOrder;
	const order: MethodName[] = [];
	const skipped: { method: MethodName; reason: string }[] = [];
	for (const method of configured) {
		const reason = methodUnavailableReason(method, input);
		if (reason) {
			skipped.push({ method, reason });
			continue;
		}
		if (!order.includes(method)) order.push(method);
	}
	if (!order.includes("soft")) order.push("soft");
	return { enabled, pinned: false, order, skipped };
}

export const ALL_METHODS = METHODS;
