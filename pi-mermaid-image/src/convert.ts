/**
 * Renders one mermaid source to the two files the extension shows with the
 * local mermaid-cli (`mmdc`): a PNG, the only form the terminal's image
 * protocols carry, and an SVG, which the viewer link opens as crisp vector
 * graphics. Both are cached by the hash of the source and the render options,
 * so a redraw of the same reply reuses them instead of spawning Chromium again.
 */
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";

/** mmdc flags; changing them changes {@link RENDER_OPTIONS} so old images are not reused. */
const RENDER_OPTIONS = "mmdc:png+svg:white:scale-3:natural-size";
/** Shared by both outputs: no background transparency, no Chromium chatter. */
const COMMON_ARGS = ["-b", "white", "-q"];
/** The PNG only feeds the terminal, which draws it in a grid of character cells. */
const PNG_ARGS = [...COMMON_ARGS, "--scale", "3"];
/**
 * The SVG is opened from this machine, where the fonts the browser used are
 * installed, so embedding them would only add about 170 kB of font data.
 */
const SVG_ARGS = [...COMMON_ARGS, "--no-font-embed"];
const TIMEOUT_MS = 20_000;

/**
 * Mermaid config handed to mmdc. Every diagram type that takes `useMaxWidth`
 * draws at its own size instead of being fitted into the page. Mermaid's
 * default shrinks the whole SVG, labels included, into mmdc's 800px viewport,
 * which turned most wide diagrams into downscaled text.
 */
const MERMAID_CONFIG = JSON.stringify(Object.fromEntries([
	"flowchart",
	"swimlane",
	"agentflow",
	"sequence",
	"gantt",
	"journey",
	"state",
	"er",
	"pie",
	"quadrantChart",
	"xyChart",
	"requirement",
	"mindmap",
	"ishikawa",
	"kanban",
	"timeline",
	"gitGraph",
	"c4",
	"sankey",
	"block",
	"packet",
	"treeView",
	"architecture",
	"eventmodeling",
	"radar",
	"usecase",
	"venn",
	"cynefin",
	"treemap",
].map((diagram) => [diagram, { useMaxWidth: false }])));

/** Cached diagrams kept on disk. Older diagrams are removed after a successful render. */
export const MAX_CACHE_FILES = 64;
/** Byte budget for the cached files, applied together with {@link MAX_CACHE_FILES}. */
export const MAX_CACHE_BYTES = 64 * 1024 * 1024;

/** A cached diagram is one key with a PNG and an SVG; the key is the first group. */
const CACHE_FILE = /^([0-9a-f]{64})\.(png|svg)$/;
/** Per-attempt working files: the config handed to mmdc and the output before it is moved into place. */
const TEMP_FILE = /^\.[0-9a-f]{64}\.[0-9a-f-]{36}\.(png|svg|json)$/;
/**
 * A render killed with the process leaves its temp files behind. Such a render
 * cannot outlive its own timeout twice over, so older leftovers are stale.
 */
const STALE_TEMP_MS = 3 * TIMEOUT_MS;
const spawnMmdc: typeof spawn = process.platform === "win32"
	? createRequire(import.meta.url)("cross-spawn")
	: spawn;

// Puppeteer provisions its own Chromium on demand, which means a long download and a
// version that drifts with every release. A browser already installed on the machine
// is used instead, so a render needs no provisioning.
const SYSTEM_BROWSERS = [
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"/Applications/Chromium.app/Contents/MacOS/Chromium",
	"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
	"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
];

/** Where rendered diagrams live: `$XDG_CACHE_HOME/pi-mermaid-image` or `~/.cache/pi-mermaid-image`. */
export function cacheDir(): string {
	const base = process.env.XDG_CACHE_HOME?.trim() || join(homedir(), ".cache");
	return join(base, "pi-mermaid-image");
}

/** Content key for one mermaid source. */
export function cacheKey(source: string): string {
	return createHash("sha256").update(RENDER_OPTIONS).update("\0").update(source).digest("hex");
}

/** The cached PNG for `key`, the raster the terminal draws; the file may not exist yet. */
export function imagePath(key: string): string {
	return join(cacheDir(), `${key}.png`);
}

/** The cached SVG for `key`, the vector the viewer opens; the file may not exist yet. */
export function vectorPath(key: string): string {
	return join(cacheDir(), `${key}.svg`);
}

