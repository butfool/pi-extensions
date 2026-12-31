import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { cloneConfig, DEFAULT_CONFIG } from "../src/config.ts";
import {
	ARCHIVE_CLOSE,
	ARCHIVE_OPEN,
	FRAME_TOKEN_ESTIMATE,
	NEWLINE_MARK,
	archiveCapacityChars,
	archiveEdgeChars,
	archiveFromDetails,
	buildArchiveContent,
	buildSnapcompactCompaction,
	clampGeometry,
	collectUserPrompts,
	displayWidth,
	frameLimitForTrigger,
	framePixelSize,
	leavesHeadroom,
	planArchive,
	restoreNewlines,
	wrapTextLines,
} from "../src/snapcompact.ts";

function samplePreparation() {
	return {
		firstKeptEntryId: "entry-keep",
		messagesToSummarize: [
			{ role: "user", content: "explain the cache change", timestamp: 1 },
			{
				role: "assistant",
				content: [{ type: "text", text: "The cache now keeps the last 20k tokens." }],
				timestamp: 2,
			},
		],
		turnPrefixMessages: [],
		isSplitTurn: false,
		tokensBefore: 40000,
		previousSummary: undefined,
		fileOps: { read: new Set(["src/cache.ts"]), written: new Set(), edited: new Set(["src/cache.ts"]) },
		settings: { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 },
	};
}

test("displayWidth counts CJK glyphs as two cells and wrap respects columns", () => {
	assert.equal(displayWidth("abc"), 3);
	assert.equal(displayWidth("你好"), 4);
	const lines = wrapTextLines("first line\n\n\nsecond 你好世界 line", 8);
	assert.ok(lines.every((line) => displayWidth(line) <= 8), JSON.stringify(lines));
	assert.ok(lines.filter((line) => line === "").length <= 1, "collapses blank runs");
});

test("planArchive keeps text edges and drops oldest middle lines past frame capacity", () => {
	const lines = Array.from({ length: 30 }, (_, index) => `line ${index}`);
	const plan = planArchive(lines, {
		...cloneConfig(DEFAULT_CONFIG).snapcompact,
		maxFrames: 1,
		linesPerFrame: 4,
		textEdgeChars: 50,
		charsPerLine: 10,
	});
	assert.ok(plan.frameLineGroups.flat().length <= 4);
	assert.ok(plan.textHead.includes("line 0"));
	assert.ok(plan.textTail.includes("line 29"));
	assert.match(plan.textHead, /characters omitted/);
	assert.ok(plan.truncatedChars > 0);
});

test("archive edges default to one frame of characters and follow the frame capacity", () => {
	const config = cloneConfig(DEFAULT_CONFIG).snapcompact;
	assert.equal(config.textEdgeChars, 0);
	assert.equal(archiveEdgeChars(config), archiveCapacityChars(config));
	assert.equal(archiveEdgeChars({ ...config, textEdgeChars: 1200 }), 1200);

	const rows = wrapTextLines("x".repeat(110 * 400), 110);
	const plan = planArchive(rows, { ...config, maxFrames: 4 });
	assert.equal(plan.frameLineGroups.length, 4);
	const edgeChars = archiveEdgeChars(config);
	assert.ok(plan.textHead.startsWith("x".repeat(edgeChars)));
	assert.match(plan.textHead, /earlier characters omitted from the archive/);
	assert.equal(plan.textTail.length, edgeChars);
	assert.ok(plan.truncatedChars > 0);
});

test("wrapTextLines packs the transcript solid and marks line breaks", () => {
	const rows = wrapTextLines("aaa\nbbb\n\n\nccc", 12);
	assert.equal(rows.length, 1);
	assert.equal(restoreNewlines(rows[0]), "aaa\nbbb\n\nccc");
	assert.ok(rows[0].includes(NEWLINE_MARK));
	assert.ok(rows.every((row) => displayWidth(row) <= 12));

	// A literal block glyph in the transcript must not come back as a newline.
	const literal = wrapTextLines("progress \u2588\u2588\u2588 done", 40);
	assert.equal(restoreNewlines(literal.join("")), "progress ### done");
});

