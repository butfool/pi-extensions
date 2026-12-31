import fs from "node:fs";
import path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

export type PolicyMode =
	| "allPrompts"
	| "containsCharacters"
	| "regexGate"
	| "regexExtract"
	| "englishThreshold";

export type ProtectionCategory =
	| "code"
	| "url"
	| "path"
	| "email"
	| "identifier"
	| "injected";

export type ReviewFormat = "json" | "lines";

export interface CustomRule {
	id: string;
	name: string;
	description: string;
	enabled: boolean;
}

export interface LingoConfig {
	enabled: boolean;
	model: { provider: string; id: string };
	outputFormat: ReviewFormat;
	timeoutMs: number;
	skipNoise: boolean;
	showClear: boolean;
	policy: {
		mode: PolicyMode;
		keywords: string[];
		regex: string;
		englishThreshold: number;
	};
	rules: {
		englishGrammar: boolean;
		englishPolish: boolean;
		chineseToEnglish: boolean;
		custom: CustomRule[];
	};
	protection: {
		enabled: boolean;
		categories: ProtectionCategory[];
	};
}

export interface LoadedConfig {
	config: LingoConfig;
	warnings: string[];
	paths: { global: string; project: string };
}

export const DEFAULT_CONFIG: LingoConfig = {
	enabled: true,
	model: { provider: "magpie", id: "group/tiny" },
	outputFormat: "json",
	timeoutMs: 15_000,
	skipNoise: true,
	showClear: true,
	policy: {
		mode: "englishThreshold",
		keywords: [],
		regex: "",
		englishThreshold: 50,
	},
	rules: {
		englishGrammar: true,
		englishPolish: false,
		chineseToEnglish: false,
		custom: [],
	},
	protection: {
		enabled: true,
		categories: ["code", "url", "path", "email", "injected"],
	},
};

const POLICY_MODES = new Set<PolicyMode>([
	"allPrompts",
	"containsCharacters",
	"regexGate",
	"regexExtract",
	"englishThreshold",
]);

const PROTECTION_CATEGORIES = new Set<ProtectionCategory>([
	"code",
	"url",
	"path",
	"email",
	"identifier",
	"injected",
]);

export function configPaths(cwd: string): { global: string; project: string } {
	return {
		global: path.join(getAgentDir(), "configs", "lingo.json"),
		project: path.join(cwd, ".pi", "lingo.json"),
	};
}

export function loadConfig(cwd: string): LoadedConfig {
	const paths = configPaths(cwd);
	const warnings: string[] = [];
	const merged = structuredClone(DEFAULT_CONFIG);
	applyFile(merged, paths.global, warnings);
	applyFile(merged, paths.project, warnings);
	return { config: merged, warnings, paths };
}

function applyFile(target: LingoConfig, filePath: string, warnings: string[]): void {
	if (!fs.existsSync(filePath)) return;
	let parsed: unknown;
	try {
		parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
	} catch (error) {
		warnings.push(`${filePath}: ${error instanceof Error ? error.message : String(error)}`);
		return;
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		warnings.push(`${filePath}: expected a JSON object`);
		return;
	}
	applyObject(target, parsed as Record<string, unknown>, filePath, warnings);
}

function applyObject(
	target: LingoConfig,
	raw: Record<string, unknown>,
	filePath: string,
	warnings: string[],
): void {
	if (typeof raw.enabled === "boolean") target.enabled = raw.enabled;
	else if (raw.enabled !== undefined) warnings.push(`${filePath}: enabled must be a boolean`);

	if (raw.model && typeof raw.model === "object" && !Array.isArray(raw.model)) {
		const model = raw.model as Record<string, unknown>;
		if (typeof model.provider === "string" && typeof model.id === "string") {
			target.model = { provider: model.provider, id: model.id };
		} else {
			warnings.push(`${filePath}: model needs provider and id`);
		}
	} else if (raw.model !== undefined) {
		warnings.push(`${filePath}: model must be an object`);
	}

	if (typeof raw.timeoutMs === "number" && Number.isFinite(raw.timeoutMs) && raw.timeoutMs > 0) {
		target.timeoutMs = raw.timeoutMs;
	} else if (raw.timeoutMs !== undefined) {
		warnings.push(`${filePath}: timeoutMs must be a positive number`);
	}

	if (typeof raw.outputFormat === "string" && (raw.outputFormat === "json" || raw.outputFormat === "lines")) {
		target.outputFormat = raw.outputFormat;
	} else if (raw.outputFormat !== undefined) {
		warnings.push(`${filePath}: outputFormat must be "json" or "lines"`);
	}

	if (typeof raw.skipNoise === "boolean") target.skipNoise = raw.skipNoise;
	else if (raw.skipNoise !== undefined) warnings.push(`${filePath}: skipNoise must be a boolean`);

	if (typeof raw.showClear === "boolean") target.showClear = raw.showClear;
	else if (raw.showClear !== undefined) warnings.push(`${filePath}: showClear must be a boolean`);

	if (raw.policy && typeof raw.policy === "object" && !Array.isArray(raw.policy)) {
		applyPolicy(target, raw.policy as Record<string, unknown>, filePath, warnings);
	} else if (raw.policy !== undefined) {
		warnings.push(`${filePath}: policy must be an object`);
	}

	if (raw.rules && typeof raw.rules === "object" && !Array.isArray(raw.rules)) {
		applyRules(target, raw.rules as Record<string, unknown>, filePath, warnings);
	} else if (raw.rules !== undefined) {
		warnings.push(`${filePath}: rules must be an object`);
	}

	if (raw.protection && typeof raw.protection === "object" && !Array.isArray(raw.protection)) {
		applyProtection(target, raw.protection as Record<string, unknown>, filePath, warnings);
	} else if (raw.protection !== undefined) {
		warnings.push(`${filePath}: protection must be an object`);
	}
}

