import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";
import { convertToLlm } from "@earendil-works/pi-coding-agent";
import { contentToText, truncateMiddle } from "./messages.ts";

export interface CondenseOptions {
	toolResultMaxChars: number;
	toolArgMaxChars: number;
	toolCallMaxChars: number;
	includeThinking: boolean;
}

const ANSI_ESCAPE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const DROPPED_CHAR = /[\p{Cf}\p{Co}\p{Cs}\p{Extended_Pictographic}\u{FE0F}]/u;
const DATA_URL = /data:([A-Za-z][\w.+-]*\/[\w.+-]+(?:;[\w.+-]+=[\w.+-]+)*);base64,([A-Za-z0-9+/=]+)/gi;

// Typographic and pictographic glyphs are written as plain ASCII so the frames never depend on a
// font that carries them (same rewrites Oh My Pi's snapcompact applies before rendering).
const CHAR_REWRITES: Record<string, string> = {
	"\u2018": "'",
	"\u2019": "'",
	"\u201a": "'",
	"\u201b": "'",
	"\u201c": '"',
	"\u201d": '"',
	"\u201e": '"',
	"\u2032": "'",
	"\u2033": '"',
	"\u2039": "<",
	"\u203a": ">",
	"\u2010": "-",
	"\u2011": "-",
	"\u2012": "-",
	"\u2013": "-",
	"\u2014": "-",
	"\u2015": "-",
	"\u2212": "-",
	"\u2044": "/",
	"\u2024": ".",
	"\u2025": "..",
	"\u2026": "...",
	"\u22ef": "...",
	"\u2022": "*",
	"\u2023": "*",
	"\u2043": "-",
	"\u2219": "*",
	"\u25cf": "*",
	"\u25a0": "*",
	"\u25aa": "*",
	"\u2190": "<-",
	"\u2191": "^",
	"\u2192": "->",
	"\u2193": "v",
	"\u2194": "<->",
	"\u21d0": "<=",
	"\u21d2": "=>",
	"\u21d4": "<=>",
	"\u2713": "v",
	"\u2714": "v",
	"\u2717": "x",
	"\u2718": "x",
	"\u2705": "[OK]",
	"\u2611": "[OK]",
	"\u274c": "[FAIL]",
	"\u274e": "[FAIL]",
	"\u2716": "[FAIL]",
	"\u26a0": "[WARN]",
	"\u2139": "[INFO]",
	// Reserve the solid block for the frame newline marker.
	"\u2588": "#",
};

export function elideDataUrls(text: string): string {
	return text.replace(
		DATA_URL,
		(_match: string, mime: string, base64: string) => `[data URL omitted: ${mime}, ${base64.length} base64 chars]`,
	);
}

export function normalizeText(input: string): string {
	const text = input.replace(/\r\n?/g, "\n").replace(/\t/g, "  ").replace(ANSI_ESCAPE, "");
	let out = "";
	for (const ch of text) {
		if (ch === "\n") {
			out += "\n";
			continue;
		}
		const rewritten = CHAR_REWRITES[ch];
		if (rewritten !== undefined) {
			out += rewritten;
			continue;
		}
		const cp = ch.codePointAt(0) ?? 0;
		if (cp < 0x20 || cp === 0x7f) continue;
		if (DROPPED_CHAR.test(ch)) continue;
		out += ch;
	}
	return out;
}

/** Maximum share of rendered characters that may fall outside the glyph set the frames can draw. */
export const MAX_FALLBACK_RATIO = 0.05;

const RENDERABLE_RANGES: ReadonlyArray<readonly [number, number]> = [
	[0x20, 0x7e], // ASCII
	[0xa0, 0x24f], // Latin-1 supplement, Latin extended A/B
	[0x370, 0x3ff], // Greek
	[0x400, 0x4ff], // Cyrillic
	[0x2000, 0x206f], // general punctuation
	[0x2190, 0x21ff], // arrows
	[0x2200, 0x22ff], // mathematical operators
	[0x2500, 0x257f], // box drawing
	[0x25a0, 0x25ff], // geometric shapes
	[0x2800, 0x28ff], // braille
	[0x3000, 0x30ff], // CJK punctuation, kana
	[0x4e00, 0x9fff], // CJK unified ideographs
	[0xac00, 0xd7af], // Hangul syllables
	[0xff00, 0xffef], // fullwidth forms
];

/** Whether the monospace font stack can draw this code point without borrowing an unshaped face. */
export function isRenderableCodePoint(cp: number): boolean {
	if (cp === 0 || cp === 0xfe0f) return true;
	return RENDERABLE_RANGES.some(([start, end]) => cp >= start && cp <= end);
}

