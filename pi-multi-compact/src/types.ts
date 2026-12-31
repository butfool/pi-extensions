export const METHODS = ["shake", "snapcompact", "handoff", "soft", "remote"] as const;

export type MethodName = (typeof METHODS)[number];

export function isMethodName(value: string): value is MethodName {
	return (METHODS as readonly string[]).includes(value);
}

export interface ShakeConfig {
	minSavingsTokens: number;
	maxLedgerChars: number;
	keepUserMessages: number;
	maxToolLines: number;
	maxFiles: number;
}

export interface SnapcompactConfig {
	maxFrames: number;
	/** Plain-text edge kept on each side of the frames; 0 keeps one frame's worth of characters. */
	textEdgeChars: number;
	charsPerLine: number;
	linesPerFrame: number;
	cellWidth: number;
	cellHeight: number;
	fontSize: number;
	padding: number;
	textFallbackChars: number;
	toolResultMaxChars: number;
	toolArgMaxChars: number;
	toolCallMaxChars: number;
	/** Pi's own summary serialization omits thinking blocks; opt in to archive them. */
	includeThinking: boolean;
	/** Verbatim user prompts kept beside the frames so an overflowing archive cannot drop them. */
	retainedPromptChars: number;
	/** Base64 bytes of frame images allowed in one request; 0 ships the archive text-only. */
	maxFrameDataBytes: number;
}

export interface HandoffConfig {
	model: string;
	maxOutputTokens: number;
}

export interface SoftConfig {
	model: string;
}

export interface IdleConfig {
	enabled: boolean;
	thresholdTokens: number;
	timeoutSeconds: number;
}

export interface MultiCompactConfig {
	enabled: boolean;
	methodOrder: MethodName[];
	shake: ShakeConfig;
	snapcompact: SnapcompactConfig;
	handoff: HandoffConfig;
	soft: SoftConfig;
	idle: IdleConfig;
}

export interface SnapcompactArchive {
	version: 1;
	leadIn: string;
	fileList: string;
	textHead: string;
	textTail: string;
	sourceText: string;
	/** Verbatim user prompts of the archived span, newest first (absent on older archives). */
	retainedPrompts?: string | undefined;
	framesDir: string;
	frameFiles: string[];
	stats: {
		frames: number;
		totalChars: number;
		textChars: number;
		truncatedChars: number;
		base64Bytes: number;
	};
}

export interface CompactionStats {
	oldTokens: number;
	summaryTokens: number;
	savedTokens: number;
	frameTokens?: number;
	textTokens?: number;
}

export interface MultiCompactDetails {
	multiCompact: {
		method: MethodName;
		model?: string;
		stats?: CompactionStats | Record<string, number>;
		archive?: SnapcompactArchive;
		remote?: { items: Record<string, unknown>[]; route?: string; imagesBlocked?: true };
	};
}

export function isMultiCompactDetails(details: unknown): details is MultiCompactDetails {
	if (!details || typeof details !== "object") return false;
	const value = (details as { multiCompact?: unknown }).multiCompact;
	return !!value && typeof value === "object" && typeof (value as { method?: unknown }).method === "string";
}
