import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { DEFAULT_CONFIG, loadConfig, type LingoConfig } from "../src/config.ts";
import { wordDiff } from "../src/diff.ts";
import { isNoise } from "../src/noise.ts";
import { evaluatePolicy } from "../src/policy.ts";
import { maskPrompt, restoreText } from "../src/protect.ts";
import { allowsChineseChanges, enabledRules } from "../src/rules.ts";
import { parseReviewLines, parseReviewOutput, ReviewOutputError } from "../src/validate.ts";

function config(overrides: Partial<LingoConfig> = {}): LingoConfig {
	return {
		...structuredClone(DEFAULT_CONFIG),
		...overrides,
		policy: { ...DEFAULT_CONFIG.policy, ...overrides.policy },
		rules: { ...DEFAULT_CONFIG.rules, ...overrides.rules },
		protection: { ...DEFAULT_CONFIG.protection, ...overrides.protection },
		model: { ...DEFAULT_CONFIG.model, ...overrides.model },
	};
}

test("english threshold skips mostly Chinese prompts", () => {
	const decision = evaluatePolicy(config(), "\u8bf7\u5e2e\u6211\u770b\u4e00\u4e0b\u8fd9\u6bb5\u4ee3\u7801");
	assert.equal(decision.action, "skip");
});

test("english threshold reviews mostly English prompts", () => {
	const decision = evaluatePolicy(config(), "Please review this sentence for grammar.");
	assert.equal(decision.action, "review");
});

test("keyword policy matches any configured keyword", () => {
	const loaded = config({
		policy: { ...DEFAULT_CONFIG.policy, mode: "containsCharacters", keywords: ["commit", "review"] },
	});
	assert.equal(evaluatePolicy(loaded, "please review this").action, "review");
	assert.equal(evaluatePolicy(loaded, "please ship this").action, "skip");
});

test("regex extract reviews exactly one fragment", () => {
	const loaded = config({
		policy: { ...DEFAULT_CONFIG.policy, mode: "regexExtract", regex: "\"([^\"]+)\"" },
	});
	const decision = evaluatePolicy(loaded, 'Check "I has a error" please');
	assert.equal(decision.action, "review");
	if (decision.action === "review") assert.equal(decision.prompt, '"I has a error"');
	assert.equal(evaluatePolicy(loaded, "no quotes here").action, "skip");
});

test("invalid regex is reported instead of reviewed", () => {
	const loaded = config({
		policy: { ...DEFAULT_CONFIG.policy, mode: "regexGate", regex: "(" },
	});
	assert.equal(evaluatePolicy(loaded, "hello").action, "invalid");
});

test("protection masks code and restores it", () => {
	const prompt = "Please fix `parseConfig` and see https://example.com/docs";
	const masked = maskPrompt(prompt, config());
	assert.equal(masked.text.includes("`parseConfig`"), false);
	assert.equal(masked.text.includes("https://example.com/docs"), false);
	assert.equal(restoreText(masked.text, masked.spans), prompt);
});

test("identifiers stay visible unless that category is enabled", () => {
	const prompt = "Call parseConfig before retry";
	const masked = maskPrompt(prompt, config());
	assert.equal(masked.text.includes("parseConfig"), true);
	const withIds = maskPrompt(
		prompt,
		config({ protection: { enabled: true, categories: ["identifier"] } }),
	);
	assert.equal(withIds.text.includes("parseConfig"), false);
});

test("default rules enable grammar only and keep Chinese locked", () => {
	assert.deepEqual(
		enabledRules(config()).map((rule) => rule.id),
		["english-grammar"],
	);
	assert.equal(allowsChineseChanges(config()), false);
	assert.equal(
		allowsChineseChanges(config({ rules: { ...DEFAULT_CONFIG.rules, chineseToEnglish: true } })),
		true,
	);
});

test("review output must quote the reviewed input", () => {
	const result = parseReviewOutput(
		JSON.stringify({
			corrections: [
				{
					original: "I has",
					corrected: "I have",
					reason: "Subject-verb agreement.",
					rule: "English Grammar",
				},
			],
		}),
		"I has a error",
		false,
		["English Grammar"],
	);
	assert.equal(result.corrections.length, 1);
	assert.throws(
		() =>
			parseReviewOutput(
				JSON.stringify({
					corrections: [
						{
							original: "I has",
							corrected: "I have",
							reason: "agreement",
							rule: "Subject-Verb Agreement",
						},
					],
				}),
				"I has a error",
				false,
				["English Grammar"],
			),
		ReviewOutputError,
	);
	assert.throws(
		() =>
			parseReviewOutput(
				JSON.stringify({
					corrections: [
						{
							original: "missing",
							corrected: "found",
							reason: "x",
							rule: "English Grammar",
						},
					],
				}),
				"I has a error",
				false,
			),
		ReviewOutputError,
	);
});

