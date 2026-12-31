export interface RGB {
  r: number;
  g: number;
  b: number;
  a?: number;
}

export interface HSL {
  h: number;
  s: number;
  l: number;
}

export interface ColorInfo {
  hex: string;
  rgb: RGB;
  hsl: HSL;
  luminance: number;
  bestTextColor: "#FFFFFF" | "#000000";
  contrastWithWhite: number;
  contrastWithBlack: number;
  wcagLevel: "AAA" | "AA" | "Fail";
  label?: string;
}

// CSS Named Colors Dictionary
export const CSS_NAMED_COLORS: Record<string, string> = {
  black: "#000000",
  silver: "#c0c0c0",
  gray: "#808080",
  grey: "#808080",
  white: "#ffffff",
  maroon: "#800000",
  red: "#ff0000",
  purple: "#800080",
  fuchsia: "#ff00ff",
  green: "#008000",
  lime: "#00ff00",
  olive: "#808000",
  yellow: "#ffff00",
  navy: "#000080",
  blue: "#0000ff",
  teal: "#008080",
  aqua: "#00ffff",
  orange: "#ffa500",
  aliceblue: "#f0f8ff",
  antiquewhite: "#faebd7",
  aquamarine: "#7fffd4",
  azure: "#f0ffff",
  beige: "#f5f5dc",
  bisque: "#ffe4c4",
  blanchedalmond: "#ffebcd",
  blueviolet: "#8a2be2",
  brown: "#a52a2a",
  burlywood: "#deb887",
  cadetblue: "#5f9ea0",
  chartreuse: "#7fff00",
  chocolate: "#d2691e",
  coral: "#ff7f50",
  cornflowerblue: "#6495ed",
  cornsilk: "#fff8dc",
  crimson: "#dc143c",
  cyan: "#00ffff",
  darkblue: "#00008b",
  darkcyan: "#008b8b",
  darkgoldenrod: "#b8860b",
  darkgray: "#a9a9a9",
  darkgreen: "#006400",
  darkgrey: "#a9a9a9",
  darkkhaki: "#bdb76b",
  darkmagenta: "#8b008b",
  darkolivegreen: "#556b2f",
  darkorange: "#ff8c00",
  darkorchid: "#9932cc",
  darkred: "#8b0000",
  darksalmon: "#e9967a",
  darkseagreen: "#8fbc8f",
  darkslateblue: "#483d8b",
  darkslategray: "#2f4f4f",
  darkslategrey: "#2f4f4f",
  darkturquoise: "#00ced1",
  darkviolet: "#9400d3",
  deeppink: "#ff1493",
  deepskyblue: "#00bfff",
  dimgray: "#696969",
  dimgrey: "#696969",
  dodgerblue: "#1e90ff",
  firebrick: "#b22222",
  floralwhite: "#fffaf0",
  forestgreen: "#228b22",
  gainsboro: "#dcdcdc",
  ghostwhite: "#f8f8ff",
  gold: "#ffd700",
  goldenrod: "#daa520",
  greenyellow: "#adff2f",
  honeydew: "#f0fff0",
  hotpink: "#ff69b4",
  indianred: "#cd5c5c",
  indigo: "#4b0082",
  ivory: "#fffff0",
  khaki: "#f0e68c",
  lavender: "#e6e6fa",
  lavenderblush: "#fff0f5",
  lawngreen: "#7cfc00",
  lemonchiffon: "#fffacd",
  lightblue: "#add8e6",
  lightcoral: "#f08080",
  lightcyan: "#e0ffff",
  lightgoldenrodyellow: "#fafad2",
  lightgray: "#d3d3d3",
  lightgreen: "#90ee90",
  lightgrey: "#d3d3d3",
  lightpink: "#ffb6c1",
  lightsalmon: "#ffa07a",
  lightseagreen: "#20b2aa",
  lightskyblue: "#87cefa",
  lightslategray: "#778899",
  lightslategrey: "#778899",
  lightsteelblue: "#b0c4de",
  lightyellow: "#ffffe0",
  limegreen: "#32cd32",
  linen: "#faf0e6",
  magenta: "#ff00ff",
  mediumaquamarine: "#66cdaa",
  mediumblue: "#0000cd",
  mediumorchid: "#ba55d3",
  mediumpurple: "#9370db",
  mediumseagreen: "#3cb371",
  mediumslateblue: "#7b68ee",
  mediumspringgreen: "#00fa9a",
  mediumturquoise: "#48d1cc",
  mediumvioletred: "#c71585",
  midnightblue: "#191970",
  mintcream: "#f5fffa",
  mistyrose: "#ffe4e1",
  moccasin: "#ffe4b5",
  navajowhite: "#ffdead",
  oldlace: "#fdf5e6",
  olivedrab: "#6b8e23",
  orangered: "#ff4500",
  orchid: "#da70d6",
  palegoldenrod: "#eee8aa",
  palegreen: "#98fb98",
  paleturquoise: "#afeeee",
  palevioletred: "#db7093",
  papayawhip: "#ffefd5",
  peachpuff: "#ffdab9",
  peru: "#cd853f",
  pink: "#ffc0cb",
  plum: "#dda0dd",
  powderblue: "#b0e0e6",
  rebeccapurple: "#663399",
  rosybrown: "#bc8f8f",
  royalblue: "#4169e1",
  saddlebrown: "#8b4513",
  salmon: "#fa8072",
  sandybrown: "#f4a460",
  seagreen: "#2e8b57",
  seashell: "#fff5ee",
  sienna: "#a0522d",
  skyblue: "#87ceeb",
  slateblue: "#6a5acd",
  slategray: "#708090",
  slategrey: "#708090",
  snow: "#fffafa",
  springgreen: "#00ff7f",
  steelblue: "#4682b4",
  tan: "#d2b48c",
  thistle: "#d8bfd8",
  tomato: "#ff6347",
  turquoise: "#40e0d0",
  violet: "#ee82ee",
  wheat: "#f5deb3",
  whitesmoke: "#f5f5f5",
  yellowgreen: "#9acd32",
};

