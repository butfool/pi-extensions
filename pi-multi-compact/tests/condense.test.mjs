import test from "node:test";
import assert from "node:assert/strict";
import { condenseConversation, condenseText, elideDataUrls, MAX_FALLBACK_RATIO, normalizeText, renderability } from "../src/condense.ts";

const OPTIONS = {
	toolResultMaxChars: 200,
	toolArgMaxChars: 60,
	toolCallMaxChars: 300,
	includeThinking: true,
};

test("normalizeText rewrites typographic glyphs and drops emoji and control bytes", () => {
	assert.equal(normalizeText("“quoted” — dash… \u2705 ok"), '"quoted" - dash... [OK] ok');
	assert.equal(normalizeText("a\u200bb\x1b[31mc\x07"), "abc");
	assert.equal(normalizeText("emoji \u{1F680} stays out"), "emoji  stays out");
});

test("elideDataUrls replaces base64 payloads with their size", () => {
	const text = `see data:image/png;base64,${"A".repeat(120)} end`;
	assert.equal(elideDataUrls(text), "see [data URL omitted: image/png, 120 base64 chars] end");
});

test("condenseConversation pairs tool calls with their results and elides long output", () => {
	const messages = [
		{ role: "user", content: "fix the login timeout", timestamp: 1 },
		{
			role: "assistant",
			content: [
				{ type: "thinking", thinking: "look at the auth module first" },
				{ type: "text", text: "Inspecting src/auth.ts" },
				{ type: "toolCall", id: "call-1", name: "read", arguments: { path: "src/auth.ts" } },
			],
			timestamp: 2,
		},
		{
			role: "toolResult",
			toolCallId: "call-1",
			toolName: "read",
			content: [{ type: "text", text: "line one\n".repeat(120) }],
			isError: false,
			timestamp: 3,
		},
		{
			role: "assistant",
			content: [{ type: "toolCall", id: "call-2", name: "bash", arguments: { command: `curl data:text/plain;base64,${"B".repeat(80)}` } }],
			timestamp: 4,
		},
		{ role: "toolResult", toolCallId: "call-2", toolName: "bash", content: [{ type: "text", text: "HTTP 500" }], isError: true, timestamp: 5 },
	];
	const transcript = condenseConversation(messages, OPTIONS);
	assert.match(transcript, /^\u00b6user:\nfix the login timeout/);
	assert.match(transcript, /\u00b6think:\nlook at the auth module first/);
	assert.match(transcript, /\u00b6ai:\nInspecting src\/auth\.ts/);
	assert.match(transcript, /\u00b6call:\nread\(path="src\/auth\.ts"\)\n<out>\nline one/);
	assert.match(transcript, /characters omitted/);
	assert.match(transcript, /data URL omitted: text\/plain, 80 base64 chars/);
	assert.match(transcript, /<out>\n\[error] HTTP 500\n<\/out>/);
	assert.equal(transcript.match(/HTTP 500/g)?.length, 1, "the paired result is emitted once");
	assert.ok(transcript.length < 4000, `transcript stays bounded, got ${transcript.length}`);
});

test("condenseConversation keeps orphan tool results and skips thinking when disabled", () => {
	const messages = [
		{
			role: "assistant",
			content: [{ type: "thinking", thinking: "hidden reasoning" }, { type: "text", text: "visible" }],
			timestamp: 1,
		},
		{ role: "toolResult", toolCallId: "call-orphan", toolName: "bash", content: [{ type: "text", text: "orphan output" }], isError: false, timestamp: 2 },
	];
	const transcript = condenseConversation(messages, { ...OPTIONS, includeThinking: false });
	assert.ok(!transcript.includes("hidden reasoning"));
	assert.match(transcript, /\u00b6call:\n<out>\norphan output\n<\/out>/);
});

test("renderability rewrites unsupported scripts to ? and reports the ratio", () => {
	const mixed = renderability("hello 你好 مرحبا world");
	assert.equal(mixed.text, "hello 你好 ????? world");
	assert.equal(mixed.fallbackChars, 5);
	assert.ok(mixed.fallbackRatio > 0);

	const mostlyLatin = renderability(`${'lorem ipsum '.repeat(40)}مرحبا`);
	assert.ok(mostlyLatin.fallbackChars === 5);
	assert.ok(mostlyLatin.fallbackRatio < MAX_FALLBACK_RATIO, "a few foreign words stay under the fallback gate");

	const mostlyArabic = renderability("مرحبا بالعالم".repeat(20));
	assert.ok(mostlyArabic.fallbackRatio > MAX_FALLBACK_RATIO);

	const clean = renderability("plain ASCII, 中文, Ελληνικά, Русский, ─│┌");
	assert.equal(clean.fallbackChars, 0);
	assert.equal(clean.fallbackRatio, 0);
});

test("condenseText bounds a single block", () => {
	const bounded = condenseText("x".repeat(500), 100);
	assert.ok(bounded.length <= 100 + 40, bounded.length);
	assert.match(bounded, /characters omitted/);
});
