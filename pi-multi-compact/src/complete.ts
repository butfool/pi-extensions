import type { AutocompleteItem, AutocompleteProvider } from "@earendil-works/pi-tui";
import { ALL_METHODS } from "./strategy.ts";
import type { MethodName } from "./types.ts";

export const METHOD_DESCRIPTIONS: Record<MethodName, string> = {
	shake: "Local mechanical checkpoint (no model call)",
	snapcompact: "Bitmap-frame archive for vision models (no model call)",
	handoff: "Structured LLM handoff document",
	soft: "Pi native LLM structured summary",
	remote: "Codex remote compaction via OpenAI or Magpie",
};

const FOCUS_METHODS = new Set<MethodName>(["handoff", "soft"]);

/** Complete `/compact <method>` while the first argument token is being typed. */
export function completeCompactArguments(argumentText: string): AutocompleteItem[] | null {
	if (/\s/.test(argumentText)) return null;
	const lower = argumentText.toLowerCase();
	const matches = ALL_METHODS.filter((method) => method.startsWith(lower));
	if (matches.length === 0) return null;
	return matches.map((method) => ({
		value: FOCUS_METHODS.has(method) ? `${method} ` : method,
		label: method,
		description: METHOD_DESCRIPTIONS[method],
	}));
}

export function wrapCompactAutocomplete(current: AutocompleteProvider): AutocompleteProvider {
	return {
		...(current.triggerCharacters ? { triggerCharacters: current.triggerCharacters } : {}),
		async getSuggestions(lines, cursorLine, cursorCol, options) {
			const beforeCursor = (lines[cursorLine] ?? "").slice(0, cursorCol);
			const commandText = beforeCursor.trimStart();
			if (commandText === "/compact" || commandText.startsWith("/compact ")) {
				if (commandText.startsWith("/compact ")) {
					const argumentText = commandText.slice("/compact ".length);
					const items = completeCompactArguments(argumentText);
					if (items) return { items, prefix: argumentText };
				}
				return current.getSuggestions(lines, cursorLine, cursorCol, options);
			}
			return current.getSuggestions(lines, cursorLine, cursorCol, options);
		},
		applyCompletion(lines, cursorLine, cursorCol, item, prefix) {
			return current.applyCompletion(lines, cursorLine, cursorCol, item, prefix);
		},
		shouldTriggerFileCompletion(lines, cursorLine, cursorCol) {
			return current.shouldTriggerFileCompletion?.(lines, cursorLine, cursorCol) ?? true;
		},
	};
}
