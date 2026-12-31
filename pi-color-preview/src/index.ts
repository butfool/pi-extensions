import type { AgentToolResult, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Markdown, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import {
  parseColor,
  formatPaletteBlock,
  PRESET_PALETTES,
  getContrastRatio,
  getRelativeLuminance,
  sanitizeLabel,
  highlightAnsi,
  compositeOver,
  createSgrScan,
  consumeSgr,
  restoreSgr,
  type ColorInfo,
  type HSL,
  type RGB,
} from "./color-utils.ts";

interface PreviewColorsDetails {
  title?: string;
  count: number;
  colors?: {
    hex: string;
    rgb: RGB;
    hsl: HSL;
    wcag: string;
    label?: string;
  }[];
}

interface ContrastDetails {
  error?: boolean;
  foreground?: string;
  background?: string;
  ratio?: number;
  passAaNormal?: boolean;
  passAaLarge?: boolean;
  passAaaNormal?: boolean;
  passAaaLarge?: boolean;
}

type InlineTokensRenderer = (this: unknown, tokens: unknown, styleContext: unknown) => string;

/** Holds the unpatched renderInlineTokens so reloading the extension replaces the wrapper instead of stacking one. */
const ORIGINAL_RENDER_INLINE_TOKENS = Symbol.for("pi-color-preview.markdown.originalRenderInlineTokens");

const INLINE_COLOR_PATTERN =
  /(?:#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{4}\b|#[0-9a-fA-F]{3}\b|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*(?:,\s*[\d.]+\s*)?\)|hsla?\(\s*\d+\s*,\s*\d+%\s*,\s*\d+%\s*(?:,\s*[\d.]+\s*)?\))/gi;

/** Parts of the pi-tui Markdown instance this extension reads. */
interface MarkdownInternals {
  defaultTextStyle?: { bgColor?: (text: string) => string };
}

/**
 * Prefix of the background Pi applies to every rendered line (for example the user message bubble).
 * That background wraps the whole line after inline rendering, so it is not present in the text our
 * colorizer sees and has to be re-emitted explicitly after each chip's reset.
 */
function ambientBackgroundPrefix(markdown: unknown): string {
  const bgColor = (markdown as MarkdownInternals).defaultTextStyle?.bgColor;
  if (typeof bgColor !== "function") return "";
  const sentinel = "\u0000";
  const styled = bgColor(sentinel);
  const index = styled.indexOf(sentinel);
  return index >= 0 ? styled.slice(0, index) : "";
}

/** Highlights hex, rgb, and hsl color literals in place, scanning ANSI state once. */
export function colorizeInlineText(text: string, ambientBg = ""): string {
  if (!text) return text;

  const pattern = new RegExp(INLINE_COLOR_PATTERN.source, "gi");
  const scan = createSgrScan();
  let cursor = 0;
  let output = "";
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    consumeSgr(text, cursor, start, scan);
    output += text.slice(cursor, start);
    const parsed = parseColor(match[0]);
    output += parsed
      ? highlightAnsi(match[0], parsed.rgb, ambientBg + restoreSgr(scan))
      : match[0];
    cursor = start + match[0].length;
  }
  return output + text.slice(cursor);
}

/**
 * Wraps Pi's Markdown renderer so every inline text run in the transcript is highlighted.
 * renderInlineTokens is a private method of the pi-tui Markdown component; tests cover that the hook
 * still attaches to the installed pi-tui.
 */
let patchedRenderer: InlineTokensRenderer | undefined;
let originalRenderer: InlineTokensRenderer | undefined;

function installMarkdownColorizerPatch(): void {
  const proto = Markdown.prototype as unknown as Record<symbol, unknown> & {
    renderInlineTokens?: InlineTokensRenderer;
  };
  const current = proto.renderInlineTokens;
  if (typeof current !== "function") return;
  if (patchedRenderer && current === patchedRenderer) return;

  const stored = proto[ORIGINAL_RENDER_INLINE_TOKENS];
  const original: InlineTokensRenderer = typeof stored === "function" ? (stored as InlineTokensRenderer) : current;
  proto[ORIGINAL_RENDER_INLINE_TOKENS] = original;
  originalRenderer = original;

  // renderInlineTokens recurses into nested inline tokens (bold, links, list items); colorize only the
  // outermost result so a literal inside nested markup gets one swatch instead of one per nesting level.
  let depth = 0;
  const wrapper: InlineTokensRenderer = function (this: unknown, tokens: unknown, styleContext: unknown): string {
    if (depth > 0) return original.call(this, tokens, styleContext);
    depth++;
    try {
      return colorizeInlineText(original.call(this, tokens, styleContext), ambientBackgroundPrefix(this));
    } finally {
      depth--;
    }
  };
  patchedRenderer = wrapper;
  proto.renderInlineTokens = wrapper;
}

/** Restores the Markdown method this extension wrapped, so unload does not leave the patch behind. */
function uninstallMarkdownColorizerPatch(): void {
  const proto = Markdown.prototype as unknown as Record<symbol, unknown> & {
    renderInlineTokens?: InlineTokensRenderer;
  };
  if (patchedRenderer && originalRenderer && proto.renderInlineTokens === patchedRenderer) {
    proto.renderInlineTokens = originalRenderer;
    delete proto[ORIGINAL_RENDER_INLINE_TOKENS];
  }
  patchedRenderer = undefined;
  originalRenderer = undefined;
}

/** Colors with labels, as accepted by `preview_colors` and the preset palettes. */
function parseEntries(entries: { color: string; label?: string }[]): ColorInfo[] {
  return entries.flatMap(({ color, label }) => {
    const parsed = parseColor(color, label);
    return parsed ? [parsed] : [];
  });
}

function parsePreset(name: string): { title: string; colors: ColorInfo[] } | undefined {
  const preset = Object.hasOwn(PRESET_PALETTES, name) ? PRESET_PALETTES[name] : undefined;
  if (!preset) return undefined;
  return {
    title: preset.name,
    colors: parseEntries(preset.colors.map(({ hex, label }) => ({ color: hex, label }))),
  };
}

function renderTextResult(result: { content?: readonly { type: string; text?: string }[] }): Text {
  const textItem = result.content?.find((item) => item.type === "text");
  return new Text(textItem?.text ?? "", 0, 0);
}

export default function (pi: ExtensionAPI) {
  installMarkdownColorizerPatch();
  pi.on("session_start", () => {
    installMarkdownColorizerPatch();
  });
  pi.on("session_shutdown", () => {
    uninstallMarkdownColorizerPatch();
  });

  pi.registerCommand("colors", {
    description: "Visual TrueColor swatches, WCAG contrast & palette inspector",
    handler: async (args, ctx) => {
      const input = (args || "").trim();

      if (!input) {
        const presetList = Object.keys(PRESET_PALETTES).join(", ");
        ctx.ui.notify(
          `\n  \x1b[1mColor Preview & Palette Inspector\x1b[0m\n\n` +
            `  \x1b[36mUsage:\x1b[0m\n` +
            `    /colors #FF5733 #33B5E5 #00C851\n` +
            `    /colors rgb(255,87,51) hsl(197,76%,55%) coral\n` +
            `    /colors <preset>\n\n` +
            `  \x1b[36mPresets:\x1b[0m ${presetList}\n`,
          "info"
        );
        return;
      }

      const preset = parsePreset(input.toLowerCase());
      if (preset) {
        ctx.ui.notify(formatPaletteBlock(preset.title, preset.colors), "info");
        return;
      }

      const regex = /(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\)|[a-zA-Z_-]+)/gi;
      const parsedColors: ColorInfo[] = [];
      const unknown: string[] = [];
      for (const token of input.match(regex) ?? []) {
        const parsed = parseColor(token);
        if (parsed) parsedColors.push(parsed);
        else unknown.push(token);
      }

      if (parsedColors.length === 0) {
        ctx.ui.notify(
          `No valid color codes found in: "${sanitizeLabel(input)}"\n` +
            `Try #hex, rgb(...), hsl(...) or CSS names (e.g. coral, teal).`,
          "warning"
        );
        return;
      }

      const unknownNote = unknown.length > 0
        ? `\n  Unrecognized: ${unknown.map((token) => sanitizeLabel(token)).join(", ")}\n`
        : "";
      ctx.ui.notify(formatPaletteBlock("Color Inspector", parsedColors) + unknownNote, unknown.length > 0 ? "warning" : "info");
    },
  });

  // ── 2. LLM Tool: preview_colors ──────────────────────────────────
  pi.registerTool({
    name: "preview_colors",
    label: "Preview Colors",
    description:
      "Renders visual ANSI TrueColor swatches, RGB/HSL values, and WCAG contrast ratings for a list of colors or preset palettes.",
    parameters: Type.Object({
      title: Type.Optional(
        Type.String({ description: "Title or category of this color palette" })
      ),
      colors: Type.Optional(
        Type.Array(
          Type.Object({
            color: Type.String({
              description:
                "Color in Hex (#FF5733), RGB rgb(255,87,51), HSL hsl(14,100%,60%), or CSS Name (coral)",
            }),
            label: Type.Optional(
              Type.String({ description: "Semantic label or description for this color" })
            ),
          }),
          { description: "List of colors to render visually" }
        )
      ),
      preset: Type.Optional(
        Type.String({
          description:
            "Optional built-in preset palette: 'nord', 'dracula', 'catppuccin', 'tailwind', 'solarized'",
        })
      ),
    }),
    async execute(_toolCallId, params): Promise<AgentToolResult<PreviewColorsDetails>> {
      let paletteTitle = params.title || "Color Palette";
      const parsedColors: ColorInfo[] = [];
      const unrecognized: string[] = [];

      if (params.preset) {
        const preset = parsePreset(params.preset.toLowerCase());
        if (preset) {
          paletteTitle = preset.title;
          parsedColors.push(...preset.colors);
        } else {
          unrecognized.push(params.preset);
        }
      }
      if (params.colors) {
        for (const entry of params.colors) {
          const parsed = parseColor(entry.color, entry.label);
          if (parsed) parsedColors.push(parsed);
          else unrecognized.push(entry.color);
        }
      }

      const unrecognizedNote = unrecognized.length > 0
        ? `\nUnrecognized: ${unrecognized.map((color) => sanitizeLabel(color)).join(", ")}`
        : "";

      if (parsedColors.length === 0) {
        return {
          content: [{
            type: "text",
            text: unrecognizedNote
              ? `No valid colors were recognized to display.${unrecognizedNote}`
              : "No valid colors were recognized to display.",
          }],
          details: { count: 0 },
        };
      }

      return {
        content: [{ type: "text", text: formatPaletteBlock(paletteTitle, parsedColors) + unrecognizedNote }],
        details: {
          title: paletteTitle,
          count: parsedColors.length,
          colors: parsedColors.map((c) => ({
            hex: c.hex,
            rgb: c.rgb,
            hsl: c.hsl,
            wcag: c.wcagLevel,
            ...(c.label === undefined ? {} : { label: c.label }),
          })),
        },
      };
    },
    renderCall(args, theme) {
      const title = args.title || (args.preset ? `Preset: ${args.preset}` : "Color Palette");
      return new Text(
        theme.fg("toolTitle", theme.bold("preview_colors ")) + theme.fg("muted", title),
        0,
        0
      );
    },
    renderResult(result) {
      return renderTextResult(result);
    },
  });

  // ── 3. LLM Tool: check_contrast ──────────────────────────────────
  pi.registerTool({
    name: "check_contrast",
    label: "Check Color Contrast",
    description:
      "Calculates WCAG 2.1 contrast ratio and accessibility compliance between foreground (text) and background colors.",
    parameters: Type.Object({
      foreground: Type.String({ description: "Foreground/text color (hex, rgb, hsl, css name)" }),
      background: Type.String({ description: "Background color (hex, rgb, hsl, css name)" }),
    }),
    async execute(_toolCallId, params): Promise<AgentToolResult<ContrastDetails>> {
      const fg = parseColor(params.foreground, "Foreground");
      const bg = parseColor(params.background, "Background");

      if (!fg || !bg) {
        const invalid = [
          fg ? "" : `foreground "${sanitizeLabel(params.foreground)}"`,
          bg ? "" : `background "${sanitizeLabel(params.background)}"`,
        ].filter(Boolean).join(" and ");
        return {
          content: [{ type: "text", text: `Invalid color: ${invalid}.` }],
          details: { error: true },
        };
      }

      // Translucent colors are composited first: the background over white, then the foreground over that background.
      const background = compositeOver(bg.rgb, { r: 255, g: 255, b: 255 });
      const foreground = compositeOver(fg.rgb, background);
      const exactRatio = getContrastRatio(
        getRelativeLuminance(foreground.r, foreground.g, foreground.b),
        getRelativeLuminance(background.r, background.g, background.b),
      );
      const ratio = Math.round(exactRatio * 100) / 100;
      const passAaNormal = exactRatio >= 4.5;
      const passAaLarge = exactRatio >= 3.0;
      const passAaaNormal = exactRatio >= 7.0;
      const passAaaLarge = exactRatio >= 4.5;

      const output = [
        "",
        `  \x1b[1;37m── WCAG Contrast Check ──\x1b[0m`,
        "",
        `  Foreground: ${highlightAnsi(fg.hex, foreground)}`,
        `  Background: ${highlightAnsi(bg.hex, background)}`,
        "",
        `  Contrast Ratio: \x1b[1m${ratio}:1\x1b[0m`,
        `  • WCAG AA (Normal Text ≥ 4.5): ${passAaNormal ? "\x1b[32mPASS ✓\x1b[0m" : "\x1b[31mFAIL ✗\x1b[0m"}`,
        `  • WCAG AA (Large Text ≥ 3.0):  ${passAaLarge ? "\x1b[32mPASS ✓\x1b[0m" : "\x1b[31mFAIL ✗\x1b[0m"}`,
        `  • WCAG AAA (Normal Text ≥ 7.0): ${passAaaNormal ? "\x1b[32mPASS ✓\x1b[0m" : "\x1b[31mFAIL ✗\x1b[0m"}`,
        `  • WCAG AAA (Large Text ≥ 4.5):  ${passAaaLarge ? "\x1b[32mPASS ✓\x1b[0m" : "\x1b[31mFAIL ✗\x1b[0m"}`,
        "",
      ].join("\n");

      return {
        content: [{ type: "text", text: output }],
        details: {
          foreground: fg.hex,
          background: bg.hex,
          ratio,
          passAaNormal,
          passAaLarge,
          passAaaNormal,
          passAaaLarge,
        },
      };
    },
    renderCall(args, theme) {
      return new Text(
        theme.fg("toolTitle", theme.bold("check_contrast ")) +
          theme.fg("accent", `${args.foreground}`) +
          theme.fg("muted", " on ") +
          theme.fg("accent", `${args.background}`),
        0,
        0
      );
    },
    renderResult(result) {
      return renderTextResult(result);
    },
  });
}
