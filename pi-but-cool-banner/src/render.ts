import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { RecentSession } from "./sessions.ts";
import { renderWordmark, useCompactBanner, type WordmarkTheme } from "./wordmark.ts";

export type BannerTheme = Pick<Theme, "fg"> & WordmarkTheme;
export type BannerAction = number | "more";
interface Target {
  action: BannerAction;
  row: number;
  start: number;
  end: number;
}

interface BannerLayout {
  lines: string[];
  targets: Target[];
  wordmark?: { start: number; end: number; top: number; bottom: number };
}

const RULE = "━";
// Leave room for Pi’s header spacers, editor, status and footer.
const RESERVED_ROWS = 7;
const MAX_RECENT_SESSIONS = 10;
const RELATIVE_TIME = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "short" });

function centeredInset(width: number, innerWidth: number): string {
  return " ".repeat(Math.max(0, Math.floor((width - innerWidth) / 2)));
}

function renderRule(theme: BannerTheme, columns: number, progress: number): string {
  const dim = (text: string) => theme.fg("borderMuted", text);
  const cells = Math.floor(columns / visibleWidth(RULE));
  if (cells <= 0) return "";
  const sweep = (progress - 0.62) / 0.38;
  if (sweep < 0 || progress >= 1) return dim(RULE.repeat(cells));
  const offset = Math.floor((cells + 4) * sweep);
  const head = Math.min(cells, offset);
  const tail = Math.max(0, offset - 4);
  return dim(RULE.repeat(tail)) + theme.fg("text", RULE.repeat(head - tail)) + dim(RULE.repeat(cells - head));
}

function shortAge(modified: Date, now: number): string {
  const minutes = Math.max(0, Math.floor((now - modified.getTime()) / 60_000));
  if (minutes < 60) return RELATIVE_TIME.format(-minutes, "minute");
  if (minutes < 1440) return RELATIVE_TIME.format(-Math.floor(minutes / 60), "hour");
  return RELATIVE_TIME.format(-Math.floor(minutes / 1440), "day");
}

export function renderBanner(
  theme: BannerTheme,
  width: number,
  rows: number,
  project: string,
  sessions: readonly RecentSession[],
  progress: number,
  { now = Date.now(), showMore = true, mouse = false, hovered, dotLift = 0 }:
    { now?: number; showMore?: boolean; mouse?: boolean; hovered?: BannerAction | undefined; dotLift?: number } = {},
): BannerLayout {
  if (width <= 0 || rows <= 0) return { lines: [], targets: [] };
  const compact = useCompactBanner(width, rows);
  const { lines, start, end } = renderWordmark(theme, width, compact, progress, dotLift);
  const wordmarkRows = lines.length;
  const targets: Target[] = [];
  const columns = Math.min(Math.max(1, width - 4), 60);
  const blockInset = centeredInset(width, columns);
  const blockEnd = blockInset.length + columns;
  const remaining = rows - RESERVED_ROWS - lines.length;
  const fullLink = mouse ? "All sessions ›" : "All sessions · /resume";
  const shortLink = mouse ? "More" : "/resume";
  const link = visibleWidth(fullLink) <= columns ? fullLink : shortLink;
  const linkWidth = visibleWidth(link);
  const showLink = showMore && remaining > 0 && linkWidth <= columns;
  // The wide layout adds a spacer and an animated rule above the table header.
  const headerRows = compact ? 1 : 3;
  const sessionRows = columns >= 28 ? Math.max(0, remaining - headerRows - Number(showLink)) : 0;
  const recent = sessions.slice(0, Math.min(MAX_RECENT_SESSIONS, sessionRows));
  if (recent.length > 0) {
    if (!compact) lines.push("", blockInset + renderRule(theme, columns, progress));
    const caption = "Recent sessions";
    const projectName = truncateToWidth(project, columns - visibleWidth(caption) - 2, "…");
    const gap = " ".repeat(columns - visibleWidth(projectName) - visibleWidth(caption));
    lines.push(blockInset + theme.style(projectName, { fg: "text", bold: true }) + gap + theme.fg("dim", caption));
  }
  const highlightAction = (text: string) => theme.style(text, {
    fg: "accent", bg: "selectedBg", bold: true, underline: true,
  });
  const resumeHint = "Resume ›";
  for (const [index, session] of recent.entries()) {
    const action = index + 1;
    const isHovered = mouse && hovered === action;
    const number = String(action).padStart(2, "0") + "  ";
    const age = truncateToWidth(shortAge(session.modified, now), Math.floor(columns / 2), "…");
    const suffix = isHovered ? resumeHint : age;
    // Reserve room for either suffix so hovering never changes the title truncation.
    const suffixWidth = mouse ? Math.max(visibleWidth(age), visibleWidth(resumeHint)) : visibleWidth(age);
    const title = truncateToWidth(session.title, columns - visibleWidth(number) - suffixWidth - 2, "…");
    const gap = " ".repeat(columns - visibleWidth(number) - visibleWidth(title) - visibleWidth(suffix));
    targets.push({ action, row: lines.length, start: blockInset.length, end: blockEnd });
    const row = isHovered
      ? theme.style(number + title + gap, { fg: "text", bg: "selectedBg", bold: true }) + highlightAction(suffix)
      : theme.fg("dim", number) + theme.fg("text", title) + gap + theme.fg("dim", suffix);
    lines.push(blockInset + row);
  }
  if (showLink) {
    const start = blockEnd - linkWidth;
    targets.push({ action: "more", row: lines.length, start, end: blockEnd });
    const styledLink = mouse && hovered === "more"
      ? highlightAction(link)
      : theme.fg("muted", link);
    lines.push(" ".repeat(start) + styledLink);
  }
  const spare = Math.max(0, rows - RESERVED_ROWS - lines.length);
  const top = Math.floor(spare / 2);
  const content = lines.map((line) => truncateToWidth(line.trimEnd(), width, ""));
  return {
    lines: [...Array<string>(top).fill(""), ...content, ...Array<string>(spare - top).fill("")],
    targets: targets.map((target) => ({ ...target, row: target.row + top })),
    wordmark: { start, end, top, bottom: top + wordmarkRows },
  };
}
