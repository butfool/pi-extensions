export interface SanitizeOptions {
	maxChars: number;
}

export interface SanitizedTitle {
	ok: boolean;
	title?: string;
	reason?: string;
}

const ANSI_ESCAPE_PATTERN = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1B\\))/g;
const CONTROL_PATTERN = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u0080-\u009F]/g;
const MARKDOWN_LINK_PATTERN = /\[([^\]]+)]\(([^)]+)\)/g;
const CAMEL_BOUNDARY_PATTERN = /([a-z0-9])([A-Z])/g;
const ACRONYM_BOUNDARY_PATTERN = /([A-Z]+)([A-Z][a-z])/g;
const WORD_SEPARATOR_PATTERN = /[^A-Za-z0-9]+/;
const CARD_ICON_MAX_CODEPOINTS = 8;
const CARD_CODE_MAX = 8;
/** `<CODE>: <Title>`; a legacy `<icon> <CODE>: <Title>` prefix is tolerated and dropped. */
const CARD_LINE_PATTERN = /^(?:(\S+?)(?:\s*[:：]\s*|\s+))?([A-Za-z0-9]+)\s*[:：]\s*(.*)$/u;

function stripWrapping(value: string): string {
	let output = value.trim();
	const pairs: Array<[string, string]> = [
		["```", "```"],
		["`", "`"],
		['"', '"'],
		["'", "'"],
		["“", "”"],
		["‘", "’"],
		["**", "**"],
		["__", "__"],
		["*", "*"],
		["_", "_"],
		["~~", "~~"],
	];

	let changed = true;
	while (changed) {
		changed = false;
		for (const [start, end] of pairs) {
			if (output.startsWith(start) && output.endsWith(end) && output.length >= start.length + end.length) {
				output = output.slice(start.length, output.length - end.length).trim();
				changed = true;
			}
		}
	}

	return output.replace(/^[`"'“”‘’*_~\s]+|[`"'“”‘’*_~\s]+$/g, "").trim();
}

function cleanCandidate(candidate: string): string {
	let output = candidate.replace(ANSI_ESCAPE_PATTERN, "").replace(CONTROL_PATTERN, "").trim();
	if (!output || /^```[a-zA-Z0-9_-]*$/.test(output)) {
		return "";
	}

	output = output.replace(MARKDOWN_LINK_PATTERN, "$1");
	output = output.replace(/^#{1,6}\s+/, "");
	output = output.replace(/^[-*+]\s+/, "");
	output = output.replace(/^\d+[.)]\s+/, "");
	output = output.replace(/^>\s+/, "");
	output = stripWrapping(output);
	output = output.replace(/[`"'“”‘’]/g, "");
	output = output.replace(/[\r\n]+/g, " ");
	output = output.replace(/\s+/g, " ").trim();
	return stripWrapping(output);
}

function checkOptions(options: SanitizeOptions): string | undefined {
	if (!Number.isInteger(options.maxChars) || options.maxChars <= 0) {
		return "maxChars must be a positive integer.";
	}
	return undefined;
}
function isCardIcon(icon: string): boolean {
	let codepoints = 0;
	for (const char of icon) {
		if (char.charCodeAt(0) < 0x80 || ++codepoints > CARD_ICON_MAX_CODEPOINTS) {
			return false;
		}
	}
	return codepoints > 0;
}

function fitCardCode(raw: string): string {
	const code = raw.trim().toUpperCase();
	if (code.length <= CARD_CODE_MAX) {
		return code;
	}
	return (code[0] + code.slice(1).replace(/[AEIOU]/g, "")).slice(0, CARD_CODE_MAX);
}

/**
 * Parse a generated title card in `<CODE>: <Title>` form. A legacy leading
 * icon (`<icon> <CODE>: <Title>` or `<icon>: <CODE>: <Title>`) is tolerated
 * and dropped, as are full-width colons.
 */
function parseTitleCard(value: string): { code: string; title: string } | undefined {
	const match = CARD_LINE_PATTERN.exec(value.trim());
	if (!match) {
		return undefined;
	}
	const icon = match[1]?.trim();
	const code = fitCardCode(match[2]!);
	const title = match[3]!.trim();
	if ((icon && !isCardIcon(icon)) || !code) {
		return undefined;
	}
	return { code, title };
}

/**
 * Returns the formatted card, `null` when a valid icon/CODE prefix carries a
 * Title that cannot be rendered as PascalCase, and `undefined` when the input
 * is not in card form.
 */
function firstCardTitle(input: string, maxChars: number): string | null | undefined {
	const normalized = input.replace(ANSI_ESCAPE_PATTERN, "").replace(CONTROL_PATTERN, "");
	for (const candidate of normalized.split(/[\r\n]+/)) {
		const cleaned = cleanCandidate(candidate);
		if (!cleaned) {
			continue;
		}
		const card = parseTitleCard(cleaned);
		if (!card) {
			continue;
		}
		const title = toPascalTitle(card.title, maxChars);
		if (!title) {
			return null;
		}
		return `${card.code}: ${title}`;
	}
	return undefined;
}

/**
 * Returns the first line that survives `transform`. Lines that clean up to
 * nothing, or that `transform` cannot render (e.g. CJK text under
 * `toPascalCase`), are skipped so a later line can still yield a title.
 */
function firstCandidateTitle(
	input: string,
	transform: (cleaned: string) => string,
): string | undefined {
	const normalized = input.replace(ANSI_ESCAPE_PATTERN, "").replace(CONTROL_PATTERN, "");
	for (const candidate of normalized.split(/[\r\n]+/)) {
		const cleaned = cleanCandidate(candidate);
		if (!cleaned) {
			continue;
		}
		const title = transform(cleaned);
		if (title) {
			return title;
		}
	}

	const cleaned = cleanCandidate(normalized);
	if (!cleaned) {
		return undefined;
	}
	return transform(cleaned) || undefined;
}

function splitWords(value: string): string[] {
	return value
		.replace(CAMEL_BOUNDARY_PATTERN, "$1 $2")
		.replace(ACRONYM_BOUNDARY_PATTERN, "$1 $2")
		.split(WORD_SEPARATOR_PATTERN)
		.filter(Boolean);
}

function capitalizeWord(word: string): string {
	return word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * Renders text as an UpperCamelCase (PascalCase) ASCII name, e.g.
 * "debug page not found" and "debugPageNotFound" both become "DebugPageNotFound".
 * Characters outside [A-Za-z0-9] act as word separators, so CJK-only input
 * yields an empty string and callers can fall through to another candidate.
 */
export function toPascalCase(value: string): string {
	return splitWords(value).map(capitalizeWord).join("");
}

function truncateChars(value: string, maxChars: number): string {
	const chars = Array.from(value);
	if (chars.length <= maxChars) {
		return value;
	}
	return chars.slice(0, maxChars).join("").trimEnd();
}

function truncateWords(words: readonly string[], maxChars: number): string {
	const kept: string[] = [];
	let length = 0;
	for (const word of words) {
		if (length + word.length > maxChars) {
			break;
		}
		kept.push(word);
		length += word.length;
	}

	if (kept.length > 0) {
		return kept.join("");
	}
	return Array.from(words[0] ?? "").slice(0, maxChars).join("");
}

function toPascalTitle(cleaned: string, maxChars: number): string {
	const words = splitWords(cleaned).map(capitalizeWord);
	return words.length > 0 ? truncateWords(words, maxChars) : "";
}

/**
 * Sanitizes an auto-generated title into an English UpperCamelCase name.
 * Any language in, ASCII PascalCase out.
 */
export function sanitizeTitle(input: unknown, options: SanitizeOptions): SanitizedTitle {
	if (typeof input !== "string") {
		return { ok: false, reason: "Title is not a string." };
	}
	const optionError = checkOptions(options);
	if (optionError) {
		return { ok: false, reason: optionError };
	}

	const cardTitle = firstCardTitle(input, options.maxChars);
	if (cardTitle === null) {
		return { ok: false, reason: "Title is empty after sanitization." };
	}
	if (cardTitle) {
		return { ok: true, title: cardTitle };
	}
	const title = firstCandidateTitle(input, (cleaned) =>
		toPascalTitle(cleaned, options.maxChars),
	);
	return title
		? { ok: true, title }
		: { ok: false, reason: "Title is empty after sanitization." };
}

/**
 * Sanitizes a user-supplied `/rename-title <text>` title. Manual titles are
 * used as written - including spaces and non-Latin scripts - and only lose
 * control characters, markdown wrappers and the maxChars overflow.
 */
export function sanitizeLiteralTitle(input: unknown, options: SanitizeOptions): SanitizedTitle {
	if (typeof input !== "string") {
		return { ok: false, reason: "Title is not a string." };
	}
	const optionError = checkOptions(options);
	if (optionError) {
		return { ok: false, reason: optionError };
	}

	const title = firstCandidateTitle(input, (cleaned) =>
		truncateChars(cleaned, options.maxChars),
	);
	return title
		? { ok: true, title }
		: { ok: false, reason: "Title is empty after sanitization." };
}
