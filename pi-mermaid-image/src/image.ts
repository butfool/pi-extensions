/**
 * Turns a cached PNG into the Markdown lines Pi shows for a diagram.
 *
 * Pi has no per-message image component for assistant text: the Markdown
 * transformer can only return Markdown, and pi-tui's Markdown passes any line
 * carrying a Kitty or iTerm2 image sequence through untouched. So the image is
 * built with pi-tui's own encoder and injected as that line. Markdown treats a
 * backslash as an escape, which would eat the backslash of Kitty's terminator,
 * so every backslash is doubled on the way into the Markdown source.
 *
 * A diagram taller than the screen's share is scaled down to fit that height,
 * and every drawn diagram carries a link to its cached files, which the
 * terminal opens in the system's image viewer: the SVG where it exists, since
 * vector graphics stay sharp at any zoom, and the PNG otherwise.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";

import {
	allocateImageId,
	getCapabilities,
	getPngDimensions,
	imageFallback,
	renderImage,
	truncateToWidth,
	type ImageDimensions,
	type ImageRenderOptions,
} from "@earendil-works/pi-tui";

interface CachedImage {
	mtimeMs: number;
	base64: string;
	dimensions: ImageDimensions;
	imageId: number | undefined;
}

/**
 * One row the image covers but does not start on. Markdown drops empty lines
 * inside a paragraph, which would leave the TUI short of the rows the terminal
 * draws over, so each filler row carries a zero-width reset instead of nothing.
 */
const FILLER = "\x1b[0m";

/** Screen rows a figure cannot use: status bar, prompt, and the reply around it. */
const RESERVED_ROWS = 3;
/** Share of the remaining rows one diagram may take, the same share omp's figure box gives. */
const MAX_HEIGHT_SHARE = 0.8;
/** Row count assumed when the terminal does not report its height. */
const ASSUMED_ROWS = 24;
const MIN_ROWS = 6;

const VIEWER_LABEL = "Open in image viewer";

/** Decoded PNGs kept in memory. A redraw at a new width reuses the entry; older entries are dropped. */
export const IMAGE_CACHE_LIMIT = 16;
const IMAGE_CACHE_DATA_LIMIT = 16 * 1024 * 1024;
const images = new Map<string, CachedImage>();

/** Number of decoded PNGs currently held. */
export function imageCacheSize(): number {
	return images.size;
}

function rememberImage(file: string, image: CachedImage): void {
	images.delete(file);
	if (image.base64.length > IMAGE_CACHE_DATA_LIMIT) return;
	images.set(file, image);
	let bytes = [...images.values()].reduce((total, current) => total + current.base64.length, 0);
	for (const [oldest, cached] of images) {
		if (images.size <= IMAGE_CACHE_LIMIT && bytes <= IMAGE_CACHE_DATA_LIMIT) break;
		images.delete(oldest);
		bytes -= cached.base64.length;
	}
}

/** Rows one diagram may take in the transcript: most of the screen, never all of it. */
export function figureRowLimit(): number {
	const rows = process.stdout.rows || ASSUMED_ROWS;
	return Math.max(MIN_ROWS, Math.floor((rows - RESERVED_ROWS) * MAX_HEIGHT_SHARE));
}

function loadImage(file: string): CachedImage | undefined {
	let mtimeMs: number;
	try {
		mtimeMs = statSync(file).mtimeMs;
	} catch {
		return undefined;
	}
	const cached = images.get(file);
	if (cached?.mtimeMs === mtimeMs) {
		rememberImage(file, cached);
		return cached;
	}
	try {
		const base64 = readFileSync(file).toString("base64");
		const dimensions = getPngDimensions(base64);
		if (!dimensions) {
			images.delete(file);
			return undefined;
		}
		const image: CachedImage = { mtimeMs, base64, dimensions, imageId: undefined };
		rememberImage(file, image);
		return image;
	} catch {
		images.delete(file);
		return undefined;
	}
}

/** Markdown that opens `file` in the system's default application for it where the terminal links. */
function viewerLink(file: string): string {
	if (!getCapabilities().hyperlinks) return `${VIEWER_LABEL}: ${file}`;
	return `[${VIEWER_LABEL}](${pathToFileURL(file).href})`;
}

/** MIME type of the cached file the viewer link points at. */
function viewerMimeType(file: string): string {
	return file.endsWith(".svg") ? "image/svg+xml" : "image/png";
}

/**
 * Markdown lines for `file`: the terminal's inline image sequence fitted to the
 * width and the screen's row limit, followed by the viewer link, or a note
 * naming the cached file when the terminal draws no images. `vector` is the
 * SVG of the same diagram; the link opens it instead of the raster `file`.
 */
export function imageLines(file: string, availableWidth: number, vector?: string): string[] {
	const width = Math.max(1, availableWidth - 2);
	const capabilities = getCapabilities();
	const image = capabilities.images ? loadImage(file) : undefined;
	const viewer = vector !== undefined && existsSync(vector) ? vector : file;

	if (image && capabilities.images) {
		// Both caps: the image scales down uniformly to the largest size that fits the width and the row limit.
		const options: ImageRenderOptions = { maxWidthCells: width, maxHeightCells: figureRowLimit() };
		if (capabilities.images === "kitty") {
			image.imageId ??= allocateImageId();
			options.imageId = image.imageId;
			options.moveCursor = false;
		}
		const rendered = renderImage(image.base64, image.dimensions, options);
		if (rendered) {
			const fillers = Array.from({ length: Math.max(rendered.rows - 1, 0) }, () => FILLER);
			let lines: string[];
			if (capabilities.images === "kitty") {
				lines = [rendered.sequence, ...fillers];
			} else {
				// iTerm2 draws upward from the image line, so the image line comes last.
				const moveUp = fillers.length > 0 ? `\x1b[${fillers.length}A` : "";
				lines = [...fillers, moveUp + rendered.sequence];
			}
			return [...lines.map((line) => line.replaceAll("\\", "\\\\")), viewerLink(viewer)];
		}
	}

	return [truncateToWidth(imageFallback(viewerMimeType(viewer), image?.dimensions, viewer), width)];
}
