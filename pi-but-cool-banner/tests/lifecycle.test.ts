import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { Container, rgbColor, Spacer, styleText, Text, type Component, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import butCoolBanner from "../src/index.ts";

function harness(mode = "tui", entries: string[] = [], tuiMode: TUI["mode"] = "regular") {
  type TestHandler = (event: { reason?: string }, ctx: ExtensionContext) => void;
  const handlers = new Map<string, TestHandler>();
  let component: (Component & { dispose?(): void }) | undefined;
  let input: ((data: string) => unknown) | undefined;
  let renders = 0;
  const document = new Container();
  const header = new Container();
  const transcript = new Container();
  document.addChild(header);
  document.addChild(new Container());
  document.addChild(transcript);
  const tui = { mode: tuiMode, children: [document], terminal: { rows: 24 }, requestRender() { renders++; } } as TUI;
  const theme = {
    fg: (_token, value) => value,
    colors: {
      accent: rgbColor(118, 190, 185),
      warning: rgbColor(255, 203, 107),
      success: rgbColor(173, 205, 123),
      syntaxFunction: rgbColor(130, 170, 255),
      syntaxKeyword: rgbColor(199, 146, 234),
    },
    style(value, { fg }) {
      return fg && typeof fg !== "string" ? styleText(value, { fg }, "truecolor") : value;
    },
  } as Theme;
  const ctx = {
    mode, cwd: "/work/pi-extensions",
    sessionManager: { getSessionDir: () => "", getEntries: () => entries.map((type) => ({ type })) },
    ui: {
      setHeader(factory: (tui: TUI, theme: Theme) => Component) {
        component = factory(tui, theme);
        header.addChild(component);
      },
      onTerminalInput(listener: typeof input) { input = listener; return () => { input = undefined; }; },
    },
  } as unknown as ExtensionContext;
  butCoolBanner({
    on: (name: string, handler: TestHandler) => handlers.set(name, handler),
    registerCommand() {},
  } as unknown as ExtensionAPI);
  return {
    emit: (name: string, reason?: string) => handlers.get(name)?.(reason ? { reason } : {}, ctx),
    component: () => component,
    input: () => input,
    renders: () => renders,
    transcript,
  };
}

test("startup animation skips on editor input without consuming it, and clears on agent start", () => {
  const h = harness();
  h.emit("session_start", "startup");
  const banner = h.component();
  assert.ok(banner);
  assert.doesNotMatch(banner.render(80).join("\n"), /█/u);
  assert.equal(h.input()?.("a"), undefined);
  assert.equal(h.input(), undefined);
  assert.match(banner.render(80).join("\n"), /█/u);
  h.emit("agent_start");
  assert.deepEqual(banner.render(80), []);
  assert.equal(h.renders(), 2);
});

test("hides only the terminal-disconnect notice, including when a turn starts before the next render", () => {
  for (const turnBeforeRender of [false, true]) {
    const h = harness();
    h.emit("session_start", "startup");
    const banner = h.component();
    assert.ok(banner);
    banner.render(80);
    const crashSpacer = new Spacer(1);
    const crash = new Text("Warning: pi crashed on 12/29/2026. Run /bug to report it.", 1, 0);
    h.transcript.addChild(crashSpacer);
    h.transcript.addChild(crash);
    h.transcript.addChild(new Spacer(1));
    h.transcript.addChild(new Text(
      "Warning: pi exited on 12/29/2026, 4:05:30 PM because its terminal went away (write EIO). Use /resume to continue that session.",
      1, 0,
    ));
    if (turnBeforeRender) h.emit("agent_start");
    assert.doesNotMatch(banner.render(80).join("\n"), /disconnected|\/resume/u);
    assert.deepEqual(h.transcript.children, [crashSpacer, crash]);
    h.emit("agent_start");
    assert.deepEqual(banner.render(80), []);
    assert.deepEqual(h.transcript.children, [crashSpacer, crash]);
  }
});

test("new and empty reload show the static banner from the first render", () => {
  for (const reason of ["new", "reload"]) {
    const h = harness("tui", ["model_change", "session_info"]);
    h.emit("session_start", reason);
    const banner = h.component();
    assert.ok(banner);
    assert.match(banner.render(80).join("\n"), /█/u);
    assert.equal(h.input(), undefined);
    h.emit("agent_start");
    assert.deepEqual(banner.render(80), []);
  }
});

test("reload over an existing transcript installs an empty header instead of restoring the default", () => {
  const h = harness("tui", ["message"]);
  const message = new Text("Prior conversation", 0, 0);
  h.transcript.addChild(message);
  h.emit("session_start", "reload");
  const header = h.component();
  assert.ok(header);
  assert.deepEqual(header.render(80), []);
  assert.equal(h.input(), undefined);
  assert.deepEqual(h.transcript.children, [message]);
});

test("wordmark hover hops once, and shutdown cancels a hop in progress", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let time = 0;
  t.mock.method(performance, "now", () => time);
  const h = harness("tui", [], "fullscreen");
  h.emit("session_start", "reload");
  const banner = h.component();
  assert.ok(banner?.handleMouse);
  const idle = banner.render(80);
  const y = idle.findIndex((line) => line.includes("●"));
  const move: TuiMouseEvent = {
    type: "move", button: "none", x: 39, y, screenX: 39, screenY: y, width: 80, height: idle.length,
    shift: false, alt: false, ctrl: false,
  };
  assert.equal(banner.handleMouse({ ...move, x: 0 }), undefined);
  assert.equal(banner.handleMouse({ ...move, type: "click", button: "left" }), undefined);
  assert.deepEqual(banner.handleMouse(move), { handled: true, render: true });
  const dotRow = () => banner.render(80).findIndex((line) => line.includes("●"));
  assert.equal(dotRow(), y - 1);
  assert.equal(banner.handleMouse(move), undefined);
  for (const [next, lift] of [[65, 2], [155, 1], [240, 0]] as const) {
    const delay = next - time;
    time = next;
    t.mock.timers.tick(delay);
    assert.equal(dotRow(), y - lift);
  }
  assert.deepEqual(banner.render(80), idle);
  t.mock.timers.tick(800);
  assert.equal(h.renders(), 3);

  assert.ok(banner.handleMouse(move)?.render);
  banner.render(80);
  h.emit("session_shutdown", "quit");
  t.mock.timers.tick(800);
  assert.equal(h.renders(), 4);
  assert.deepEqual(banner.render(80), []);
});

test("shutdown cleans up input and timers; RPC does not show a banner", () => {
  const h = harness();
  h.emit("session_start", "startup");
  h.component()?.render(80);
  h.emit("session_shutdown", "quit");
  assert.equal(h.input(), undefined);
  assert.deepEqual(h.component()?.render(80), []);

  const rpc = harness("rpc");
  rpc.emit("session_start", "startup");
  assert.equal(rpc.component(), undefined);
});
