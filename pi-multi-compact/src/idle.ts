import type { IdleConfig } from "./types.ts";

export interface IdleCompactContext {
	isIdle(): boolean;
	hasPendingMessages(): boolean;
	getContextUsage(): { tokens: number | null } | undefined;
	compact(options?: { onError?: (error: Error) => void }): void;
	ui: {
		notify(message: string, level: "info" | "warning" | "error"): void;
		getEditorText?: () => string;
	};
}

export interface IdleCompactor {
	arm(ctx: IdleCompactContext, config: { enabled: boolean; idle: IdleConfig }): void;
	cancel(): void;
	setPromptOpen(open: boolean): void;
}

export function createIdleCompactor(load: () => { enabled: boolean; idle: IdleConfig }): IdleCompactor {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let generation = 0;
	let promptOpen = false;

	const cancel = (): void => {
		if (timer !== undefined) clearTimeout(timer);
		timer = undefined;
		generation += 1;
	};

	const arm = (ctx: IdleCompactContext, config: { enabled: boolean; idle: IdleConfig }): void => {
		cancel();
		if (!config.enabled || !config.idle.enabled) return;
		const tokens = ctx.getContextUsage()?.tokens;
		if (tokens == null || tokens < config.idle.thresholdTokens) return;
		const armed = generation;
		timer = setTimeout(() => {
			if (armed !== generation) return;
			timer = undefined;
			fire(ctx);
		}, config.idle.timeoutSeconds * 1000);
	};

	const fire = (ctx: IdleCompactContext): void => {
		const config = load();
		if (!config.enabled || !config.idle.enabled) return;
		if (!ctx.isIdle() || ctx.hasPendingMessages() || promptOpen) {
			arm(ctx, config);
			return;
		}
		const draft = ctx.ui.getEditorText?.().trim() ?? "";
		if (draft) {
			arm(ctx, config);
			return;
		}
		const tokens = ctx.getContextUsage()?.tokens;
		if (tokens == null || tokens < config.idle.thresholdTokens) return;
		ctx.ui.notify(
			`multi-compact: idle for ${config.idle.timeoutSeconds}s with ${tokens.toLocaleString()} tokens; compacting`,
			"info",
		);
		try {
			ctx.compact({
				onError: (error) => {
					ctx.ui.notify(`multi-compact: idle compaction failed: ${error.message}`, "error");
				},
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			ctx.ui.notify(`multi-compact: idle compaction failed: ${message}`, "error");
		}
	};

	return {
		arm,
		cancel,
		setPromptOpen(open) {
			promptOpen = open;
		},
	};
}
