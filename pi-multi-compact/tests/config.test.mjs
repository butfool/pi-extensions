import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONFIG, DEFAULT_METHOD_ORDER, parseConfig } from "../src/config.ts";

test("parseConfig returns defaults when config is absent", () => {
	const { config, warnings } = parseConfig(undefined);
	assert.deepEqual(warnings, []);
	assert.equal(config.enabled, true);
	assert.equal(config.snapcompact.includeThinking, false, "pi's own summary serialization omits thinking");
	assert.equal(config.snapcompact.retainedPromptChars, 12_000);
	assert.deepEqual(config.methodOrder, DEFAULT_METHOD_ORDER);
	assert.deepEqual(config.shake, DEFAULT_CONFIG.shake);
	assert.deepEqual(config.snapcompact, DEFAULT_CONFIG.snapcompact);
	assert.deepEqual(config.idle, DEFAULT_CONFIG.idle);
});

test("parseConfig merges partial sections and keeps defaults", () => {
	const { config, warnings } = parseConfig({
		enabled: false,
		methodOrder: ["soft", "snapcompact", "soft"],
		shake: { minSavingsTokens: 500 },
		handoff: { model: " anthropic/claude-opus-4" },
		idle: { timeoutSeconds: 120 },
	});
	assert.deepEqual(warnings, []);
	assert.equal(config.enabled, false);
	assert.deepEqual(config.methodOrder, ["soft", "snapcompact"]);
	assert.equal(config.shake.minSavingsTokens, 500);
	assert.equal(config.shake.maxToolLines, DEFAULT_CONFIG.shake.maxToolLines);
	assert.equal(config.handoff.model, "anthropic/claude-opus-4");
	assert.equal(config.idle.enabled, true);
	assert.equal(config.idle.thresholdTokens, DEFAULT_CONFIG.idle.thresholdTokens);
	assert.equal(config.idle.timeoutSeconds, 120);
});

test("parseConfig reports and ignores invalid values", () => {
	const { config, warnings } = parseConfig({
		enabled: "yes",
		methodOrder: ["shake", "bogus"],
		shake: { minSavingsTokens: -1, maxToolLines: "lots" },
		snapcompact: { maxFrames: 999, linesPerFrame: 5 },
		handoff: { model: 42 },
		soft: "not-an-object",
		idle: { enabled: "yes", thresholdTokens: 0, timeoutSeconds: 10 },
	});
	assert.equal(config.enabled, true);
	assert.deepEqual(config.methodOrder, ["shake"]);
	assert.equal(config.shake.minSavingsTokens, DEFAULT_CONFIG.shake.minSavingsTokens);
	assert.equal(config.shake.maxToolLines, DEFAULT_CONFIG.shake.maxToolLines);
	assert.equal(config.snapcompact.maxFrames, DEFAULT_CONFIG.snapcompact.maxFrames);
	assert.equal(config.snapcompact.linesPerFrame, DEFAULT_CONFIG.snapcompact.linesPerFrame);
	assert.equal(config.handoff.model, "");
	assert.ok(warnings.some((warning) => warning.includes("enabled")));
	assert.ok(warnings.some((warning) => warning.includes("unknown method")));
	assert.ok(warnings.some((warning) => warning.includes("shake.minSavingsTokens")));
	assert.ok(warnings.some((warning) => warning.includes("handoff.model")));
	assert.ok(warnings.some((warning) => warning.includes("soft must be an object")));
	assert.equal(config.idle.enabled, true);
	assert.equal(config.idle.thresholdTokens, DEFAULT_CONFIG.idle.thresholdTokens);
	assert.equal(config.idle.timeoutSeconds, DEFAULT_CONFIG.idle.timeoutSeconds);
	assert.ok(warnings.some((warning) => warning.includes("idle.timeoutSeconds")));
});

test("parseConfig warns that snapcompact.maxSourceChars is ignored and keeps the new defaults", () => {
	const { config, warnings } = parseConfig({ snapcompact: { maxSourceChars: 120000, toolResultMaxChars: 4000 } });
	assert.ok(warnings.some((warning) => warning.includes("snapcompact.maxSourceChars is ignored")));
	assert.equal("maxSourceChars" in config.snapcompact, false, "the obsolete key is dropped from the parsed config");
	assert.equal(config.snapcompact.toolResultMaxChars, 4000);
	assert.equal(config.snapcompact.textEdgeChars, DEFAULT_CONFIG.snapcompact.textEdgeChars);
	assert.equal(config.snapcompact.maxFrameDataBytes, DEFAULT_CONFIG.snapcompact.maxFrameDataBytes);
});

test("parseConfig falls back to default methodOrder when empty or invalid", () => {
	const empty = parseConfig({ methodOrder: [] });
	assert.deepEqual(empty.config.methodOrder, DEFAULT_METHOD_ORDER);
	assert.ok(empty.warnings.length > 0);
	const wrongShape = parseConfig({ methodOrder: "soft" });
	assert.deepEqual(wrongShape.config.methodOrder, DEFAULT_METHOD_ORDER);
	assert.ok(wrongShape.warnings.some((warning) => warning.includes("methodOrder must be an array")));
});
