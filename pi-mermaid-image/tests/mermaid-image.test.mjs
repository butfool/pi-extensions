import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { Markdown, resetCapabilitiesCache, setCapabilities } from "@earendil-works/pi-tui";

import { cacheKey, imagePath, MAX_CACHE_FILES, pruneCache, renderMermaid, vectorPath } from "../src/convert.ts";
import { rewriteMermaidFences } from "../src/fences.ts";
import { figureRowLimit, IMAGE_CACHE_LIMIT, imageCacheSize, imageLines } from "../src/image.ts";
import registerExtension from "../src/index.ts";

// A 1x1 PNG; enough for the dimension reader and the terminal encoders.
const PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const theme = new Proxy(
	{},
	{
		get: (_target, property) => {
			if (property === "fg" || property === "bg") return (_color, text) => text;
			return (text) => String(text ?? "");
		},
	}
);

function withStdoutRows(rows, run) {
	const descriptor = Object.getOwnPropertyDescriptor(process.stdout, "rows");
	Object.defineProperty(process.stdout, "rows", { value: rows, configurable: true });
	try {
		return run();
	} finally {
		if (descriptor) Object.defineProperty(process.stdout, "rows", descriptor);
		else Reflect.deleteProperty(process.stdout, "rows");
	}
}

/** A PNG header with the given size: the dimension reader reads IHDR, the terminal is never asked to decode the bytes. */
function fakePng(widthPx, heightPx) {
	const png = Buffer.alloc(64);
	png.writeUInt32BE(0x89504e47, 0);
	png.writeUInt32BE(widthPx, 16);
	png.writeUInt32BE(heightPx, 20);
	return png;
}

function withEnv(name, value, run) {
	const previous = process.env[name];
	process.env[name] = value;
	const restore = () => {
		if (previous === undefined) delete process.env[name];
		else process.env[name] = previous;
	};
	try {
		const result = run();
		if (result && typeof result.then === "function") return result.finally(restore);
		restore();
		return result;
	} catch (error) {
		restore();
		throw error;
	}
}

function withTempCache(run) {
	const dir = mkdtempSync(join(tmpdir(), "pi-mermaid-image-"));
	const finish = () => {
		rmSync(dir, { recursive: true, force: true });
		resetCapabilitiesCache();
	};
	try {
		const result = withEnv("XDG_CACHE_HOME", dir, () => run(dir));
		if (result && typeof result.then === "function") return result.finally(finish);
		finish();
		return result;
	} catch (error) {
		finish();
		throw error;
	}
}

test("rewriteMermaidFences rewrites closed fences and leaves the rest alone", () => {
	const text = ["before", "```mermaid", "graph TD", "  A-->B", "```", "after"].join("\n");
	assert.equal(rewriteMermaidFences(text, () => "REPLACED"), "before\nREPLACED\nafter");
	assert.equal(
		rewriteMermaidFences(["```mermaid", "graph TD"].join("\n"), () => "REPLACED"),
		undefined,
	);
	assert.equal(
		rewriteMermaidFences(["```js", "const a = 1", "```"].join("\n"), () => "REPLACED"),
		undefined,
	);
	assert.equal(rewriteMermaidFences("no diagrams here", () => "REPLACED"), undefined);
	assert.equal(
		rewriteMermaidFences(text, () => undefined),
		undefined,
	);
	assert.equal(
		rewriteMermaidFences(["```mermaid title", "graph TD", "````"].join("\n"), (source) => source),
		"graph TD",
	);
	assert.equal(
		rewriteMermaidFences(["```Mermaid", "graph TD", "```"].join("\n"), () => "REPLACED"),
		"REPLACED",
	);
	assert.equal(
		rewriteMermaidFences(["```js", "```mermaid", "graph TD", "```", "```"].join("\n"), () => "REPLACED"),
		undefined,
	);
	assert.equal(
		rewriteMermaidFences(["> ```mermaid", "> graph TD", "> ```"].join("\n"), () => "REPLACED"),
		undefined,
	);
});

test("cache keys follow the source and the cache stays under XDG_CACHE_HOME", () => {
	withTempCache(() => {
		assert.notEqual(cacheKey("graph TD\nA-->B"), cacheKey("graph TD\nA-->C"));
		assert.equal(cacheKey("graph TD\nA-->B"), cacheKey("graph TD\nA-->B"));
		assert.match(imagePath(cacheKey("graph TD\nA-->B")), /pi-mermaid-image[/\\][0-9a-f]{64}\.png$/);
	});
});

