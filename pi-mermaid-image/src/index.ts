// Draw mermaid fences in assistant replies as terminal images rendered by the
// local mermaid-cli (`mmdc`) instead of Pi's own Unicode diagrams.
//
// Pi exposes no assistant-text renderer and no way to redraw one finished
// message, so the extension registers a Markdown transformer: a closed fence
// whose PNG is already cached is replaced by the terminal's inline image
// sequence. While a reply streams the fence is left as written and mmdc runs in
// the background; if the image is still missing when the stream ends, that
// final render waits for it. The session, exports and model context keep the
// mermaid source. A diagram taller than most of the screen is scaled down to
// fit that height, and every drawn diagram carries a link under it to the
// cached PNG, which the terminal opens in the system image viewer.
import { existsSync } from "node:fs";

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { cacheKey, imagePath, renderMermaid, renderMermaidSync } from "./convert.ts";
import { rewriteMermaidFences } from "./fences.ts";
import { imageLines } from "./image.ts";

/** Conversions that run at once; each mmdc spawns its own browser. */
const MAX_CONCURRENT = 2;

export default function piMermaidImage(pi: ExtensionAPI): void {
	let ctx: ExtensionContext | undefined;
	/** Running conversions by cache key. */
	const inflight = new Set<string>();
	/** Keys whose conversion failed in this session; kept so re-renders do not respawn mmdc in a loop. */
	const failed = new Set<string>();
	let active = 0;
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

	const reportFailure = (key: string, error: unknown): void => {
		const message = error instanceof Error ? error.message : String(error);
		failed.add(key);
		ctx?.ui.notify(`mermaid image: ${message}`, "warning");
	};

	const schedule = (key: string, source: string): void => {
		if (inflight.has(key)) return;
		inflight.add(key);
		run(async () => {
			try {
				await renderMermaid(source, key);
			} catch (error) {
				reportFailure(key, error);
			} finally {
				inflight.delete(key);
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
				if (failed.has(key)) return undefined;
				if (context.isStreaming) {
					schedule(key, source);
					return undefined;
				}
				try {
					renderMermaidSync(source, key);
				} catch (error) {
					reportFailure(key, error);
					return undefined;
				}
			}
			return imageLines(file, context.availableWidth).join("\n");
		});
		return rewritten ?? markdown;
	});

	const attach = (_event: unknown, session: ExtensionContext): void => {
		ctx = session;
		failed.clear();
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
	});
}