// Preset Popular Palettes
export const PRESET_PALETTES: Record<string, { name: string; colors: { hex: string; label: string }[] }> = {
  nord: {
    name: "Nord Theme",
    colors: [
      { hex: "#2E3440", label: "Polar Night 0" },
      { hex: "#3B4252", label: "Polar Night 1" },
      { hex: "#434C5E", label: "Polar Night 2" },
      { hex: "#4C566A", label: "Polar Night 3" },
      { hex: "#D8DEE9", label: "Snow Storm 4" },
      { hex: "#E5E9F0", label: "Snow Storm 5" },
      { hex: "#ECEFF4", label: "Snow Storm 6" },
      { hex: "#8FBCBB", label: "Frost (Teal)" },
      { hex: "#88C0D0", label: "Frost (Cyan)" },
      { hex: "#81A1C1", label: "Frost (Blue)" },
      { hex: "#5E81AC", label: "Frost (Deep Blue)" },
      { hex: "#BF616A", label: "Aurora Red" },
      { hex: "#D08770", label: "Aurora Orange" },
      { hex: "#EBCB8B", label: "Aurora Yellow" },
      { hex: "#A3BE8C", label: "Aurora Green" },
      { hex: "#B48EAD", label: "Aurora Purple" },
    ],
  },
  dracula: {
    name: "Dracula Theme",
    colors: [
      { hex: "#282A36", label: "Background" },
      { hex: "#44475A", label: "Current Line / Selection" },
      { hex: "#F8F8F2", label: "Foreground" },
      { hex: "#6272A4", label: "Comment" },
      { hex: "#8BE9FD", label: "Cyan" },
      { hex: "#50FA7B", label: "Green" },
      { hex: "#FFB86C", label: "Orange" },
      { hex: "#FF79C6", label: "Pink" },
      { hex: "#BD93F9", label: "Purple" },
      { hex: "#FF5555", label: "Red" },
      { hex: "#F1FA8C", label: "Yellow" },
    ],
  },
  catppuccin: {
    name: "Catppuccin Mocha",
    colors: [
      { hex: "#1E1E2E", label: "Base" },
      { hex: "#181825", label: "Mantle" },
      { hex: "#CDD6F4", label: "Text" },
      { hex: "#F38BA8", label: "Red" },
      { hex: "#FAB387", label: "Peach" },
      { hex: "#F9E2AF", label: "Yellow" },
      { hex: "#A6E3A1", label: "Green" },
      { hex: "#94E2D5", label: "Teal" },
      { hex: "#89DCEB", label: "Sky" },
      { hex: "#89B4FA", label: "Blue" },
      { hex: "#CBA6F7", label: "Mauve" },
      { hex: "#F5C2E7", label: "Pink" },
    ],
  },
  tailwind: {
    name: "Tailwind Accent Palette",
    colors: [
      { hex: "#EF4444", label: "Red 500" },
      { hex: "#F97316", label: "Orange 500" },
      { hex: "#F59E0B", label: "Amber 500" },
      { hex: "#10B981", label: "Emerald 500" },
      { hex: "#06B6D4", label: "Cyan 500" },
      { hex: "#3B82F6", label: "Blue 500" },
      { hex: "#6366F1", label: "Indigo 500" },
      { hex: "#8B5CF6", label: "Violet 500" },
      { hex: "#EC4899", label: "Pink 500" },
    ],
  },
  solarized: {
    name: "Solarized",
    colors: [
      { hex: "#002B36", label: "Base03 (Dark BG)" },
      { hex: "#073642", label: "Base02" },
      { hex: "#839496", label: "Base0 (Text)" },
      { hex: "#FDF6E3", label: "Base3 (Light BG)" },
      { hex: "#B58900", label: "Yellow" },
      { hex: "#CB4B16", label: "Orange" },
      { hex: "#DC322F", label: "Red" },
      { hex: "#D33682", label: "Magenta" },
      { hex: "#6C71C4", label: "Violet" },
      { hex: "#268BD2", label: "Blue" },
      { hex: "#2AA198", label: "Cyan" },
      { hex: "#859900", label: "Green" },
    ],
  },
};

