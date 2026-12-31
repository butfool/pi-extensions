// The consent panel. The caller supplies the title, the detail, and the options; the panel only adds
// the fact that an external script is waiting, and which session it belongs to.
//
// pi-tui's Markdown renders the message: a caller that wants SQL highlighting puts its statement in
// a ```sql fence. The host focuses this component and feeds it one parsed key sequence at a time,
// matched against the session's selector bindings.
import { getMarkdownTheme, type KeybindingsManager, type Theme } from "@earendil-works/pi-coding-agent";
import {
	Markdown,
	parseKey,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
	type Component,
	type TUI,
} from "@earendil-works/pi-tui";

import type { ConsentOption } from "./socket.ts";

/** Message rows kept on a terminal too short for more; below this the panel stops being readable. */
const MIN_MESSAGE_LINES = 4;
/** Rows the panel spends on everything but the message and the options. */
const PANEL_CHROME_LINES = 9;
/** The same count once the divider and the blank rows are dropped, for a terminal too short to frame. */
const COMPACT_CHROME_LINES = 6;
/** Rows the host's layout gives the transcript and footer alongside the editor slot. */
const HOST_RESERVED_LINES = 2;

export interface ConsentDialogOptions {
	tui: TUI;
	theme: Theme;
	keybindings: KeybindingsManager;
	done: (option: string | undefined) => void;
	context: string;
	title: string;
	message: string;
	options: readonly ConsentOption[];
	/** Milliseconds until the panel gives up, or `null` to wait indefinitely. */
	timeoutMs: number | null;
}

export function createConsentDialog(options: ConsentDialogOptions): Component & { dispose(): void } {
	const { tui, theme, keybindings, done, context, title, message, options: choices, timeoutMs } = options;
	const markdown = new Markdown(message, 0, 0, getMarkdownTheme());
	let selected = 0;
	let remaining: number | null = timeoutMs === null ? null : Math.ceil(timeoutMs / 1000);
	let settled = false;
	let scrollTop = 0;
	let pageSize = MIN_MESSAGE_LINES;
	let maxScroll = 0;
	let cachedLines: string[] | undefined;
	let cachedWidth: number | undefined;
	let cachedHeight: number | undefined;

	const clearCache = () => {
		cachedWidth = undefined;
		cachedHeight = undefined;
		cachedLines = undefined;
	};

	const finish = (option: string | undefined) => {
		if (settled) return;
		settled = true;
		if (timer !== undefined) clearInterval(timer);
		done(option);
	};

	const timer =
		remaining === null
			? undefined
			: setInterval(() => {
					if (remaining === null) return;
					remaining -= 1;
					if (remaining <= 0) {
						finish(undefined);
						return;
					}
					clearCache();
					tui.requestRender();
				}, 1000);

	const move = (delta: number) => {
		selected = (selected + delta + choices.length) % choices.length;
		clearCache();
		tui.requestRender();
	};

	const scrollBy = (delta: number) => {
		const next = Math.min(Math.max(scrollTop + delta, 0), maxScroll);
		if (next === scrollTop) return;
		scrollTop = next;
		clearCache();
		tui.requestRender();
	};

	return {
		render(width: number): string[] {
			const height = Math.max(tui.terminal.rows - HOST_RESERVED_LINES, 1);
			if (cachedLines && cachedWidth === width && cachedHeight === height) return cachedLines;
			const allOptionRows = optionLines(theme, choices, selected, width);
			const spacious = height - PANEL_CHROME_LINES - allOptionRows.lines.length - 1;
			const compact = spacious < MIN_MESSAGE_LINES;
			const chrome = compact ? COMPACT_CHROME_LINES : PANEL_CHROME_LINES;
			const optionRows = fitOptionRows(allOptionRows, Math.max(height - chrome, 0));
			const capacity = Math.max(height - chrome - optionRows.length - 1, 0);
			// Two columns go to the message's bar; markdown lays its rows out in what is left.
			const body = messageWindow(markdown.render(Math.max(width - 2, 1)), capacity, scrollTop);
			pageSize = Math.max(body.lines.length - 1, 1);
			maxScroll = Math.max(body.total - body.lines.length, 0);
			scrollTop = body.offset;
			cachedWidth = width;
			cachedHeight = height;
			cachedLines = renderPanel({
				theme,
				keybindings,
				width,
				context,
				title,
				body,
				optionRows,
				choiceCount: choices.length,
				remaining,
				compact,
			})
				.map((line) => truncateToWidth(line, width))
				.slice(0, height);
			return cachedLines;
		},
		handleInput(data: string): void {
			if (settled) return;
			const key = parseKey(data);
			const digit = key?.length === 1 ? Number(key) : NaN;
			if (Number.isInteger(digit) && digit >= 1 && digit <= choices.length) {
				finish(choices[digit - 1]?.label);
				return;
			}
			if (keybindings.matches(data, "tui.select.up")) {
				move(-1);
			} else if (keybindings.matches(data, "tui.select.down")) {
				move(1);
			} else if (keybindings.matches(data, "tui.select.pageUp")) {
				scrollBy(-pageSize);
			} else if (keybindings.matches(data, "tui.select.pageDown")) {
				scrollBy(pageSize);
			} else if (keybindings.matches(data, "tui.select.confirm")) {
				finish(choices[selected]?.label);
			} else if (keybindings.matches(data, "tui.select.cancel")) {
				finish(undefined);
			}
		},
		invalidate(): void {
			clearCache();
			markdown.invalidate();
		},
		dispose(): void {
			if (timer !== undefined) clearInterval(timer);
		},
	};
}

