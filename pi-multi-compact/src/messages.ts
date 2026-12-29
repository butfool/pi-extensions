import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, Message, Model } from "@earendil-works/pi-ai";
import { convertToLlm, estimateTokens, serializeConversation } from "@earendil-works/pi-coding-agent";

export type AnyModel = Pick<Model<any>, "provider" | "id" | "input">;

export function isVisionModel(model: { input?: readonly string[] } | undefined): boolean {
	return Array.isArray(model?.input) && model.input.includes("image");
}

export function modelLabel(model: Pick<Model<any>, "provider" | "id"> | undefined): string {
	return model ? `${model.provider}/${model.id}` : "(no model)";
}

export function estimateCharsTokens(chars: number): number {
	return Math.ceil(chars / 4);
}

export function contentToText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (!block || typeof block !== "object") continue;
		const typed = block as Record<string, unknown>;
		if (typed.type === "text" && typeof typed.text === "string") {
			parts.push(typed.text);
		} else if (typed.type === "thinking" && typeof typed.thinking === "string") {
			parts.push(`[thinking] ${typed.thinking}`);
		} else if (typed.type === "toolCall") {
			const name = typeof typed.name === "string" ? typed.name : "tool";
			parts.push(`[tool call] ${name}(${compactValue(typed.arguments)})`);
		} else if (typed.type === "image") {
			parts.push("[image]");
		}
	}
	return parts.join("\n");
}

export function compactValue(value: unknown, limit = 160): string {
	let text: string;
	if (typeof value === "string") {
		text = value;
	} else {
		try {
			text = JSON.stringify(value);
		} catch {
			text = String(value);
		}
	}
	if (text === undefined) text = String(value);
	text = text.replace(/\s+/g, " ").trim();
	return text.length <= limit ? text : `${text.slice(0, limit)}...`;
}

export function toolCallDescription(name: string, args: unknown): string {
	if (args && typeof args === "object" && !Array.isArray(args)) {
		const record = args as Record<string, unknown>;
		const key = ["path", "file_path", "filePath", "command", "cmd", "pattern", "query", "url"].find(
			(candidate) => typeof record[candidate] === "string",
		);
		if (key) return `${name}(${compactValue(record[key])})`;
	}
	return `${name}(${compactValue(args)})`;
}

export function llmMessageText(message: Message): string {
	if (message.role === "system") return contentToText(message.content);
	if (message.role === "user") return contentToText(message.content);
	if (message.role === "assistant") return contentToText(message.content);
	return contentToText(message.content);
}

export function serializeAgentMessages(messages: AgentMessage[]): string {
	return serializeConversation(convertToLlm(messages));
}

export function estimateAgentMessagesTokens(messages: AgentMessage[]): number {
	let total = 0;
	for (const message of messages) total += estimateTokens(message);
	return total;
}

export function assistantText(message: AssistantMessage): string {
	return message.content
		.filter((block): block is { type: "text"; text: string } => block.type === "text")
		.map((block) => block.text)
		.join("\n")
		.trim();
}

export function truncateMiddle(text: string, maxChars: number): { text: string; truncatedChars: number } {
	if (text.length <= maxChars) return { text, truncatedChars: 0 };
	if (maxChars <= 0) return { text: "", truncatedChars: text.length };
	const notice = `\n[... ${text.length - maxChars} characters omitted ...]\n`;
	const budget = Math.max(0, maxChars - notice.length);
	const head = Math.ceil(budget * 0.4);
	const tail = budget - head;
	const result = `${text.slice(0, head)}${notice}${tail > 0 ? text.slice(text.length - tail) : ""}`;
	return { text: result, truncatedChars: text.length - maxChars };
}

export function truncateTail(text: string, maxChars: number): { text: string; truncatedChars: number } {
	if (text.length <= maxChars) return { text, truncatedChars: 0 };
	if (maxChars <= 0) return { text: "", truncatedChars: text.length };
	const omitted = text.length - maxChars;
	const notice = `[... ${omitted} earlier characters omitted ...]\n`;
	const keep = Math.max(0, maxChars - notice.length);
	return { text: `${notice}${text.slice(text.length - keep)}`, truncatedChars: omitted };
}

export function truncateHead(text: string, maxChars: number): { text: string; truncatedChars: number } {
	if (text.length <= maxChars) return { text, truncatedChars: 0 };
	if (maxChars <= 0) return { text: "", truncatedChars: text.length };
	const omitted = text.length - maxChars;
	const notice = `\n[... ${omitted} later characters omitted ...]`;
	const keep = Math.max(0, maxChars - notice.length);
	return { text: `${text.slice(0, keep)}${notice}`, truncatedChars: omitted };
}
