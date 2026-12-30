import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { Markdown, resetCapabilitiesCache, setCapabilities } from "@earendil-works/pi-tui";

import { cacheKey, imagePath, renderMermaidSync } from "../src/convert.ts";
import { rewriteMermaidFences } from "../src/fences.ts";
import { figureRowLimit, imageLines } from "../src/image.ts";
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
	try {
		return run();
	} finally {
		if (previous === undefined) delete process.env[name];
		else process.env[name] = previous;
	}
}

function withTempCache(run) {
	const dir = mkdtempSync(join(tmpdir(), "pi-mermaid-image-"));
	try {
		return withEnv("XDG_CACHE_HOME", dir, () => run(dir));
	} finally {
		rmSync(dir, { recursive: true, force: true });
		resetCapabilitiesCache();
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

test("renderMermaidSync reports a missing mmdc without leaving a cache file behind", () => {
	withTempCache(() => {
		withEnv("PI_MERMAID_IMAGE_MMDC", join(tmpdir(), "no-such-mmdc-binary"), () => {
			assert.throws(() => renderMermaidSync("graph TD\nA-->B", cacheKey("graph TD\nA-->B")), /mmdc not found/);
		});
	});
});

test("the transformer keeps the fence when the render cannot finish", () => {
	withTempCache(() => {
		withEnv("PI_MERMAID_IMAGE_MMDC", join(tmpdir(), "no-such-mmdc-binary"), () => {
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
		});
	});
});
