import type { CompactionResult, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { compact } from "@earendil-works/pi-coding-agent";
import { uuidv7 } from "@earendil-works/pi-ai";
import type { HandoffConfig } from "./types.ts";
import { assistantText, estimateAgentMessagesTokens, serializeAgentMessages, truncateMiddle } from "./messages.ts";
import { resolveConfiguredModel } from "./models.ts";

type CompactionPreparation = Parameters<typeof compact>[0];

const HANDOFF_INSTRUCTIONS = `You are writing a handoff document for another coding agent that will continue this work in the same workspace.
Write only what that agent needs to continue: current goal, completed work, decisions and their rationale, blockers, next steps, and exact technical details.
Preserve exact file paths, symbols, commands, error messages, numbers, and constraints. Do not invent details that are not in the conversation.
Use this markdown structure:

## Goal
## Constraints & Preferences
## Progress
### Done
### In Progress
### Blocked
## Key Decisions
## Next Steps
## Critical Context
## Open Questions`;

function formatFiles(preparation: CompactionPreparation, maxFiles = 40): string {
	const modified = new Set([...preparation.fileOps.written, ...preparation.fileOps.edited]);
	const read = [...preparation.fileOps.read].filter((file) => !modified.has(file));
	const entries = [
		...[...modified].sort().map((file) => `${file} (${preparation.fileOps.read.has(file) ? "read+write" : "write"})`),
		...read.sort().map((file) => `${file} (read)`),
	];
	if (entries.length === 0) return "";
	if (entries.length <= maxFiles) return entries.join("\n");
	return `${entries.slice(0, maxFiles).join("\n")}\n[... ${entries.length - maxFiles} more files omitted ...]`;
}

/** Same `<read-files>` / `<modified-files>` trailer pi's own compaction summary carries. */
function summaryFileTags(preparation: CompactionPreparation, maxFiles = 40): string {
	const modified = [...new Set([...preparation.fileOps.written, ...preparation.fileOps.edited])].sort();
	const read = [...preparation.fileOps.read].filter((file) => !modified.includes(file)).sort();
	const blocks: string[] = [];
	if (read.length > 0) {
		const list = read.slice(0, maxFiles);
		const more = read.length > maxFiles ? `\n[... ${read.length - maxFiles} more files omitted ...]` : "";
		blocks.push(`<read-files>\n${list.join("\n")}${more}\n</read-files>`);
	}
	if (modified.length > 0) {
		const list = modified.slice(0, maxFiles);
		const more = modified.length > maxFiles ? `\n[... ${modified.length - maxFiles} more files omitted ...]` : "";
		blocks.push(`<modified-files>\n${list.join("\n")}${more}\n</modified-files>`);
	}
	return blocks.join("\n\n");
}

export function buildHandoffPrompt(
	preparation: CompactionPreparation,
	focus: string | undefined,
	maxConversationChars = 300_000,
): string {
	const messages = [...preparation.messagesToSummarize, ...preparation.turnPrefixMessages];
	const serialized = truncateMiddle(serializeAgentMessages(messages), maxConversationChars).text;
	const parts: string[] = [HANDOFF_INSTRUCTIONS];
	if (focus) parts.push(`\n<focus>\n${focus}\n</focus>`);
	const files = formatFiles(preparation);
	if (files) parts.push(`\n<files>\n${files}\n</files>`);
	if (preparation.previousSummary) {
		parts.push(`\n<previous-summary>\n${preparation.previousSummary}\n</previous-summary>`);
	}
	parts.push(`\n<conversation>\n${serialized}\n</conversation>`);
	parts.push("\nWrite the handoff document now.");
	return parts.join("\n");
}

export async function buildHandoffCompaction(
	preparation: CompactionPreparation,
	ctx: Pick<ExtensionContext, "model" | "modelRegistry" | "thinkingLevel">,
	config: HandoffConfig,
	focus: string | undefined,
	signal: AbortSignal,
): Promise<CompactionResult> {
	const model = resolveConfiguredModel(ctx, config.model, "handoff");
	const messages = [...preparation.messagesToSummarize, ...preparation.turnPrefixMessages];
	const oldTokens = estimateAgentMessagesTokens(messages);
	const prompt = buildHandoffPrompt(preparation, focus);
	const response = await ctx.modelRegistry.streamSimple(
		model,
		{
			systemPrompt: "You write concise, accurate handoff briefings for coding agents.",
			messages: [
				{
					role: "user",
					content: [{ type: "text", text: prompt }],
					timestamp: Date.now(),
				},
			],
		},
		{
			maxTokens: config.maxOutputTokens,
			signal,
			cacheRetention: "none",
			sessionId: uuidv7(),
		},
	).result();
	signal.throwIfAborted();
	if (response.stopReason === "error" || response.stopReason === "aborted") {
		throw new Error(response.errorMessage ?? "handoff request failed");
	}
	if (response.stopReason === "length") {
		throw new Error("handoff document was truncated at the output limit");
	}
	if (response.content.some((block) => block.type === "toolCall")) {
		throw new Error("handoff request attempted to call a tool");
	}
	const summary = assistantText(response).trim();
	if (!summary) throw new Error("handoff request returned an empty document");
	const files = summaryFileTags(preparation);
	const finalSummary = files ? `${summary}\n\n${files}` : summary;
	const summaryTokens = Math.ceil(finalSummary.length / 4);
	return {
		summary: finalSummary,
		firstKeptEntryId: preparation.firstKeptEntryId,
		tokensBefore: preparation.tokensBefore,
		estimatedTokensAfter: preparation.settings.keepRecentTokens + summaryTokens,
		usage: response.usage,
		details: {
			multiCompact: {
				method: "handoff",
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