test("line format parses one labeled correction block", () => {
	const raw = [
		"FIX",
		"original: I has a error",
		"corrected: I have an error",
		"reason: Subject-verb agreement and article.",
		"rule: English Grammar",
		"END",
	].join("\n");
	const result = parseReviewLines(raw, "I has a error", false, ["English Grammar"]);
	assert.equal(result.corrections.length, 1);
	assert.deepEqual(result.corrections[0], {
		original: "I has a error",
		corrected: "I have an error",
		reason: "Subject-verb agreement and article.",
		rule: "English Grammar",
	});
});

test("line format handles CLEAR, multiple blocks, and lenient labels", () => {
	assert.deepEqual(parseReviewLines("CLEAR", "This is fine.", false, ["English Grammar"]).corrections, []);
	const raw = [
		"```text",
		"FIX",
		"original: I has",
		"corrected: I have",
		"reason: Subject-verb agreement.",
		"rule: english grammar",
		"END",
		"- **original:** a error",
		"- **corrected:** an error",
		"- **reason:** Article.",
		"- **rule:** English Grammar",
		"```",
	].join("\n");
	const result = parseReviewLines(raw, "I has a error", false, ["English Grammar"]);
	assert.equal(result.corrections.length, 2);
	assert.equal(result.corrections[0]?.rule, "English Grammar");
	assert.equal(result.corrections[1]?.corrected, "an error");
});

test("line format reports missing fields and stray text", () => {
	assert.throws(
		() =>
			parseReviewLines(
				"FIX\noriginal: I has\ncorrected: I have\nEND",
				"I has a error",
				false,
				["English Grammar"],
			),
		ReviewOutputError,
	);
	assert.throws(
		() => parseReviewLines("Here is my review:\nCLEAR", "This is fine.", false),
		ReviewOutputError,
	);
	assert.throws(() => parseReviewLines("", "This is fine.", false), ReviewOutputError);
});

test("line format fills the rule when only one rule is enabled", () => {
	const result = parseReviewLines(
		"FIX\noriginal: I has\ncorrected: I have\nreason: Agreement.\nEND",
		"I has a error",
		false,
		["English Grammar"],
	);
	assert.equal(result.corrections[0]?.rule, "English Grammar");
	assert.throws(
		() =>
			parseReviewLines(
				"FIX\noriginal: I has\ncorrected: I have\nreason: Agreement.\nEND",
				"I has a error",
				false,
				["English Grammar", "English Polish"],
			),
		ReviewOutputError,
	);
});

test("line format applies the same content checks as JSON", () => {
	assert.throws(
		() =>
			parseReviewLines(
				"FIX\noriginal: missing\ncorrected: found\nreason: x\nrule: English Grammar\nEND",
				"I has a error",
				false,
				["English Grammar"],
			),
		ReviewOutputError,
	);
	assert.throws(
		() =>
			parseReviewLines(
				"FIX\noriginal: \u8bf7\u4fee\u6539\ncorrected: Please fix\nreason: translate\nrule: English Grammar\nEND",
				"\u8bf7\u4fee\u6539 this",
				false,
				["English Grammar"],
			),
		ReviewOutputError,
	);
	const result = parseReviewOutput(
		"FIX\noriginal: I has\ncorrected: I have\nreason: Agreement.\nrule: English Grammar\nEND",
		"I has a error",
		false,
		["English Grammar"],
		{ format: "lines" },
	);
	assert.equal(result.corrections.length, 1);
});

test("Chinese to English corrections must actually translate to English", () => {
	const raw = (corrected: string) =>
		`FIX\noriginal: \u8fd8\u6709\u4ec0\u4e48\u89c4\u5219\u9700\u8981\u542f\u52a8\u7684\u5417\uff1f\ncorrected: ${corrected}\nreason: translate\nrule: Chinese to English\nEND`;
	const prompt = "\u8fd8\u6709\u4ec0\u4e48\u89c4\u5219\u9700\u8981\u542f\u52a8\u7684\u5417\uff1f";
	const translation = { translationRules: ["Chinese to English"] };
	assert.throws(
		() =>
			parseReviewLines(
				raw("\u4ec0\u4e48\u662f\u89c4\u5219\u9700\u8981\u542f\u52a8\u7684\uff1f"),
				prompt,
				true,
				["Chinese to English"],
				translation,
			),
		ReviewOutputError,
	);
	assert.throws(
		() =>
			parseReviewLines(
				raw("Are there rules need start? \u542f\u52a8"),
				prompt,
				true,
				["Chinese to English"],
				translation,
			),
		ReviewOutputError,
	);
	const result = parseReviewLines(
		raw("Are there any other rules to enable?"),
		prompt,
		true,
		["Chinese to English"],
		translation,
	);
	assert.equal(result.corrections[0]?.corrected, "Are there any other rules to enable?");
});

