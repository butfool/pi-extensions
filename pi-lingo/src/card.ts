import { Box, Spacer, Text, TruncatedText } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { wordDiff, type DiffToken } from "./diff.ts";
import type { ReviewCard } from "./review.ts";

export function renderCard(card: ReviewCard, expanded: boolean, theme: Theme): Box {
	const box = new Box(1, 1, (text) => theme.bg("customMessageBg", text));
	const label = theme.fg("accent", theme.bold("Lingo"));
	const status = statusLabel(card, theme);
	box.addChild(new TruncatedText(`${label} ${status}`));

	if (card.status === "failed") {
		box.addChild(new Text(theme.fg("error", card.error ?? "Review failed."), 0, 0));
	} else if (card.status === "clear") {
		box.addChild(new Text(theme.fg("success", "No language issues"), 0, 0));
	} else {
		box.addChild(new Spacer(1));
		for (const [index, correction] of card.corrections.entries()) {
			const diff = wordDiff(correction.original, correction.corrected);
			box.addChild(new Text(renderDiffLine("\u2212", diff.removed, theme, "error"), 0, 0));
			box.addChild(new Text(renderDiffLine("+", diff.added, theme, "success"), 0, 0));
			box.addChild(
				new Text(
					theme.fg("muted", `${index + 1}. ${correction.rule} \u00b7 ${correction.reason}`),
					0,
					0,
				),
			);
			if (index < card.corrections.length - 1) box.addChild(new Spacer(1));
		}
	}

	if (expanded) {
		box.addChild(new Spacer(1));
		box.addChild(new Text(theme.fg("dim", "Review steps"), 0, 0));
		for (const step of card.steps) {
			box.addChild(new Text(theme.fg("muted", step), 0, 0));
		}
	}
	return box;
}

function statusLabel(card: ReviewCard, theme: Theme): string {
	if (card.status === "clear") return theme.fg("success", "Clear");
	if (card.status === "corrections") return theme.fg("warning", "Corrections");
	return theme.fg("error", "Failed");
}

function renderDiffLine(
	mark: string,
	tokens: DiffToken[],
	theme: Theme,
	changedColor: "error" | "success",
): string {
	const body = tokens
		.map((token) => (token.changed ? theme.fg(changedColor, theme.bold(token.text)) : theme.fg("customMessageText", token.text)))
		.join("");
	return `${theme.fg(changedColor, mark)} ${body}`;
}
