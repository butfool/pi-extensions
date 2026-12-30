import test from "node:test";
import assert from "node:assert/strict";
import { completeCompactArguments, wrapCompactAutocomplete } from "../src/complete.ts";

test("completeCompactArguments lists methods for the first /compact token", () => {
	assert.deepEqual(
		completeCompactArguments("").map((item) => item.label),
		["shake", "snapcompact", "handoff", "soft", "remote"],
	);
	assert.deepEqual(
		completeCompactArguments("s").map((item) => item.label),
		["shake", "snapcompact", "soft"],
	);
	assert.equal(completeCompactArguments("sn")[0].value, "snapcompact");
	assert.equal(completeCompactArguments("ha")[0].value, "handoff ");
	assert.equal(completeCompactArguments("re")[0].value, "remote");
	assert.match(completeCompactArguments("so")[0].description, /structured summary/);
	assert.equal(completeCompactArguments("handoff "), null);
	assert.equal(completeCompactArguments("focus on the migration"), null);
	assert.equal(completeCompactArguments("unknown"), null);
});

test("wrapCompactAutocomplete completes /compact methods and otherwise delegates", async () => {
	const calls = [];
	const current = {
		triggerCharacters: ["@"],
		async getSuggestions(lines, cursorLine, cursorCol) {
			calls.push([lines[cursorLine], cursorCol]);
			return { items: [{ value: "delegated", label: "delegated" }], prefix: "x" };
		},
		applyCompletion(lines, cursorLine, cursorCol, item, prefix) {
			return { lines, cursorLine, cursorCol: cursorCol - prefix.length + item.value.length };
		},
	};
	const provider = wrapCompactAutocomplete(current);
	assert.deepEqual(provider.triggerCharacters, ["@"]);

	const empty = await provider.getSuggestions(["/compact "], 0, 9, { signal: new AbortController().signal });
	assert.deepEqual(
		empty.items.map((item) => item.label),
		["shake", "snapcompact", "handoff", "soft", "remote"],
	);
	assert.equal(empty.prefix, "");

	const partial = await provider.getSuggestions(["/compact sn"], 0, 11, { signal: new AbortController().signal });
	assert.equal(partial.items[0].label, "snapcompact");
	assert.equal(partial.prefix, "sn");

	const focus = await provider.getSuggestions(["/compact handoff keep notes"], 0, 27, {
		signal: new AbortController().signal,
	});
	assert.equal(focus.items[0].value, "delegated");

	const other = await provider.getSuggestions(["/model "], 0, 7, { signal: new AbortController().signal });
	assert.equal(other.items[0].value, "delegated");
	assert.equal(calls.length, 2);
});
