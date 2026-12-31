// One socket per session. The path is derived from the session id so a script running inside that
// session (which sees the same id in PI_SESSION_ID) can find it without being told.
import { createServer, createConnection, type Server, type Socket } from "node:net";
import { chmodSync, lstatSync, mkdirSync, unlinkSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const DEFAULT_TIMEOUT_SECONDS = 120;
const MAX_REQUEST_BYTES = 64 * 1024;

export function socketPath(sessionId: string): string {
	return join(homedir(), ".cache", "pi-ipc-consent", `consent-${sessionId}.sock`);
}

export interface ConsentOption {
	label: string;
	description?: string;
}

export interface ConsentRequest {
	requestId: string;
	sessionId: string;
	/** The calling application's name, shown to the operator; the caller's own claim, not verified. */
	app: string;
	title: string;
	message: string;
	options: ConsentOption[];
	payloadHash: string;
	/** Seconds until the panel times out; omit for the default, `-1` for no limit. */
	timeoutSeconds?: number;
}

export interface ConsentReply {
	requestId: string;
	option: string | null;
	payloadHash: string;
}

export type Decide = (request: ConsentRequest, signal: AbortSignal) => Promise<string | null>;

interface OwnedSocket {
	path: string;
	dev: number;
	ino: number;
	sockets: Set<Socket>;
	aborts: Set<AbortController>;
}

const owned = new WeakMap<Server, OwnedSocket>();

function isOption(value: unknown): value is ConsentOption {
	const option = value as Partial<ConsentOption> | null;
	if (typeof option?.label !== "string" || option.label.trim() === "" || option.label.length > 60) return false;
	if (option.description !== undefined && (typeof option.description !== "string" || option.description.length > 200)) {
		return false;
	}
	return true;
}

function isRequest(value: unknown): value is ConsentRequest {
	const record = value as Partial<ConsentRequest> | null;
	if (typeof record?.requestId !== "string" || typeof record.sessionId !== "string") return false;
	if (typeof record.app !== "string" || record.app.trim() === "" || record.app.length > 60) return false;
	if (typeof record.title !== "string" || record.title.trim() === "" || record.title.length > 200) return false;
	if (typeof record.message !== "string" || record.message.length > 8000) return false;
	if (typeof record.payloadHash !== "string") return false;
	const timeout = record.timeoutSeconds;
	if (timeout !== undefined && (typeof timeout !== "number" || !Number.isInteger(timeout) || (timeout !== -1 && timeout < 1))) {
		return false;
	}
	if (!Array.isArray(record.options) || record.options.length < 2 || record.options.length > 8) return false;
	if (!record.options.every(isOption)) return false;
	const labels = record.options.map((option) => option.label);
	return new Set(labels).size === labels.length;
}

/** The panel's timeout in milliseconds, or `null` when the caller asked for no limit. */
export function consentTimeoutMs(timeoutSeconds: number | undefined): number | null {
	const seconds = timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;
	return seconds === -1 ? null : seconds * 1000;
}

interface Incoming {
	request: ConsentRequest | undefined;
	requestId: string;
	/** False when the peer closed before a reply could be written. */
	open: boolean;
}

function incomingLine(line: string | undefined, open: boolean): Incoming {
	if (line !== undefined) {
		try {
			const value: unknown = JSON.parse(line);
			const requestId = (value as Partial<ConsentRequest> | null)?.requestId;
			return { open, request: isRequest(value) ? value : undefined, requestId: typeof requestId === "string" ? requestId : "" };
		} catch {
			// A malformed JSON line carries no parseable request ID.
		}
	}
	return { open, request: undefined, requestId: "" };
}

function decodeLine(bytes: Buffer): string | undefined {
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return undefined;
	}
}

function readRequest(socket: Socket): Promise<Incoming> {
	const { promise, resolve } = Promise.withResolvers<Incoming>();
	const chunks: Buffer[] = [];
	let totalBytes = 0;
	let settled = false;

	const finish = (line: string | undefined, open: boolean) => {
		if (settled) return;
		settled = true;
		socket.off("data", onData);
		socket.off("end", onEnd);
		socket.off("close", onClose);
		socket.off("error", onError);
		resolve(incomingLine(line, open));
	};

	const accept = (bytes: Buffer, open: boolean) => {
		if (bytes.length > MAX_REQUEST_BYTES) {
			finish(undefined, open);
			return;
		}
		const line = decodeLine(bytes);
		finish(line, open);
	};

	const onData = (chunk: Buffer) => {
		const newline = chunk.indexOf(0x0a);
		const frame = newline === -1 ? chunk : chunk.subarray(0, newline);
		totalBytes += frame.length;
		if (totalBytes > MAX_REQUEST_BYTES) {
			finish(undefined, true);
			return;
		}
		chunks.push(frame);
		if (newline !== -1) accept(Buffer.concat(chunks, totalBytes), true);
	};

	const onEnd = () => accept(Buffer.concat(chunks, totalBytes), !socket.destroyed);

	const onClose = () => finish(undefined, false);
	const onError = () => finish(undefined, false);

	socket.on("data", onData);
	socket.on("end", onEnd);
	socket.on("close", onClose);
	socket.on("error", onError);
	return promise;
}

