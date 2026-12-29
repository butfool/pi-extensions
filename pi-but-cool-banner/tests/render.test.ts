import assert from "node:assert/strict";
import { test } from "node:test";
import { foregroundAnsi, rgbColor, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { renderBanner as renderLayout, type BannerTheme } from "../src/render.ts";

const theme: BannerTheme = {
  colors: {
    accent: rgbColor(215, 119, 87),
    warning: rgbColor(150, 108, 30),
    success: rgbColor(44, 122, 57),
    syntaxFunction: rgbColor(87, 105, 247),
    syntaxKeyword: rgbColor(135, 0, 255),
  },
  fg: (token, text) => {
    switch (token) {
      case "accent": return "\x1b[35m" + text + "\x1b[39m";
      case "text": return "\x1b[37m" + text + "\x1b[39m";
      case "borderMuted": return "\x1b[90m" + text + "\x1b[39m";
      case "dim": return "\x1b[2m" + text + "\x1b[22m";
      default: return text;
    }
  },
  style: (text, { fg, bg, bold }) => {
    let colored = text;
    if (typeof fg === "string") colored = theme.fg(fg, text);
    else if (fg) colored = foregroundAnsi(fg, "truecolor") + text + "\x1b[39m";
    const weighted = bold ? "\x1b[1m" + colored + "\x1b[22m" : colored;
    return bg === "selectedBg" ? "\x1b[44m" + weighted + "\x1b[49m" : weighted;
  },
};
const modified = new Date("2026-12-29T10:00:00Z");
const sessions = [
  { title: "修复模型选择器排序", modified, path: "/sessions/1.jsonl" },
  { title: "整理扩展发布流程", modified, path: "/sessions/2.jsonl" },
  { title: "调整窗口克隆行为", modified, path: "/sessions/3.jsonl" },
];
const now = modified.getTime() + 20 * 60_000;

function renderBanner(...[theme, width, rows, project, sessions, progress, now]: [
  BannerTheme, number, number, string, Parameters<typeof renderLayout>[4], number, number,
]): string[] {
  return renderLayout(theme, width, rows, project, sessions, progress, { now, showMore: sessions.length > 0 }).lines;
}

const plain = (lines: string[]): string[] => lines.map(stripVTControlCharacters);
const leadingColumns = (line: string) => visibleWidth(line) - visibleWidth(line.trimStart());

function assertCentered(line: string, width: number): void {
  assert.equal(leadingColumns(line), Math.floor((width - visibleWidth(line.trimStart())) / 2));
}

test("the themed dot lights first, then the pixel wordmark and divider reveal", () => {
  const firstFrame = renderBanner(theme, 80, 24, "pi-extensions", sessions, 0, now);
  const revealFrame = renderBanner(theme, 80, 24, "pi-extensions", sessions, 0.16, now);
  const sweepFrame = renderBanner(theme, 80, 24, "pi-extensions", sessions, 0.8, now);
  const finalFrame = renderBanner(theme, 80, 24, "pi-extensions", sessions, 1, now);
  const final = finalFrame.join("\n");
  assert.match(firstFrame.join("\n"), /\x1b\[38;2;150;108;30m●/u);
  assert.doesNotMatch(plain(firstFrame).join("\n"), /[█▄▀]/u);
  assert.match(revealFrame.join("\n"), /\x1b\[38;2;150;108;30m[█▄▀]/u);
  assert.match(final, /\x1b\[38;2;215;119;87m█/u);
  assert.match(final, /\x1b\[38;2;135;0;255m▄/u);
  assert.match(final, /\x1b\[38;2;150;108;30m●/u);
  assert.ok(new Set(final.match(/\x1b\[38;2;[\d;]+m/gu)).size > 25);
  assert.equal(plain(finalFrame).filter((line) => /[█▄▀]/u.test(line)).length, 5);
  assert.match(sweepFrame.join("\n"), /\x1b\[37m━/u);
  assert.match(finalFrame.join("\n"), /\x1b\[90m━/u);
  assert.equal(plain(finalFrame).filter((line) => /^ +0[123]/u.test(line)).length, 3);
});

test("wide layouts center the wordmark and align the table header and rows throughout the intro", () => {
  const project = "项目🎨";
  for (const width of [56, 57, 80, 81, 132]) {
    for (const phase of [0, 0.39, 0.8, 1]) {
      const styled = renderBanner(theme, width, 24, project, sessions, phase, now);
      const lines = plain(styled);
      const sparkLine = lines.find((line) => line.includes("●")) ?? "";
      assert.equal(visibleWidth(sparkLine.split("●")[0] ?? ""), Math.floor((width - 1) / 2));
      const divider = lines.find((line) => line.includes("━")) ?? "";
      assert.ok(divider.trim().length > 0);
      assertCentered(divider, width);
      const headerRow = lines.indexOf(divider) + 1;
      const heading = lines[headerRow] ?? "";
      assert.match(heading.trim(), /^项目🎨 +Recent sessions$/u);
      assert.match(styled[headerRow] ?? "", /\x1b\[1m\x1b\[37m项目🎨\x1b\[39m\x1b\[22m +\x1b\[2mRecent sessions\x1b\[22m/u);
      assert.equal(leadingColumns(heading), leadingColumns(divider));
      assert.equal(visibleWidth(heading), visibleWidth(divider));
      const items = lines.filter((line) => /^ +0[123]/u.test(line));
      assert.equal(items.length, 3);
      for (const item of items) {
        assert.equal(leadingColumns(item), leadingColumns(divider));
        assert.equal(visibleWidth(item), visibleWidth(divider));
      }
    }
  }
});

test("narrow or short terminals center just the colored one-line wordmark", () => {
  for (const [width, height] of [[43, 24], [80, 12]] as const) {
    const lines = renderBanner(theme, width, height, "pi-extensions", [], 0, now);
    const labels = plain(lines).filter((line) => line.trim());
    assert.equal(labels.length, 1);
    const [label = ""] = labels;
    assert.equal(label.trim(), "But.Cool");
    assertCentered(label, width);
    assert.equal(new Set(lines.join("\n").match(/\x1b\[38;2;[\d;]+m/gu)).size, 8);
  }
});

test("the hover hop moves only the dot and keeps the hit bounds in both layouts", () => {
  const dot = /\x1b\[38;2;150;108;30m[●.·]\x1b\[39m/u;
  for (const width of [43, 80]) {
    const render = (dotLift = 0) => renderLayout(theme, width, 24, "workspace", sessions, 1, { now, mouse: true, dotLift });
    const idle = render();
    const idleRow = idle.lines.findIndex((line) => dot.test(line));
    assert.ok(idleRow >= 0);
    for (const lift of [1, 2]) {
      const raised = render(lift);
      assert.deepEqual(raised.wordmark, idle.wordmark);
      assert.deepEqual(raised.targets, idle.targets);
      assert.deepEqual(raised.lines.map((line) => line.replace(dot, " ")), idle.lines.map((line) => line.replace(dot, " ")));
      if (width === 43) assert.match(raised.lines[idleRow] ?? "", /·/u);
      else assert.equal(raised.lines.findIndex((line) => dot.test(line)), idleRow - lift);
    }
  }
});

test("the whole startup panel is vertically centered above the editor reserve", () => {
  for (const [width, rows] of [[120, 40], [43, 40], [80, 18], [80, 12]] as const) {
    const lines = plain(renderBanner(theme, width, rows, "esop-server", sessions, 1, now));
    const top = lines.findIndex((line) => line.trim());
    const bottom = lines.length - 1 - lines.findLastIndex((line) => line.trim());
    assert.equal(lines.length, rows - 7);
    assert.ok(Math.abs(top - bottom) <= 1);
    assert.ok(top >= 0);
  }
});

test("recent rows grow with height up to ten and leave space for the right-aligned link", () => {
  const manySessions = Array.from({ length: 12 }, (_, index) => ({
    title: "会话 " + (index + 1), modified, path: "/sessions/" + index + ".jsonl",
  }));
  for (const [width, rows, count] of [[120, 40, 10], [80, 24, 8], [80, 18, 2], [40, 14, 4], [20, 12, 0]] as const) {
    const layout = renderLayout(theme, width, rows, "workspace", manySessions, 1, { now, mouse: true });
    const lines = plain(layout.lines);
    const link = layout.targets.at(-1);
    assert.equal(layout.targets.length, count + 1);
    assert.equal(link?.action, "more");
    const footer = lines[link.row] ?? "";
    assert.equal(footer.trim(), "All sessions ›");
    assert.equal(leadingColumns(footer), link.start);
    assert.equal(visibleWidth(footer), link.end);
    for (const target of layout.targets.slice(0, -1)) {
      const line = lines[target.row] ?? "";
      assert.equal(leadingColumns(line), target.start);
      assert.equal(visibleWidth(line), target.end);
      assert.equal(target.end, link.end);
      assert.ok(line.includes("会话 " + target.action));
    }
  }
});

test("an empty table hides its heading and project name but keeps access to all sessions", () => {
  const empty = renderLayout(theme, 80, 24, "empty-project", [], 1, { now, mouse: true });
  assert.deepEqual(empty.targets.map(({ action }) => action), ["more"]);
  assert.doesNotMatch(plain(empty.lines).join("\n"), /Recent sessions|empty-project|━/u);
  assert.match(plain(empty.lines).join("\n"), /All sessions ›/u);
  const ephemeral = renderLayout(theme, 80, 24, "ephemeral", [], 1, { showMore: false });
  assert.deepEqual(ephemeral.targets, []);
  assert.doesNotMatch(plain(ephemeral.lines).join("\n"), /All sessions|ephemeral/u);
});

test("compact headers truncate wide project names and very narrow footers keep a short label", () => {
  const compact = renderLayout(theme, 36, 15, "项目🎨".repeat(16), sessions, 1, { now, mouse: true });
  const heading = plain(compact.lines).find((line) => line.includes("Recent sessions")) ?? "";
  assert.match(heading.trim(), /^项目.*… {2,}Recent sessions$/u);
  assert.equal(visibleWidth(heading), compact.targets[0]?.end);
  assert.match(plain(renderLayout(theme, 12, 15, "workspace", [], 1, { mouse: true }).lines).join("\n"), /More/u);
  assert.match(plain(renderLayout(theme, 12, 15, "workspace", [], 1).lines).join("\n"), /\/resume/u);
});

test("hover highlights only the targeted row or link without moving their hit areas", () => {
  const normal = renderLayout(theme, 80, 24, "workspace", sessions, 1, { now, mouse: true });
  for (const hovered of [1, "more"] as const) {
    const layout = renderLayout(theme, 80, 24, "workspace", sessions, 1, { now, mouse: true, hovered });
    const target = normal.targets.find(({ action }) => action === hovered);
    assert.ok(target);
    assert.deepEqual(layout.targets, normal.targets);
    assert.deepEqual(layout.lines.flatMap((line, i) => line !== normal.lines[i] ? [i] : []), [target.row]);
    const styled = layout.lines[target.row] ?? "";
    assert.match(styled, /\x1b\[44m/u);
    assert.ok(styled.includes(theme.fg("accent", hovered === "more" ? "All sessions ›" : "Resume ›")));
  }
  const regular = renderLayout(theme, 80, 24, "workspace", sessions, 1, { now, hovered: 1 });
  assert.ok(regular.lines.every((line) => !line.includes("\x1b[44m")));
});

test("hover swaps the right-aligned age for Resume without retruncating titles", () => {
  const longTitle = [{ ...sessions[0]!, title: "会话⚡️".repeat(32) }];
  for (const width of [32, 80]) {
    for (const [minutes, unit] of [[1, "minute"], [9999 * 1440, "day"]] as const) {
      const age = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "short" })
        .format(unit === "day" ? -9999 : -1, unit);
      const options = { now: modified.getTime() + minutes * 60_000, mouse: true };
      const normal = renderLayout(theme, width, 24, "workspace", longTitle, 1, options);
      const hovered = renderLayout(theme, width, 24, "workspace", longTitle, 1, { ...options, hovered: 1 });
      const target = normal.targets[0];
      assert.ok(target);
      const before = plain(normal.lines)[target.row] ?? "";
      const after = plain(hovered.lines)[target.row] ?? "";
      const shownAge = truncateToWidth(age, Math.floor((target.end - target.start) / 2), "…");
      assert.ok(before.endsWith(shownAge));
      assert.ok(after.endsWith("Resume ›"));
      assert.match(after, /… {2,}Resume ›$/u);
      assert.equal(before.slice(0, -shownAge.length).trimEnd(), after.slice(0, -"Resume ›".length).trimEnd());
      assert.equal(visibleWidth(before), target.end);
      assert.equal(visibleWidth(after), target.end);
      assert.deepEqual(hovered.targets, normal.targets);
    }
  }
});

test("intermediate frames fit the viewport with CJK, emoji and long labels", () => {
  const project = "项目🎨".repeat(32);
  const longSessions = [{ ...sessions[0]!, title: "会话⚡️".repeat(120) }];
  for (const width of [1, 8, 55, 56, 80, 120]) {
    for (const phase of [0, 0.28, 0.55, 0.72, 0.999, 1]) {
      const lines = renderBanner(theme, width, 24, project, longSessions, phase, now);
      assert.ok(lines.every((line) => visibleWidth(line) <= width), 'width=' + width + ' phase=' + phase);
    }
  }
});
