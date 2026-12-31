// Ask the operator for consent on behalf of a script running in this session.
//
// A script connects to the session's socket, sends one JSON request, and blocks until the operator
// answers the dialog. The decision returns to the script, never to the model; the transcript shows
// a display-only entry with the answer. No tool is registered, so the model cannot see or invoke
// this extension.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Server } from "node:net";
import { basename } from "node:path";

import { createConsentDialog } from "./dialog.ts";
import { CONSENT_ENTRY_TYPE, createConsentEntryView, type ConsentRecord } from "./message.ts";
import { closeConsentServer, consentTimeoutMs, openConsentServer, type ConsentRequest } from "./socket.ts";

export default function piIpcConsent(pi: ExtensionAPI): void {
	pi.registerEntryRenderer<ConsentRecord>(CONSENT_ENTRY_TYPE, (entry, _options, theme) =>
		entry.data ? createConsentEntryView(entry.data, theme) : undefined,
	);
	let server: Server | undefined;
	let generation = 0;
	let dismissPending: (() => void) | undefined;

	const stop = async () => {
		generation += 1;
		dismissPending?.();
		dismissPending = undefined;
		const current = server;
		server = undefined;
		await closeConsentServer(current);
	};

	pi.on("session_start", async (_event, ctx) => {
		await stop();
		const started = generation;
		const sessionId = ctx.sessionManager.getSessionId();
		let decisions = Promise.resolve();
		const opened = await openConsentServer(sessionId, (request, signal) => {
			const answer = decisions.then(() =>
				decide(pi, ctx, request, signal, () => started === generation, (dismiss) => {
					dismissPending = dismiss;
				}),
			);
			decisions = answer.then(() => undefined, () => undefined);
			return answer;
		});
		if (started !== generation) {
			await closeConsentServer(opened);
			return;
		}
		server = opened;
	});

	pi.on("session_shutdown", stop);
}

async function decide(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	request: ConsentRequest,
	signal: AbortSignal,
	current: () => boolean,
	setDismiss: (dismiss: (() => void) | undefined) => void,
): Promise<string | null> {
	if (!current() || signal.aborted || ctx.mode !== "tui") return null;

	const where = basename(ctx.cwd) || ctx.cwd;
	let dismiss: ((option: string | undefined) => void) | undefined;
	const cancel = () => dismiss?.(undefined);
	setDismiss(cancel);
	signal.addEventListener("abort", cancel, { once: true });
	try {
		const selected = await ctx.ui.custom<string | undefined>(
			(tui, theme, keybindings, done) => {
				dismiss = done;
				if (signal.aborted || !current()) done(undefined);
				return createConsentDialog({
					tui,
					theme,
					keybindings,
					done,
					context: `请求来自 ${request.app.replace(/\s+/g, " ").trim()} \u00b7 ${where} \u00b7 ${request.sessionId.slice(0, 8)}`,
					title: request.title,
					message: request.message,
					options: request.options,
					timeoutMs: consentTimeoutMs(request.timeoutSeconds),
				});
			},
			{ blocked: { kind: "permission", message: request.title } },
		);
		if (!current() || signal.aborted) return null;
		announce(pi, ctx, request, selected ?? null);
		return selected ?? null;
	} finally {
		signal.removeEventListener("abort", cancel);
		setDismiss(undefined);
	}
}

/** Record the operator's answer as a display-only transcript entry; never sent to the model. */
function announce(pi: ExtensionAPI, ctx: ExtensionContext, request: ConsentRequest, selected: string | null): void {
	const record: ConsentRecord = {
		requestId: request.requestId,
		sessionId: request.sessionId,
		app: request.app,
		cwd: ctx.cwd,
		title: request.title,
		message: request.message,
		options: request.options,
		payloadHash: request.payloadHash,
		selected,
	};
	pi.appendEntry(CONSENT_ENTRY_TYPE, record);
}
