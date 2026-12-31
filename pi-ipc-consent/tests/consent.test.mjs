import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { createConnection } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { initTheme } from "@earendil-works/pi-coding-agent";

import { createConsentDialog } from "../src/dialog.ts";
import { closeConsentServer, openConsentServer, socketPath } from "../src/socket.ts";

// Unix socket paths are limited to roughly 104 bytes on macOS.
const home = mkdtempSync("/tmp/pi-ic-");
const realHome = os.homedir;
os.homedir = () => home;
syncBuiltinESMExports();

const servers = [];

after(async () => {
	for (const server of servers) await closeConsentServer(server);
	os.homedir = realHome;
	syncBuiltinESMExports();
	rmSync(home, { recursive: true, force: true });
});

function request(sessionId, overrides = {}) {
	return {
		requestId: "req-1",
		sessionId,
		app: "demo",
		title: "继续",
		message: "说明",
		options: [
			{ label: "Yes", description: "proceed" },
			{ label: "No", description: "stop" },
		],
		payloadHash: "sha256:abc",
		...overrides,
	};
}

async function listen(sessionId, decide) {
	const server = await openConsentServer(sessionId, decide);
	servers.push(server);
	return server;
}

function ask(sessionId, payload, write) {
	const { promise, resolve, reject } = Promise.withResolvers();
	const socket = createConnection(socketPath(sessionId));
	let buffer = "";
	socket.setEncoding("utf8");
	socket.on("connect", () => {
		if (write) write(socket);
		else socket.write(`${JSON.stringify(payload)}\n`);
	});
	socket.on("data", (chunk) => {
		buffer += chunk;
	});
	socket.on("error", reject);
	socket.on("close", () => {
		const line = buffer.split("\n").find((entry) => entry.length > 0);
		if (!line) {
			reject(new Error("no reply"));
			return;
		}
		resolve(JSON.parse(line));
	});
	return promise;
}

test("a valid request returns the chosen label and the payload hash", async () => {
	const sessionId = "session-valid";
	await listen(sessionId, async () => "Yes");
	const reply = await ask(sessionId, request(sessionId));
	assert.deepEqual(reply, { requestId: "req-1", option: "Yes", payloadHash: "sha256:abc" });
});

test("an invalid request still echoes the caller's request id", async () => {
	const sessionId = "session-invalid";
	await listen(sessionId, async () => "Yes");
	const reply = await ask(sessionId, { requestId: "keep-me", sessionId });
	assert.deepEqual(reply, { requestId: "keep-me", option: null, payloadHash: "" });
});

test("a UTF-8 character split across writes is decoded as one line", async () => {
	const sessionId = "session-utf8";
	await listen(sessionId, async (incoming) => {
		assert.equal(incoming.title, "继续");
		return "Yes";
	});
	const line = Buffer.from(`${JSON.stringify(request(sessionId))}\n`);
	const split = line.indexOf(Buffer.from("继续")) + 1;
	assert.ok(split > 0);
	const reply = await ask(sessionId, undefined, (socket) => {
		socket.write(line.subarray(0, split));
		socket.write(line.subarray(split));
	});
	assert.equal(reply.option, "Yes");
});

test("a request over the byte limit is rejected and the server keeps listening", async () => {
	const sessionId = "session-limit";
	await listen(sessionId, async () => "Yes");
	const reply = await ask(sessionId, undefined, (socket) => {
		socket.write(`${"a".repeat(64 * 1024 + 8)}\n`);
	});
	assert.equal(reply.option, null);
	const again = await ask(sessionId, request(sessionId, { requestId: "after-limit" }));
	assert.equal(again.requestId, "after-limit");
	assert.equal(again.option, "Yes");
});

test("a stale socket file is replaced, and a live owner is left in place", async () => {
	const sessionId = "session-owner";
	const stale = socketPath(sessionId);
	const first = await listen(sessionId, async () => "Yes");
	await assert.rejects(() => openConsentServer(sessionId, async () => "No"), /already owned/);
	const reply = await ask(sessionId, request(sessionId));
	assert.equal(reply.option, "Yes");

	await closeConsentServer(first);
	writeFileSync(stale, "unrelated file");
	await assert.rejects(() => openConsentServer(sessionId, async () => "No"), /already owned/);
	rmSync(stale);
	const orphan = spawnSync(process.execPath, ["--input-type=module", "-e",
		'import { createServer } from "node:net"; createServer().listen(process.argv[1], () => process.exit(0));', stale,
	], { timeout: 2000 });
	assert.equal(orphan.status, 0);
	assert.ok(existsSync(stale));
	const second = await listen(sessionId, async () => "No");
	const replaced = await ask(sessionId, request(sessionId, { requestId: "fresh" }));
	assert.equal(replaced.option, "No");

	await closeConsentServer(first);
	assert.equal(existsSync(socketPath(sessionId)), true);
	const stillOwned = await ask(sessionId, request(sessionId, { requestId: "still" }));
	assert.equal(stillOwned.option, "No");
	await closeConsentServer(second);
	assert.equal(existsSync(socketPath(sessionId)), false);
});

test("closing the server cancels a decision that is still waiting", async () => {
	const sessionId = "session-close";
	let sawAbort = false;
	const server = await listen(sessionId, (_incoming, signal) => {
		const { promise, resolve } = Promise.withResolvers();
		signal.addEventListener("abort", () => {
			sawAbort = true;
			resolve(null);
		}, { once: true });
		return promise;
	});
	const pending = ask(sessionId, request(sessionId)).catch((error) => error);
	await new Promise((resolve) => setTimeout(resolve, 30));
	await closeConsentServer(server);
	const result = await pending;
	assert.equal(sawAbort, true);
	assert.ok(result instanceof Error);
	assert.equal(existsSync(socketPath(sessionId)), false);
});

test("the panel stays within the terminal rows it was given", () => {
	initTheme();
	const dialog = createConsentDialog({
		tui: { terminal: { rows: 16 }, requestRender() {} },
		theme: {
			fg: (_color, text) => text,
			bg: (_color, text) => text,
			bold: (text) => text,
		},
		keybindings: {
			matches: () => false,
			getKeys: () => ["enter"],
		},
		done() {},
		context: "请求来自 demo",
		title: "很长的标题",
		message: Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n"),
		options: [
			{ label: "One", description: "first choice with a longer description that wraps" },
			{ label: "Two", description: "second choice with a longer description that wraps" },
			{ label: "Three", description: "third choice with a longer description that wraps" },
			{ label: "Four", description: "fourth choice with a longer description that wraps" },
		],
		timeoutMs: null,
	});
	const lines = dialog.render(48);
	assert.ok(lines.length <= 14);
	assert.ok(lines.some((line) => line.includes("One") || line.includes("Two") || line.includes("Three") || line.includes("Four")));
	dialog.dispose();
});
