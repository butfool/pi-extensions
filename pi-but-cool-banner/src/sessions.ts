import { resolve } from "node:path";
import { SessionManager, type SessionInfo } from "@earendil-works/pi-coding-agent";
import { displayText } from "./text.ts";

export interface RecentSession {
  title: string;
  modified: Date;
  path: string;
}

type SessionMetadata = Pick<SessionInfo, "id" | "cwd" | "name" | "modified" | "path">;

export function selectRecentSessions(
  sessions: readonly SessionMetadata[],
  cwd: string,
  currentId: string,
): RecentSession[] {
  const project = resolve(cwd);
  return sessions
    .flatMap(({ id, cwd: sessionCwd, name, modified, path }) => {
      if (id === currentId || !sessionCwd || resolve(sessionCwd) !== project || !name) return [];
      const title = displayText(name);
      return title ? [{ title, modified, path }] : [];
    })
    .sort((a, b) => b.modified.getTime() - a.modified.getTime());
}

export async function listRecentSessions(
  cwd: string,
  currentId: string,
  signal: AbortSignal,
  onProgress?: (sessions: RecentSession[]) => void,
): Promise<RecentSession[]> {
  // Use only Pi's per-directory store, not listAll() or a custom shared store.
  // Partial lists are already newest-first, so named sessions can appear before the scan finishes.
  const sessions = await SessionManager.list(cwd, undefined, (_loaded, _total, partial) => {
    if (partial) onProgress?.(selectRecentSessions(partial, cwd, currentId));
  }, signal);
  return selectRecentSessions(sessions, cwd, currentId);
}