test("imageLines falls back to a note naming the file when the terminal has no image protocol", () => {
	withTempCache((dir) => {
		const file = join(dir, "diagram.png");
		writeFileSync(file, Buffer.from(PNG_BASE64, "base64"));
		setCapabilities({ images: null, trueColor: true, hyperlinks: false });
		const lines = imageLines(file, 200);
		assert.equal(lines.length, 1);
		assert.ok(lines[0].includes("[Image:"), lines[0]);
		assert.ok(lines[0].includes(file), lines[0]);
	});
});

test("imageLines builds a Kitty sequence whose terminator survives Markdown, then the viewer link", () => {
	withTempCache((dir) => {
		const file = join(dir, "diagram.png");
		writeFileSync(file, Buffer.from(PNG_BASE64, "base64"));
		setCapabilities({ images: "kitty", trueColor: true, hyperlinks: false });
		withStdoutRows(50, () => {
			const lines = imageLines(file, 60);
			assert.ok(lines[0].startsWith("\u001b_G"), JSON.stringify(lines[0].slice(0, 12)));
			assert.ok(lines[0].endsWith("\u001b\\\\"), JSON.stringify(lines[0].slice(-6)));
			assert.equal(lines.at(-1), `Open in image viewer: ${file}`);

			const markdown = new Markdown("before\nPLACEHOLDER\nafter", 1, 0, theme, undefined, {
				transform: (text) => text.replace("PLACEHOLDER", lines.join("\n")),
			});
			const rendered = markdown.render(60);
			const imageRow = rendered.find((row) => row.includes("\u001b_G"));
			assert.ok(imageRow, "the image row reaches the Markdown output");
			assert.ok(imageRow.endsWith("\u001b\\"), JSON.stringify(imageRow.slice(-6)));
		});
	});
});

test("a fitting diagram keeps every row it draws over once Markdown renders it", () => {
	withTempCache((dir) => {
		const file = join(dir, "wide.png");
		writeFileSync(file, fakePng(1200, 400));
		setCapabilities({ images: "kitty", trueColor: true, hyperlinks: false });
		withStdoutRows(50, () => {
			const lines = imageLines(file, 200);
			const imageRowCount = lines.length - 1;
			assert.ok(lines[0].startsWith("\u001b_G"), "the sequence is the first row");
			assert.ok(imageRowCount > 1, "the diagram spans several rows");
			assert.ok(
				lines.slice(1, -1).every((line) => line === "\u001b[0m"),
				"filler rows carry a zero-width reset so Markdown keeps them",
			);
			assert.equal(lines.at(-1), `Open in image viewer: ${file}`);

			const markdown = new Markdown("top\nPLACEHOLDER\nbottom", 0, 0, theme, undefined, {
				transform: (text) => text.replace("PLACEHOLDER", lines.join("\n")),
			});
			const rendered = markdown.render(200);
			assert.equal(rendered.length, lines.length + 2);
			assert.ok(rendered.some((row) => row.includes(`Open in image viewer: ${file}`)));
		});
	});
});

test("a diagram taller than the screen is scaled down to the row limit and keeps its link", () => {
	withTempCache((dir) => {
		const file = join(dir, "tall.png");
		writeFileSync(file, fakePng(1701, 4401));
		setCapabilities({ images: "kitty", trueColor: true, hyperlinks: false });
		withStdoutRows(50, () => {
			assert.equal(figureRowLimit(), 37);
			const lines = imageLines(file, 150);
			const imageRowCount = lines.length - 1;
			assert.ok(lines[0].startsWith("\u001b_G"), "the sequence is the first row");
			const rows = Number(/\br=(\d+)/.exec(lines[0])?.[1]);
			assert.equal(rows, 37, "the image takes the row limit, not more");
			const columns = Number(/\bc=(\d+)/.exec(lines[0])?.[1]);
			assert.ok(columns < 150, `the width shrinks with the height (columns ${columns})`);
			assert.equal(imageRowCount, rows);
			assert.equal(lines.at(-1), `Open in image viewer: ${file}`);
		});

		setCapabilities({ images: "kitty", trueColor: true, hyperlinks: true });
		withStdoutRows(50, () => {
			const lines = imageLines(file, 150);
			assert.ok(lines.at(-1)?.includes(`[Open in image viewer](${pathToFileURL(file).href})`), lines.at(-1));
		});
	});
});

