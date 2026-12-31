import test from "node:test";
import assert from "node:assert/strict";
import {
  parseColor,
  rgbToHsl,
  hslToRgb,
  getRelativeLuminance,
  getContrastRatio,
  PRESET_PALETTES,
  formatPaletteBlock,
  sanitizeLabel,
  activeSgrBefore,
} from "../src/color-utils.ts";

test("parseColor: Hex variations", () => {
  const shortHex = parseColor("#f00");
  assert.equal(shortHex?.hex, "#FF0000");
  assert.deepEqual(shortHex?.rgb, { r: 255, g: 0, b: 0 });

  const fullHex = parseColor("#00ff00");
  assert.equal(fullHex?.hex, "#00FF00");
  assert.deepEqual(fullHex?.rgb, { r: 0, g: 255, b: 0 });

  const withoutHash = parseColor("0000ff");
  assert.equal(withoutHash?.hex, "#0000FF");
  assert.deepEqual(withoutHash?.rgb, { r: 0, g: 0, b: 255 });
});

test("parseColor: RGB / RGBA formats", () => {
  const rgb = parseColor("rgb(255, 87, 51)");
  assert.equal(rgb?.hex, "#FF5733");
  assert.deepEqual(rgb?.rgb, { r: 255, g: 87, b: 51 });

  const rgba = parseColor("rgba(51, 181, 229, 0.8)");
  assert.equal(rgba?.hex, "#33B5E5");
  assert.equal(rgba?.rgb.a, 0.8);
});

test("parseColor: HSL formats", () => {
  const hsl = parseColor("hsl(0, 100%, 50%)");
  assert.equal(hsl?.hex, "#FF0000");
  assert.equal(hsl?.rgb.r, 255);
  assert.equal(hsl?.rgb.g, 0);
  assert.equal(hsl?.rgb.b, 0);
  assert.deepEqual(hslToRgb(0, 100, 50), { r: 255, g: 0, b: 0 });
  assert.deepEqual(rgbToHsl(255, 0, 0), { h: 0, s: 100, l: 50 });
});

test("parseColor: CSS Named Colors", () => {
  const coral = parseColor("coral");
  assert.equal(coral?.hex, "#FF7F50");
  assert.equal(coral?.rgb.r, 255);
  assert.equal(coral?.rgb.g, 127);
  assert.equal(coral?.rgb.b, 80);

  const rebecca = parseColor("rebeccapurple");
  assert.equal(rebecca?.hex, "#663399");
});

test("parseColor: invalid input returns null", () => {
  assert.equal(parseColor(""), null);
  assert.equal(parseColor("#12345"), null);
  assert.equal(parseColor("not-a-color"), null);
  assert.equal(parseColor("rgb(a, b, c)"), null);
});

test("WCAG level uses the exact contrast, not the rounded display value", () => {
  const blue = parseColor("#0038FF");
  assert.ok(getContrastRatio(blue.luminance, 1) < 7);
  assert.equal(blue.wcagLevel, "AA");
});

test("translucent colors are composited over white before contrast", () => {
  const clear = parseColor("rgba(0, 0, 0, 0)");
  assert.equal(clear?.rgb.a, 0);
  assert.equal(clear?.luminance, 1);
  assert.equal(clear?.bestTextColor, "#000000");

  const half = parseColor("rgba(0, 0, 0, 0.5)");
  assert.equal(half?.rgb.a, 0.5);
  assert.ok(half.luminance > 0 && half.luminance < 1);
});

test("WCAG Contrast & Luminance calculation", () => {
  const blackLum = getRelativeLuminance(0, 0, 0);
  const whiteLum = getRelativeLuminance(255, 255, 255);

  assert.equal(blackLum, 0);
  assert.equal(whiteLum, 1);

  const maxRatio = getContrastRatio(whiteLum, blackLum);
  assert.equal(Math.round(maxRatio), 21); // 21:1 max contrast

  const black = parseColor("#000000");
  const white = parseColor("#ffffff");
  assert.equal(Math.round(getContrastRatio(black.luminance, white.luminance) * 100) / 100, 21);
});

test("Preset palettes validity", () => {
  assert.ok(PRESET_PALETTES.nord);
  assert.ok(PRESET_PALETTES.dracula);
  assert.ok(PRESET_PALETTES.catppuccin);
  assert.ok(PRESET_PALETTES.tailwind);
  assert.ok(PRESET_PALETTES.solarized);

  for (const [key, preset] of Object.entries(PRESET_PALETTES)) {
    assert.ok(preset.colors.length > 0, `Preset ${key} should have colors`);
    for (const c of preset.colors) {
      const parsed = parseColor(c.hex);
      assert.ok(parsed, `Color ${c.hex} in preset ${key} must parse correctly`);
    }
  }
});

test("formatPaletteBlock strips control characters from labels and title", () => {
  const output = formatPaletteBlock("Title\u001b[31m", [parseColor("#FF5733", "lbl\u001b]8;;http://x\u0007")]);
  assert.ok(!output.includes("\u001b]8;;"));
  assert.ok(output.includes("lbl"));
  assert.equal(sanitizeLabel("\u0000a\u001fb\u007f"), "ab");
});

test("activeSgrBefore keeps sequences after the last reset", () => {
  const text = "\x1b[31mred\x1b[0m\x1b[48;2;1;2;3mplain";
  assert.equal(activeSgrBefore(text, text.length), "\x1b[48;2;1;2;3m");
});