test("buildArchiveContent drops frames past the payload budget and keeps the newest", async () => {
	const frames = ["frame-000.png", "frame-001.png", "frame-002.png"];
	const archive = {
		version: 1,
		leadIn: "lead in",
		fileList: "",
		textHead: "head",
		textTail: "tail",
		sourceText: "head\nbody\ntail",
		framesDir: "multi-compact-frames/run",
		frameFiles: frames,
		stats: { frames: 3, totalChars: 12, textChars: 8, truncatedChars: 0, base64Bytes: 1200 },
	};
	const payload = Buffer.alloc(300, 1);
	const blocks = await buildArchiveContent(archive, {
		vision: true,
		textFallbackChars: 24_000,
		maxFrameDataBytes: 800,
		readFrame: () => payload,
	});
	const images = blocks.filter((block) => block.type === "image");
	assert.equal(images.length, 2, "only the two newest frames fit the budget");
	assert.ok(blocks.some((block) => block.type === "text" && block.text.includes("1 archived image frame could not be included")));
	assert.equal(blocks.at(-1).type, "text");
	assert.ok(blocks.at(-1).text.includes(ARCHIVE_CLOSE));

	const textOnly = await buildArchiveContent(archive, {
		vision: true,
		textFallbackChars: 24_000,
		maxFrameDataBytes: 0,
		readFrame: () => assert.fail("text fallback should not read PNG frames"),
	});
	assert.equal(textOnly.filter((block) => block.type === "image").length, 0);
	assert.ok(textOnly.some((block) => block.type === "text" && block.text.includes(archive.sourceText)));

	const capped = await buildArchiveContent(archive, {
		vision: true,
		textFallbackChars: 24_000,
		maxFrameDataBytes: 3_000_000,
		maxImages: 1,
		readFrame: () => payload,
	});
	assert.equal(capped.filter((block) => block.type === "image").length, 1, "only the model's image cap attaches");
	assert.ok(capped.some((block) => block.type === "text" && block.text.includes("only the images the model accepts in one request fit")));
});

test("retained user prompts ride along in the summary and the archive details", async () => {
	const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), "multi-compact-test-"));
	const config = cloneConfig(DEFAULT_CONFIG).snapcompact;
	const preparation = samplePreparation();
	preparation.messagesToSummarize = [
		{ role: "user", content: "rename the config loader", timestamp: 1 },
		{ role: "assistant", content: [{ type: "text", text: "done" }], timestamp: 2 },
		{ role: "user", content: "now add a cache", timestamp: 3 },
	];
	const built = await buildSnapcompactCompaction(preparation, [], config, sessionDir);
	assert.equal(built.archive.retainedPrompts, "now add a cache\n\nrename the config loader");
	assert.match(built.compaction.summary, /EARLIER USER REQUESTS/);
	assert.match(built.compaction.summary, /now add a cache/);
	const roundTrip = archiveFromDetails(built.compaction.details);
	assert.equal(roundTrip.retainedPrompts, built.archive.retainedPrompts);

	const quiet = await buildSnapcompactCompaction(preparation, [], { ...config, retainedPromptChars: 0 }, sessionDir);
	assert.equal(quiet.archive.retainedPrompts, undefined);
	assert.ok(!quiet.compaction.summary.includes("EARLIER USER REQUESTS"));
});

test("snapcompact writes PNG frames, stores an archive, and expands to image blocks", async () => {
	const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), "multi-compact-test-"));
	const config = cloneConfig(DEFAULT_CONFIG).snapcompact;
	const built = await buildSnapcompactCompaction(
		samplePreparation(),
		[],
		config,
		sessionDir,
		new Date("2026-12-29T12:00:00.000Z"),
	);
	const archive = archiveFromDetails(built.compaction.details);
	assert.ok(archive, "archive round-trips through details");
	assert.ok(archive.frameFiles.length >= 1);
	assert.equal(archive.stats.frames, archive.frameFiles.length);
	assert.match(archive.framesDir, /^multi-compact-frames[\\/]2026-12-29T12-00-00-000Z-[\da-f-]{36}$/);
	assert.match(built.compaction.summary, /Resume the prior conversation/);
	const stats = built.compaction.details.multiCompact.stats;
	assert.equal(stats.frameTokens, archive.frameFiles.length * FRAME_TOKEN_ESTIMATE);
	assert.ok(stats.summaryTokens >= stats.frameTokens, "saved tokens account for the injected frames");
	assert.ok(archive.stats.base64Bytes > 0);
	assert.ok(archive.sourceText.length <= archive.stats.totalChars);
	assert.ok(
		built.compaction.estimatedTokensAfter >= 20000 + archive.frameFiles.length * FRAME_TOKEN_ESTIMATE,
		"estimatedTokensAfter includes the frame images",
	);
	for (const file of archive.frameFiles) {
		const bytes = fs.readFileSync(path.join(sessionDir, archive.framesDir, file));
		assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
	}

	const visionBlocks = await buildArchiveContent(archive, {
		vision: true,
		textFallbackChars: config.textFallbackChars,
		readFrame: (filename) => fs.readFileSync(path.join(sessionDir, archive.framesDir, filename)),
	});
	assert.equal(visionBlocks[0].type, "text");
	assert.ok(visionBlocks[0].text.includes(ARCHIVE_OPEN));
	assert.ok(visionBlocks.some((block) => block.type === "image" && block.mimeType === "image/png"));
	assert.ok(visionBlocks.at(-1).text.includes(ARCHIVE_CLOSE));

	const textBlocks = await buildArchiveContent(archive, {
		vision: false,
		textFallbackChars: config.textFallbackChars,
		readFrame: () => undefined,
	});
	assert.equal(textBlocks.length, 1);
	assert.equal(textBlocks[0].type, "text");
	assert.ok(textBlocks[0].text.includes("explain the cache change"));
	assert.ok(!textBlocks.some((block) => block.type === "image"));
});

