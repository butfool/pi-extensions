import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { renderCard } from "./card.ts";
import { loadConfig } from "./config.ts";
import { isNoise } from "./noise.ts";
import { evaluatePolicy } from "./policy.ts";
import { reviewPrompt, type ReviewCard } from "./review.ts";
import { enabledRules } from "./rules.ts";

const ENTRY_TYPE = "lingo";

export default function (pi: ExtensionAPI) {
	let sessionEnabled: boolean | undefined;
	const inflight = new Set<AbortController>();
	let warnedNoRules = false;

	function abortInflight(): void {
		for (const controller of inflight) controller.abort();
		inflight.clear();
	}

	pi.registerEntryRenderer(ENTRY_TYPE, (entry, opts, theme) => {
		return renderCard(entry.data as ReviewCard, opts.expanded, theme);
	});

	pi.on("session_start", async (_event, ctx) => {
		sessionEnabled = undefined;
		warnedNoRules = false;
		const loaded = loadConfig(ctx.cwd);
		for (const warning of loaded.warnings) {
			if (ctx.hasUI) ctx.ui.notify(`lingo: ${warning}`, "warning");
		}
	});

	pi.on("session_shutdown", async () => {
		abortInflight();
	});

	pi.on("input", (event, ctx) => {
		if (event.source === "extension") return { action: "continue" };
		if (ctx.mode !== "tui") return { action: "continue" };

		const loaded = loadConfig(ctx.cwd);
		const enabled = sessionEnabled ?? loaded.config.enabled;
		if (!enabled) return { action: "continue" };

		const text = event.text;
		if (loaded.config.skipNoise && isNoise(text)) return { action: "continue" };

		const decision = evaluatePolicy(loaded.config, text);
		if (decision.action === "skip") return { action: "continue" };
		if (decision.action === "invalid") {
			pi.appendEntry(ENTRY_TYPE, {
				status: "failed",
				reviewed: text,
				corrections: [],
				steps: [`Policy: ${decision.reason}`],
				error: decision.reason,
				ts: Date.now(),
			} satisfies ReviewCard);
			return { action: "continue" };
		}

		if (enabledRules(loaded.config).length === 0) {
			if (!warnedNoRules && ctx.hasUI) {
				ctx.ui.notify("lingo: no review rules are enabled", "warning");
				warnedNoRules = true;
			}
			return { action: "continue" };
		}

		void runReview(ctx, decision.prompt, decision.reason, loaded.config.showClear);
		return { action: "continue" };
	});

	async function runReview(
		ctx: ExtensionContext,
		prompt: string,
		policyReason: string,
		showClear: boolean,
	): Promise<void> {
		const controller = new AbortController();
		inflight.add(controller);
		try {
			const card = await reviewPrompt(pi, ctx, loadConfig(ctx.cwd).config, prompt, policyReason, controller.signal);
			if (controller.signal.aborted) return;
			if (card.status === "clear" && !showClear) return;
			pi.appendEntry(ENTRY_TYPE, card);
		} catch (error) {
			if (controller.signal.aborted) return;
			const message = error instanceof Error ? error.message : String(error);
			try {
				pi.appendEntry(ENTRY_TYPE, {
					status: "failed",
					reviewed: prompt,
					corrections: [],
					steps: [`Result: ${message}`],
					error: message,
					ts: Date.now(),
				} satisfies ReviewCard);
			} catch {
				// Session replaced while the review finished.
			}
		} finally {
			inflight.delete(controller);
		}
	}

	pi.registerCommand("lingo", {
		description: "Show or toggle language review for this session",
		handler: async (args, ctx) => {
			const command = args.trim().toLowerCase();
			const loaded = loadConfig(ctx.cwd);
			if (command === "on") {
				sessionEnabled = true;
				ctx.ui.notify("lingo: on for this session", "info");
				return;
			}
			if (command === "off") {
				sessionEnabled = false;
				abortInflight();
				ctx.ui.notify("lingo: off for this session", "info");
				return;
			}
			if (command && command !== "status") {
				ctx.ui.notify("usage: /lingo [on|off]", "warning");
				return;
			}
			const enabled = sessionEnabled ?? loaded.config.enabled;
			const rules = enabledRules(loaded.config).map((rule) => rule.name);
			ctx.ui.notify(
				[
					`lingo: ${enabled ? "on" : "off"}`,
					`policy ${loaded.config.policy.mode}`,
					`model ${loaded.config.model.provider}/${loaded.config.model.id}`,
					`output ${loaded.config.outputFormat}`,
					`rules ${rules.length > 0 ? rules.join(", ") : "none"}`,
				].join(" \u00b7 "),
				"info",
			);
		},
	});
}