/**
 * Converts RGB components to HSL.
 */
export function rgbToHsl(r: number, g: number, b: number): HSL {
  r /= 255;
  g /= 255;
  b /= 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);

    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }

  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

/**
 * Converts HSL components to RGB.
 */
export function hslToRgb(h: number, s: number, l: number): RGB {
  h = ((h % 360) + 360) % 360 / 360;
  s = Math.min(100, Math.max(0, s)) / 100;
  l = Math.min(100, Math.max(0, l)) / 100;

  if (s === 0) {
    const val = Math.round(l * 255);
    return { r: val, g: val, b: val };
  }

  const hue2rgb = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;

  return {
    r: Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, h) * 255),
    b: Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  };
}

/**
 * Calculates WCAG 2 relative luminance.
 */
export function getRelativeLuminance(r: number, g: number, b: number): number {
  const [sR, sG, sB] = [r, g, b].map((val) => {
    const channel = val / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : Math.pow((channel + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * sR + 0.7152 * sG + 0.0722 * sB;
}

/**
 * Calculates contrast ratio between two luminance values.
 */
export function getContrastRatio(lum1: number, lum2: number): number {
  const lighter = Math.max(lum1, lum2);
  const darker = Math.min(lum1, lum2);
  return (lighter + 0.05) / (darker + 0.05);
}

const WHITE: RGB = { r: 255, g: 255, b: 255 };

/**
 * Composites `foreground` over an opaque `background`.
 * A missing alpha is treated as fully opaque.
 */
export function compositeOver(foreground: RGB, background: RGB): RGB {
  const alpha = foreground.a ?? 1;
  if (alpha >= 1) return { r: foreground.r, g: foreground.g, b: foreground.b };
  const mix = (fg: number, bg: number) => Math.round(fg * alpha + bg * (1 - alpha));
  return {
    r: mix(foreground.r, background.r),
    g: mix(foreground.g, background.g),
    b: mix(foreground.b, background.b),
  };
}

/** The opaque color a translucent literal shows against white. */
export function visibleRgb(color: RGB, over: RGB = WHITE): RGB {
  return compositeOver(color, over);
}

/**
 * Parses any color string (Hex, RGB, RGBA, HSL, HSLA, or CSS Name).
 * Translucent colors are rated after compositing over white.
 */
export function parseColor(rawInput: string, label?: string): ColorInfo | null {
  const str = rawInput.trim();
  if (!str) return null;

  let r = 0, g = 0, b = 0, a: number | undefined;

  // 1. Check CSS Named Colors
  const lower = str.toLowerCase();
  const namedHex = CSS_NAMED_COLORS[lower];
  if (namedHex) {
    return parseColor(namedHex, label ?? str);
  }

  // 2. Check Hex format (#RGB, #RGBA, #RRGGBB, #RRGGBBAA, RGB, RRGGBB)
  const hexMatch = str.match(/^#?([0-9a-fA-F]{3,8})$/);
  if (hexMatch?.[1]) {
    const hex = hexMatch[1];
    if (hex.length === 3) {
      r = parseInt(hex[0]! + hex[0]!, 16);
      g = parseInt(hex[1]! + hex[1]!, 16);
      b = parseInt(hex[2]! + hex[2]!, 16);
    } else if (hex.length === 4) {
      r = parseInt(hex[0]! + hex[0]!, 16);
      g = parseInt(hex[1]! + hex[1]!, 16);
      b = parseInt(hex[2]! + hex[2]!, 16);
      a = parseInt(hex[3]! + hex[3]!, 16) / 255;
    } else if (hex.length === 6) {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
    } else if (hex.length === 8) {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
      a = parseInt(hex.slice(6, 8), 16) / 255;
    } else {
      return null;
    }
  }
  // 3. Check RGB / RGBA: rgb(255, 87, 51) / rgba(255, 87, 51, 0.8)
  else if (lower.startsWith("rgb")) {
    const parts = str.match(/rgba?\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\s*\)/i);
    if (!parts) return null;
    r = Math.min(255, Math.max(0, parseInt(parts[1]!, 10)));
    g = Math.min(255, Math.max(0, parseInt(parts[2]!, 10)));
    b = Math.min(255, Math.max(0, parseInt(parts[3]!, 10)));
    if (parts[4] !== undefined) {
      const alpha = parseFloat(parts[4]);
      if (!Number.isFinite(alpha)) return null;
      a = Math.min(1, Math.max(0, alpha));
    }
  }
  // 4. Check HSL / HSLA: hsl(14, 100%, 60%)
  else if (lower.startsWith("hsl")) {
    const parts = str.match(/hsla?\s*\(\s*(\d+)\s*,\s*(\d+)%?\s*,\s*(\d+)%?\s*(?:,\s*([\d.]+))?\s*\)/i);
    if (!parts) return null;
    const h = parseInt(parts[1]!, 10);
    const s = parseInt(parts[2]!, 10);
    const l = parseInt(parts[3]!, 10);
    const rgb = hslToRgb(h, s, l);
    r = rgb.r;
    g = rgb.g;
    b = rgb.b;
    if (parts[4] !== undefined) {
      const alpha = parseFloat(parts[4]);
      if (!Number.isFinite(alpha)) return null;
      a = Math.min(1, Math.max(0, alpha));
    }
  } else {
    return null;
  }

  const toHex = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
  const hexFormatted = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  const hsl = rgbToHsl(r, g, b);

  const visible = visibleRgb(a === undefined ? { r, g, b } : { r, g, b, a });
  const lum = getRelativeLuminance(visible.r, visible.g, visible.b);
  const whiteRatio = getContrastRatio(lum, 1.0);
  const blackRatio = getContrastRatio(lum, 0.0);
  const contrastWithWhite = Math.round(whiteRatio * 10) / 10;
  const contrastWithBlack = Math.round(blackRatio * 10) / 10;

  const bestTextColor = whiteRatio >= blackRatio ? "#FFFFFF" : "#000000";
  const bestRatio = Math.max(whiteRatio, blackRatio);

  let wcagLevel: "AAA" | "AA" | "Fail" = "Fail";
  if (bestRatio >= 7.0) {
    wcagLevel = "AAA";
  } else if (bestRatio >= 4.5) {
    wcagLevel = "AA";
  }

  return {
    hex: hexFormatted,
    rgb: a === undefined ? { r, g, b } : { r, g, b, a },
    hsl,
    luminance: lum,
    bestTextColor,
    contrastWithWhite,
    contrastWithBlack,
    wcagLevel,
    ...(label === undefined ? {} : { label }),
  };
}

/** Strips control characters so text from tool arguments cannot inject terminal escape sequences. */
export function sanitizeLabel(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]/g, "");
}

/**
 * Renders a literal itself as a color chip: background in the color, text in black or white,
 * whichever contrasts more, so the literal stays readable while previewing its color.
 * `restore` is the enclosing SGR state, re-emitted after the chip's reset because a bare reset
 * would drop styles the caller applied, such as the user message background.
 */
export function highlightAnsi(text: string, bg: RGB, restore = ""): string {
  const visible = visibleRgb(bg);
  const lum = getRelativeLuminance(visible.r, visible.g, visible.b);
  const fg = getContrastRatio(lum, 1.0) >= getContrastRatio(lum, 0.0) ? "255;255;255" : "0;0;0";
  return `\x1b[38;2;${fg}m\x1b[48;2;${visible.r};${visible.g};${visible.b}m${text}\x1b[0m${restore}`;
}

/** Active terminal attributes to restore after drawing a chip. */
export interface SgrScan {
  sequences: Map<number, string>;
}

export function createSgrScan(): SgrScan {
  return { sequences: new Map() };
}

const SGR_RESET_GROUPS = new Map<number, readonly number[]>([
  [22, [1, 2]], [23, [3, 20]], [24, [4, 21]], [25, [5, 6]], [27, [7]],
  [28, [8]], [29, [9]], [39, [38]], [49, [48]], [54, [51, 52]], [55, [53]],
  [59, [58]], [65, [60, 61, 62, 63, 64]], [75, [73, 74]],
]);

function applySgr(params: string, active: Map<number, string>): void {
  const values = params.split(";");
  for (let index = 0; index < values.length; index++) {
    const code = Number(values[index]);
    if (code === 0) {
      active.clear();
      continue;
    }
    const reset = SGR_RESET_GROUPS.get(code);
    if (reset) {
      for (const property of reset) active.delete(property);
      continue;
    }
    if (code === 38 || code === 48 || code === 58) {
      const mode = values[index + 1];
      const end = index + (mode === "2" ? 5 : mode === "5" ? 3 : 1);
      if (end > index + 1 && end <= values.length) {
        active.set(code, `\x1b[${values.slice(index, end).join(";")}m`);
        index = end - 1;
      }
      continue;
    }
    if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) {
      active.set(38, `\x1b[${code}m`);
    } else if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) {
      active.set(48, `\x1b[${code}m`);
    } else if (code > 0 && code <= 107) {
      active.set(code, `\x1b[${code}m`);
    }
  }
}