function renderPanel(input: {
	theme: Theme;
	keybindings: KeybindingsManager;
	width: number;
	context: string;
	title: string;
	body: MessageWindow;
	optionRows: readonly string[];
	choiceCount: number;
	remaining: number | null;
	compact: boolean;
}): string[] {
	const { theme, width } = input;
	const rule = theme.fg("border", "\u2500".repeat(Math.max(width, 0)));
	const divider = theme.fg("borderMuted", "\u2500".repeat(Math.max(width, 0)));
	const rows = [rule, headline(theme, width, input.remaining), theme.fg("muted", input.context)];
	if (input.compact) {
		rows.push(titleLine(theme, width, input.title, input.body));
		rows.push(...messageLines(theme, input.body));
		rows.push(...input.optionRows);
	} else {
		rows.push(divider, titleLine(theme, width, input.title, input.body), "");
		rows.push(...messageLines(theme, input.body), "");
		rows.push(...input.optionRows, "");
	}
	rows.push(theme.fg("dim", hint(input.keybindings, input.choiceCount, input.body.total > input.body.lines.length)), rule);
	return rows;
}

function headline(theme: Theme, width: number, remaining: number | null): string {
	const waiting = "\u5916\u90e8\u811a\u672c\u6b63\u5728\u7b49\u5f85\u4f60\u7684\u51b3\u5b9a";
	const left = theme.bold(theme.fg("warning", `! ${waiting}`));
	const right =
		remaining === null
			? theme.bold(theme.fg("muted", "\u4e0d\u9650\u65f6"))
			: theme.bold(theme.fg(remaining <= 15 ? "error" : "warning", `${remaining}s`));
	const gap = width - visibleWidth(left) - visibleWidth(right);
	return gap > 1 ? left + " ".repeat(gap) + right : left;
}

interface MessageWindow {
	readonly lines: readonly string[];
	readonly offset: number;
	readonly total: number;
}

/** The rows on screen: as many as the terminal leaves room for, from `scroll` down. */
function messageWindow(rows: readonly string[], capacity: number, scroll: number): MessageWindow {
	const visible = Math.min(rows.length, Math.max(capacity, 0));
	const offset = Math.min(Math.max(scroll, 0), Math.max(rows.length - visible, 0));
	return { lines: rows.slice(offset, offset + visible), offset, total: rows.length };
}

