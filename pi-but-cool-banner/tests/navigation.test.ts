import assert from "node:assert/strict";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import type { ExtensionCommandContext, ExtensionUIContext, Theme } from "@earendil-works/pi-coding-agent";
import { getKeybindings, visibleWidth, type Component, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { getFocusedEditorSubmit, openResumeList, resumeRecentSession } from "../src/navigation.ts";

const session = { path: import.meta.filename, title: "Saved session", modified: new Date(0) };

function harness({ busy = false, draft = "", rows = 24 } = {}) {
  const switches: string[] = [];
  const warnings: string[] = [];
  const terminal = { rows };
  const tui = { terminal, requestRender() {} } as TUI;
  const theme = {
    style: (text: string, { bg, underline }: { bg?: string; underline?: boolean }) =>
      bg === "selectedBg" ? `\x1b[44${underline ? ";4" : ""}m${text}\x1b[0m` : text,
  } as Theme;
  let component: (Component & { dispose?(): void }) | undefined;
  const ctx = {
    isIdle: () => !busy,
    hasPendingMessages: () => false,
    ui: {
      getEditorText: () => draft,
      custom(factory: Parameters<ExtensionUIContext["custom"]>[0], options: { overlay?: boolean }) {
        assert.equal(options.overlay, true);
        return new Promise((resolve) => {
          component = factory(tui, theme, getKeybindings(), (value) => {
            resolve(value);
            const previous = component;
            component = undefined;
            previous?.dispose?.();
          }) as typeof component;
        });
      },
      notify: (message: string) => warnings.push(message),
    },
    async switchSession(path: string) { switches.push(path); return { cancelled: false }; },
  } as unknown as ExtensionCommandContext;
  return { ctx, switches, warnings, terminal, component: () => component };
}

function point(lines: readonly string[], label: string, width: number) {
  const plain = lines.map(stripVTControlCharacters);
  const y = plain.findIndex((line) => line.includes(label));
  const line = plain[y];
  assert.ok(line, label);
  const x = visibleWidth(line.slice(0, line.indexOf(label)));
  return { x, y, screenX: x, screenY: y, width, height: lines.length, shift: false, alt: false, ctrl: false };
}

test("names the target and lets the mouse cancel or confirm without input to the editor", async () => {
  for (const confirmed of [false, true]) {
    const h = harness({ draft: "unfinished" });
    const pending = resumeRecentSession(h.ctx, session, new AbortController().signal);
    const popup = h.component();
    assert.ok(popup);
    const lines = popup.render(52);
    assert.match(lines.join("\n"), /Saved session/u);
    assert.match(lines.join("\n"), /Your unsent draft/u);
    const label = confirmed ? "[ Resume ]" : "[ Cancel ]";
    const hit = point(lines, label, 52);
    popup.handleMouse?.({ ...hit, type: "click", button: "left", ctrl: true });
    assert.equal(h.component(), popup);
    popup.handleMouse?.({ ...hit, type: "click", button: "left" });
    await pending;
    assert.deepEqual(h.switches, confirmed ? [session.path] : []);
  }
});

test("button hover repaints without changing the safe keyboard default", async () => {
  const h = harness();
  const pending = resumeRecentSession(h.ctx, session, new AbortController().signal);
  const popup = h.component();
  assert.ok(popup);
  const lines = popup.render(52);
  const move: TuiMouseEvent = { ...point(lines, "[ Resume ]", 52), type: "move", button: "none" };
  assert.deepEqual(popup.handleMouse?.(move), { handled: true, render: true });
  assert.match(popup.render(52).join("\n"), /\x1b\[44;4m\[ Resume \]/u);
  assert.deepEqual(popup.handleMouse?.(move), { handled: true, render: false });
  assert.deepEqual(popup.handleMouse?.({ ...move, y: 1 }), { handled: true, render: true });
  assert.doesNotMatch(popup.render(52).join("\n"), /\x1b\[44;4m/u);
  popup.handleMouse?.(move);
  popup.handleInput?.("\r");
  await pending;
  assert.deepEqual(h.switches, []);
});

test("keyboard confirmation remains usable, including after resizing with a wide session name", async () => {
  const h = harness({ rows: 7, draft: "unfinished" });
  const pending = resumeRecentSession(h.ctx, { ...session, title: "会话⚡️".repeat(60) }, new AbortController().signal);
  const popup = h.component();
  assert.ok(popup);
  for (const width of [1, 8, 18, 30, 52]) {
    const lines = popup.render(width);
    assert.ok(lines.length <= 7 && lines.every((line) => visibleWidth(line) <= width));
  }
  popup.handleInput?.("\x1b[C");
  popup.handleInput?.("\r");
  await pending;
  assert.deepEqual(h.switches, [session.path]);
});

test("aborting an open popup dismisses it without switching", async () => {
  const h = harness();
  const controller = new AbortController();
  const pending = resumeRecentSession(h.ctx, session, controller.signal);
  assert.ok(h.component());
  controller.abort();
  await pending;
  assert.equal(h.component(), undefined);
  assert.deepEqual(h.switches, []);
});

test("busy, disposed, and missing sessions cannot switch", async () => {
  const busy = harness({ busy: true });
  await resumeRecentSession(busy.ctx, session, new AbortController().signal);
  assert.deepEqual(busy.switches, []);
  const ready = harness();
  await resumeRecentSession(ready.ctx, session, AbortSignal.abort());
  assert.deepEqual(ready.switches, []);
  assert.equal(ready.component(), undefined);
  const missing = resumeRecentSession(ready.ctx, { ...session, path: `${session.path}/missing` }, new AbortController().signal);
  const popup = ready.component();
  assert.ok(popup);
  popup.handleInput?.("\x1b[C");
  popup.handleInput?.("\r");
  await missing;
  assert.deepEqual(ready.switches, []);
  assert.equal(ready.warnings.length, 1);
});

test("More submits the built-in command to the focused editor and restores the draft", () => {
  let draft = "Draft to keep";
  const submitted: string[] = [];
  const editor = {
    getText: () => draft,
    setText: (text: string) => { draft = text; },
    onSubmit(text: string) { submitted.push(text); this.setText(""); },
  };
  const tui = { getFocusedComponent: () => editor } as unknown as TUI;
  const submit = getFocusedEditorSubmit(tui);
  assert.ok(submit);
  openResumeList(submit, { getEditorText: editor.getText, setEditorText: editor.setText } as ExtensionUIContext);
  assert.deepEqual(submitted, ["/resume"]);
  assert.equal(draft, "Draft to keep");
  assert.equal(getFocusedEditorSubmit({ getFocusedComponent: () => ({}) } as unknown as TUI), undefined);
});
