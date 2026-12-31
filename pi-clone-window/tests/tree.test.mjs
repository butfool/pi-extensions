import assert from "node:assert/strict";
import test from "node:test";

import { SessionManager } from "@earendil-works/pi-coding-agent";

import {
	branchPrefix,
	branchPrefixes,
	collectAncestors,
	collectDescendants,
	displayName,
	findChildren,
	formatAge,
	formatTimes,
	registerTreeCommand,
	renderLines,
	renderTree,
	treeSelectionInput,
} from "../src/tree.ts";

function session(overrides) {
	return {
		path: "/sessions/a.jsonl",
		id: "aaaaaaaa-0000-0000-0000-000000000000",
		created: new Date("2026-12-01T10:00:00Z"),
		modified: new Date("2026-12-01T10:00:00Z"),
		messageCount: 1,
		firstMessage: "",
		...overrides,
	};
}

const root = session({ path: "/sessions/root.jsonl", id: "root-0000" });
const childA = session({
	path: "/sessions/a.jsonl",
	id: "child-a000",
	name: "ChildA",
	parentSessionPath: "/sessions/root.jsonl",
	modified: new Date("2026-12-01T12:00:00Z"),
	messageCount: 4,
});
const childB = session({
	path: "/sessions/b.jsonl",
	id: "child-b000",
	parentSessionPath: "/sessions/root.jsonl",
	modified: new Date("2026-12-01T11:00:00Z"),
	messageCount: 2,
});
const grandchild = session({
	path: "/sessions/g.jsonl",
	id: "grand-0000",
	parentSessionPath: "/sessions/a.jsonl",
	modified: new Date("2026-12-01T13:00:00Z"),
});

const sessions = [root, childA, childB, grandchild];

test("findChildren returns the sessions whose parent is the given file", () => {
	assert.deepEqual(
		findChildren(sessions, "/sessions/root.jsonl").map((s) => s.id),
		["child-a000", "child-b000"],
	);
	assert.deepEqual(findChildren(sessions, "/sessions/nowhere.jsonl"), []);
});

test("findChildren orders the newest child first", () => {
	const children = findChildren(sessions, "/sessions/root.jsonl");
	assert.equal(children[0].id, "child-a000");
});

test("collectDescendants walks the whole subtree, depth first", () => {
	const descendants = collectDescendants(sessions, "/sessions/root.jsonl");
	assert.deepEqual(
		descendants.map((node) => [node.session.id, node.depth]),
		[
			["child-a000", 1],
			["grand-0000", 2],
			["child-b000", 1],
		],
	);
});

test("collectDescendants stops at a cycle", () => {
	const a = session({ path: "/a.jsonl", id: "a", parentSessionPath: "/b.jsonl" });
	const b = session({ path: "/b.jsonl", id: "b", parentSessionPath: "/a.jsonl" });
	const descendants = collectDescendants([a, b], "/a.jsonl");
	assert.deepEqual(
		descendants.map((node) => node.session.id),
		["b"],
	);
});

test("collectAncestors returns the parent chain, nearest first", () => {
	const ancestors = collectAncestors(sessions, "/sessions/g.jsonl");
	assert.deepEqual(
		ancestors.map((node) => node.session.id),
		["child-a000", "root-0000"],
	);
	assert.deepEqual(collectAncestors(sessions, "/sessions/root.jsonl"), []);
});

test("displayName falls back to the short id", () => {
	assert.equal(displayName(childA), "ChildA");
	assert.equal(displayName(childB), "child-b0");
});

test("renderLines reports the current session and the children", () => {
	const lines = renderLines(root, collectDescendants(sessions, "/sessions/root.jsonl"), []);
	assert.ok(lines.includes("  name      root-000"));
	assert.ok(lines.includes("Child sessions (3)"));
	assert.ok(lines.some((line) => line.includes("ChildA") && line.includes("4 msg")));
	assert.ok(lines.some((line) => line.trimStart().startsWith("grand-00")));
});

test("renderLines says so when there is no child", () => {
	const lines = renderLines(root, [], []);
	assert.ok(lines.includes("No child sessions."));
});

test("branchPrefix keeps a line only while the ancestor has another sibling", () => {
	const nodes = [
		{ session: childA, depth: 1 },
		{ session: grandchild, depth: 2 },
		{ session: childB, depth: 1 },
	];
	assert.equal(branchPrefix(nodes, 0), "├─ ");
	assert.equal(branchPrefix(nodes, 1), "│  └─ ");
	assert.equal(branchPrefix(nodes, 2), "└─ ");
});

