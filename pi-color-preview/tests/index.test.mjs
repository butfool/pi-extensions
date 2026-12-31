import test from "node:test";
import assert from "node:assert/strict";
import { Markdown } from "@earendil-works/pi-tui";
import registerExtension, { colorizeInlineText } from "../src/index.ts";
import { highlightAnsi, visibleRgb } from "../src/color-utils.ts";

const originalRenderInlineTokens = Markdown.prototype.renderInlineTokens;

const theme = new Proxy(
  {},
  {
    get: () => (text) => text,
  }
);

function stubPi() {
  const commands = new Map();
  const tools = new Map();
  const handlers = new Map();
  const api = {
    registerCommand(name, options) {
      commands.set(name, options);
    },
    registerTool(tool) {
      tools.set(tool.name, tool);
    },
    on(event, handler) {
      handlers.set(event, handler);
    },
  };
  registerExtension(api);
  return { commands, tools, handlers };
}

test("colorizeInlineText highlights hex, rgb, and hsl literals", () => {
  const output = colorizeInlineText("accent #123123, rgb(255, 87, 51), hsl(197, 76%, 55%)");
  assert.ok(output.includes(highlightAnsi("#123123", { r: 18, g: 49, b: 35 })));
  assert.ok(output.includes(highlightAnsi("rgb(255, 87, 51)", { r: 255, g: 87, b: 51 })));
  assert.ok(output.includes(highlightAnsi("hsl(197, 76%, 55%)", { r: 53, g: 178, b: 227 })));
  assert.ok(output.includes("accent "));
});

test("factory registers /colors and both tools", () => {
  const { commands, tools } = stubPi();
  assert.ok(commands.has("colors"));
  assert.ok(tools.has("preview_colors"));
  assert.ok(tools.has("check_contrast"));
});

test("installed Markdown renderer draws swatches inline and reload does not stack them", () => {
  stubPi();
  stubPi(); // second load in the same process, as /reload does

  const md = new Markdown("Color #123123 and #ff0000", 0, 0, theme);
  const rendered = md.render(80).join("\n");
  assert.ok(rendered.includes(highlightAnsi("#123123", { r: 18, g: 49, b: 35 })));
  assert.ok(rendered.includes(highlightAnsi("#ff0000", { r: 255, g: 0, b: 0 })));
  assert.equal(rendered.split(highlightAnsi("#123123", { r: 18, g: 49, b: 35 })).length - 1, 1, "one chip per literal");
});

test("nested inline markup gets one chip per literal", () => {
  const chip = highlightAnsi("#123123", { r: 18, g: 49, b: 35 });
  for (const source of ["- item #123123", "**bold #123123**", "[link #123123](http://x)", "***both #123123***"]) {
    const rendered = new Markdown(source, 0, 0, theme).render(80).join("\n");
    assert.equal(rendered.split(chip).length - 1, 1, `one chip in ${JSON.stringify(source)}`);
  }
});

test("highlight picks the higher-contrast foreground", () => {
  assert.equal(highlightAnsi("dark", { r: 18, g: 49, b: 35 }), "\x1b[38;2;255;255;255m\x1b[48;2;18;49;35mdark\x1b[0m");
  assert.equal(highlightAnsi("light", { r: 240, g: 240, b: 240 }), "\x1b[38;2;0;0;0m\x1b[48;2;240;240;240mlight\x1b[0m");
});

test("highlight re-emits the enclosing SGR state so following text keeps its style", () => {
  const outer = "\x1b[48;2;250;243;224m";
  const output = colorizeInlineText(`${outer}see #ABCABC later\x1b[0m`);
  const chip = highlightAnsi("#ABCABC", { r: 171, g: 202, b: 188 }, outer);
  assert.ok(output.includes(chip), "chip resets and restores the message background");
  assert.ok(output.endsWith(` later\x1b[0m`));
});

