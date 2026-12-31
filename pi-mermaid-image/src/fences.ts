/**
 * Rewrites closed top-level mermaid fences in assistant Markdown.
 *
 * Recognition uses the same Marked lexer Pi's own Mermaid transformer uses, so
 * info strings, longer closing fences, and fences nested in other blocks follow
 * CommonMark instead of a line regex. A fence is rewritten only once its closing
 * line is present, so partial text during streaming never reaches mmdc.
 */
import { Marked, type Token } from "@earendil-works/pi-tui";

const markdownParser = new Marked();

export type FenceRewriter = (source: string) => string | undefined;

function isMermaid(token: Token): token is Token & { type: "code"; text: string; lang?: string; raw: string } {
	return token.type === "code" && token.lang?.trim().split(/\s+/, 1)[0]?.toLowerCase() === "mermaid";
}

/** True when `raw` ends with a closing fence at least as long as the opener. */
function isClosedFence(raw: string): boolean {
	const lines = raw.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
	const open = /^ {0,3}(`{3,}|~{3,})/.exec(lines[0] ?? "");
	const marker = open?.[1];
	if (!marker || lines.length < 2) return false;
	const close = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}[ \\t]*$`);
	return close.test(lines[lines.length - 1] ?? "");
}

/**
 * The Markdown with every closed top-level mermaid fence `rewrite` returned a string for,
 * or undefined when nothing changed (so the transformer can leave its input alone).
 */
export function rewriteMermaidFences(text: string, rewrite: FenceRewriter): string | undefined {
	if (!/mermaid/i.test(text)) return undefined;
	let changed = false;
	const out = markdownParser
		.lexer(text)
		.map((token) => {
			if (!isMermaid(token) || !isClosedFence(token.raw)) return token.raw;
			const replacement = rewrite(token.text.trim());
			if (replacement === undefined) return token.raw;
			changed = true;
			return token.raw.endsWith("\n") ? `${replacement}\n` : replacement;
		})
		.join("");
	return changed ? out : undefined;
}
