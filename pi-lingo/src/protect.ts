import { lexer, type Token, type Tokens } from "marked";
import type { LingoConfig, ProtectionCategory } from "./config.ts";

export interface MaskedSpan {
	placeholder: string;
	value: string;
	category: ProtectionCategory;
}

export interface MaskResult {
	text: string;
	spans: MaskedSpan[];
}

interface Span {
	start: number;
	end: number;
	category: ProtectionCategory;
	priority: number;
}

const OPEN = "\u27E6";
const CLOSE = "\u27E7";

const PRIORITY: Record<ProtectionCategory, number> = {
	code: 0,
	injected: 1,
	path: 2,
	url: 3,
	email: 4,
	identifier: 5,
};

export function maskPrompt(prompt: string, config: LingoConfig): MaskResult {
	if (!config.protection.enabled || config.protection.categories.length === 0) {
		return { text: prompt, spans: [] };
	}
	const enabled = new Set(config.protection.categories);
	const spans = resolveSpans(collectSpans(prompt, enabled));
	const labeled = spans.map((span, index) => ({
		...span,
		placeholder: `${OPEN}${label(span.category)}_${index + 1}${CLOSE}`,
	}));
	let text = prompt;
	for (const span of [...labeled].reverse()) {
		text = text.slice(0, span.start) + span.placeholder + text.slice(span.end);
	}
	return {
		text,
		spans: labeled.map((span) => ({
			placeholder: span.placeholder,
			value: prompt.slice(span.start, span.end),
			category: span.category,
		})),
	};
}

export function restoreText(text: string, spans: MaskedSpan[]): string {
	let restored = text;
	for (const span of spans) {
		restored = restored.split(span.placeholder).join(span.value);
	}
	return restored;
}

export function missingPlaceholders(original: string, corrected: string, spans: MaskedSpan[]): string[] {
	return spans
		.filter((span) => original.includes(span.placeholder) && !corrected.includes(span.placeholder))
		.map((span) => span.placeholder);
}

function collectSpans(prompt: string, enabled: Set<ProtectionCategory>): Span[] {
	const spans: Span[] = [];
	if (enabled.has("code")) spans.push(...markdownCodeSpans(prompt));
	if (enabled.has("injected")) spans.push(...matchSpans(prompt, injectedPattern(), "injected"));
	if (enabled.has("url")) spans.push(...matchSpans(prompt, /https?:\/\/[^\s<>"']+/gu, "url"));
	if (enabled.has("email")) {
		spans.push(...matchSpans(prompt, /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, "email"));
	}
	if (enabled.has("path")) spans.push(...pathSpans(prompt));
	if (enabled.has("identifier")) spans.push(...identifierSpans(prompt));
	return spans;
}

function markdownCodeSpans(prompt: string): Span[] {
	const spans: Span[] = [];
	const visit = (tokens: Token[], rangeStart: number, rangeEnd: number): void => {
		let local = rangeStart;
		for (const token of tokens) {
			const raw = token.raw ?? "";
			if (!raw) continue;
			const start = prompt.indexOf(raw, local);
			if (start < 0 || start >= rangeEnd) continue;
			const end = start + raw.length;
			if (token.type === "code" || token.type === "codespan") {
				spans.push({ start, end, category: "code", priority: PRIORITY.code });
			} else {
				const nested = nestedTokens(token);
				if (nested.length > 0) visit(nested, start, end);
			}
			local = end;
		}
	};
	visit(lexer(prompt), 0, prompt.length);
	return spans;
}

function nestedTokens(token: Token): Token[] {
	if ("tokens" in token && Array.isArray(token.tokens)) return token.tokens;
	if (token.type === "list") {
		return (token as Tokens.List).items.flatMap((item) => item.tokens ?? []);
	}
	if (token.type === "table") {
		const table = token as Tokens.Table;
		return [
			...table.header.flatMap((cell) => cell.tokens ?? []),
			...table.rows.flatMap((row) => row.flatMap((cell) => cell.tokens ?? [])),
		];
	}
	return [];
}

function injectedPattern(): RegExp {
	return /<system-reminder>[\s\S]*?<\/system-reminder>|<command-[a-z0-9-]+>[\s\S]*?<\/command-[a-z0-9-]+>|\[Image:[^\]]*\]/giu;
}

function pathSpans(prompt: string): Span[] {
	const pattern =
		/(?:^|[\s"'`(])((?:~|\.{1,2})?\/(?:[^\s"'`)]+)|(?:[A-Za-z]:\\[^\s"'`)]+))/gu;
	const spans: Span[] = [];
	for (const match of prompt.matchAll(pattern)) {
		const value = match[1];
		if (!value || value.length < 2) continue;
		const start = (match.index ?? 0) + match[0].indexOf(value);
		spans.push({ start, end: start + value.length, category: "path", priority: PRIORITY.path });
	}
	return spans;
}

function identifierSpans(prompt: string): Span[] {
	const pattern = /\b(?:[A-Za-z]+[A-Z][A-Za-z0-9]*|[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+)\b/gu;
	return matchSpans(prompt, pattern, "identifier");
}

function matchSpans(prompt: string, pattern: RegExp, category: ProtectionCategory): Span[] {
	const spans: Span[] = [];
	for (const match of prompt.matchAll(pattern)) {
		const value = match[0];
		if (!value) continue;
		const start = match.index ?? 0;
		spans.push({ start, end: start + value.length, category, priority: PRIORITY[category] });
	}
	return spans;
}

function resolveSpans(spans: Span[]): Span[] {
	const ordered = [...spans].sort((left, right) => {
		if (left.priority !== right.priority) return left.priority - right.priority;
		if (left.start !== right.start) return left.start - right.start;
		return right.end - left.end;
	});
	const kept: Span[] = [];
	for (const span of ordered) {
		if (span.end <= span.start) continue;
		if (kept.some((other) => span.start < other.end && span.end > other.start)) continue;
		kept.push(span);
	}
	return kept.sort((left, right) => left.start - right.start);
}

function label(category: ProtectionCategory): string {
	switch (category) {
		case "code":
			return "CODE";
		case "url":
			return "URL";
		case "path":
			return "PATH";
		case "email":
			return "EMAIL";
		case "identifier":
			return "IDENT";
		case "injected":
			return "BLOCK";
	}
}
