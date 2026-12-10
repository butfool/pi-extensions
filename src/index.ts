// Ask the operator for consent on behalf of a script running in this session.
//
// A script connects to the session's socket, sends one JSON request, and blocks until the operator
// answers the dialog. The decision returns to the script, never to the model. No tool is
// registered, so the model cannot see or invoke this extension.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Server } from "node:net";
import { basename } from "node:path";

import { closeConsentServer, CONSENT_TIMEOUT_MS, openConsentServer, type ConsentRequest } from "./socket.ts";

export default function piIpcConsent(pi: ExtensionAPI): void {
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
		server = openConsentServer(sessionId, (request) => decide(ctx, request));
	});

	pi.on("session_shutdown", stop);
}

async function decide(ctx: ExtensionContext, request: ConsentRequest): Promise<boolean> {
	if (!ctx.hasUI) return false;

	const where = basename(ctx.sessionManager.getCwd()) || ctx.sessionManager.getCwd();
	const title = `${where} \u00b7 ${request.sessionId.slice(0, 8)} \u00b7 ${request.title}`;
	return ctx.ui.confirm(title, request.message, {
		timeout: CONSENT_TIMEOUT_MS,
		blockedKind: "permission",
	});
}