test("user message background applied by Markdown survives a highlighted literal", () => {
  const fg = "\x1b[38;2;30;30;30m";
  const bg = "\x1b[48;2;250;243;224m";
  const style = {
    color: (text) => `${fg}${text}\x1b[39m`,
    bgColor: (text) => `${bg}${text}\x1b[49m`,
  };
  const md = new Markdown("see #ABCABC later", 0, 0, theme, style);
  const rendered = md.render(80).join("\n");
  assert.ok(rendered.startsWith(bg), "outer background prefix present");
  assert.ok(rendered.includes(`#ABCABC\x1b[0m${bg}${fg} later`), "background and text color resume after the chip");
});

test("a long styled line restores only current attributes per chip", () => {
  const count = 400;
  const text = "\x1b[31m#ABCABC \x1b[39m".repeat(count);
  const output = colorizeInlineText(text);
  assert.ok(output.length < text.length * 5);
  assert.equal((output.match(/#ABCABC/g) ?? []).length, count);
});

test("check_contrast tool computes the WCAG ratio", async () => {
  const { tools } = stubPi();
  const result = await tools.get("check_contrast").execute("call-1", {
    foreground: "#000000",
    background: "#ffffff",
  });
  assert.equal(result.details.ratio, 21);
  assert.equal(result.details.passAaaNormal, true);
});

test("check_contrast fails AA when the exact ratio is just under 4.5", async () => {
  const { tools } = stubPi();
  const result = await tools.get("check_contrast").execute("call-exact", {
    foreground: "#158A00",
    background: "#ffffff",
  });
  assert.equal(result.details.ratio, 4.5);
  assert.equal(result.details.passAaNormal, false);
});

test("check_contrast composites a translucent foreground over the background", async () => {
  const { tools } = stubPi();
  const result = await tools.get("check_contrast").execute("call-alpha", {
    foreground: "rgba(0, 0, 0, 0)",
    background: "#ffffff",
  });
  assert.equal(result.details.ratio, 1);
  assert.equal(result.details.passAaNormal, false);
});

test("check_contrast names the color that did not parse", async () => {
  const { tools } = stubPi();
  const result = await tools.get("check_contrast").execute("call-bad", {
    foreground: "not-a-color",
    background: "#ffffff",
  });
  assert.equal(result.details.error, true);
  assert.match(result.content[0].text, /foreground/);
  assert.match(result.content[0].text, /not-a-color/);
});

test("preview_colors reports colors it could not parse", async () => {
  const { tools } = stubPi();
  const result = await tools.get("preview_colors").execute("call-unknown", {
    colors: [{ color: "#ffffff" }, { color: "not-a-color" }],
  });
  assert.equal(result.details.count, 1);
  assert.match(result.content[0].text, /Unrecognized: not-a-color/);
});

test("inline rgba literals are highlighted with the composited color", () => {
  const output = colorizeInlineText("fade rgba(0, 0, 0, 0.5)");
  const shown = visibleRgb({ r: 0, g: 0, b: 0, a: 0.5 });
  assert.ok(output.includes(highlightAnsi("rgba(0, 0, 0, 0.5)", shown)));
});

test("session shutdown restores the Markdown renderer", () => {
  const { handlers } = stubPi();
  assert.notEqual(Markdown.prototype.renderInlineTokens, originalRenderInlineTokens);
  handlers.get("session_shutdown")();
  assert.equal(Markdown.prototype.renderInlineTokens, originalRenderInlineTokens);
  const rendered = new Markdown("Color #123123", 0, 0, theme).render(80).join("\n");
  assert.equal(rendered.includes(highlightAnsi("#123123", { r: 18, g: 49, b: 35 })), false);
  stubPi();
});

test("preview_colors tool renders a preset palette", async () => {
  const { tools } = stubPi();
  const result = await tools.get("preview_colors").execute("call-2", { preset: "nord" });
  assert.equal(result.details.count, 16);
  assert.ok(result.content[0].text.includes("#2E3440"));
});
