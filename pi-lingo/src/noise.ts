import { lexer } from "marked";

const ACKNOWLEDGEMENTS = new Set([
	"ok",
	"okay",
	"yes",
	"no",
	"y",
	"n",
	"thanks",
	"thank you",
	"thx",
	"\u597d",
	"\u597d\u7684",
	"\u7ee7\u7eed",
	"\u55ef",
	"\u884c",
	"\u6536\u5230",
	"\u8c22\u8c22",
	"\u662f",
	"\u5426",
]);

export function isNoise(prompt: string): boolean {
	const trimmed = prompt.trim();
	if (!trimmed) return true;
	if (trimmed.startsWith("/")) return true;
	if (ACKNOWLEDGEMENTS.has(trimmed.toLowerCase())) return true;
	return !hasReviewableText(trimmed);
}

function hasReviewableText(prompt: string): boolean {
	const tokens = lexer(prompt);
	const stack = [...tokens];
	while (stack.length > 0) {
		const token = stack.pop();
		if (!token) continue;
		if (token.type === "code" || token.type === "codespan" || token.type === "space") continue;
		if ("tokens" in token && Array.isArray(token.tokens)) {
			stack.push(...token.tokens);
			continue;
		}
		if ("text" in token && typeof token.text === "string" && token.text.trim()) return true;
	}
	return false;
}
