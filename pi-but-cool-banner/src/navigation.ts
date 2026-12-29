import { constants } from "node:fs";
import { access } from "node:fs/promises";
import type { ExtensionCommandContext, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import type { EditorComponent, TUI } from "@earendil-works/pi-tui";
import { confirmResume } from "./confirmation.ts";
import type { RecentSession } from "./sessions.ts";

export const RESUME_COMMAND = "banner-resume";

export function getFocusedEditorSubmit(tui: TUI): EditorComponent["onSubmit"] {
  // Avoid submitting to a selector, overlay, or dialog that currently owns focus.
  if (!("getFocusedComponent" in tui) || typeof tui.getFocusedComponent !== "function") return;
  const editor = tui.getFocusedComponent() as Partial<EditorComponent> | null;
  if (typeof editor?.getText !== "function" || typeof editor.setText !== "function" ||
      typeof editor.onSubmit !== "function") return;
  return editor.onSubmit.bind(editor);
}

export function openResumeList(submit: (text: string) => void, ui: ExtensionUIContext): void {
  // Pi handles built-ins in the editor submit callback, not in sendUserMessage().
  const draft = ui.getEditorText();
  submit("/resume");
  if (draft) ui.setEditorText(draft);
}

export async function resumeRecentSession(
  ctx: ExtensionCommandContext,
  session: RecentSession,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted || !ctx.isIdle() || ctx.hasPendingMessages()) return;
  const confirmed = await confirmResume(ctx.ui, session.title, signal);
  if (!confirmed || signal.aborted || !ctx.isIdle() || ctx.hasPendingMessages()) return;
  try {
    await access(session.path, constants.R_OK);
  } catch {
    if (!signal.aborted) ctx.ui.notify("The saved session is no longer readable. Use /resume to choose another.", "warning");
    return;
  }
  if (!signal.aborted && ctx.isIdle() && !ctx.hasPendingMessages()) await ctx.switchSession(session.path);
}
