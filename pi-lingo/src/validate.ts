import type { ReviewFormat } from "./config.ts";

export interface Correction {
	original: string;
	corrected: string;
	reason: string;
	rule: string;
}

export interface ReviewResult {
	corrections: Correction[];
}

export class ReviewOutputError extends Error {
	readonly issues: string[];

	constructor(issues: string[]) {
		super(issues[0] ?? "The review output failed validation.");
		this.name = "ReviewOutputError";
		this.issues = issues;
	}
}

const ALLOWED_ROOT = new Set(["summary", "corrections"]);
const CORRECTION_FIELDS = ["original", "corrected", "reason", "rule"] as const;
type CorrectionField = (typeof CORRECTION_FIELDS)[number];

const FIELD_LINE = /^(?:\*\*)?\s*(original|corrected|reason|rule)\s*(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.*)$/iu;
const LIST_MARKER = /^[-*\u2022]\s+/u;
const HEADER_NOISE = /[*#:_`-]/gu;

export interface ReviewParseOptions {
	format?: ReviewFormat;
	/** Rules whose corrections must turn Chinese spans into English text. */
	translationRules?: readonly string[];
	/** Rules whose corrections must leave Chinese text untouched. */
	chineseLockedRules?: readonly string[];
}

export function parseReviewOutput(
	raw: string,
	prompt: string,
	allowsChineseChanges: boolean,
	allowedRules: readonly string[] = [],
	options: ReviewParseOptions = {},
): ReviewResult {
	if (options.format === "lines") {
		return parseReviewLines(raw, prompt, allowsChineseChanges, allowedRules, options);
	}
	return parseJsonOutput(raw, prompt, allowsChineseChanges, allowedRules, options);
}

function parseJsonOutput(
	raw: string,
	prompt: string,
	allowsChineseChanges: boolean,
	allowedRules: readonly string[],
	options: ReviewParseOptions,
): ReviewResult {
	const json = stripFence(raw);
	let parsed: unknown;
	try {
		parsed = JSON.parse(json);
	} catch {
		throw new ReviewOutputError(["$: output must be valid JSON"]);
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new ReviewOutputError(["$: expected object"]);
	}
	const root = parsed as Record<string, unknown>;
	const issues: string[] = [];
	for (const key of Object.keys(root)) {
		if (!ALLOWED_ROOT.has(key)) issues.push(`$.${key}: unexpected field`);
	}
	if (!("corrections" in root)) issues.push("$.corrections: required field is missing");
	if ("summary" in root && root.summary !== null && typeof root.summary !== "string") {
		issues.push("$.summary: expected string or null");
	}
	if (typeof root.summary === "string" && root.summary.trim() === "\u2014") {
		issues.push("$.summary: must not be a single em-dash");
	}
	if (!Array.isArray(root.corrections)) {
		if ("corrections" in root) issues.push("$.corrections: expected array");
		throw new ReviewOutputError(issues);
	}

	const corrections: Correction[] = [];
	for (const [index, value] of root.corrections.entries()) {
		const path = `$.corrections[${index}]`;
		if (!value || typeof value !== "object" || Array.isArray(value)) {
			issues.push(`${path}: expected object`);
			continue;
		}
		const item = value as Record<string, unknown>;
		for (const key of Object.keys(item)) {
			if (!CORRECTION_FIELDS.includes(key as CorrectionField)) {
				issues.push(`${path}.${key}: unexpected field`);
			}
		}
		for (const field of CORRECTION_FIELDS) {
			if (!(field in item)) issues.push(`${path}.${field}: required field is missing`);
			else if (typeof item[field] !== "string") issues.push(`${path}.${field}: expected string`);
		}
		if (CORRECTION_FIELDS.every((field) => typeof item[field] === "string")) {
			corrections.push({
				original: item.original as string,
				corrected: item.corrected as string,
				reason: item.reason as string,
				rule: item.rule as string,
			});
		}
	}
	if (issues.length > 0) throw new ReviewOutputError(issues);

	return {
		corrections: checkCorrections(
			corrections,
			prompt,
			allowsChineseChanges,
			allowedRules,
			(index) => `$.corrections[${index}]`,
			options,
		),
	};
}

export function parseReviewLines(
	raw: string,
	prompt: string,
	allowsChineseChanges: boolean,
	allowedRules: readonly string[] = [],
	options: ReviewParseOptions = {},
): ReviewResult {
	interface Draft {
		fields: Partial<Record<CorrectionField, string>>;
		line: number;
	}

	const issues: string[] = [];
	const drafts: Draft[] = [];
	let current: Draft | undefined;
	let lastField: CorrectionField | undefined;
	let sawClear = false;

	for (const [index, rawLine] of stripFence(raw).split(/\r?\n/u).entries()) {
		const lineNo = index + 1;
		const line = rawLine.trim();
		if (!line) continue;
		const header = line.replace(HEADER_NOISE, "").trim().toUpperCase();
		if (header === "FIX") {
			current = { fields: {}, line: lineNo };
			drafts.push(current);
			lastField = undefined;
			continue;
		}
		if (header === "END") {
			current = undefined;
			lastField = undefined;
			continue;
		}
		if (header === "CLEAR") {
			sawClear = true;
			continue;
		}
		const fieldLine = FIELD_LINE.exec(line.replace(LIST_MARKER, "").trim());
		if (fieldLine) {
			const field = fieldLine[1]!.toLowerCase() as CorrectionField;
			if (!current || field in current.fields) {
				current = { fields: {}, line: lineNo };
				drafts.push(current);
			}
			current.fields[field] = (fieldLine[2] ?? "").trim();
			lastField = field;
			continue;
		}
		if (current && lastField) {
			current.fields[lastField] = `${current.fields[lastField] ?? ""}\n${rawLine}`;
			continue;
		}
		issues.push(`line ${lineNo}: unexpected line "${truncate(line)}"`);
	}

	if (drafts.length === 0 && sawClear && issues.length === 0) return { corrections: [] };
	if (drafts.length === 0) {
		if (issues.length === 0) issues.push("output is empty; return CLEAR when there are no issues");
		throw new ReviewOutputError(issues);
	}

	const corrections: Correction[] = [];
	for (const [index, draft] of drafts.entries()) {
		const path = `correction ${index + 1} (line ${draft.line})`;
		if (!("rule" in draft.fields) && allowedRules.length === 1) {
			draft.fields.rule = allowedRules[0]!.trim();
		}
		for (const field of CORRECTION_FIELDS) {
			if (!(field in draft.fields)) issues.push(`${path}.${field}: required field is missing`);
		}
		if (CORRECTION_FIELDS.every((field) => field in draft.fields)) {
			corrections.push({
				original: draft.fields.original!,
				corrected: draft.fields.corrected!,
				reason: draft.fields.reason!,
				rule: draft.fields.rule!,
			});
		}
	}
	if (issues.length > 0) throw new ReviewOutputError(issues);

	return {
		corrections: checkCorrections(
			corrections,
			prompt,
			allowsChineseChanges,
			allowedRules,
			(index) => `correction ${index + 1}`,
			options,
		),
	};
}

function checkCorrections(
	corrections: Correction[],
	prompt: string,
	allowsChineseChanges: boolean,
	allowedRules: readonly string[],
	label: (index: number) => string,
	options: ReviewParseOptions,
): Correction[] {
	const issues: string[] = [];
	const rules = new Map(allowedRules.map((name) => [name.trim().toLowerCase(), name]));
	const translationSet = new Set((options.translationRules ?? []).map((name) => name.trim().toLowerCase()));
	const chineseLockedSet = new Set((options.chineseLockedRules ?? []).map((name) => name.trim().toLowerCase()));
	const checked: Correction[] = [];
	for (const [index, correction] of corrections.entries()) {
		const path = label(index);
		const original = correction.original.trim();
		const corrected = correction.corrected.trim();
		const reason = correction.reason.trim();
		const rule = correction.rule.trim();
		const canonicalRule = rules.get(rule.toLowerCase());
		if (!original) issues.push(`${path}.original: must not be empty`);
		if (!corrected) issues.push(`${path}.corrected: must not be empty`);
		if (!reason) issues.push(`${path}.reason: must not be empty`);
		if (!rule) issues.push(`${path}.rule: must not be empty`);
		else if (rules.size > 0 && !canonicalRule) {
			issues.push(`${path}.rule: must be one of ${allowedRules.join(", ")}`);
		}
		if (original && !prompt.includes(original)) {
			issues.push(`${path}.original: must occur in the reviewed input`);
		}
		if (original && original === corrected) {
			issues.push(`${path}.corrected: must differ from original`);
		}
		const canonicalRuleName = canonicalRule ?? rule;
		const ruleKey = canonicalRuleName.trim().toLowerCase();
		const chineseChanged = hanCharacters(original) !== hanCharacters(corrected);
		if (chineseChanged) {
			if (!allowsChineseChanges) {
				issues.push(
					`${path}.corrected: must preserve Chinese text when Chinese translation is disabled`,
				);
			} else if (chineseLockedSet.has(ruleKey)) {
				issues.push(`${path}.corrected: ${canonicalRuleName} must not rewrite Chinese text`);
			}
		}
		if (translationSet.has(ruleKey) && hanCharacters(original) !== "") {
			if (hanCharacters(corrected) !== "") {
				issues.push(
					`${path}.corrected: ${canonicalRuleName} must replace the Chinese text with English, with no Chinese characters left`,
				);
			} else if (!/[A-Za-z]/.test(corrected)) {
				issues.push(`${path}.corrected: ${canonicalRuleName} must write an English translation`);
			}
		}
		checked.push({
			original: correction.original,
			corrected: correction.corrected,
			reason: correction.reason,
			rule: canonicalRuleName,
		});
	}
	if (issues.length > 0) throw new ReviewOutputError(issues);
	return checked;
}

function stripFence(raw: string): string {
	const trimmed = raw.trim();
	const fenced = trimmed.match(/^```(?:json|text)?\s*([\s\S]*?)\s*```$/iu);
	return fenced?.[1]?.trim() ?? trimmed;
}

function truncate(value: string, limit = 60): string {
	return value.length > limit ? `${value.slice(0, limit)}\u2026` : value;
}

function hanCharacters(value: string): string {
	return [...value]
		.filter((char) => {
			const code = char.codePointAt(0) ?? 0;
			return (
				(code >= 0x3400 && code <= 0x4dbf) ||
				(code >= 0x4e00 && code <= 0x9fff) ||
				(code >= 0xf900 && code <= 0xfaff)
			);
		})
		.join("");
}