export interface Renderability {
	text: string;
	fallbackChars: number;
	totalChars: number;
	fallbackRatio: number;
}

/**
 * Replaces glyphs the frame font stack cannot draw (Arabic, Indic, Thai, unassigned ranges) with `?` and
 * reports how much of the text that affected, mirroring Oh My Pi's renderability scan and `?` rewrite.
 */
export function renderability(text: string): Renderability {
	let out = "";
	let fallbackChars = 0;
	let totalChars = 0;
	for (const ch of text) {
		const cp = ch.codePointAt(0) ?? 0;
		if (cp === 0x0a || cp === 0x20) {
			out += ch;
			continue;
		}
		totalChars++;
		if (isRenderableCodePoint(cp)) {
			out += ch;
			continue;
		}
		fallbackChars++;
		out += "?";
	}
	return { text: out, fallbackChars, totalChars, fallbackRatio: totalChars > 0 ? fallbackChars / totalChars : 0 };
}

/** Text ready for archiving: normalized, base64 data URLs elided, and bounded to maxChars. */
export function condenseText(text: string, maxChars: number): string {
	return truncateMiddle(elideDataUrls(normalizeText(text)), maxChars).text;
}

function formatArguments(args: unknown, maxChars: number): string {
	if (!args || typeof args !== "object" || Array.isArray(args)) {
		return condenseText(String(args), maxChars);
	}
	return Object.entries(args as Record<string, unknown>)
		.map(([key, value]) => {
			let serialized: string;
			try {
				serialized = JSON.stringify(value) ?? "undefined";
			} catch {
				serialized = String(value);
			}
			return `${key}=${condenseText(serialized, maxChars)}`;
		})
		.join(", ");
}

function formatResult(result: ToolResultMessage, options: CondenseOptions): string {
	const text = condenseText(contentToText(result.content), options.toolResultMaxChars).trim();
	const body = result.isError && text ? `[error] ${text}` : text;
	return `<out>\n${body}\n</out>`;
}

function formatToolCall(
	call: ToolCall,
	result: ToolResultMessage | undefined,
	options: CondenseOptions,
	consumed: Set<ToolResultMessage>,
): string {
	const line = condenseText(`${call.name}(${formatArguments(call.arguments, options.toolArgMaxChars)})`, options.toolCallMaxChars);
	if (!result || consumed.has(result)) return line;
	consumed.add(result);
	return `${line}\n${formatResult(result, options)}`;
}

/**
 * Turns the messages being compacted into a compact transcript: one scope prefix per block
 * (`¶user:`, `¶think:`, `¶ai:`, `¶call:`), each tool call carrying its own `<out>` result, and
 * oversized tool traffic elided in place. Mirrors Oh My Pi's snapcompact transcript shape so the
 * archive budget buys conversation instead of a handful of file dumps.
 */
export function condenseConversation(messages: AgentMessage[], options: CondenseOptions): string {
	const llm = convertToLlm(messages);
	const results = new Map<string, ToolResultMessage>();
	for (const message of llm) {
		if (message.role === "toolResult" && message.toolCallId) results.set(message.toolCallId, message);
	}
	const consumed = new Set<ToolResultMessage>();
	const parts: string[] = [];
	const push = (scope: string, body: string): void => {
		const text = body.trim();
		if (text) parts.push(`\u00b6${scope}:\n${text}`);
	};

	for (const message of llm) {
		if (message.role === "user") {
			const text = condenseText(contentToText(message.content), Number.POSITIVE_INFINITY);
			push("user", text);
			continue;
		}
		if (message.role === "assistant") {
			let thinking: string[] = [];
			let replies: string[] = [];
			const flush = (): void => {
				if (thinking.length > 0) push("think", thinking.join("\n"));
				if (replies.length > 0) push("ai", replies.join("\n"));
				thinking = [];
				replies = [];
			};
			for (const block of message.content) {
				if (block.type === "thinking") {
					if (options.includeThinking) thinking.push(block.thinking);
				} else if (block.type === "text") {
					replies.push(block.text);
				} else if (block.type === "toolCall") {
					flush();
					push("call", formatToolCall(block, results.get(block.id), options, consumed));
				}
			}
			flush();
			continue;
		}
		if (message.role === "toolResult") {
			if (consumed.has(message)) continue;
			consumed.add(message);
			push("call", formatResult(message, options));
		}
	}
	return parts.join("\n\n");
}
