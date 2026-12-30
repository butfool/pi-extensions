/**
 * Renders one mermaid source to a PNG with the local mermaid-cli (`mmdc`).
 *
 * Pi draws its image lines from raster data, so the diagram is rendered as a
 * PNG (SVG has no terminal image protocol). Images are cached by the hash of
 * the source and the render options, so a redraw of the same reply reuses the
 * file instead of spawning Chromium again.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** mmdc flags; changing them changes {@link RENDER_OPTIONS} so old images are not reused. */
const RENDER_OPTIONS = "mmdc:png:white:scale-3";
const RENDER_ARGS = ["-b", "white", "-q", "--scale", "3"];
const TIMEOUT_MS = 20_000;

// Puppeteer provisions its own Chromium on demand, which means a long download and a
// version that drifts with every release. A browser already installed on the machine
// is used instead, so a render needs no provisioning.
const SYSTEM_BROWSERS = [
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"/Applications/Chromium.app/Contents/MacOS/Chromium",
	"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
	"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
];

/** Where rendered PNGs live: `$XDG_CACHE_HOME/pi-mermaid-image` or `~/.cache/pi-mermaid-image`. */
export function cacheDir(): string {
	const base = process.env.XDG_CACHE_HOME?.trim() || join(homedir(), ".cache");
	return join(base, "pi-mermaid-image");
}

/** Content key for one mermaid source. */
export function cacheKey(source: string): string {
	return createHash("sha256").update(RENDER_OPTIONS).update("\0").update(source).digest("hex");
}

/** The cached PNG for `key`; the file may not exist yet. */
export function imagePath(key: string): string {
	return join(cacheDir(), `${key}.png`);
}

/** Convert `source` and move the PNG into its cache path; resolves with that path. */
export async function renderMermaid(source: string, key: string): Promise<string> {
	const finalPath = imagePath(key);
	await mkdir(cacheDir(), { recursive: true });
	// A unique temp name per attempt: a killed mmdc must never leave a half-written PNG in the cache.
	const tempPath = tempPathFor(key);
	try {
		await runMmdc(source, tempPath);
		await rename(tempPath, finalPath);
		return finalPath;
	} catch (error) {
		await rm(tempPath, { force: true });
		throw error;
	}
}

/**
 * The blocking form, used when the transcript is already waiting on the final
 * render: Pi cannot redraw a finished message once an asynchronous render lands.
 */
export function renderMermaidSync(source: string, key: string): string {
	const finalPath = imagePath(key);
	mkdirSync(cacheDir(), { recursive: true });
	const tempPath = tempPathFor(key);
	try {
		const bin = mmdcCommand();
		const result = spawnSync(bin, ["-i", "-", "-o", tempPath, ...RENDER_ARGS], {
			input: source,
			env: renderEnvironment(),
			timeout: TIMEOUT_MS,
			encoding: "utf8",
		});
		if (result.error) {
			const code = (result.error as NodeJS.ErrnoException).code;
			if (code === "ENOENT") throw notFound(bin);
			if (code === "ETIMEDOUT") throw timeoutError();
			throw result.error;
		}
		if (result.status !== 0) throw exitError(result.status, result.signal, result.stderr);
		renameSync(tempPath, finalPath);
		return finalPath;
	} catch (error) {
		rmSync(tempPath, { force: true });
		throw error;
	}
}

function tempPathFor(key: string): string {
	return join(cacheDir(), `.${key}.${process.pid}.${Date.now()}.png`);
}

function mmdcCommand(): string {
	const override = process.env.PI_MERMAID_IMAGE_MMDC?.trim();
	if (override) return override;
	return process.platform === "win32" ? "mmdc.cmd" : "mmdc";
}

function notFound(bin: string): Error {
	return new Error(`mmdc not found (${bin}); install @mermaid-js/mermaid-cli or set PI_MERMAID_IMAGE_MMDC`);
}

function renderEnvironment(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env, PUPPETEER_CHROME_SKIP_DOWNLOAD: "true" };
	if (!env["PUPPETEER_EXECUTABLE_PATH"]) {
		const browser = SYSTEM_BROWSERS.find((candidate) => existsSync(candidate));
		if (browser) env["PUPPETEER_EXECUTABLE_PATH"] = browser;
	}
	return env;
}

function firstLine(text: string | undefined): string {
	return (text ?? "").trim().split("\n")[0] ?? "";
}

function timeoutError(): Error {
	return new Error(`mmdc timed out after ${TIMEOUT_MS / 1000}s`);
}

function exitError(code: number | null, signal: NodeJS.Signals | null, stderr: string | undefined): Error {
	const detail = firstLine(stderr);
	return new Error(`mmdc exited with ${code ?? signal}${detail ? `: ${detail}` : ""}`);
}

function runMmdc(source: string, output: string): Promise<void> {
	const bin = mmdcCommand();
	const { promise, resolve, reject } = Promise.withResolvers<void>();
	const child = spawn(bin, ["-i", "-", "-o", output, ...RENDER_ARGS], {
		stdio: ["pipe", "ignore", "pipe"],
		env: renderEnvironment(),
	});
	let stderr = "";
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		child.kill("SIGKILL");
	}, TIMEOUT_MS);
	child.stderr.setEncoding("utf8");
	child.stderr.on("data", (chunk: string) => {
		stderr += chunk;
	});
	child.on("error", (error: NodeJS.ErrnoException) => {
		clearTimeout(timer);
		reject(error.code === "ENOENT" ? notFound(bin) : error);
	});
	child.on("close", (code, signal) => {
		clearTimeout(timer);
		if (timedOut) {
			reject(timeoutError());
			return;
		}
		if (code === 0) {
			resolve();
			return;
		}
		reject(exitError(code, signal, stderr));
	});
	// mmdc may exit on a parse error before reading all of stdin; `close` reports the failure.
	child.stdin.on("error", () => {});
	child.stdin.end(source);
	return promise;
}
