import path from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TitleRenamerConfig } from "./config.ts";
import { getLatestResetIndex } from "./state.ts";

export interface NamingContext {
	projectName?: string;
	cwd?: string;
	model?: string;
	userMessages?: string[];
	conversationContext?: string;
}

type ContentBlock = {
	type?: string;
	text?: string;
	thinking?: string;
};

type MessageEntry = {
	type: string;
	message?: {
		role?: string;
		content?: unknown;
		stopReason?: string;
	};
};

export interface NamingContextOptions {
	afterLatestReset?: boolean;
}

export interface TitleTurn {
	role: "user" | "assistant";
	text?: string;
	thinking?: string;
}

export interface AssistantReplySnapshot {
	text: string;
	thinking: string;
	words: number;
	usable: boolean;
}

export const DEFERRED_TITLE_MIN_WORDS = 40;

const MAX_MESSAGE_CHARS = 2000;
const RECENT_TITLE_TURN_LIMIT = 6;
const TITLE_ANCHOR_MAX_CHARS = 400;
const TITLE_CONTEXT_MAX_CHARS = 2000;
const TITLE_CONTROL_PATTERN = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u0080-\u009F]/g;
const TITLE_WORD = /[\p{L}\p{N}]+/gu;
const EAST_ASIAN_TEXT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });
const SKILL_BLOCK_PATTERN = /<skill\b[^>]*>[\s\S]*?<\/skill>\s*/gi;
const ATTACHMENT_PLACEHOLDER = /<(?:IMG|VID)\s+id="\d+"[^>]*\/>|\$\$(?:IMG|VID)\d+\$\$|\[(?:Image|Video) #\d+[^\]]*\]/g;

const FILLER_TITLE_TOKENS = new Set<string>([
	"hi",
	"hii",
	"hiii",
	"hiya",
	"hey",
	"heya",
	"hello",
	"helo",
	"hullo",
	"yo",
	"ya",
	"sup",
	"wassup",
	"whatsup",
	"howdy",
	"greetings",
	"hola",
	"ciao",
	"aloha",
	"gm",
	"gn",
	"good",
	"morning",
	"afternoon",
	"evening",
	"night",
	"day",
	"thanks",
	"thank",
	"thx",
	"ty",
	"tysm",
	"cheers",
	"please",
	"pls",
	"plz",
	"ok",
	"okay",
	"okey",
	"k",
	"kk",
	"yep",
	"yes",
	"yeah",
	"yup",
	"nope",
	"no",
	"nah",
	"sure",
	"cool",
	"nice",
	"great",
	"awesome",
	"perfect",
	"lol",
	"lmao",
	"haha",
	"hehe",
	"test",
	"tests",
	"testing",
	"ping",
	"pong",
	"there",
	"you",
	"u",
	"hmm",
	"hmmm",
	"um",
	"uh",
	"so",
	"well",
	"anyway",
]);

const ATTACHMENT_POINTER_TOKENS = new Set<string>([
	"fix",
	"this",
	"that",
	"these",
	"those",
	"it",
	"here",
	"look",
	"at",
	"see",
	"check",
	"investigate",
	"what",
	"whats",
	"s",
	"is",
	"are",
	"why",
	"do",
	"does",
	"i",
	"we",
	"get",
	"wrong",
	"broken",
	"break",
	"did",
	"help",
	"can",
	"could",
	"the",
	"a",
	"thing",
	"issue",
	"bug",
	"me",
	"now",
	"again",
	"still",
	"oh",
]);

function extractText(content: unknown): string {
	if (typeof content === "string") {
		return content.trim();
	}
	if (!Array.isArray(content)) {
		return "";
	}

	return content
		.flatMap((part): string[] => {
			if (!part || typeof part !== "object") {
				return [];
			}
			const block = part as ContentBlock;
			return block.type === "text" && typeof block.text === "string"
				? [block.text]
				: [];
		})
		.join("\n")
		.trim();
}

function extractAssistantContent(content: unknown): { text: string; thinking: string } {
	if (typeof content === "string") {
		return { text: content.trim(), thinking: "" };
	}
	if (!Array.isArray(content)) {
		return { text: "", thinking: "" };
	}
	const texts: string[] = [];
	const thoughts: string[] = [];
	for (const part of content) {
		if (!part || typeof part !== "object") {
			continue;
		}
		const block = part as ContentBlock;
		if (block.type === "text" && typeof block.text === "string") {
			texts.push(block.text);
		} else if (
			block.type === "thinking" &&
			typeof block.thinking === "string"
		) {
			thoughts.push(block.thinking);
		}
	}
	return {
		text: texts.join("\n").trim(),
		thinking: thoughts.join("\n\n").trim(),
	};
}

function extractUserPromptText(value: string): string {
	return value.replace(SKILL_BLOCK_PATTERN, "").trim();
}

function cleanTitleText(value: string): string {
	return value.replace(TITLE_CONTROL_PATTERN, "").trim();
}

function cleanPromptText(value: string): string {
	return cleanTitleText(extractUserPromptText(value));
}


export function isLowSignalTitleInput(message: string): boolean {
	const tokens =
		cleanPromptText(message)
			.replace(/<[^<>]*>/g, " ")
			.toLowerCase()
			.match(TITLE_WORD) ?? [];
	if (tokens.length === 0) {
		return true;
	}
	return tokens.every(
		token => FILLER_TITLE_TOKENS.has(token) || /^\d+$/.test(token),
	);
}

export function isAttachmentOnlyTitleInput(
	message: string,
	hasAttachment: boolean,
): boolean {
	if (!hasAttachment) {
		return false;
	}
	const without = cleanPromptText(message).replace(ATTACHMENT_PLACEHOLDER, " ");
	const tokens = without.toLowerCase().match(TITLE_WORD) ?? [];
	return (
		tokens.length === 0 ||
		tokens.every(
			token =>
				FILLER_TITLE_TOKENS.has(token) || ATTACHMENT_POINTER_TOKENS.has(token),
		)
	);
}

export function assistantReplySnapshot(
	message: unknown,
): AssistantReplySnapshot | undefined {
	if (!message || typeof message !== "object") {
		return undefined;
	}
	const record = message as {
		role?: unknown;
		content?: unknown;
		stopReason?: unknown;
	};
	if (record.role !== "assistant") {
		return undefined;
	}
	if (record.stopReason === "aborted" || record.stopReason === "error") {
		return { text: "", thinking: "", words: 0, usable: false };
	}
	const { text, thinking } = extractAssistantContent(record.content);
	const reply = `${thinking} ${text}`;
	let words = 0;
	if (EAST_ASIAN_TEXT.test(reply)) {
		for (const segment of wordSegmenter.segment(reply)) {
			if (segment.isWordLike) words++;
			if (words >= DEFERRED_TITLE_MIN_WORDS) break;
		}
	} else {
		words = reply.match(/\S+/g)?.length ?? 0;
	}
	return { text, thinking, words, usable: true };
}

function truncateForPrompt(value: string): string {
	const text = value.trim();
	if (text.length <= MAX_MESSAGE_CHARS) {
		return text;
	}
	return `${text.slice(0, MAX_MESSAGE_CHARS)}...`;
}

function truncateConversation(value: string, maxChars: number): string {
	if (value.length <= maxChars) {
		return value;
	}
	const marker = "\n…\n";
	const budget = Math.max(1, maxChars - marker.length);
	const head = Math.ceil((budget * 2) / 3);
	const tail = budget - head;
	return `${value.slice(0, head)}${marker}${value.slice(-tail)}`;
}

function getStartIndex(
	branch: readonly MessageEntry[],
	options: NamingContextOptions | undefined,
): number {
	return options?.afterLatestReset
		? getLatestResetIndex(branch as Parameters<typeof getLatestResetIndex>[0]) +
				1
		: 0;
}

/**
 * The title is named from the user's own prompts alone, so the branch is walked
 * for `role: "user"` entries and nothing else. The walk starts at the latest
 * `/rename-title --reset` and stops once `limit` prompts have been collected, so
 * a long session contributes its first few prompts and a short one contributes
 * however many it has.
 */
export function collectUserMessages(
	branch: readonly MessageEntry[],
	limit: number,
	options?: NamingContextOptions,
): string[] {
	const messages: string[] = [];
	const startIndex = getStartIndex(branch, options);

	for (let index = startIndex; index < branch.length; index++) {
		const entry = branch[index];
		if (entry?.type !== "message" || entry.message?.role !== "user") {
			continue;
		}

		const text = extractUserPromptText(extractText(entry.message.content));
		if (!text) {
			continue;
		}

		messages.push(truncateForPrompt(text));
		if (messages.length >= limit) {
			break;
		}
	}

	return messages;
}

function titleTurnFromEntry(entry: MessageEntry): TitleTurn | undefined {
	if (entry.type !== "message" || !entry.message) {
		return undefined;
	}
	if (entry.message.role === "user") {
		const text = cleanPromptText(extractText(entry.message.content));
		return text ? { role: "user", text } : undefined;
	}
	if (entry.message.role === "assistant") {
		if (entry.message.stopReason === "aborted" || entry.message.stopReason === "error") return;
		const { text, thinking } = extractAssistantContent(entry.message.content);
		if (!text && !thinking) return;
		return {
			role: "assistant",
			...(text ? { text } : {}),
			...(thinking ? { thinking } : {}),
		};
	}
	return undefined;
}

export function collectConversationTurns(
	branch: readonly MessageEntry[],
	options?: NamingContextOptions,
	currentPrompt?: string,
	liveAssistant?: Pick<AssistantReplySnapshot, "text" | "thinking">,
): TitleTurn[] {
	const recent: TitleTurn[] = [];
	const startIndex = getStartIndex(branch, options);
	let firstRecentIndex = branch.length;
	for (let index = branch.length - 1; index >= startIndex && recent.length < RECENT_TITLE_TURN_LIMIT; index--) {
		const entry = branch[index];
		const turn = entry && titleTurnFromEntry(entry);
		if (turn) {
			recent.push(turn);
			firstRecentIndex = index;
		}
	}
	const turns: TitleTurn[] = [];
	let openingIndex = firstRecentIndex;
	for (let index = startIndex; index < firstRecentIndex; index++) {
		const entry = branch[index];
		if (entry?.message?.role !== "user") continue;
		const opening = titleTurnFromEntry(entry);
		if (opening) {
			turns.push(opening);
			openingIndex = index;
			break;
		}
	}
	if (!recent.some(turn => turn.role === "user")) {
		for (let index = firstRecentIndex - 1; index > openingIndex; index--) {
			const entry = branch[index];
			if (entry?.message?.role !== "user") continue;
			const latest = titleTurnFromEntry(entry);
			if (latest) {
				turns.push(latest);
				break;
			}
		}
	}
	turns.push(...recent.reverse());

	if (currentPrompt) {
		const text = cleanPromptText(currentPrompt);
		if (text) {
			const lastUser = [...turns].reverse().find(turn => turn.role === "user");
			if (lastUser?.text !== text) {
				turns.push({ role: "user", text });
			}
		}
	}

	if (liveAssistant) {
		const text = cleanTitleText(liveAssistant.text ?? "");
		const thinking = cleanTitleText(liveAssistant.thinking ?? "");
		if (text || thinking) {
			const last = turns.at(-1);
			const duplicate =
				last?.role === "assistant" &&
				(last.text ?? "") === text &&
				(last.thinking ?? "") === thinking;
			if (!duplicate) {
				turns.push({
					role: "assistant",
					...(text ? { text } : {}),
					...(thinking ? { thinking } : {}),
				});
			}
		}
	}

	return turns;
}

function formatTitleTurn(turn: TitleTurn): string | undefined {
	const text = turn.text
		? truncateConversation(cleanTitleText(turn.text), MAX_MESSAGE_CHARS)
		: "";
	const thinking =
		turn.role === "assistant" && turn.thinking
			? truncateConversation(cleanTitleText(turn.thinking), MAX_MESSAGE_CHARS)
			: "";
	const parts: string[] = [];
	if (text) {
		parts.push(text);
	}
	if (thinking) {
		parts.push(`<think>\n${thinking}\n</think>`);
	}
	if (parts.length === 0) {
		return undefined;
	}
	return `<${turn.role}>\n${parts.join("\n\n")}\n</${turn.role}>`;
}

/**
 * OMP-style title conversation window: the latest six turns, anchored by the
 * session's opening user request and, when the recent window holds no user
 * turn, the latest earlier user request. The whole `<chat>` envelope is bounded
 * to 2000 characters, keeping both ends.
 */
export function buildTitleConversationContext(
	turns: readonly TitleTurn[],
): string {
	if (turns.length === 0) {
		return "";
	}
	const recent: TitleTurn[] = [];
	let i = turns.length - 1;
	for (; i >= 0 && recent.length < RECENT_TITLE_TURN_LIMIT; i--) {
		recent.push(turns[i]!);
	}
	recent.reverse();

	const earlierUsers: TitleTurn[] = [];
	for (let j = 0; j <= i; j++) {
		const turn = turns[j];
		if (turn?.role === "user") {
			earlierUsers.push(turn);
		}
	}
	const anchors: TitleTurn[] = [];
	const opening = earlierUsers[0];
	if (opening) {
		anchors.push({
			...opening,
			text: (opening.text ?? "").slice(0, TITLE_ANCHOR_MAX_CHARS),
		});
	}
	const latest = earlierUsers.at(-1);
	if (
		latest &&
		latest !== opening &&
		!recent.some(turn => turn.role === "user")
	) {
		anchors.push({
			...latest,
			text: (latest.text ?? "").slice(0, TITLE_ANCHOR_MAX_CHARS),
		});
	}

	const formatted = [...anchors, ...recent]
		.map(formatTitleTurn)
		.filter((turn): turn is string => !!turn);
	if (formatted.length === 0) {
		return "";
	}
	return truncateConversation(
		`<chat>\n${formatted.join("\n\n")}\n</chat>`,
		TITLE_CONTEXT_MAX_CHARS,
	);
}

export function collectNamingContext(
	ctx: Pick<ExtensionContext, "cwd" | "model" | "sessionManager">,
	config: TitleRenamerConfig,
	options?: NamingContextOptions,
	currentPrompt?: string,
	liveAssistant?: Pick<AssistantReplySnapshot, "text" | "thinking">,
): NamingContext {
	const branch = ctx.sessionManager.getBranch() as MessageEntry[];
	const limit = config.input.userTurnLimit;
	const userMessages = collectUserMessages(branch, limit, options);
	// The prompt that started the current run may not be in the branch yet.
	if (currentPrompt) {
		const text = cleanPromptText(currentPrompt);
		if (text) {
			const truncated = truncateForPrompt(text);
			if (
				userMessages.length < limit &&
				userMessages.at(-1) !== truncated
			) {
				userMessages.push(truncated);
			}
		}
	}

	const conversationContext = buildTitleConversationContext(
		collectConversationTurns(branch, options, currentPrompt, liveAssistant),
	);
	const namingContext: NamingContext = {
		projectName: path.basename(ctx.cwd),
		userMessages,
		...(conversationContext ? { conversationContext } : {}),
	};

	if (config.input.includeCwd) {
		namingContext.cwd = ctx.cwd;
	}
	if (config.input.includeModel && ctx.model) {
		namingContext.model = `${ctx.model.provider}/${ctx.model.id}`;
	}

	return namingContext;
}