function reply(socket: Socket, response: ConsentReply): void {
	if (socket.destroyed || !socket.writable) return;
	socket.end(JSON.stringify(response) + "\n");
}

function reject(socket: Socket, requestId: string): void {
	reply(socket, { requestId, option: null, payloadHash: "" });
}

function assertSessionId(sessionId: string): void {
	if (
		sessionId.length === 0 ||
		sessionId.includes("/") ||
		sessionId.includes("\\") ||
		sessionId.includes("\0") ||
		sessionId === "." ||
		sessionId === ".."
	) {
		throw new Error("consent session id is not a single path segment");
	}
}

function socketIsLive(path: string): Promise<boolean> {
	const { promise, resolve, reject } = Promise.withResolvers<boolean>();
	const probe = createConnection(path);
	const done = (live: boolean) => {
		probe.removeAllListeners();
		probe.destroy();
		resolve(live);
	};
	probe.once("connect", () => done(true));
	probe.once("error", (error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT" || error.code === "ECONNREFUSED") done(false);
		else reject(error);
	});
	return promise;
}

function unlinkIfOwned(owner: Pick<OwnedSocket, "path" | "dev" | "ino">): void {
	try {
		const stat = lstatSync(owner.path);
		if (stat.dev === owner.dev && stat.ino === owner.ino) unlinkSync(owner.path);
	} catch {
		// Already gone, or replaced by another listener.
	}
}

/** Bind the session's socket and answer each connection with one decision. */
export async function openConsentServer(sessionId: string, decide: Decide): Promise<Server> {
	assertSessionId(sessionId);
	const path = socketPath(sessionId);
	mkdirSync(dirname(path), { recursive: true });
	chmodSync(dirname(path), 0o700);
	let existing: Stats | undefined;
	try {
		existing = lstatSync(path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	if (existing) {
		if (!existing.isSocket() || await socketIsLive(path)) {
			throw new Error(`consent socket is already owned: ${path}`);
		}
		unlinkIfOwned({ path, dev: existing.dev, ino: existing.ino });
	}

	const sockets = new Set<Socket>();
	const aborts = new Set<AbortController>();
	const server = createServer((socket) => {
		sockets.add(socket);
		socket.on("error", () => {
			// A peer reset must not take down the session.
		});
		socket.on("close", () => sockets.delete(socket));
		void handle(socket, sessionId, decide, aborts);
	});
	server.on("error", () => {
		// Listen failures reject the open promise; later errors stay local to the server.
	});

	await new Promise<void>((resolve, reject) => {
		const onError = (error: Error) => {
			server.off("listening", onListening);
			reject(error);
		};
		const onListening = () => {
			server.off("error", onError);
			resolve();
		};
		server.once("error", onError);
		server.once("listening", onListening);
		server.listen(path);
	});

	const stat = lstatSync(path);
	owned.set(server, { path, dev: stat.dev, ino: stat.ino, sockets, aborts });
	return server;
}

async function handle(
	socket: Socket,
	sessionId: string,
	decide: Decide,
	aborts: Set<AbortController>,
): Promise<void> {
	const incoming = await readRequest(socket);
	if (!incoming.open || socket.destroyed) return;
	if (!incoming.request || incoming.request.sessionId !== sessionId) {
		reject(socket, incoming.requestId);
		return;
	}

	const abort = new AbortController();
	aborts.add(abort);
	const onClose = () => abort.abort();
	socket.on("close", onClose);
	try {
		const option = await decide(incoming.request, abort.signal);
		if (abort.signal.aborted || socket.destroyed) return;
		reply(socket, {
			requestId: incoming.request.requestId,
			option,
			payloadHash: incoming.request.payloadHash,
		});
	} catch {
		if (!socket.destroyed) reject(socket, incoming.request.requestId);
	} finally {
		socket.off("close", onClose);
		aborts.delete(abort);
	}
}

/** Close the server, drop waiting connections, and remove the socket file this server bound. */
export async function closeConsentServer(server: Server | undefined): Promise<void> {
	if (!server) return;
	const owner = owned.get(server);
	if (owner) {
		for (const abort of owner.aborts) abort.abort();
		for (const socket of owner.sockets) socket.destroy();
		owner.sockets.clear();
		owner.aborts.clear();
	}
	await new Promise<void>((resolve) => {
		if (!server.listening) {
			resolve();
			return;
		}
		server.close(() => resolve());
	});
	if (owner) {
		unlinkIfOwned(owner);
		owned.delete(server);
	}
}
