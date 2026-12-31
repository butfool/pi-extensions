// Draw mermaid fences in assistant replies as terminal images rendered by the
// local mermaid-cli (`mmdc`) instead of Pi's own Unicode diagrams.
//
// Pi exposes no assistant-text renderer, so the extension registers a Markdown
// transformer: a closed fence whose PNG is already cached is replaced by the
// terminal's inline image sequence. A missing image is rendered in the
// background; the transformer never waits on mmdc. When that render finishes,
// the transcript is invalidated so the fence becomes the image. The session,
// exports and model context keep the mermaid source. A diagram taller than most
// of the screen is scaled down to fit that height, and every drawn diagram
// carries a link under it to the cached SVG (or PNG where no SVG was written),
// which the terminal opens in the system's image viewer.
import { existsSync } from "node:fs";

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";

import { cacheKey, imagePath, renderMermaid, vectorPath } from "./convert.ts";
import { rewriteMermaidFences } from "./fences.ts";
import { imageLines } from "./image.ts";

/** Conversions that run at once; each mmdc spawns its own browser. */
const MAX_CONCURRENT = 2;
const MAX_QUEUED = 64;

export default function piMermaidImage(pi: ExtensionAPI): void {
	let ctx: ExtensionContext | undefined;
	let tui: TUI | undefined;
	const inflight = new Set<string>();
	// Repainting a transcript larger than the cache must not reconvert its evicted images.
	const attempted = new Set<string>();
	let active = 0;
	let lifetime = new AbortController();
	const queue: (() => void)[] = [];

	const run = (task: () => Promise<void>): void => {
		const start = (): void => {
			active++;
			void task().finally(() => {
				active--;
				queue.shift()?.();
			});
		};
		if (active < MAX_CONCURRENT) start();
		else queue.push(start);
	};

	const redraw = (): void => {
		tui?.invalidate();
		tui?.requestRender();
	};

	const reportFailure = (error: unknown): void => {
		const message = error instanceof Error ? error.message : String(error);
		ctx?.ui.notify(`mermaid image: ${message}`, "warning");
	};

	const schedule = (key: string, source: string): void => {
		if (inflight.has(key) || attempted.has(key) || queue.length >= MAX_QUEUED) return;
		const generation = lifetime;
		attempted.add(key);
		inflight.add(key);
		run(async () => {
			try {
				await renderMermaid(source, key, generation.signal);
				if (!generation.signal.aborted) redraw();
			} catch (error) {
				if (!generation.signal.aborted) reportFailure(error);
			} finally {
				if (generation === lifetime) inflight.delete(key);
			}
		});
	};

	pi.registerMarkdownTransformer((markdown, context) => {
		// Diagrams render in assistant replies; user text and thinking are left alone.
		if (context.messageType !== "assistant") return markdown;
		const rewritten = rewriteMermaidFences(markdown, (source) => {
			if (!source) return undefined;
			const key = cacheKey(source);
			const file = imagePath(key);
			if (!existsSync(file)) {
				schedule(key, source);
				return undefined;
			}
			return imageLines(file, context.availableWidth, vectorPath(key)).join("\n");
		});
		return rewritten ?? markdown;
	});

	const captureTui = (session: ExtensionContext): void => {
		const setWidget = session.ui?.setWidget;
		if (typeof setWidget !== "function") return;
		try {
			// The widget factory is the public way to reach the TUI. It is removed
			// immediately; the reference is only used to redraw after a render.
			setWidget.call(session.ui, "pi-mermaid-image", (ui) => {
				tui = ui;
				return { render: () => [], invalidate() {} };
			});
			setWidget.call(session.ui, "pi-mermaid-image", undefined);
		} catch {
			tui = undefined;
		}
	};

	const attach = (_event: unknown, session: ExtensionContext): void => {
		ctx = session;
		captureTui(session);
		const mode = pi.getSettings().markdown?.mermaid ?? "streaming";
		if (mode !== "off") {
			session.ui.notify(
				`mermaid image: set markdown.mermaid to "off" so Pi leaves the fence for this extension (currently "${mode}")`,
				"warning",
			);
		}
	};

	pi.on("session_start", attach);
	pi.on("session_shutdown", () => {
		ctx = undefined;
		tui = undefined;
		lifetime.abort();
		lifetime = new AbortController();
		queue.length = 0;
		inflight.clear();
		attempted.clear();
	});
}
