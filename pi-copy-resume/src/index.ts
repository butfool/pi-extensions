// Copy the resume command to the clipboard when Pi exits.
//
// Pi prints `To resume this session: pi --session <id>` after it restores the
// terminal, including `--agent-dir` and `--session-dir` when they differ from
// the defaults and the session file path when it lies outside the session
// directory. This extension copies that same command during `session_shutdown`
// (reason "quit") in interactive mode only, and only for a persisted session
// whose file already exists. Ephemeral runs and non-interactive modes
// (print, JSON, RPC) leave the clipboard untouched.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
	CONFIG_DIR_NAME,
	copyToClipboard,
	getAgentDir,
	type ExtensionAPI,
	type SessionManager,
} from "@earendil-works/pi-coding-agent";

// Same set of characters Pi's own resume command leaves unquoted.
const PLAIN_SHELL_ARGUMENT = /^[A-Za-z0-9_\-./~:@]+$/;

export function quoteIfNeeded(value: string): string {
	return PLAIN_SHELL_ARGUMENT.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}

/** Pi's path comparison: resolve against the cwd and fold case on Windows. */
function pathsEqual(left: string, right: string): boolean {
	const key = (value: string): string => {
		const resolved = resolve(value);
		return process.platform === "win32" ? resolved.toLowerCase() : resolved;
	};
	return key(left) === key(right);
}

/** The session queries needed to rebuild Pi's resume command. */
export type ResumeSessionManager = {
	getSessionId(): string;
	getSessionDir(): string;
	getSessionFile(): string | undefined;
	isPersisted(): boolean;
	getCustomSessionDir?(): string | undefined;
	usesDefaultSessionDir?(): boolean;
};

function customSessionDir(sessionManager: ResumeSessionManager): string | undefined {
	if (typeof sessionManager.getCustomSessionDir === "function") {
		return sessionManager.getCustomSessionDir();
	}
	return sessionManager.usesDefaultSessionDir?.() === false ? sessionManager.getSessionDir() : undefined;
}

/** True when Pi reads its config from the default ~/.pi/agent directory. */
function usesDefaultAgentDir(): boolean {
	return pathsEqual(getAgentDir(), join(homedir(), CONFIG_DIR_NAME, "agent"));
}

/**
 * Build the command Pi prints as `To resume this session: ...`, or undefined
 * when the session was never written to disk. Mirrors Pi's own formatter:
 * custom agent and session directories come before `--session`, and a session
 * file outside its session directory resumes by path instead of by id.
 */
export function formatResumeCommand(
	sessionManager: ResumeSessionManager,
): string | undefined {
	const sessionFile = sessionManager.getSessionFile();
	if (!sessionManager.isPersisted() || !sessionFile || !existsSync(sessionFile)) {
		return undefined;
	}
	const args = ["pi"];
	if (!usesDefaultAgentDir()) {
		args.push("--agent-dir", resolve(getAgentDir()));
	}
	const customDir = customSessionDir(sessionManager);
	if (customDir !== undefined) {
		args.push("--session-dir", customDir);
	}
	const inSessionDir = pathsEqual(dirname(sessionFile), sessionManager.getSessionDir());
	args.push("--session", inSessionDir ? sessionManager.getSessionId() : sessionFile);
	return args.map(quoteIfNeeded).join(" ");
}

export default function copyResumeCommand(pi: ExtensionAPI) {
	pi.on("session_shutdown", async (event, ctx) => {
		if (event.reason !== "quit" || ctx.mode !== "tui") {
			return;
		}
		// ReadonlySessionManager omits the persistence and directory queries; the
		// mode check above already established an interactive run.
		const command = formatResumeCommand(ctx.sessionManager as SessionManager);
		if (!command) {
			return;
		}
		await copyToClipboard(command);
		process.stdout.write("\x1b[2mResume command copied to clipboard\x1b[0m\n");
	});
}
