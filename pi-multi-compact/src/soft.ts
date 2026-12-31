import type { CompactionResult, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { compact } from "@earendil-works/pi-coding-agent";
import type { SoftConfig } from "./types.ts";
import { resolveConfiguredModel } from "./models.ts";

type CompactionPreparation = Parameters<typeof compact>[0];

/** Run Pi's native structured-summary compaction, optionally on a configured model and with a cleaned focus string. */
export async function buildSoftCompaction(
	preparation: CompactionPreparation,
	ctx: Pick<ExtensionContext, "model" | "modelRegistry" | "thinkingLevel">,
	config: SoftConfig,
	focus: string | undefined,
	signal: AbortSignal,
): Promise<CompactionResult> {
	const model = resolveConfiguredModel(ctx, config.model, "soft");
	const result = await compact(
		preparation,
		model,
		undefined,
		undefined,
		focus,
		signal,
		ctx.thinkingLevel,
		(requestModel, context, options) => ctx.modelRegistry.streamSimple(requestModel, context, options),
	);
	signal.throwIfAborted();
	if (!result.summary.trim()) throw new Error("soft compaction produced an empty summary");
	const previousDetails =
		result.details && typeof result.details === "object" ? (result.details as Record<string, unknown>) : {};
	const summaryTokens = Math.ceil(result.summary.length / 4);
	const oldTokens = preparation.tokensBefore;
	return {
		...result,
		details: {
			...previousDetails,
			multiCompact: {
				method: "soft",
				model: `${model.provider}/${model.id}`,
				stats: {
					oldTokens,
					summaryTokens,
					savedTokens: Math.max(0, oldTokens - summaryTokens),
				},
			},
		},
	};
}
