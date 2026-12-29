import type { AgentToolResult, ExtensionAPI, ExtensionToolContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { contentToText } from "./messages.ts";

export interface RecallEntry {
	id: string;
	role: string;
	text: string;
}

export function collectRecallEntries(entries: SessionEntry[]): RecallEntry[] {
	const result: RecallEntry[] = [];
	for (const entry of entries) {
		if (entry.type === "message") {
			const message = entry.message;
			if (message.role === "user") {
				result.push({ id: entry.id, role: "user", text: contentToText(message.content) });
			} else if (message.role === "assistant") {
				result.push({ id: entry.id, role: "assistant", text: contentToText(message.content) });
			} else if (message.role === "toolResult") {
				const header = `[tool result: ${message.toolName}${message.isError ? " (error)" : ""}]`;
				result.push({ id: entry.id, role: "toolResult", text: `${header}\n${contentToText(message.content)}` });
			}
			continue;
		}
		if (entry.type === "custom_message") {
			result.push({ id: entry.id, role: "custom", text: contentToText(entry.content) });
			continue;
		}
		if (entry.type === "branch_summary") {
			result.push({ id: entry.id, role: "branch_summary", text: entry.summary });
			continue;
		}
		if (entry.type === "compaction") {
			result.push({ id: entry.id, role: "compaction", text: entry.summary });
		}
	}
	return result;
}

export function readRecallEntry(entries: RecallEntry[], entryId: string, maxChars = 20_000): string {
	const entry = entries.find((candidate) => candidate.id === entryId);
	if (!entry) return `No session entry found with id ${entryId}.`;
	const bounded =
		entry.text.length <= maxChars
			? entry.text
			: `${entry.text.slice(0, maxChars)}\n[... ${entry.text.length - maxChars} more characters ...]`;
	return `Entry ${entry.id} (${entry.role}):\n${bounded}`;
}

export function searchRecallEntries(
	entries: RecallEntry[],
	query: string,
	limit = 5,
	contextChars = 600,
): string {
	const needle = query.trim().toLowerCase();
	if (!needle) return "Provide a non-empty query or an entryId.";
	const matches: string[] = [];
	let totalMatches = 0;
	for (const entry of entries) {
		const haystack = entry.text.toLowerCase();
		let from = 0;
		while (matches.length < limit) {
			const index = haystack.indexOf(needle, from);
			if (index === -1) break;
			totalMatches++;
			if (matches.length < limit) {
				const start = Math.max(0, index - Math.floor(contextChars / 2));
				const end = Math.min(entry.text.length, index + needle.length + Math.floor(contextChars / 2));
				const snippet = entry.text
					.slice(start, end)
					.replace(/\s+/g, " ")
					.trim();
				const prefix = start > 0 ? "..." : "";
				const suffix = end < entry.text.length ? "..." : "";
				matches.push(`- ${entry.id} (${entry.role}): ${prefix}${snippet}${suffix}`);
			}
			from = index + Math.max(1, needle.length);
			if (matches.length >= limit) break;
		}
		if (matches.length >= limit) break;
	}
	if (matches.length === 0) return `No session entries matched ${JSON.stringify(query)}.`;
	return `Matches for ${JSON.stringify(query)} (${matches.length}${totalMatches > limit ? ` of at least ${totalMatches}` : ""}):\n${matches.join("\n")}`;
}

export function registerRecallTool(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "compact_recall",
		label: "Compact Recall",
		description:
			"Search or read original session entries that were hidden by compaction. Use this to recover exact earlier details by text query or entry id.",
		promptSnippet: "Recover exact earlier session content hidden by compaction",
		parameters: Type.Object({
			query: Type.Optional(Type.String({ description: "Text to search for (case-insensitive)" })),
			entryId: Type.Optional(Type.String({ description: "Read the full original entry with this session entry id" })),
			limit: Type.Optional(
				Type.Integer({ minimum: 1, maximum: 20, description: "Maximum number of matches to return (default 5)" }),
			),
		}),
		async execute(
			_toolCallId: string,
			params: { query?: string; entryId?: string; limit?: number },
			_signal: AbortSignal | undefined,
			_onUpdate: unknown,
			ctx: ExtensionToolContext,
		): Promise<AgentToolResult<unknown>> {
			const entries = collectRecallEntries(ctx.sessionManager.getBranch());
			if (params.entryId) {
				return {
					content: [{ type: "text", text: readRecallEntry(entries, params.entryId) }],
					details: { entryId: params.entryId },
				};
			}
			if (!params.query) {
				return {
					content: [{ type: "text", text: "Provide either query or entryId." }],
					details: { error: true },
				};
			}
			return {
				content: [
					{
						type: "text",
						text: searchRecallEntries(entries, params.query, params.limit ?? 5),
					},
				],
				details: { query: params.query, limit: params.limit ?? 5 },
			};
		},
	});
}