test("non-vision expansion carries the kept text once, without repeating the text edges", async () => {
	const archive = {
		version: 1,
		leadIn: "lead in",
		fileList: "",
		textHead: "HEAD-EDGE",
		textTail: "TAIL-EDGE",
		sourceText: "HEAD-EDGE\nframe body\nTAIL-EDGE",
		framesDir: "multi-compact-frames/run",
		frameFiles: ["frame-000.png"],
		stats: { frames: 1, totalChars: 27, textChars: 18, truncatedChars: 0, base64Bytes: 0 },
	};
	const blocks = await buildArchiveContent(archive, {
		vision: false,
		textFallbackChars: 24_000,
		readFrame: () => undefined,
	});
	assert.equal(blocks.length, 1);
	assert.equal(blocks[0].text.split("HEAD-EDGE").length - 1, 1);
	assert.equal(blocks[0].text.split("TAIL-EDGE").length - 1, 1);
	assert.ok(blocks[0].text.includes("frame body"));
});

test("frame limits are sized from the room under the compaction trigger", () => {
	const config = cloneConfig(DEFAULT_CONFIG).snapcompact;
	// No window information keeps the configured limit.
	assert.equal(frameLimitForTrigger(config, {}), config.maxFrames);
	// A 200k window whose trigger leaves room for far more than maxFrames keeps maxFrames.
	assert.equal(
		frameLimitForTrigger(config, { contextWindow: 200_000, reserveTokens: 16_384, tokensBefore: 185_237, oldTokens: 148_973 }),
		config.maxFrames,
	);
	// A small window leaves almost no room, and Oh My Pi always allows one frame.
	assert.equal(
		frameLimitForTrigger(config, { contextWindow: 32_768, reserveTokens: 16_384, tokensBefore: 30_000, oldTokens: 24_000 }),
		1,
	);
	// The provider image cap wins over the room.
	assert.equal(
		frameLimitForTrigger(config, { contextWindow: 200_000, reserveTokens: 16_384, tokensBefore: 185_237, oldTokens: 148_973, maxImages: 3 }),
		3,
	);
	assert.equal(frameLimitForTrigger({ ...config, maxFrames: 0 }, {}), 0);
});

test("frame geometry is clamped to the model's own image box", () => {
	const config = cloneConfig(DEFAULT_CONFIG).snapcompact;
	const size = framePixelSize(config);
	assert.deepEqual(size, { width: 912, height: 676 });
	assert.equal(clampGeometry(config, { maxWidth: 2000, maxHeight: 2000 }), config, "a box that fits changes nothing");
	const clamped = clampGeometry(config, { maxWidth: 600, maxHeight: 400 });
	const clampedSize = framePixelSize(clamped);
	assert.ok(clampedSize.width <= 600 && clampedSize.height <= 400, JSON.stringify(clampedSize));
});

test("leavesHeadroom applies the 80% recovery band under the compaction trigger", () => {
	assert.equal(leavesHeadroom(50_000, 200_000, 16_384), true);
	assert.equal(leavesHeadroom(180_000, 200_000, 16_384), false);
	assert.equal(leavesHeadroom(999_999, undefined, undefined), true);
});

test("retained user prompts keep the newest instructions verbatim under a budget", () => {
	const prompts = collectUserPrompts(
		[
			{ role: "user", content: "first request", timestamp: 1 },
			{ role: "assistant", content: [{ type: "text", text: "ok" }], timestamp: 2 },
			{ role: "user", content: "second request", timestamp: 3 },
			{ role: "user", content: "second request", timestamp: 4 },
		],
		100,
	);
	assert.equal(prompts, "second request\n\nfirst request");
	assert.equal(collectUserPrompts([{ role: "user", content: "x".repeat(500), timestamp: 1 }], 100), "");
	assert.equal(collectUserPrompts([{ role: "user", content: "x", timestamp: 1 }], 0), "");
});