/**
 * Drop the oldest cached diagrams until the cache is within {@link MAX_CACHE_FILES}
 * and {@link MAX_CACHE_BYTES}, and remove temp files a killed render left behind.
 * A diagram is its PNG and SVG together, so both files of an evicted diagram go.
 * `keep` is the diagram just written and is never removed.
 */
export async function pruneCache(keep?: string): Promise<void> {
	const dir = cacheDir();
	let names: string[];
	try {
		names = await readdir(dir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
		throw error;
	}
	await removeStaleTemps(dir, names);
	const diagrams = new Map<string, { paths: string[]; mtimeMs: number; size: number }>();
	await Promise.all(names.map(async (name) => {
		const key = CACHE_FILE.exec(name)?.[1];
		if (!key) return;
		const path = join(dir, name);
		try {
			const info = await stat(path);
			if (!info.isFile()) return;
			const diagram = diagrams.get(key) ?? { paths: [], mtimeMs: 0, size: 0 };
			diagram.paths.push(path);
			diagram.mtimeMs = Math.max(diagram.mtimeMs, info.mtimeMs);
			diagram.size += info.size;
			diagrams.set(key, diagram);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
			throw error;
		}
	}));
	const files = [...diagrams.values()].sort((left, right) => left.mtimeMs - right.mtimeMs);
	let count = files.length;
	let bytes = files.reduce((sum, file) => sum + file.size, 0);
	for (const file of files) {
		if (count <= MAX_CACHE_FILES && bytes <= MAX_CACHE_BYTES) break;
		if (keep !== undefined && file.paths.some((path) => path === keep)) continue;
		for (const path of file.paths) await rm(path, { force: true });
		count--;
		bytes -= file.size;
	}
}

/** Remove temp files of renders that were cut short, leaving those of a render still in flight. */
async function removeStaleTemps(dir: string, names: string[]): Promise<void> {
	const cutoff = Date.now() - STALE_TEMP_MS;
	await Promise.all(names.filter((name) => TEMP_FILE.test(name)).map(async (name) => {
		const path = join(dir, name);
		try {
			if ((await stat(path)).mtimeMs >= cutoff) return;
			await rm(path, { force: true });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
	}));
}

/**
 * Convert `source` into the cached PNG and SVG; resolves with the PNG path.
 * Whichever output is missing is rendered, so an interrupted first attempt is
 * completed rather than redone.
 */
export async function renderMermaid(source: string, key: string, signal?: AbortSignal): Promise<string> {
	signal?.throwIfAborted();
	const finalPng = imagePath(key);
	const finalSvg = vectorPath(key);
	if (existsSync(finalPng) && existsSync(finalSvg)) return finalPng;
	await mkdir(cacheDir(), { recursive: true });
	// A unique temp name per attempt: a killed mmdc must never leave a half-written file in the cache.
	const tempBase = join(cacheDir(), `.${key}.${randomUUID()}`);
	const configPath = `${tempBase}.json`;
	try {
		await writeFile(configPath, MERMAID_CONFIG);
		for (const [finalPath, args] of [[finalPng, PNG_ARGS], [finalSvg, SVG_ARGS]] as const) {
			if (existsSync(finalPath)) continue;
			const tempPath = `${tempBase}${finalPath.slice(finalPath.lastIndexOf("."))}`;
			try {
				await runMmdc(source, tempPath, configPath, args, signal);
				signal?.throwIfAborted();
				if ((await stat(tempPath)).size > MAX_CACHE_BYTES) throw new Error("Rendered diagram exceeds the Mermaid cache size limit");
				await rename(tempPath, finalPath);
			} catch (error) {
				await rm(tempPath, { force: true });
				throw error;
			}
		}
		await pruneCache(finalPng);
		return finalPng;
	} finally {
		await rm(configPath, { force: true });
	}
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

function runMmdc(source: string, output: string, config: string, args: string[], signal?: AbortSignal): Promise<void> {
	const bin = mmdcCommand();
	const { promise, resolve, reject } = Promise.withResolvers<void>();
	const child = spawnMmdc(bin, ["-i", "-", "-o", output, "-c", config, ...args], {
		stdio: ["pipe", "ignore", "pipe"],
		env: renderEnvironment(),
		...(signal ? { signal, killSignal: "SIGKILL" } : {}),
	});
	let stderr = "";
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		child.kill("SIGKILL");
	}, TIMEOUT_MS);
	child.stderr.setEncoding("utf8");
	child.stderr.on("data", (chunk: string) => {
		if (stderr.length < 8192) stderr += chunk.slice(0, 8192 - stderr.length);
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