function messageLines(theme: Theme, body: MessageWindow): string[] {
	const bar = theme.fg("accent", "\u2502");
	return body.lines.map((line) => (line.trim() === "" ? bar : `${bar} ${line}`));
}

/** The title, with the visible slice of a longer message on the right. */
function titleLine(theme: Theme, width: number, title: string, body: MessageWindow): string {
	const left = theme.bold(theme.fg("accent", title));
	if (body.total <= body.lines.length) return left;
	const right = theme.fg("muted", `${body.offset + 1}\u2013${body.offset + body.lines.length}/${body.total}`);
	const gap = width - visibleWidth(left) - visibleWidth(right);
	return gap > 1 ? left + " ".repeat(gap) + right : left;
}

interface OptionRows {
	readonly lines: readonly string[];
	readonly selectedStart: number;
	readonly selectedEnd: number;
}

function optionLines(
	theme: Theme,
	choices: readonly ConsentOption[],
	selected: number,
	width: number,
): OptionRows {
	const lines: string[] = [];
	let selectedStart = 0;
	let selectedEnd = 0;
	choices.forEach((choice, index) => {
		if (index === selected) selectedStart = lines.length;
		const active = index === selected;
		const marker = active ? theme.fg("accent", "\u258e") : " ";
		const number = theme.fg(active ? "accent" : "muted", String(index + 1));
		const label = active ? theme.bold(theme.fg("accent", choice.label)) : theme.fg("text", choice.label);
		lines.push(band(theme, width, `${marker} ${number}  ${label}`, active));
		if (choice.description) {
			const color = active ? "text" : "muted";
			for (const line of wrapTextWithAnsi(choice.description.replace(/\t/g, "   "), Math.max(width - 7, 1))) {
				lines.push(band(theme, width, `     ${theme.fg(color, line)}`, active));
			}
		}
		if (index === selected) selectedEnd = lines.length;
	});
	return { lines, selectedStart, selectedEnd };
}

/** Keep the selected option on screen when the option block is taller than the panel. */
function fitOptionRows(rows: OptionRows, limit: number): string[] {
	if (rows.lines.length <= limit) return [...rows.lines];
	if (limit <= 0) return [];
	const selectedCount = Math.max(rows.selectedEnd - rows.selectedStart, 1);
	if (selectedCount >= limit) return rows.lines.slice(rows.selectedStart, rows.selectedStart + limit);
	let start = rows.selectedStart;
	let end = rows.selectedEnd;
	while (end - start < limit && (start > 0 || end < rows.lines.length)) {
		if (start > 0) start -= 1;
		if (end - start < limit && end < rows.lines.length) end += 1;
	}
	return rows.lines.slice(start, end);
}

/** One row of an option. The selected option's rows fill the width with `selectedBg`. */
function band(theme: Theme, width: number, content: string, active: boolean): string {
	if (!active) return content;
	const gap = width - visibleWidth(content);
	const padded = gap > 0 ? content + " ".repeat(gap) : content;
	return theme.bg("selectedBg", padded);
}

function hint(keybindings: KeybindingsManager, count: number, scrollable: boolean): string {
	const confirm = keybindings.getKeys("tui.select.confirm")[0] ?? "enter";
	const cancel = keybindings.getKeys("tui.select.cancel")[0] ?? "escape";
	const parts = [`\u2191\u2193 \u79fb\u52a8`, `${confirm} \u9009\u62e9`, `${cancel} \u53d6\u6d88`];
	if (scrollable) {
		const up = keybindings.getKeys("tui.select.pageUp")[0] ?? "pageUp";
		const down = keybindings.getKeys("tui.select.pageDown")[0] ?? "pageDown";
		parts.push(`${up}/${down} \u7ffb\u770b`);
	}
	parts.push(`1-${count} \u76f4\u63a5\u9009`);
	return parts.join("    ");
}