test("imageLines links the SVG when the diagram has one and names it in the fallback note", () => {
	withTempCache((dir) => {
		const png = join(dir, "diagram.png");
		const svg = join(dir, "diagram.svg");
		writeFileSync(png, Buffer.from(PNG_BASE64, "base64"));
		writeFileSync(svg, "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");

		setCapabilities({ images: null, trueColor: true, hyperlinks: false });
		const note = imageLines(png, 200, svg);
		assert.ok(note[0].includes("[image/svg+xml]"), note[0]);
		assert.ok(note[0].includes("diagram.svg"), note[0]);

		setCapabilities({ images: "kitty", trueColor: true, hyperlinks: true });
		withStdoutRows(50, () => {
			assert.ok(
				imageLines(png, 100, svg).at(-1)?.includes(`[Open in image viewer](${pathToFileURL(svg).href})`),
			);
			assert.equal(
				imageLines(png, 100, join(dir, "missing.svg")).at(-1),
				`[Open in image viewer](${pathToFileURL(png).href})`,
				"a missing SVG falls back to the PNG link",
			);
		});
		resetCapabilitiesCache();
	});
});

function writeFakeMmdc(dir) {
	const bin = join(dir, "fake-mmdc.mjs");
	writeFileSync(
		bin,
		`#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const out = args[args.indexOf("-o") + 1];
if (process.env.MMDC_LOG) appendFileSync(process.env.MMDC_LOG, "run\\n");
if (process.env.MMDC_ARGS_LOG) {
  const configPath = args[args.indexOf("-c") + 1];
  appendFileSync(process.env.MMDC_ARGS_LOG, JSON.stringify({ args, configPath, config: JSON.parse(readFileSync(configPath, "utf8")) }) + "\\n");
}
process.stdin.resume();
const delay = Number(process.env.MMDC_DELAY_MS || 0);
setTimeout(() => {
  writeFileSync(out, Buffer.from(process.env.MMDC_PNG, "base64"));
}, delay);
`,
	);
	chmodSync(bin, 0o755);
	return bin;
}

test("renderMermaid writes a terminal PNG and a viewer SVG from the natural diagram size", async () => {
	await withTempCache(async (dir) => {
		const bin = writeFakeMmdc(dir);
		const argsLog = join(dir, "mmdc-args.json");
		await withEnv("PI_MERMAID_IMAGE_MMDC", bin, async () => {
			await withEnv("MMDC_ARGS_LOG", argsLog, async () => {
				await withEnv("MMDC_PNG", PNG_BASE64, async () => {
					const key = cacheKey("graph TD\nA-->B");
					await renderMermaid("graph TD\nA-->B", key);
					const calls = readFileSync(argsLog, "utf8").trim().split("\n").map((line) => JSON.parse(line));
					assert.equal(calls.length, 2, "one render per output format");
					const output = (call) => call.args[call.args.indexOf("-o") + 1];
					const png = calls.find((call) => output(call).endsWith(".png"));
					const svg = calls.find((call) => output(call).endsWith(".svg"));
					assert.ok(png && svg, JSON.stringify(calls.map(output)));

					assert.deepEqual(png.args.slice(png.args.indexOf("--scale"), png.args.indexOf("--scale") + 2), ["--scale", "3"]);
					assert.ok(svg.args.includes("--no-font-embed"), "the SVG keeps its fonts external");
					assert.equal(svg.args.includes("--scale"), false);
					for (const call of calls) {
						assert.deepEqual(call.config.flowchart, { useMaxWidth: false });
						assert.deepEqual(call.config.sequence, { useMaxWidth: false });
						assert.equal(existsSync(call.configPath), false, "the temporary config file is removed after the render");
					}
					assert.ok(existsSync(imagePath(key)));
					assert.ok(existsSync(vectorPath(key)));
				});
			});
		});
	});
});

async function waitFor(check, timeoutMs = 2000) {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		if (check()) return;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error("timed out");
}

test("renderMermaid reports a missing mmdc without leaving a cache file behind", async () => {
	await withTempCache(async () => {
		await withEnv("PI_MERMAID_IMAGE_MMDC", join(tmpdir(), "no-such-mmdc-binary"), async () => {
			await assert.rejects(() => renderMermaid("graph TD\nA-->B", cacheKey("graph TD\nA-->B")), /mmdc not found/);
		});
	});
});

test("the transformer keeps the fence when the render cannot finish", async () => {
	await withTempCache(async () => {
		await withEnv("PI_MERMAID_IMAGE_MMDC", join(tmpdir(), "no-such-mmdc-binary"), async () => {
			let transformer;
			const pi = {
				registerMarkdownTransformer(fn) {
					transformer = fn;
				},
				on() {},
				getSettings() {
					return { markdown: { mermaid: "off" } };
				},
			};
			registerExtension(pi);
			assert.ok(transformer);
			const markdown = ["before", "```mermaid", "graph TD", "  A-->B", "```", "after"].join("\n");
			const context = { messageType: "assistant", isStreaming: false, availableWidth: 80 };
			assert.equal(transformer(markdown, context), markdown);
			assert.equal(transformer(markdown, { ...context, messageType: "user" }), markdown);
			await new Promise((resolve) => setTimeout(resolve, 50));
			assert.equal(transformer(markdown, context), markdown);
		});
	});
});