test("a small context window caps the archive at the affordable frames", async () => {
	const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), "multi-compact-test-"));
	const config = cloneConfig(DEFAULT_CONFIG).snapcompact;
	const preparation = samplePreparation();
	preparation.tokensBefore = 200_000;
	preparation.messagesToSummarize = [
		{ role: "user", content: "x ".repeat(40_000), timestamp: 1 },
		{ role: "assistant", content: [{ type: "text", text: "done" }], timestamp: 2 },
	];
	const wide = await buildSnapcompactCompaction(preparation, [], config, sessionDir, new Date(), {
		contextWindow: 1_000_000,
		reserveTokens: 16_384,
	});
	const narrow = await buildSnapcompactCompaction(preparation, [], config, sessionDir, new Date(), {
		contextWindow: 32_768,
		reserveTokens: 16_384,
	});
	assert.ok(wide.archive.stats.frames > 1, `wide window used ${wide.archive.stats.frames} frames`);
	assert.ok(narrow.archive.stats.frames <= 1, `narrow window used ${narrow.archive.stats.frames} frames`);
	assert.ok(narrow.archive.stats.truncatedChars > 0, "dropped history is accounted for");
	const imageCapped = await buildSnapcompactCompaction(preparation, [], config, sessionDir, new Date(), { maxImages: 2 });
	assert.equal(imageCapped.archive.stats.frames, 2);
});

test("snapcompact refuses a transcript the frame font cannot render", async () => {
	const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), "multi-compact-test-"));
	const config = cloneConfig(DEFAULT_CONFIG).snapcompact;
	const preparation = samplePreparation();
	preparation.messagesToSummarize = [{ role: "user", content: "مرحبا بالعالم ".repeat(200), timestamp: 1 }];
	await assert.rejects(
		() => buildSnapcompactCompaction(preparation, [], config, sessionDir),
		/renderable character set/,
	);
});

test("maxFrames: 0 keeps a bounded text-only archive instead of the whole transcript", () => {
	const config = { ...cloneConfig(DEFAULT_CONFIG).snapcompact, maxFrames: 0 };
	const rows = wrapTextLines("y".repeat(110 * 200), 110);
	const plan = planArchive(rows, config);
	assert.equal(plan.frameLineGroups.length, 0);
	assert.equal(plan.textTail.length, 110 * config.linesPerFrame);
	assert.ok(plan.truncatedChars > 0);
});

test("a text-only archive preserves every row when the transcript fits", () => {
	const lines = ["first", "second", "third", "newest"];
	const plan = planArchive(lines, { ...DEFAULT_CONFIG.snapcompact, maxFrames: 0 });
	assert.equal(plan.truncatedChars, 0);
	assert.match(plan.textHead, /first.*newest/);
	assert.deepEqual(plan.frameLineGroups, []);
});

test("archiveFromDetails rejects malformed details", () => {
	assert.equal(archiveFromDetails(undefined), undefined);
	assert.equal(archiveFromDetails({ multiCompact: { method: "snapcompact", archive: { version: 2 } } }), undefined);
	assert.equal(archiveFromDetails({ multiCompact: { method: "shake" } }), undefined);
});

test("archiveFramePath rejects path traversal and foreign frame names", async () => {
	const { archiveFramePath } = await import("../src/index.ts");
	const archive = {
		version: 1,
		leadIn: "",
		fileList: "",
		textHead: "",
		textTail: "",
		sourceText: "",
		framesDir: "multi-compact-frames/2026-12-29T12-00-00-000Z",
		frameFiles: ["frame-000.png"],
		stats: { frames: 1, totalChars: 0, textChars: 0, truncatedChars: 0, base64Bytes: 0 },
	};
	assert.ok(archiveFramePath("/tmp/session", archive, "frame-000.png"));
	assert.equal(archiveFramePath("/tmp/session", archive, "../secret.png"), undefined);
	assert.equal(archiveFramePath("/tmp/session", { ...archive, framesDir: "multi-compact-frames/../escape" }, "frame-000.png"), undefined);
	assert.equal(archiveFramePath("/tmp/session", { ...archive, framesDir: "other-dir/abc" }, "frame-000.png"), undefined);
});
