import test from "node:test";
import assert from "node:assert/strict";
import { cloneConfig, DEFAULT_CONFIG } from "../src/config.ts";
import { buildCompactionPlan, parseInstructions } from "../src/strategy.ts";

const vision = { label: "anthropic/claude-test", vision: true };
const textOnly = { label: "deepseek/deepseek-test", vision: false };

test("parseInstructions recognizes mode tokens and focus", () => {
	assert.deepEqual(parseInstructions(undefined), {});
	assert.deepEqual(parseInstructions("  "), {});
	assert.deepEqual(parseInstructions("handoff"), { mode: "handoff" });
	assert.deepEqual(parseInstructions("soft keep the API notes"), { mode: "soft", focus: "keep the API notes" });
	assert.deepEqual(parseInstructions("keep the API notes"), { focus: "keep the API notes" });
	const error = parseInstructions("shake please focus");
	assert.equal(error.mode, "shake");
	assert.match(error.error, /does not take focus/);
});

test("default chain keeps snapcompact for vision models and skips it for text models", () => {
	const config = cloneConfig(DEFAULT_CONFIG);
	const visionPlan = buildCompactionPlan({ reason: "threshold", model: vision, config });
	assert.deepEqual(visionPlan.order, ["snapcompact", "handoff", "shake", "soft"]);
	assert.deepEqual(visionPlan.skipped.map((item) => item.method), ["remote"]);
	const codex = buildCompactionPlan({ reason: "threshold", model: { ...vision, codexRemote: true }, config });
	assert.deepEqual(codex.order, ["remote", "snapcompact", "handoff", "shake", "soft"]);

	const textPlan = buildCompactionPlan({ reason: "threshold", model: textOnly, config });
	assert.deepEqual(textPlan.order, ["handoff", "shake", "soft"]);
	assert.deepEqual(textPlan.skipped.map((item) => item.method), ["remote", "snapcompact"]);
});

test("overflow skips handoff and lets local methods run", () => {
	const config = cloneConfig(DEFAULT_CONFIG);
	const plan = buildCompactionPlan({ reason: "overflow", model: textOnly, config });
	assert.deepEqual(plan.order, ["shake", "soft"]);
	assert.deepEqual(
		plan.skipped.map((item) => item.method),
		["remote", "snapcompact", "handoff"],
	);
	const pinned = buildCompactionPlan({
		customInstructions: "handoff",
		reason: "overflow",
		model: textOnly,
		config,
	});
	assert.match(pinned.error, /skipped on overflow/);
	assert.deepEqual(pinned.order, []);
});

test("focus instructions without a mode force soft", () => {
	const config = cloneConfig(DEFAULT_CONFIG);
	const plan = buildCompactionPlan({
		customInstructions: "focus on the migration plan",
		reason: "manual",
		model: vision,
		config,
	});
	assert.deepEqual(plan.order, ["soft"]);
	assert.equal(plan.focus, "focus on the migration plan");
});

test("pinned mode is strict and unavailable pinned modes report an error", () => {
	const config = cloneConfig(DEFAULT_CONFIG);
	const pinned = buildCompactionPlan({
		customInstructions: "handoff ship it",
		reason: "manual",
		model: textOnly,
		config,
	});
	assert.deepEqual(pinned.order, ["handoff"]);
	assert.equal(pinned.focus, "ship it");
	assert.equal(pinned.pinned, true);

	const unavailable = buildCompactionPlan({
		customInstructions: "snapcompact",
		reason: "manual",
		model: textOnly,
		config,
	});
	assert.deepEqual(unavailable.order, []);
	assert.match(unavailable.error, /requires a vision-capable model/);
});

test("manual chain always appends soft fallback and honours configured order", () => {
	const config = cloneConfig(DEFAULT_CONFIG);
	config.methodOrder = ["shake"];
	const plan = buildCompactionPlan({
		reason: "manual",
		model: vision,
		config,
	});
	assert.deepEqual(plan.order, ["shake", "soft"]);
	const disabled = buildCompactionPlan({
		reason: "manual",
		model: vision,
		config: { ...config, enabled: false },
	});
	assert.equal(disabled.enabled, false);
	assert.deepEqual(disabled.order, []);
});
