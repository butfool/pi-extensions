import test from "node:test";
import assert from "node:assert/strict";
import { createIdleCompactor } from "../src/idle.ts";

function makeCtx({ tokens = 250_000, idle = true, pending = false, draft = "" } = {}) {
	const notices = [];
	const compactCalls = [];
	const state = { tokens, idle, pending, draft };
	return {
		notices,
		compactCalls,
		state,
		isIdle() {
			return state.idle;
		},
		hasPendingMessages() {
			return state.pending;
		},
		getContextUsage() {
			return { tokens: state.tokens };
		},
		compact(options) {
			compactCalls.push(options);
		},
		ui: {
			notify(message, level) {
				notices.push({ message, level });
			},
			getEditorText() {
				return state.draft;
			},
		},
	};
}

const enabled = {
	enabled: true,
	idle: { enabled: true, thresholdTokens: 200_000, timeoutSeconds: 60 },
};

test("idle compactor waits for the timeout, then compact when still idle and above the threshold", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const ctx = makeCtx();
	const idle = createIdleCompactor(() => enabled);
	idle.arm(ctx, enabled);
	t.mock.timers.tick(59_000);
	assert.equal(ctx.compactCalls.length, 0);
	t.mock.timers.tick(1_000);
	assert.equal(ctx.compactCalls.length, 1);
	assert.ok(ctx.notices.some((item) => item.message.includes("idle for 60s")));
});

test("idle compactor does not arm below the token threshold", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const ctx = makeCtx({ tokens: 199_999 });
	const idle = createIdleCompactor(() => enabled);
	idle.arm(ctx, enabled);
	t.mock.timers.tick(60_000);
	assert.equal(ctx.compactCalls.length, 0);
});

test("idle compactor cancel prevents a pending compact", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const ctx = makeCtx();
	const idle = createIdleCompactor(() => enabled);
	idle.arm(ctx, enabled);
	idle.cancel();
	t.mock.timers.tick(60_000);
	assert.equal(ctx.compactCalls.length, 0);
});

test("idle compactor waits again while the editor has a draft", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const ctx = makeCtx({ draft: "still typing" });
	const idle = createIdleCompactor(() => enabled);
	idle.arm(ctx, enabled);
	t.mock.timers.tick(60_000);
	assert.equal(ctx.compactCalls.length, 0);
	ctx.state.draft = "";
	t.mock.timers.tick(60_000);
	assert.equal(ctx.compactCalls.length, 1);
});

test("idle compactor stays off when idle compaction is disabled", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const ctx = makeCtx();
	const disabled = { enabled: true, idle: { ...enabled.idle, enabled: false } };
	const idle = createIdleCompactor(() => disabled);
	idle.arm(ctx, disabled);
	t.mock.timers.tick(60_000);
	assert.equal(ctx.compactCalls.length, 0);
});
