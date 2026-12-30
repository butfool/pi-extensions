import * as fs from "node:fs";
import * as path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { isMethodName, METHODS, type MethodName, type MultiCompactConfig } from "./types.ts";

export const DEFAULT_METHOD_ORDER: MethodName[] = ["remote", "snapcompact", "handoff", "shake", "soft"];

export const DEFAULT_CONFIG: MultiCompactConfig = {
	enabled: true,
	methodOrder: [...DEFAULT_METHOD_ORDER],
	shake: {
		minSavingsTokens: 2000,
		maxLedgerChars: 8000,
		keepUserMessages: 6,
		maxToolLines: 40,
		maxFiles: 40,
	},
	snapcompact: {
		maxFrames: 16,
		textEdgeChars: 0,
		charsPerLine: 110,
		linesPerFrame: 45,
		cellWidth: 8,
		cellHeight: 14,
		fontSize: 12,
		padding: 16,
		textFallbackChars: 24_000,
		toolResultMaxChars: 2000,
		toolArgMaxChars: 500,
		toolCallMaxChars: 2000,
		includeThinking: false,
		retainedPromptChars: 12_000,
		maxFrameDataBytes: 3_000_000,
	},
	handoff: {
		model: "",
		maxOutputTokens: 4096,
	},
	soft: {
		model: "",
	},
	idle: {
		enabled: true,
		thresholdTokens: 200_000,
		timeoutSeconds: 300,
	},
};

export function configPath(): string {
	return path.join(getAgentDir(), "configs", "multi-compact.json");
}

