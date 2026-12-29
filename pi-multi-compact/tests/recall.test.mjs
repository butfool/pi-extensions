import test from "node:test";
import assert from "node:assert/strict";
import { collectRecallEntries, readRecallEntry, searchRecallEntries } from "../src/recall.ts";

const entries = [
	{
		type: "message",
		id: "e1",
		message: { role: "user", content: "Please fix the login timeout in src/auth.ts", timestamp: 1 },
	},
	{
		type: "message",
		id: "e2",
		message: {
			role: "assistant",
			content: [{ type: "text", text: "I found the retry timer in src/auth.ts" }],
			timestamp: 2,
		},
	},
	{
		type: "message",
		id: "e3",
		message: {
			role: "toolResult",
			toolCallId: "call-1",
			toolName: "bash",
			content: [{ type: "text", text: "1 failed test: login timeout" }],
			isError: true,
			timestamp: 3,
		},
	},
];

test("collectRecallEntries extracts searchable text from session entries", () => {
	const recall = collectRecallEntries(entries);
	assert.equal(recall.length, 3);
	assert.match(recall[0].text, /login timeout/);
	assert.match(recall[2].text, /tool result: bash \(error\)/);
});

test("searchRecallEntries finds case-insensitive matches with snippets", () => {
	const recall = collectRecallEntries(entries);
	const result = searchRecallEntries(recall, "LOGIN TIMEOUT", 2);
	assert.match(result, /e1/);
	assert.match(result, /e3/);
	assert.match(result, /matches/i);
	const none = searchRecallEntries(recall, "nothing-like-this");
	assert.match(none, /No session entries matched/);
});

test("readRecallEntry reads by id and reports missing ids", () => {
	const recall = collectRecallEntries(entries);
	assert.match(readRecallEntry(recall, "e2"), /retry timer/);
	assert.match(readRecallEntry(recall, "missing"), /No session entry found/);
});
