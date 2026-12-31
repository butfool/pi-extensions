import type { LingoConfig, PolicyMode } from "./config.ts";

export type PolicyDecision =
	| { action: "review"; prompt: string; reason: string }
	| { action: "skip"; reason: string }
	| { action: "invalid"; reason: string };

export function evaluatePolicy(config: LingoConfig, prompt: string): PolicyDecision {
	const invalid = validatePolicy(config);
	if (invalid) return { action: "invalid", reason: invalid };

	switch (config.policy.mode) {
		case "allPrompts":
			return { action: "review", prompt, reason: "Review every prompt." };
		case "containsCharacters": {
			const hit = config.policy.keywords.find((keyword) => prompt.includes(keyword));
			if (!hit) {
				return {
					action: "skip",
					reason: `The prompt does not contain any configured keyword.`,
				};
			}
			return { action: "review", prompt, reason: `Matched keyword "${hit}".` };
		}
		case "regexGate": {
			const matches = regexMatches(config.policy.regex, prompt);
			if (matches.length === 0) {
				return {
					action: "skip",
					reason: "The prompt does not match the configured regular expression.",
				};
			}
			return { action: "review", prompt, reason: "Matched the configured regular expression." };
		}
		case "regexExtract": {
			const matches = regexMatches(config.policy.regex, prompt);
			if (matches.length !== 1) {
				return {
					action: "skip",
					reason: "The regular expression must match exactly one reviewable fragment.",
				};
			}
			const fragment = matches[0] ?? "";
			if (!fragment.trim()) {
				return { action: "skip", reason: "The extracted review fragment is empty." };
			}
			return { action: "review", prompt: fragment, reason: "Extracted one reviewable fragment." };
		}
		case "englishThreshold": {
			const chars = [...prompt].filter((char) => !/\s/u.test(char));
			if (chars.length === 0) {
				return { action: "skip", reason: "The prompt contains no reviewable text." };
			}
			const english = chars.filter((char) => /[A-Za-z]/.test(char)).length;
			const percentage = (english / chars.length) * 100;
			if (percentage < config.policy.englishThreshold) {
				return {
					action: "skip",
					reason: `English characters are below the configured ${config.policy.englishThreshold}% threshold.`,
				};
			}
			return {
				action: "review",
				prompt,
				reason: `English characters are ${percentage.toFixed(0)}% of the prompt.`,
			};
		}
	}
}

export function validatePolicy(config: LingoConfig): string | undefined {
	const mode: PolicyMode = config.policy.mode;
	if (mode === "containsCharacters" && config.policy.keywords.length === 0) {
		return "Enter at least one trigger keyword.";
	}
	if (mode === "regexGate" || mode === "regexExtract") {
		if (!config.policy.regex.trim()) return "Enter a regular expression.";
		try {
			compileRegex(config.policy.regex);
		} catch (error) {
			return `Invalid regular expression: ${error instanceof Error ? error.message : String(error)}`;
		}
	}
	return undefined;
}

function regexMatches(pattern: string, prompt: string): string[] {
	const expression = compileRegex(pattern);
	const matches: string[] = [];
	for (const match of prompt.matchAll(expression)) {
		matches.push(match[0] ?? "");
	}
	return matches;
}

function compileRegex(pattern: string): RegExp {
	return new RegExp(pattern, "gu");
}
