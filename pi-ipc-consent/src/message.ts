// The transcript row for one consent decision, laid out like the panel: the title and answer,
// the project and session, the caller's message rendered as markdown, and every option with the
// chosen one marked. It is a custom session entry, so it stays out of the model's context, and it
// is always shown in full.
import { basename } from "node:path";

import { getMarkdownTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { Markdown, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from "@earendil-works/pi-tui";

import type { ConsentOption } from "./socket.ts";

export const CONSENT_ENTRY_TYPE = "ipc-consent";

/** What the transcript keeps for one answered request; stored as the custom entry's data. */
export interface ConsentRecord {
	requestId: string;
	sessionId: string;
	app: string;
	cwd: string;
	title: string;
	message: string;
	options: readonly ConsentOption[];
	payloadHash: string;
	selected: string | null;
}

export function createConsentEntryView(record: ConsentRecord, theme: Theme): Component {
	const markdown = record.message.length > 0 ? new Markdown(record.message, 0, 0, getMarkdownTheme()) : undefined;
	let cachedWidth: number | undefined;
	let cachedRows: string[] | undefined;
	return {
		render(width: number): readonly string[] {
			if (cachedRows && cachedWidth === width) return cachedRows;
			cachedWidth = width;
			const contentWidth = Math.max(1, width - 4);
			cachedRows = framedRows(theme, recordRows(record, theme, contentWidth, markdown), width);
			return cachedRows;
		},
		invalidate(): void {
			cachedWidth = undefined;
			cachedRows = undefined;
			markdown?.invalidate();
		},
	};
}

function recordRows(record: ConsentRecord, theme: Theme, width: number, markdown: Markdown | undefined): string[] {
	const title = record.title.replace(/\s+/g, " ").trim();
	const outcome = record.selected === null ? "未授权" : record.selected.replace(/\s+/g, " ").trim();
	// Records written before the caller reported a name carry none; they keep the shorter heading.
	const app = (record.app ?? "").replace(/\s+/g, " ").trim();
	const heading = app ? `外部脚本确认 · ${app} · ${title} → ${outcome}` : `外部脚本确认 · ${title} → ${outcome}`;
	const rows: string[] = [];

	for (const line of wrapTextWithAnsi(heading, width)) {
		rows.push(theme.bold(theme.fg("accent", line)));
	}
	const where = basename(record.cwd) || record.cwd;
	rows.push(
		theme.fg(
			"muted",
			truncateToWidth(`${where} · ${record.sessionId.slice(0, 8)} · 请求 ${record.requestId || "—"}`, width),
		),
	);
	rows.push(theme.fg("muted", truncateToWidth(`工作区 ${record.cwd}`, width)));

	if (markdown) {
		rows.push("");
		const bar = theme.fg("accent", "│");
		for (const line of markdown.render(Math.max(width - 2, 1))) {
			rows.push(truncateToWidth(line.trim() === "" ? bar : `${bar} ${line}`, width));
		}
	}

	rows.push("");
	rows.push(theme.fg("muted", "选项"));
	for (const option of record.options) {
		const chosen = record.selected === option.label;
		const marker = chosen ? theme.fg("success", "✓") : theme.fg("muted", "·");
		const label = chosen ? theme.bold(theme.fg("success", option.label)) : theme.fg("text", option.label);
		rows.push(truncateToWidth(`${marker} ${label}`, width));
		if (option.description) {
			for (const line of wrapTextWithAnsi(option.description.replace(/\t/g, "   "), Math.max(width - 4, 1))) {
				rows.push(truncateToWidth(`    ${theme.fg("muted", line)}`, width));
			}
		}
	}
	if (record.payloadHash.length > 0) {
		rows.push("");
		rows.push(theme.fg("dim", truncateToWidth(`payloadHash ${record.payloadHash}`, width)));
	}
	return rows;
}

/** A rounded box around the record, one cell of padding inside the border. */
function framedRows(theme: Theme, rows: readonly string[], width: number): string[] {
	if (width < 4) return rows.map((row) => truncateToWidth(row, width));
	const inner = width - 2;
	const contentWidth = inner - 2;
	const border = (text: string) => theme.fg("border", text);
	const edge = border("│");
	const framed = [border(`╭${"─".repeat(inner)}╮`)];
	for (const row of rows) {
		const content = truncateToWidth(row, contentWidth);
		const gap = contentWidth - visibleWidth(content);
		framed.push(`${edge} ${content}${" ".repeat(Math.max(0, gap))} ${edge}`);
	}
	framed.push(border(`╰${"─".repeat(inner)}╯`));
	return framed;
}
