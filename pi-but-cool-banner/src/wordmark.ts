import type { Theme } from "@earendil-works/pi-coding-agent";
import { mixColors, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const GRADIENT = ["accent", "warning", "success", "syntaxFunction", "syntaxKeyword"] as const;
export type WordmarkTheme = Pick<Theme, "style"> & {
  readonly colors: Pick<Theme["colors"], (typeof GRADIENT)[number]>;
};

// Each glyph occupies one column in Pi. The gap lets the dot move without touching the letters.
const LOGO_ROWS = [
  ["███▄", " ▄███▄               █"],
  ["█  █          ▄", "█                    █"],
  ["███▀  █  █   ▄█▄", "█      ▄██▄   ▄██▄   █"],
  ["█  █  █  █    █", "█      █  █   █  █   █"],
  ["███▀  ▀██▀    ▀▀", " ▀███▀  ▀██▀   ▀██▀   ▀▄"],
] as const;
const GAP = "   ";
const DOT_COLUMN = Math.max(...LOGO_ROWS.map(([left]) => left.length)) + GAP.length;
const RIGHT_START = DOT_COLUMN + 1 + GAP.length;
const LOGO_WIDTH = RIGHT_START + Math.max(...LOGO_ROWS.map(([, right]) => right.length));
const COMPACT_LOGO = "But.Cool";

export function useCompactBanner(width: number, rows: number): boolean {
  return width < Math.max(56, 2 * Math.max(DOT_COLUMN, LOGO_WIDTH - DOT_COLUMN - 1) + 1) || rows < 18;
}

type Paint = (cell: string, x: number, spark?: boolean) => string;

function paintHalf(art: string, offset: number, reveal: number, fromDot: "left" | "right", paint: Paint): string {
  const count = Math.ceil(art.length * reveal);
  const edge = fromDot === "left" ? art.length - count : count - 1;
  return Array.from(art, (cell, x) => {
    const visible = fromDot === "left" ? x >= edge : x <= edge;
    if (!visible || cell === " ") return " ";
    return paint(cell, offset + x, count < art.length && x === edge);
  }).join("");
}

export function renderWordmark(theme: WordmarkTheme, width: number, compact: boolean, intro: number, dotLift: number) {
  const colors = theme.colors;
  const stops = GRADIENT.map((token) => colors[token]);
  const artWidth = compact ? COMPACT_LOGO.length : LOGO_WIDTH;
  const diagonal = compact ? 0 : 1.5;
  const span = artWidth - 1 + diagonal * (LOGO_ROWS.length - 1);

  function paint(cell: string, x: number, row: number, spark = false): string {
    if (cell === " ") return cell;
    const position = (x + row * diagonal) / span;
    const stop = position * (stops.length - 1);
    const index = Math.min(Math.floor(stop), stops.length - 2);
    const color = spark ? colors.warning : mixColors(stops[index]!, stops[index + 1]!, stop - index);
    return theme.style(cell, { fg: color });
  }

  if (compact) {
    const colored = Array.from(COMPACT_LOGO, (cell, x) => {
      if (cell === ".") return paint(dotLift > 0 ? "·" : ".", x, 0, true);
      return paint(cell, x, 0);
    }).join("");
    const text = truncateToWidth(colored, width, "…");
    const columns = visibleWidth(text);
    const start = Math.floor((width - columns) / 2);
    return { start, end: start + columns, lines: [" ".repeat(start) + text] };
  }

  const start = Math.floor((width - 1) / 2) - DOT_COLUMN;
  const inset = " ".repeat(start);
  const reveal = Math.min(1, Math.max(0, (intro - 0.10) / 0.56));
  const dotRow = LOGO_ROWS.length - 1 - dotLift;
  const lines = LOGO_ROWS.map(([left, right], row) => {
    const paintCell: Paint = (cell, x, spark) => paint(cell, x, row, spark);
    const dot = row === dotRow ? paint("●", DOT_COLUMN, row, true) : " ";
    return inset + paintHalf(left.padEnd(DOT_COLUMN - GAP.length), 0, reveal, "left", paintCell) + GAP
      + dot + GAP + paintHalf(right, RIGHT_START, reveal, "right", paintCell);
  });
  return { start, end: start + artWidth, lines };
}