test("formatAge reads a time within the last day as how long ago it was", () => {
	const now = new Date("2026-12-01T12:00:00Z");
	assert.equal(formatAge(new Date("2026-12-01T12:00:00Z"), now), "<1m ago");
	assert.equal(formatAge(new Date("2026-12-01T11:40:00Z"), now), "20m ago");
	assert.equal(formatAge(new Date("2026-12-01T09:00:00Z"), now), "3h ago");
	assert.equal(formatAge(new Date("2026-12-01T09:25:00Z"), now), "2h 35m ago");
});

test("formatAge keeps the date once a day has passed", () => {
	const now = new Date("2026-12-02T12:00:00Z");
	const older = formatAge(new Date("2026-12-01T11:00:00Z"), now);
	assert.match(older, /^2026-12-01 \d{2}:\d{2}$/);
	assert.equal(older.includes("ago"), false);
});

test("formatTimes shows the created time and the updated time", () => {
	const now = new Date("2026-12-01T13:00:00Z");
	const text = formatTimes(
		session({
			created: new Date("2026-12-01T12:30:00Z"),
			modified: new Date("2026-12-01T12:55:00Z"),
		}),
		now,
	);
	assert.equal(text, "created 30m ago · updated 5m ago");
});

test("renderTree shows the same tree from the root and from a child", () => {
	const descendants = collectDescendants(sessions, root.path);
	const fromRoot = renderTree(root, descendants, root.path);
	const fromChild = renderTree(root, descendants, childA.path);
	assert.deepEqual(
		fromRoot.map((row) => [row.name, row.prefix]),
		fromChild.map((row) => [row.name, row.prefix]),
	);
	assert.deepEqual(
		fromRoot.map((row) => row.name),
		["root-000", "ChildA", "grand-00", "child-b0"],
	);
	assert.equal(fromRoot[0].current, true);
	assert.equal(fromChild[0].ancestor, true);
	assert.equal(fromChild[1].current, true);
	assert.equal(fromChild[1].ancestor, false);
});

test("branchPrefixes computes the prefixes of every node", () => {
	const nodes = [
		{ session: childA, depth: 1 },
		{ session: grandchild, depth: 2 },
		{ session: childB, depth: 1 },
	];
	assert.deepEqual(branchPrefixes(nodes), ["├─ ", "│  └─ ", "└─ "]);

	const complex = [
		{ session: root, depth: 1 },
		{ session: childA, depth: 2 },
		{ session: grandchild, depth: 3 },
		{ session: childB, depth: 2 },
		{ session: childA, depth: 1 },
		{ session: childB, depth: 2 },
	];
	assert.deepEqual(
		branchPrefixes(complex),
		complex.map((_, index) => branchPrefix(complex, index)),
	);
});

test("treeSelectionInput selects rows beyond 9 and waits for longer numbers", () => {
	const targets = Array.from({ length: 12 }, (_, index) =>
		session({ path: `/sessions/${index + 1}.jsonl`, id: `row-${index + 1}` }),
	);
	// Row 1 is a prefix of rows 10..12, so it waits for Enter or another digit.
	const first = treeSelectionInput("1", "", targets);
	assert.deepEqual(first, { action: "pending", digits: "1" });
	assert.equal(treeSelectionInput("\r", "1", targets).target?.id, "row-1");
	assert.equal(treeSelectionInput("\r", "", targets).action, "close");

	const row10 = treeSelectionInput("0", "1", targets);
	assert.equal(row10.action, "select");
	assert.equal(row10.target?.id, "row-10");

	const row12 = treeSelectionInput("2", "1", targets);
	assert.equal(row12.action, "select");
	assert.equal(row12.target?.id, "row-12");

	// A single digit that cannot start a longer row selects immediately.
	const row3 = treeSelectionInput("3", "", targets);
	assert.equal(row3.action, "select");
	assert.equal(row3.target?.id, "row-3");

	assert.deepEqual(treeSelectionInput("\x1b", "1", targets), { action: "close" });
	assert.deepEqual(treeSelectionInput("x", "", targets), { action: "pass" });
});