test("English rules never rewrite Chinese even when translation is enabled", () => {
	const raw = (rule: string) =>
		`FIX\noriginal: \u8fd8\u6709\u4ec0\u4e48\u89c4\u5219\ncorrected: Which rules are left?\nreason: translate\nrule: ${rule}\nEND`;
	const options = {
		translationRules: ["Chinese to English"],
		chineseLockedRules: ["English Grammar", "English Polish"],
	};
	assert.throws(
		() =>
			parseReviewLines(
				raw("English Grammar"),
				"\u8fd8\u6709\u4ec0\u4e48\u89c4\u5219",
				true,
				["English Grammar", "English Polish", "Chinese to English"],
				options,
			),
		ReviewOutputError,
	);
	const result = parseReviewLines(
		raw("Chinese to English"),
		"\u8fd8\u6709\u4ec0\u4e48\u89c4\u5219",
		true,
		["English Grammar", "English Polish", "Chinese to English"],
		options,
	);
	assert.equal(result.corrections[0]?.rule, "Chinese to English");
});

test("Chinese changes are rejected when translation is off", () => {
	assert.throws(
		() =>
			parseReviewOutput(
				JSON.stringify({
					corrections: [
						{
							original: "\u8bf7\u4fee\u6539",
							corrected: "Please fix",
							reason: "translate",
							rule: "English Grammar",
						},
					],
				}),
				"\u8bf7\u4fee\u6539 this",
				false,
			),
		ReviewOutputError,
	);
});

test("word diff marks only the changed words", () => {
	const diff = wordDiff("I has a error", "I have an error");
	assert.equal(diff.removed.some((token) => token.changed && token.text.includes("has")), true);
	assert.equal(diff.added.some((token) => token.changed && token.text.includes("have")), true);
	assert.equal(diff.removed.some((token) => !token.changed && token.text.includes("error")), true);
});

test("noise skips commands, acknowledgements, and code-only prompts", () => {
	assert.equal(isNoise("ok"), true);
	assert.equal(isNoise("/lingo"), true);
	assert.equal(isNoise("```js\nconst x = 1\n```"), true);
	assert.equal(isNoise("Please fix this sentence."), false);
});

test("project config overrides the global trigger policy", () => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "pi-lingo-home-"));
	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pi-lingo-cwd-"));
	const previous = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = home;
	try {
		fs.mkdirSync(path.join(home, "configs"), { recursive: true });
		fs.writeFileSync(
			path.join(home, "configs", "lingo.json"),
			JSON.stringify({ policy: { mode: "allPrompts" } }),
		);
		fs.mkdirSync(path.join(cwd, ".pi"), { recursive: true });
		fs.writeFileSync(
			path.join(cwd, ".pi", "lingo.json"),
			JSON.stringify({ policy: { mode: "containsCharacters", keywords: ["commit"] } }),
		);
		const loaded = loadConfig(cwd);
		assert.equal(loaded.config.policy.mode, "containsCharacters");
		assert.deepEqual(loaded.config.policy.keywords, ["commit"]);
	} finally {
		if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previous;
	}
});

test("output format defaults to json and reads lines from config", () => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "pi-lingo-home-"));
	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pi-lingo-cwd-"));
	const previous = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = home;
	try {
		assert.equal(loadConfig(cwd).config.outputFormat, "json");
		fs.mkdirSync(path.join(home, "configs"), { recursive: true });
		fs.writeFileSync(
			path.join(home, "configs", "lingo.json"),
			JSON.stringify({ outputFormat: "lines" }),
		);
		assert.equal(loadConfig(cwd).config.outputFormat, "lines");
		fs.writeFileSync(
			path.join(home, "configs", "lingo.json"),
			JSON.stringify({ outputFormat: "yaml" }),
		);
		const loaded = loadConfig(cwd);
		assert.equal(loaded.config.outputFormat, "json");
		assert.equal(loaded.warnings.some((warning) => warning.includes("outputFormat")), true);
	} finally {
		if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previous;
	}
});