function applyPolicy(
	target: LingoConfig,
	raw: Record<string, unknown>,
	filePath: string,
	warnings: string[],
): void {
	if (typeof raw.mode === "string" && POLICY_MODES.has(raw.mode as PolicyMode)) {
		target.policy.mode = raw.mode as PolicyMode;
	} else if (raw.mode !== undefined) {
		warnings.push(`${filePath}: policy.mode is not a known trigger`);
	}

	if (typeof raw.keywords === "string") {
		target.policy.keywords = raw.keywords.trim() ? [raw.keywords] : [];
	} else if (Array.isArray(raw.keywords) && raw.keywords.every((item) => typeof item === "string")) {
		target.policy.keywords = raw.keywords.map((item) => item.trim()).filter(Boolean);
	} else if (raw.keywords !== undefined) {
		warnings.push(`${filePath}: policy.keywords must be a string or string array`);
	}

	if (typeof raw.regex === "string") target.policy.regex = raw.regex;
	else if (raw.regex !== undefined) warnings.push(`${filePath}: policy.regex must be a string`);

	if (
		typeof raw.englishThreshold === "number" &&
		Number.isFinite(raw.englishThreshold) &&
		raw.englishThreshold >= 0 &&
		raw.englishThreshold <= 100
	) {
		target.policy.englishThreshold = raw.englishThreshold;
	} else if (raw.englishThreshold !== undefined) {
		warnings.push(`${filePath}: policy.englishThreshold must be between 0 and 100`);
	}
}

function applyRules(
	target: LingoConfig,
	raw: Record<string, unknown>,
	filePath: string,
	warnings: string[],
): void {
	for (const key of ["englishGrammar", "englishPolish", "chineseToEnglish"] as const) {
		if (typeof raw[key] === "boolean") target.rules[key] = raw[key];
		else if (raw[key] !== undefined) warnings.push(`${filePath}: rules.${key} must be a boolean`);
	}
	if (raw.custom === undefined) return;
	if (!Array.isArray(raw.custom)) {
		warnings.push(`${filePath}: rules.custom must be an array`);
		return;
	}
	const custom: CustomRule[] = [];
	const ids = new Set<string>();
	for (const [index, item] of raw.custom.entries()) {
		if (!item || typeof item !== "object" || Array.isArray(item)) {
			warnings.push(`${filePath}: rules.custom[${index}] must be an object`);
			continue;
		}
		const rule = item as Record<string, unknown>;
		const id = typeof rule.id === "string" ? rule.id.trim() : "";
		const name = typeof rule.name === "string" ? rule.name.trim() : "";
		const description = typeof rule.description === "string" ? rule.description.trim() : "";
		const enabled = rule.enabled === undefined ? true : rule.enabled;
		if (!id || !name || !description || typeof enabled !== "boolean") {
			warnings.push(`${filePath}: rules.custom[${index}] needs id, name, description, and optional enabled`);
			continue;
		}
		if (ids.has(id)) {
			warnings.push(`${filePath}: rules.custom id ${id} is duplicated`);
			continue;
		}
		ids.add(id);
		custom.push({ id, name, description, enabled });
	}
	target.rules.custom = custom;
}

function applyProtection(
	target: LingoConfig,
	raw: Record<string, unknown>,
	filePath: string,
	warnings: string[],
): void {
	if (typeof raw.enabled === "boolean") target.protection.enabled = raw.enabled;
	else if (raw.enabled !== undefined) warnings.push(`${filePath}: protection.enabled must be a boolean`);

	if (raw.categories === undefined) return;
	if (!Array.isArray(raw.categories) || raw.categories.some((item) => typeof item !== "string")) {
		warnings.push(`${filePath}: protection.categories must be a string array`);
		return;
	}
	const categories: ProtectionCategory[] = [];
	for (const item of raw.categories) {
		if (!PROTECTION_CATEGORIES.has(item as ProtectionCategory)) {
			warnings.push(`${filePath}: unknown protection category ${item}`);
			continue;
		}
		if (!categories.includes(item as ProtectionCategory)) categories.push(item as ProtectionCategory);
	}
	target.protection.categories = categories;
}