function setupChildCommand(listResult) {
	let commandHandler;
	let inputHandler;
	let agentStart;
	const widgetCalls = [];
	const switches = [];
	const notifications = [];
	const currentPath = "/sessions/root.jsonl";
	const ctx = {
		hasUI: true,
		cwd: "/work",
		sessionManager: {
			getSessionFile: () => currentPath,
			getSessionId: () => "root-0000",
			getSessionName: () => undefined,
			getSessionDir: () => "/sessions",
			getCwd: () => "/work",
			getHeader: () => ({ type: "session", version: 3, id: "root-0000", timestamp: new Date().toISOString(), cwd: "/work" }),
			getEntries: () => [
				{
					type: "message",
					id: "entry-1",
					parentId: null,
					timestamp: new Date().toISOString(),
					message: { role: "user", content: "hi", timestamp: Date.now() },
				},
			],
		},
		ui: {
			setWidget: (key, content) => widgetCalls.push(content),
			onTerminalInput: (handler) => {
				inputHandler = handler;
				return () => {
					if (inputHandler === handler) {
						inputHandler = undefined;
					}
				};
			},
			notify: (message) => notifications.push(message),
		},
		switchSession: async (targetPath) => {
			switches.push(targetPath);
			return { cancelled: false };
		},
	};
	const pi = {
		registerCommand: (name, definition) => {
			if (name === "child") {
				commandHandler = definition.handler;
			}
		},
		on: (event, handler) => {
			if (event === "agent_start") {
				agentStart = handler;
			}
		},
	};
	registerTreeCommand(pi);
	const originalList = SessionManager.list;
	SessionManager.list = (...args) => listResult(...args);
	return {
		ctx,
		run: (args = "") => commandHandler(args, ctx),
		input: (data) => inputHandler?.(data),
		agentStart: () => agentStart?.(),
		widgetCalls,
		switches,
		notifications,
		restore: () => {
			SessionManager.list = originalList;
		},
	};
}

const flush = async () => {
	await Promise.resolve();
	await Promise.resolve();
};

test("the child panel ignores a stale scan that resolves or fails after a reopen", async () => {
	const pending = [];
	const harness = setupChildCommand(() => new Promise((resolve, reject) => pending.push({ resolve, reject })));
	try {
		await harness.run();
		await harness.run();
		assert.equal(pending.length, 2);

		pending[1].resolve([root, childA]);
		await flush();
		const callsAfterCurrent = harness.widgetCalls.length;

		pending[0].resolve([root, childB]);
		await flush();
		assert.equal(harness.widgetCalls.length, callsAfterCurrent, "stale resolve must not repaint");

		await harness.run();
		await harness.run();
		assert.equal(pending.length, 4);
		pending[3].resolve([root, childA]);
		await flush();
		const callsAfterSecondCurrent = harness.widgetCalls.length;
		pending[2].reject(new Error("stale scan failed"));
		await flush();
		assert.equal(harness.widgetCalls.length, callsAfterSecondCurrent, "stale error must not hide the panel");
		assert.deepEqual(harness.notifications, []);
	} finally {
		harness.restore();
	}
});

test("the child panel switches to rows after 9", async () => {
	const children = Array.from({ length: 10 }, (_, index) =>
		session({
			path: `/sessions/child-${index + 1}.jsonl`,
			id: `child-${String(index + 1).padStart(4, "0")}`,
			parentSessionPath: root.path,
			modified: new Date(Date.UTC(2026, 11, 1, 12, 0, 0)),
		}),
	);
	const harness = setupChildCommand(() => Promise.resolve([root, ...children]));
	try {
		await harness.run();
		await flush();

		assert.equal(harness.input("1")?.consume, true);
		assert.deepEqual(harness.switches, []);
		assert.equal(harness.input("0")?.consume, true);
		// Row 1 is the root, so row 10 is the ninth child.
		assert.deepEqual(harness.switches, [children[8].path]);

		await harness.run();
		await flush();
		harness.input("1");
		harness.input("1");
		assert.deepEqual(harness.switches, [children[8].path, children[9].path]);

		await harness.run();
		await flush();
		harness.input("1");
		harness.input("\r");
		// Enter selects row 1, which is the current session, and closes the panel.
		assert.deepEqual(harness.switches, [children[8].path, children[9].path]);
		assert.equal(harness.widgetCalls.at(-1), undefined);
	} finally {
		harness.restore();
	}
});

test("renderTree handles a wide tree without repeated full scans", () => {
	const count = 10000;
	const many = [root];
	for (let index = 0; index < count; index++) {
		many.push(
			session({
				path: `/sessions/child-${index}.jsonl`,
				id: `child-${String(index).padStart(8, "0")}`,
				parentSessionPath: root.path,
				modified: new Date(Date.UTC(2026, 11, 1, 12, 0, 0) - index * 1000),
			}),
		);
	}
	const started = performance.now();
	const descendants = collectDescendants(many, root.path);
	const rows = renderTree(root, descendants, root.path);
	const elapsed = performance.now() - started;
	assert.equal(descendants.length, count);
	assert.equal(rows.length, count + 1);
	assert.ok(elapsed < 1500, `renderTree took ${elapsed.toFixed(0)}ms`);
});
