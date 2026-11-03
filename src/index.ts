// Copy the resume command to the clipboard when Pi exits.
//
// Pi prints `To resume this session: pi --session <id>` after it restores the
// terminal. This extension copies that same command during `session_shutdown`
// (reason "quit") in interactive mode only, and only for a persisted session
// whose file already exists. Ephemeral runs and non-interactive modes
// (print, JSON, RPC) leave the clipboard untouched.
import { existsSync } from "node:fs";
import {
	copyToClipboard,
	type ExtensionAPI,
	type SessionManager,
} from "@earendil-works/pi-coding-agent";

// Same set of characters Pi's own resume command leaves unquoted.
const PLAIN_SHELL_ARGUMENT = /^[A-Za-z0-9_\-./~:@]+$/;

export function quoteIfNeeded(value: string): string {
	return PLAIN_SHELL_ARGUMENT.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}

/** The session queries needed to rebuild Pi's resume command. */
export type ResumeSessionManager = {
	getSessionId(): string;
	getSessionDir(): string;
	getSessionFile(): string | undefined;
	isPersisted(): boolean;
	usesDefaultSessionDir(): boolean;
};

/**
 * Build the command Pi prints as `To resume this session: ...`, or undefined
 * when the session was never written to disk.
 */
export function formatResumeCommand(
	sessionManager: ResumeSessionManager,
): string | undefined {
	const sessionFile = sessionManager.getSessionFile();
	if (!sessionManager.isPersisted() || !sessionFile || !existsSync(sessionFile)) {
		return undefined;
	}
	const args = ["pi"];
	if (!sessionManager.usesDefaultSessionDir()) {
		args.push("--session-dir", quoteIfNeeded(sessionManager.getSessionDir()));
	}
	args.push("--session", sessionManager.getSessionId());
	return args.join(" ");
}

export default function copyResumeCommand(pi: ExtensionAPI) {
	pi.on("session_shutdown", async (event, ctx) => {
		if (event.reason !== "quit" || ctx.mode !== "tui") {
			return;
		}
		// ReadonlySessionManager is a Pick that omits isPersisted, usesDefaultSessionDir,
		// and the mode check above already established an interactive run.
		const command = formatResumeCommand(ctx.sessionManager as SessionManager);
		if (!command) {
			return;
		}
		await copyToClipboard(command);
		process.stdout.write("\x1b[2mResume command copied to clipboard\x1b[0m\n");
	});
}
