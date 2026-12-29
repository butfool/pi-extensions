import type { ExtensionUIContext, Theme } from "@earendil-works/pi-coding-agent";
import {
  matchesKey, truncateToWidth, visibleWidth,
  type KeybindingsManager, type TUI, type TuiMouseEvent, type TuiMouseEventResult,
} from "@earendil-works/pi-tui";

type Choice = "cancel" | "resume";
interface Button {
  choice: Choice;
  row: number;
  start: number;
  end: number;
}

function createConfirmation(
  tui: TUI,
  theme: Theme,
  keybindings: KeybindingsManager,
  title: string,
  hasDraft: boolean,
  signal: AbortSignal,
  done: (confirmed: boolean) => void,
) {
  let selected: Choice = "cancel";
  let hovered: Choice | undefined;
  let buttons: Button[] = [];
  let frame = { width: 0, rows: 0 };
  let closed = false;

  function close(confirmed: boolean): void {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", cancel);
    done(confirmed);
  }
  const cancel = () => close(false);
  if (signal.aborted) cancel();
  else signal.addEventListener("abort", cancel, { once: true });

  function select(choice: Choice): void {
    selected = choice;
    hovered = undefined;
    tui.requestRender();
  }

  function render(width: number): string[] {
    const rows = tui.terminal.rows;
    if (width !== frame.width || rows !== frame.rows) hovered = undefined;
    frame = { width, rows };
    buttons = [];
    if (width < 1 || rows < 1) return [];

    const framed = width >= 28 && rows >= (hasDraft ? 8 : 7);
    const inset = framed ? 2 : 0;
    const columns = width - 2 * inset;
    const fill = (text: string) => theme.style(text, { bg: "toolPendingBg" });
    const border = (text: string) => theme.style(text, { fg: "border", bg: "toolPendingBg" });
    const lines: string[] = [];
    const row = (content = "") => {
      const padded = content + fill(" ".repeat(Math.max(0, columns - visibleWidth(content))));
      lines.push(framed ? border("│") + fill(" ") + padded + fill(" ") + border("│") : padded);
    };
    const text = (value: string, fg: "accent" | "text" | "dim", bold = false) =>
      theme.style(truncateToWidth(value, columns, "…"), { fg, bg: "toolPendingBg", bold });

    if (framed) {
      lines.push(border("╭" + "─".repeat(width - 2) + "╮"));
      row();
    }
    const horizontal = columns >= 13;
    const buttonRows = horizontal ? 1 : Math.min(rows, 2);
    const space = rows - buttonRows;
    if (framed || space >= 2) row(text("Resume session?", "accent", true));
    if (framed || space >= 1) row(text(title, "text"));
    if (hasDraft && (framed || space >= 3)) row(text("Your unsent draft will be cleared.", "dim"));
    if (framed) row();

    const choices = columns >= 23
      ? [["cancel", "[ Cancel ]"], ["resume", "[ Resume ]"]] as const
      : [["cancel", "Cancel"], ["resume", "Resume"]] as const;
    const buttonRow = (items: ReadonlyArray<(typeof choices)[number]>) => {
      const gap = columns >= 23 ? 2 : 1;
      const labels = items.map(([choice, label]) => ({ choice, label: truncateToWidth(label, columns, "…") }));
      const used = labels.reduce((sum, { label }) => sum + visibleWidth(label), gap * (items.length - 1));
      const padding = Math.max(0, columns - used);
      let x = inset + padding;
      const painted = labels.map(({ choice, label }) => {
        const end = x + visibleWidth(label);
        buttons.push({ choice, row: lines.length, start: x, end });
        x = end + gap;
        const isHovered = choice === hovered;
        const isSelected = choice === selected;
        return theme.style(label, {
          fg: isHovered || choice === "resume" ? "accent" : "text",
          bg: isHovered || isSelected ? "selectedBg" : "toolPendingBg",
          bold: isHovered || isSelected,
          underline: isHovered,
        });
      });
      row(fill(" ".repeat(padding)) + painted.join(fill(" ".repeat(gap))));
    };
    if (horizontal) buttonRow(choices);
    else for (const choice of choices.slice(0, buttonRows)) buttonRow([choice]);
    if (framed) lines.push(border("╰" + "─".repeat(width - 2) + "╯"));
    return lines;
  }

  function handleInput(data: string): void {
    if (keybindings.matches(data, "tui.select.cancel")) cancel();
    else if (keybindings.matches(data, "tui.select.confirm")) close(selected === "resume");
    else if (matchesKey(data, "left")) select("cancel");
    else if (matchesKey(data, "right")) select("resume");
    else if (keybindings.matches(data, "tui.input.tab") || matchesKey(data, "shift+tab") ||
             keybindings.matches(data, "tui.select.up") || keybindings.matches(data, "tui.select.down")) {
      select(selected === "cancel" ? "resume" : "cancel");
    }
  }

  function handleMouse(event: TuiMouseEvent): TuiMouseEventResult {
    const choice = buttons.find(({ row, start, end }) => event.y === row && event.x >= start && event.x < end)?.choice;
    if (event.type === "move" || event.type === "drag") {
      const next = event.type === "move" ? choice : undefined;
      const changed = next !== hovered;
      hovered = next;
      return { handled: true, render: changed };
    }
    if (event.type === "click" && event.button === "left" && !event.shift && !event.alt && !event.ctrl &&
        choice && event.width === frame.width && tui.terminal.rows === frame.rows) {
      close(choice === "resume");
    }
    return { handled: true, render: false };
  }

  // Pi can dispose an overlay independently of its completion callback.
  return { render, handleInput, handleMouse, invalidate() {}, dispose: cancel };
}

export function confirmResume(ui: ExtensionUIContext, title: string, signal: AbortSignal): Promise<boolean> {
  return ui.custom<boolean>((tui, theme, keybindings, done) =>
    createConfirmation(tui, theme, keybindings, title, Boolean(ui.getEditorText()), signal, done), {
    overlay: true,
    overlayOptions: { anchor: "center", width: 52, margin: { left: 1, right: 1 } },
    blocked: { kind: "question", message: "Resume session?" },
  });
}
