import { basename } from "node:path";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { parseKey, type TUI, type TuiMouseEvent, type TuiMouseEventResult } from "@earendil-works/pi-tui";
import { getFocusedEditorSubmit, openResumeList, RESUME_COMMAND, resumeRecentSession } from "./navigation.ts";
import { hideDisconnectNotice } from "./notice.ts";
import { renderBanner, type BannerAction } from "./render.ts";
import { listRecentSessions, type RecentSession } from "./sessions.ts";
import { displayText } from "./text.ts";
import { useCompactBanner } from "./wordmark.ts";

const INTRO_MS = 350;
const DOT_HOP = [
  { until: 65, lift: 1 },
  { until: 155, lift: 2 },
  { until: 240, lift: 1 },
];
const FRAME_MS = 28;

function createBanner(
  ctx: ExtensionContext,
  tui: TUI,
  theme: Theme,
  startup: boolean,
  activateSession: (number: number) => void,
) {
  const project = displayText(basename(ctx.cwd)) || "workspace";
  const history = new AbortController();
  const showMore = Boolean(ctx.sessionManager.getSessionDir());
  let sessions: RecentSession[] = [];
  let hovered: BannerAction | undefined;
  let lastFrame: { width: number; rows: number; layout: ReturnType<typeof renderBanner> } | undefined;
  let disconnectHidden = !startup;
  let startedAt: number | undefined;
  let hopStartedAt: number | undefined;
  let frame: ReturnType<typeof setTimeout> | undefined;
  let finished = !startup;

  function cancelFrame(): void {
    clearTimeout(frame);
    frame = undefined;
  }

  function scheduleFrame(delay: number): void {
    frame ??= setTimeout(() => {
      frame = undefined;
      tui.requestRender();
    }, delay);
  }

  function finishIntro(): void {
    if (finished) return;
    finished = true;
    cancelFrame();
    unsubscribe?.();
  }

  const unsubscribe = startup ? ctx.ui.onTerminalInput((data) => {
    // Observe editor input without swallowing it or treating terminal reports as keystrokes.
    if (!data || (data.startsWith("\x1b") && !parseKey(data) && !data.startsWith("\x1b[200~"))) return;
    finishIntro();
    tui.requestRender();
  }) : undefined;

  if (showMore) {
    void listRecentSessions(ctx.cwd, ctx.sessionManager.getSessionId(), history.signal, (result) => {
      if (history.signal.aborted) return;
      sessions = result;
      hovered = undefined;
      tui.requestRender();
    })
      .then((result) => {
        if (history.signal.aborted) return;
        sessions = result;
        hovered = undefined;
        tui.requestRender();
      })
      .catch(() => {
        if (!history.signal.aborted) ctx.ui.notify("But.Cool could not read recent sessions.", "warning");
      });
  }

  function introProgress(now: number): number {
    if (finished) return 1;
    startedAt ??= now;
    const elapsed = now - startedAt;
    if (elapsed >= INTRO_MS) {
      finishIntro();
      return 1;
    }
    scheduleFrame(Math.min(FRAME_MS, INTRO_MS - elapsed));
    return elapsed / INTRO_MS;
  }

  function dotLiftAt(now: number): number {
    if (hopStartedAt === undefined) return 0;
    const elapsed = now - hopStartedAt;
    const step = DOT_HOP.find(({ until }) => elapsed < until);
    if (!step) {
      hopStartedAt = undefined;
      return 0;
    }
    scheduleFrame(step.until - elapsed);
    return step.lift;
  }

  const banner = {
    render(width: number): string[] {
      const rows = tui.terminal.rows;
      if (history.signal.aborted || width <= 0 || rows <= 0) return [];
      disconnectHidden ||= hideDisconnectNotice(tui, banner);
      if (useCompactBanner(width, rows)) finishIntro();
      if (lastFrame?.width !== width || lastFrame.rows !== rows) {
        hovered = undefined;
        if (hopStartedAt !== undefined) cancelFrame();
        hopStartedAt = undefined;
      }
      const now = performance.now();
      const layout = renderBanner(theme, width, rows, project, sessions, introProgress(now), {
        showMore,
        mouse: tui.mode === "fullscreen",
        hovered,
        dotLift: dotLiftAt(now),
      });
      lastFrame = { width, rows, layout };
      return layout.lines;
    },
    handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
      if (tui.mode !== "fullscreen" || history.signal.aborted ||
          lastFrame?.width !== event.width || lastFrame.rows !== tui.terminal.rows) return;
      const target = lastFrame.layout.targets.find(({ row, start, end }) => row === event.y && event.x >= start && event.x < end);
      const submit = target ? getFocusedEditorSubmit(tui) : undefined;
      if (event.type === "move" || event.type === "drag") {
        const action = event.type === "move" && submit ? target?.action : undefined;
        const wordmark = lastFrame.layout.wordmark;
        const overWordmark = event.type === "move" && wordmark && event.x >= wordmark.start &&
          event.x < wordmark.end && event.y >= wordmark.top && event.y < wordmark.bottom;
        if (overWordmark && hopStartedAt === undefined) {
          finishIntro();
          hopStartedAt = performance.now();
          hovered = undefined;
          return { handled: true, render: true };
        }
        if (hovered === action) return;
        hovered = action;
        return { handled: true, render: true };
      }
      if (event.button !== "left" || event.shift || event.alt || event.ctrl || !target || !submit) return;
      if (event.type === "press") return { handled: true, render: false };
      if (event.type !== "click") return;
      hovered = undefined;
      if (target.action === "more") openResumeList(submit, ctx.ui);
      else activateSession(target.action);
      return { handled: true };
    },
    getSession(number: number): RecentSession | undefined {
      if (!history.signal.aborted && lastFrame?.layout.targets.some(({ action }) => action === number)) {
        return sessions[number - 1];
      }
    },
    signal: history.signal,
    invalidate(): void {},
    dispose(): void {
      if (history.signal.aborted) return;
      disconnectHidden ||= hideDisconnectNotice(tui, banner);
      finishIntro();
      cancelFrame();
      history.abort();
      tui.requestRender();
    },
  };
  return banner;
}

