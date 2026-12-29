import type { CompactionResult } from "@earendil-works/pi-coding-agent";
import { compact, convertToLlm } from "@earendil-works/pi-coding-agent";
import type { Message, ToolResultMessage } from "@earendil-works/pi-ai";
import type { ShakeConfig } from "./types.ts";
import {
	compactValue,
	contentToText,
	estimateAgentMessagesTokens,
	estimateCharsTokens,
	toolCallDescription,
	truncateMiddle,
} from "./messages.ts";

type CompactionPreparation = Parameters<typeof compact>[0];

export interface ShakeBuildResult {
	compaction: CompactionResult;
	oldTokens: number;
	summaryTokens: number;
	savingsTokens: number;
}

function sortedFiles(fileOps: CompactionPreparation["fileOps"], maxFiles: number): string[] {
	const modified = new Set([...fileOps.written, ...fileOps.edited]);
	const read = [...fileOps.read].filter((file) => !modified.has(file));
	const entries: string[] = [];
	for (const file of [...new Set([...fileOps.written, ...fileOps.edited])].sort()) {
		entries.push(`${file} (${fileOps.read.has(file) ? "read+write" : "write"})`);
	}
	for (const file of read.sort()) entries.push(`${file} (read)`);
	if (entries.length <= maxFiles) return entries;
	return [...entries.slice(0, maxFiles), `[... ${entries.length - maxFiles} more files omitted ...]`];
}

function toolLedger(messages: Message[], maxLines: number): string[] {
	const calls = new Map<string, string>();
	const lines: string[] = [];
	for (const message of messages) {
		if (message.role === "assistant") {
			for (const block of message.content) {
				if (block.type === "toolCall") {
					calls.set(block.id, toolCallDescription(block.name, block.arguments));
				}
			}
			continue;
		}
		if (message.role !== "toolResult") continue;
		const result = message as ToolResultMessage;
		const description = calls.get(result.toolCallId) ?? result.toolName;
		const text = contentToText(result.content);
		const resultLabel = result.isError ? `ERROR: ${compactValue(text, 120)}` : `ok (${text.length} chars)`;
		lines.push(`- ${description} -> ${resultLabel}`);
	}
	if (maxLines <= 0) return [];
	if (lines.length <= maxLines) return lines;
	const omitted = lines.length - maxLines;
	const kept = lines.slice(lines.length - maxLines);
	return [`[... ${omitted} earlier tool calls omitted ...]`, ...kept];
}

/** Build a deterministic, no-model checkpoint from the messages being summarized. */
export function buildShakeCompaction(
	preparation: CompactionPreparation,
	config: ShakeConfig,
): ShakeBuildResult {
	const allMessages = [...preparation.messagesToSummarize, ...preparation.turnPrefixMessages];
	const llmMessages = convertToLlm(allMessages);
	const oldTokens = estimateAgentMessagesTokens(allMessages);

	const sections: string[] = [];
	sections.push("# Mechanical compaction (shake)");
	sections.push(
		"No model summary was generated. Earlier history was reduced locally by multi-compact shake; the most recent messages remain verbatim after this checkpoint.",
	);
	sections.push(
		"The full original history stays in the session. Use the compact_recall tool to search or read an original entry by id when an exact detail is needed.",
	);
	if (preparation.previousSummary?.trim()) {
		const previous = truncateMiddle(preparation.previousSummary.trim(), Math.min(2000, Math.floor(config.maxLedgerChars / 2))).text;
		sections.push("", "## Previous checkpoint", previous);
	}

	const files = sortedFiles(preparation.fileOps, config.maxFiles);
	if (files.length > 0) {
		sections.push("", "## Files", ...files.map((file) => `- ${file}`));
	}

	const userMessages: string[] = [];
	for (const message of llmMessages) {
		if (message.role !== "user") continue;
		const text = contentToText(message.content).trim();
		if (!text) continue;
		userMessages.push(text);
	}
	const recentUsers = config.keepUserMessages > 0 ? userMessages.slice(-config.keepUserMessages) : [];
	if (recentUsers.length > 0) {
		sections.push("", "## Recent user requests");
		for (const [index, text] of recentUsers.entries()) {
			sections.push(`${index + 1}. ${compactValue(text, 700)}`);
		}
	}

	const ledger = toolLedger(llmMessages, config.maxToolLines);
	if (ledger.length > 0) {
		sections.push("", "## Tool calls and outcomes", ...ledger);
	}

	const assistantNotes: string[] = [];
	for (const message of llmMessages) {
		if (message.role !== "assistant") continue;
		const text = message.content
			.filter((block): block is { type: "text"; text: string } => block.type === "text")
			.map((block) => block.text)
			.join("\n")
			.trim();
		if (text) assistantNotes.push(text);
	}
	const recentNotes = assistantNotes.slice(-3);
	if (recentNotes.length > 0) {
		sections.push("", "## Recent assistant notes");
		for (const note of recentNotes) {
			sections.push(`- ${compactValue(note, 600)}`);
		}
	}

	let summary = sections.join("\n");
	const bounded = truncateMiddle(summary, config.maxLedgerChars);
	summary = bounded.text;
	const summaryTokens = estimateCharsTokens(summary.length);
	const savedTokens = Math.max(0, oldTokens - summaryTokens);

	return {
		compaction: {
			summary,
			firstKeptEntryId: preparation.firstKeptEntryId,
			tokensBefore: preparation.tokensBefore,
			estimatedTokensAfter: preparation.settings.keepRecentTokens + summaryTokens,
			details: {
				multiCompact: {
					method: "shake",
					stats: { oldTokens, summaryTokens, savedTokens },
				},
			},
		},
		oldTokens,
		summaryTokens,
		savingsTokens: savedTokens,
	};
}
