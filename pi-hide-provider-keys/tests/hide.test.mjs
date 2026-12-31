import assert from "node:assert/strict";
import test from "node:test";

process.env.OPENAI_API_KEY = "openai-test";
process.env.MINIMAX_API_KEY = "minimax-test";
process.env.MINIMAX_CN_API_KEY = "minimax-cn-test";
process.env.UNRELATED_KEY = "keep-me";

await import("../src/index.ts");

test("loading the extension removes only the direct provider keys from this process", () => {
	assert.equal(process.env.OPENAI_API_KEY, undefined);
	assert.equal(process.env.MINIMAX_API_KEY, undefined);
	assert.equal(process.env.MINIMAX_CN_API_KEY, undefined);
	assert.equal(process.env.UNRELATED_KEY, "keep-me");
});