export default function butCoolBanner(pi: ExtensionAPI): void {
  let banner: ReturnType<typeof createBanner> | undefined;
  let resuming = false;
  pi.registerCommand(RESUME_COMMAND, {
    description: "Resume a numbered session from the startup banner",
    handler: async (args, ctx) => {
      if (resuming) return;
      const currentBanner = banner;
      const number = args.trim();
      const session = /^\d{1,2}$/u.test(number) ? currentBanner?.getSession(Number(number)) : undefined;
      if (!currentBanner || !session) {
        ctx.ui.notify("Choose a number shown on the startup banner, or use /resume.", "warning");
        return;
      }
      resuming = true;
      try {
        await resumeRecentSession(ctx, session, currentBanner.signal);
      } finally {
        resuming = false;
      }
    },
  });
  pi.on("session_start", (event, ctx) => {
    const { reason } = event;
    if (ctx.mode !== "tui" || (reason !== "startup" && reason !== "new" && reason !== "reload")) return;
    if (reason === "reload" && ctx.sessionManager.getEntries().some((entry) => entry.type === "message")) {
      // An empty custom component keeps Pi from restoring the built-in header above the transcript.
      ctx.ui.setHeader(() => ({ render: () => [], invalidate() {} }));
      return;
    }
    ctx.ui.setHeader((tui, theme) => {
      banner = createBanner(ctx, tui, theme, reason === "startup", (number) => {
        // Never send a numbered slash command as a prompt if the command name is unavailable.
        if (pi.getCommands().some(({ name, source }) => name === RESUME_COMMAND && source === "extension")) {
          pi.sendUserMessage(`/${RESUME_COMMAND} ${number}`, { expandPromptTemplates: true });
        } else {
          ctx.ui.notify("Could not run the banner command. Use /resume instead.", "warning");
        }
      });
      return banner;
    });
  });
  pi.on("agent_start", () => banner?.dispose());
  pi.on("session_shutdown", () => banner?.dispose());
}
