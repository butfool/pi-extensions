import test from "node:test";
import assert from "node:assert/strict";
import { cloneConfig, DEFAULT_CONFIG } from "../src/config.ts";
import { buildShakeCompaction } from "../src/shake.ts";

function samplePreparation() {
	return {
		firstKeptEntryId: "entry-keep",
		messagesToSummarize: [
			{ role: "user", content: "fix the login timeout in src/auth.ts", timestamp: 1 },
			{
				role: "assistant",
				content: [
					{ type: "text", text: "I'll inspect src/auth.ts" },
					{ type: "toolCall", id: "call-1", name: "read", arguments: { path: "src/auth.ts" } },
				],
				timestamp: 2,
			},
			{
				role: "toolResult",
				toolCallId: "call-1",
				toolName: "read",
				content: [{ type: "text", text: "file contents ".repeat(200) }],
				isError: false,
				timestamp: 3,
			},
			{ role: "user", content: "also update tests", timestamp: 4 },
		],
		turnPrefixMessages: [],
		isSplitTurn: false,
		tokensBefore: 12000,
		previousSummary: undefined,
		fileOps: {
			read: new Set(["src/auth.ts"]),
			written: new Set(["src/auth.test.ts"]),
			edited: new Set([]),
		},
		settings: { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 },
	};
}

test("shake builds a deterministic mechanical checkpoint without a model", () => {
	const config = cloneConfig(DEFAULT_CONFIG).shake;
	const first = buildShakeCompaction(samplePreparation(), config);
	const second = buildShakeCompaction(samplePreparation(), config);
	assert.equal(first.compaction.summary, second.compaction.summary);
	assert.equal(first.compaction.firstKeptEntryId, "entry-keep");
	assert.equal(first.compaction.tokensBefore, 12000);
	assert.match(first.compaction.summary, /Mechanical compaction \(shake\)/);
	assert.match(first.compaction.summary, /src\/auth\.ts \(read\)/);
	assert.match(first.compaction.summary, /src\/auth\.test\.ts \(write\)/);
	assert.match(first.compaction.summary, /fix the login timeout/);
	assert.match(first.compaction.summary, /also update tests/);
	assert.match(first.compaction.summary, /read\(src\/auth\.ts\) -> ok/);
	assert.equal(first.compaction.details.multiCompact.method, "shake");
	assert.ok(first.savingsTokens > 0);
});

test("shake trims the ledger to maxLedgerChars and respects caps", () => {
	const config = { ...cloneConfig(DEFAULT_CONFIG).shake, maxLedgerChars: 300, keepUserMessages: 1, maxToolLines: 0 };
	const built = buildShakeCompaction(samplePreparation(), config);
	assert.ok(built.compaction.summary.length <= 320, "summary stays near the ledger cap");
	assert.match(built.compaction.summary, /characters omitted/);
	assert.doesNotMatch(built.compaction.summary, /fix the login timeout/);
	assert.doesNotMatch(built.compaction.summary, /Tool calls and outcomes/);
});

test("shake carries a bounded previous checkpoint", () => {
	const preparation = { ...samplePreparation(), previousSummary: "## Goal\nKeep the old checkpoint context alive" };
	const built = buildShakeCompaction(preparation, cloneConfig(DEFAULT_CONFIG).shake);
	assert.match(built.compaction.summary, /## Previous checkpoint/);
	assert.match(built.compaction.summary, /Keep the old checkpoint context alive/);
});
