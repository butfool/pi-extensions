// One socket per session. The path is derived from the session id so a script running inside that
// session (which sees the same id in PI_SESSION_ID) can find it without being told.
import { createServer, type Server, type Socket } from "node:net";
import { chmodSync, mkdirSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const CONSENT_TIMEOUT_MS = 120_000;
const MAX_REQUEST_BYTES = 64 * 1024;

export function socketPath(sessionId: string): string {
	return join(homedir(), ".cache", "pi-ipc-consent", `consent-${sessionId}.sock`);
}

export interface ConsentRequest {
	requestId: string;
	sessionId: string;
	title: string;
	message: string;
	payloadHash: string;
}

export interface ConsentReply {
	requestId: string;
	allow: boolean;
	payloadHash: string;
}

export type Decide = (request: ConsentRequest) => Promise<boolean>;

function isRequest(value: unknown): value is ConsentRequest {
	const record = value as Partial<ConsentRequest> | null;
	return (
		typeof record?.requestId === "string" &&
		typeof record.sessionId === "string" &&
		typeof record.title === "string" &&
		typeof record.message === "string" &&
		typeof record.payloadHash === "string"
	);
}

function readRequest(socket: Socket): Promise<ConsentRequest | undefined> {
	return new Promise((resolve) => {
		let buffer = "";
		const finish = (request: ConsentRequest | undefined) => {
			socket.off("data", onData);
			socket.off("end", onEnd);
			resolve(request);
		};
		const onData = (chunk: Buffer) => {
			buffer += chunk.toString("utf8");
			if (buffer.length > MAX_REQUEST_BYTES || buffer.includes("\n")) {
				finish(parseRequest(buffer));
			}
		};
		const onEnd = () => finish(parseRequest(buffer));
		socket.on("data", onData);
		socket.on("end", onEnd);
	});
}

function parseRequest(buffer: string): ConsentRequest | undefined {
	const line = buffer.split("\n", 1)[0];
	if (line === undefined || line.length > MAX_REQUEST_BYTES) return undefined;
	try {
		const parsed: unknown = JSON.parse(line);
		return isRequest(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}

function reply(socket: Socket, response: ConsentReply): void {
	socket.end(JSON.stringify(response) + "\n");
}

function reject(socket: Socket, requestId: string): void {
	reply(socket, { requestId, allow: false, payloadHash: "" });
}

/** Bind the session's socket and answer each connection with one decision. */
export function openConsentServer(sessionId: string, decide: Decide): Server {
	const path = socketPath(sessionId);
	mkdirSync(dirname(path), { recursive: true });
	chmodSync(dirname(path), 0o700);
	try {
		unlinkSync(path);
	} catch {
		// No stale socket from a previous crash.
	}

	const server = createServer((socket) => {
		void handle(socket, sessionId, decide);
	});
	server.listen(path);
	return server;
}

async function handle(socket: Socket, sessionId: string, decide: Decide): Promise<void> {
	const request = await readRequest(socket);
	if (!request || request.sessionId !== sessionId) {
		reject(socket, request?.requestId ?? "");
		return;
	}
	const allow = await decide(request);
	reply(socket, { requestId: request.requestId, allow, payloadHash: request.payloadHash });
}

/** Close the server and remove its socket file. Safe to call more than once. */
export function closeConsentServer(server: Server | undefined, sessionId: string): void {
	server?.close();
	try {
		unlinkSync(socketPath(sessionId));
	} catch {
		// Already gone.
	}
}