test("the final render does not wait for mmdc and one diagram is rendered once", async () => {
	await withTempCache(async (dir) => {
		const bin = writeFakeMmdc(dir);
		const log = join(dir, "mmdc.log");
		await withEnv("PI_MERMAID_IMAGE_MMDC", bin, async () => {
			await withEnv("MMDC_LOG", log, async () => {
				await withEnv("MMDC_PNG", PNG_BASE64, async () => {
					await withEnv("MMDC_DELAY_MS", "400", async () => {
						let transformer;
						registerExtension({
							registerMarkdownTransformer(fn) {
								transformer = fn;
							},
							on() {},
							getSettings() {
								return { markdown: { mermaid: "off" } };
							},
						});
						const markdown = ["```mermaid", "graph TD", "  A-->B", "```"].join("\n");
						const context = { messageType: "assistant", isStreaming: false, availableWidth: 200 };
						const started = Date.now();
						assert.equal(transformer(markdown, context), markdown);
						assert.equal(transformer(markdown, context), markdown);
						assert.ok(Date.now() - started < 200, "the transformer returned before mmdc finished");
						const key = cacheKey("graph TD\n  A-->B");
						const file = imagePath(key);
						await waitFor(() => existsSync(file) && existsSync(vectorPath(key)));
						assert.equal(readFileSync(log, "utf8"), "run\nrun\n");
						setCapabilities({ images: null, trueColor: true, hyperlinks: false });
						const drawn = transformer(markdown, context);
						assert.notEqual(drawn, markdown);
						assert.ok(drawn.includes(vectorPath(key)), drawn);
						rmSync(file);
						assert.equal(transformer(markdown, context), markdown);
						assert.equal(readFileSync(log, "utf8"), "run\nrun\n");
					});
				});
				});
			});
		});
	});

test("pruneCache drops the oldest diagrams once the file limit is exceeded", async () => {
	await withTempCache(async (dir) => {
		const cache = join(dir, "pi-mermaid-image");
		mkdirSync(cache, { recursive: true });
		for (let index = 0; index < MAX_CACHE_FILES + 2; index++) {
			const key = index.toString(16).padStart(64, "0");
			const stamp = new Date(1_700_000_000_000 + index * 1000);
			for (const extension of [".png", ".svg"]) {
				const file = join(cache, `${key}${extension}`);
				writeFileSync(file, Buffer.from(PNG_BASE64, "base64"));
				utimesSync(file, stamp, stamp);
			}
		}
		await pruneCache();
		const left = readdirSync(cache);
		const oldest = (0).toString(16).padStart(64, "0");
		for (const extension of [".png", ".svg"]) {
			const kept = left.filter((name) => name.endsWith(extension));
			assert.equal(kept.length, MAX_CACHE_FILES);
			assert.equal(kept.includes(`${oldest}${extension}`), false, "the PNG and the SVG of one diagram are evicted together");
		}
	});
});

test("pruneCache removes temp files left by a render that was killed, but keeps a running render's", async () => {
	await withTempCache(async (dir) => {
		const cache = join(dir, "pi-mermaid-image");
		mkdirSync(cache, { recursive: true });
		const key = "a".repeat(64);
		const stale = join(cache, `.${key}.${randomUUID()}.png`);
		const fresh = join(cache, `.${key}.${randomUUID()}.json`);
		for (const file of [stale, fresh]) writeFileSync(file, "partial");
		const old = new Date(Date.now() - 10 * 60 * 1000);
		utimesSync(stale, old, old);

		await pruneCache();
		assert.equal(existsSync(stale), false, "a temp file older than any render is removed");
		assert.equal(existsSync(fresh), true, "a temp file of a render still in flight is kept");
	});
});

test("decoded image cache stays within its limit", () => {
	withTempCache((dir) => {
		setCapabilities({ images: null, trueColor: true, hyperlinks: false });
		for (let index = 0; index < IMAGE_CACHE_LIMIT + 3; index++) {
			const file = join(dir, `diagram-${index}.png`);
			writeFileSync(file, Buffer.from(PNG_BASE64, "base64"));
			imageLines(file, 40);
		}
		assert.ok(imageCacheSize() <= IMAGE_CACHE_LIMIT, `cache held ${imageCacheSize()}`);
	});
});