/** Advance through the input once while keeping only the effective SGR attributes. */
export function consumeSgr(text: string, from: number, to: number, scan: SgrScan): void {
  for (const match of text.slice(from, to).matchAll(/\x1b\[([0-9;]*)m/g)) {
    applySgr(match[1] ?? "", scan.sequences);
  }
}

export function restoreSgr(scan: SgrScan): string {
  return [...scan.sequences.values()].join("");
}

export function activeSgrBefore(text: string, end: number): string {
  const scan = createSgrScan();
  consumeSgr(text, 0, end, scan);
  return restoreSgr(scan);
}

/**
 * Formats a single ColorInfo into a TrueColor ANSI visual line.
 */
export function formatColorLine(color: ColorInfo): string {
  const { r, g, b } = color.rgb;
  const { h, s, l } = color.hsl;

  const hexChip = highlightAnsi(color.hex, color.rgb);
  const alphaPart = color.rgb.a === undefined ? "" : `  \x1b[90ma ${color.rgb.a}\x1b[0m`;

  // WCAG Badge
  const textIcon = color.bestTextColor === "#FFFFFF" ? "\x1b[97m[White\x1b[0m" : "\x1b[30;1m[Black\x1b[0m";
  const wcagColor = color.wcagLevel === "AAA" ? "\x1b[32m" : color.wcagLevel === "AA" ? "\x1b[33m" : "\x1b[31m";
  const wcagBadge = `${textIcon} ${wcagColor}${color.wcagLevel}\x1b[0m]`;

  const labelPart = color.label ? ` \x1b[36m• ${sanitizeLabel(color.label)}\x1b[0m` : "";

  return `  ${hexChip}  \x1b[90mrgb(${r}, ${g}, ${b})\x1b[0m  \x1b[90mhsl(${h}°, ${s}%, ${l}%)\x1b[0m${alphaPart}  ${wcagBadge}${labelPart}`;
}

/**
 * Formats an array of ColorInfo into a beautiful ANSI terminal block.
 */
export function formatPaletteBlock(title: string, colors: ColorInfo[]): string {
  const lines: string[] = [];
  lines.push("");
  lines.push(`  \x1b[1;37m── ${sanitizeLabel(title)} ──\x1b[0m`);
  lines.push("");

  for (const c of colors) {
    lines.push(formatColorLine(c));
  }

  lines.push("");
  return lines.join("\n");
}