export function cloneConfig(config: MultiCompactConfig): MultiCompactConfig {
	return {
		enabled: config.enabled,
		methodOrder: [...config.methodOrder],
		shake: { ...config.shake },
		snapcompact: { ...config.snapcompact },
		handoff: { ...config.handoff },
		soft: { ...config.soft },
		idle: { ...config.idle },
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function readBoolean(
	value: unknown,
	fallback: boolean,
	key: string,
	warnings: string[],
): boolean {
	if (value === undefined) return fallback;
	if (typeof value !== "boolean") {
		warnings.push(`${key} must be a boolean; using ${String(fallback)}`);
		return fallback;
	}
	return value;
}

function readInt(
	value: unknown,
	fallback: number,
	key: string,
	range: { min: number; max: number },
	warnings: string[],
): number {
	if (value === undefined) return fallback;
	if (typeof value !== "number" || !Number.isInteger(value) || value < range.min || value > range.max) {
		warnings.push(`${key} must be an integer between ${range.min} and ${range.max}; using ${fallback}`);
		return fallback;
	}
	return value;
}

function readString(value: unknown, fallback: string, key: string, warnings: string[]): string {
	if (value === undefined) return fallback;
	if (typeof value !== "string") {
		warnings.push(`${key} must be a string; using ${fallback === "" ? "the session model" : fallback}`);
		return fallback;
	}
	return value.trim();
}

function readSection(
	root: Record<string, unknown>,
	name: string,
	warnings: string[],
): Record<string, unknown> {
	const value = root[name];
	if (value === undefined) return {};
	if (!isRecord(value)) {
		warnings.push(`${name} must be an object; using defaults`);
		return {};
	}
	return value;
}

export function parseConfig(raw: unknown): { config: MultiCompactConfig; warnings: string[] } {
	const warnings: string[] = [];
	const defaults = cloneConfig(DEFAULT_CONFIG);
	if (raw === undefined) return { config: defaults, warnings };
	if (!isRecord(raw)) {
		warnings.push("config root must be an object; using defaults");
		return { config: defaults, warnings };
	}

	const enabled = readBoolean(raw.enabled, defaults.enabled, "enabled", warnings);

	let methodOrder: MethodName[] = [...defaults.methodOrder];
	if (raw.methodOrder !== undefined) {
		if (!Array.isArray(raw.methodOrder)) {
			warnings.push(`methodOrder must be an array of ${METHODS.join(", ")}; using defaults`);
		} else {
			const parsed: MethodName[] = [];
			for (const entry of raw.methodOrder) {
				if (typeof entry !== "string" || !isMethodName(entry)) {
					warnings.push(`methodOrder contains unknown method ${JSON.stringify(entry)}; ignored`);
					continue;
				}
				if (!parsed.includes(entry)) parsed.push(entry);
			}
			if (parsed.length === 0) {
				warnings.push("methodOrder has no valid methods; using defaults");
			} else {
				methodOrder = parsed;
			}
		}
	}

	const shakeRaw = readSection(raw, "shake", warnings);
	const shake = {
		minSavingsTokens: readInt(shakeRaw.minSavingsTokens, defaults.shake.minSavingsTokens, "shake.minSavingsTokens", { min: 0, max: 1_000_000 }, warnings),
		maxLedgerChars: readInt(shakeRaw.maxLedgerChars, defaults.shake.maxLedgerChars, "shake.maxLedgerChars", { min: 500, max: 100_000 }, warnings),
		keepUserMessages: readInt(shakeRaw.keepUserMessages, defaults.shake.keepUserMessages, "shake.keepUserMessages", { min: 0, max: 50 }, warnings),
		maxToolLines: readInt(shakeRaw.maxToolLines, defaults.shake.maxToolLines, "shake.maxToolLines", { min: 0, max: 500 }, warnings),
		maxFiles: readInt(shakeRaw.maxFiles, defaults.shake.maxFiles, "shake.maxFiles", { min: 0, max: 500 }, warnings),
	};

	const snapRaw = readSection(raw, "snapcompact", warnings);
	if (snapRaw.maxSourceChars !== undefined) {
		warnings.push("snapcompact.maxSourceChars is ignored: the archive budget follows frame capacity");
	}
	const snapcompact = {
		maxFrames: readInt(snapRaw.maxFrames, defaults.snapcompact.maxFrames, "snapcompact.maxFrames", { min: 0, max: 80 }, warnings),
		textEdgeChars: readInt(snapRaw.textEdgeChars, defaults.snapcompact.textEdgeChars, "snapcompact.textEdgeChars", { min: 0, max: 100_000 }, warnings),
		charsPerLine: readInt(snapRaw.charsPerLine, defaults.snapcompact.charsPerLine, "snapcompact.charsPerLine", { min: 40, max: 200 }, warnings),
		linesPerFrame: readInt(snapRaw.linesPerFrame, defaults.snapcompact.linesPerFrame, "snapcompact.linesPerFrame", { min: 10, max: 100 }, warnings),
		cellWidth: readInt(snapRaw.cellWidth, defaults.snapcompact.cellWidth, "snapcompact.cellWidth", { min: 5, max: 20 }, warnings),
		cellHeight: readInt(snapRaw.cellHeight, defaults.snapcompact.cellHeight, "snapcompact.cellHeight", { min: 8, max: 40 }, warnings),
		fontSize: readInt(snapRaw.fontSize, defaults.snapcompact.fontSize, "snapcompact.fontSize", { min: 6, max: 30 }, warnings),
		padding: readInt(snapRaw.padding, defaults.snapcompact.padding, "snapcompact.padding", { min: 0, max: 100 }, warnings),
		textFallbackChars: readInt(snapRaw.textFallbackChars, defaults.snapcompact.textFallbackChars, "snapcompact.textFallbackChars", { min: 500, max: 500_000 }, warnings),
		toolResultMaxChars: readInt(snapRaw.toolResultMaxChars, defaults.snapcompact.toolResultMaxChars, "snapcompact.toolResultMaxChars", { min: 100, max: 100_000 }, warnings),
		toolArgMaxChars: readInt(snapRaw.toolArgMaxChars, defaults.snapcompact.toolArgMaxChars, "snapcompact.toolArgMaxChars", { min: 50, max: 100_000 }, warnings),
		toolCallMaxChars: readInt(snapRaw.toolCallMaxChars, defaults.snapcompact.toolCallMaxChars, "snapcompact.toolCallMaxChars", { min: 100, max: 100_000 }, warnings),
		includeThinking: readBoolean(snapRaw.includeThinking, defaults.snapcompact.includeThinking, "snapcompact.includeThinking", warnings),
		retainedPromptChars: readInt(snapRaw.retainedPromptChars, defaults.snapcompact.retainedPromptChars, "snapcompact.retainedPromptChars", { min: 0, max: 100_000 }, warnings),
		maxFrameDataBytes: readInt(snapRaw.maxFrameDataBytes, defaults.snapcompact.maxFrameDataBytes, "snapcompact.maxFrameDataBytes", { min: 0, max: 20_000_000 }, warnings),
	};

	const handoffRaw = readSection(raw, "handoff", warnings);
	const handoff = {
		model: readString(handoffRaw.model, defaults.handoff.model, "handoff.model", warnings),
		maxOutputTokens: readInt(handoffRaw.maxOutputTokens, defaults.handoff.maxOutputTokens, "handoff.maxOutputTokens", { min: 256, max: 32_768 }, warnings),
	};

	const softRaw = readSection(raw, "soft", warnings);
	const soft = {
		model: readString(softRaw.model, defaults.soft.model, "soft.model", warnings),
	};

	const idleRaw = readSection(raw, "idle", warnings);
	const idle = {
		enabled: readBoolean(idleRaw.enabled, defaults.idle.enabled, "idle.enabled", warnings),
		thresholdTokens: readInt(idleRaw.thresholdTokens, defaults.idle.thresholdTokens, "idle.thresholdTokens", { min: 1, max: 10_000_000 }, warnings),
		timeoutSeconds: readInt(idleRaw.timeoutSeconds, defaults.idle.timeoutSeconds, "idle.timeoutSeconds", { min: 60, max: 86_400 }, warnings),
	};

	return {
		config: { enabled, methodOrder, shake, snapcompact, handoff, soft, idle },
		warnings,
	};
}

export function loadConfig(filePath: string = configPath()): { config: MultiCompactConfig; warnings: string[]; path: string } {
	if (!fs.existsSync(filePath)) {
		return { config: cloneConfig(DEFAULT_CONFIG), warnings: [], path: filePath };
	}
	let raw: unknown;
	try {
		raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return {
			config: cloneConfig(DEFAULT_CONFIG),
			warnings: [`could not read ${filePath}: ${message}; using defaults`],
			path: filePath,
		};
	}
	const parsed = parseConfig(raw);
	return { ...parsed, path: filePath };
}
