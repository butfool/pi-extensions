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
	let sessionId: string | undefined;

	const stop = () => {
		if (sessionId) closeConsentServer(server, sessionId);
		server = undefined;
		sessionId = undefined;
	};

	pi.on("session_start", (_event, ctx) => {
		stop();
		sessionId = ctx.sessionManager.getSessionId();
		server = openConsentServer(sessionId, (request) => decide(pi, ctx, request));
	});

	pi.on("session_shutdown", stop);
}

async function decide(pi: ExtensionAPI, ctx: ExtensionContext, request: ConsentRequest): Promise<string | null> {
	if (ctx.mode !== "tui") return null;

	const where = basename(ctx.cwd) || ctx.cwd;
	const selected = await ctx.ui.custom<string | undefined>(
		(tui, theme, keybindings, done) =>
			createConsentDialog({
				tui,
				theme,
				keybindings,
				done,
				context: `请求来自 ${request.app.replace(/\s+/g, " ").trim()} \u00b7 ${where} \u00b7 ${request.sessionId.slice(0, 8)}`,
				title: request.title,
				message: request.message,
				options: request.options,
				timeoutMs: consentTimeoutMs(request.timeoutSeconds),
			}),
		{ blocked: { kind: "permission", message: request.title } },
	);
	announce(pi, ctx, request, selected ?? null);
	return selected ?? null;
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
