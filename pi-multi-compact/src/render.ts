import sharp from "sharp";

export interface FrameLayout {
	banner: string;
	lines: string[];
	cols: number;
	cellWidth: number;
	cellHeight: number;
	fontSize: number;
	padding: number;
}

const FONT_FAMILY =
	"'DejaVu Sans Mono', 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', 'PingFang SC', 'Noto Sans Mono CJK SC', 'Microsoft YaHei', monospace";

export function escapeXml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

export function buildFrameSvg(layout: FrameLayout): string {
	const bodyRows = Math.max(1, layout.lines.length);
	const width = layout.padding * 2 + layout.cols * layout.cellWidth;
	const height = layout.padding * 2 + (bodyRows + 1) * layout.cellHeight;
	const baseline = (row: number): number => {
		const top = layout.padding + row * layout.cellHeight;
		return top + Math.round((layout.cellHeight + layout.fontSize * 0.72) / 2) - 2;
	};
	const parts: string[] = [];
	parts.push(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
	);
	parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`);
	parts.push(
		`<text x="${layout.padding}" y="${baseline(0)}" font-family="${FONT_FAMILY}" font-size="${layout.fontSize - 1}" fill="#8b0000" xml:space="preserve">${escapeXml(layout.banner)}</text>`,
	);
	parts.push(
		`<line x1="0" y1="${layout.padding + layout.cellHeight - 2}" x2="${width}" y2="${layout.padding + layout.cellHeight - 2}" stroke="#c0c0c0" stroke-width="1"/>`,
	);
	for (const [index, line] of layout.lines.entries()) {
		parts.push(
			`<text x="${layout.padding}" y="${baseline(index + 1)}" font-family="${FONT_FAMILY}" font-size="${layout.fontSize}" fill="#111111" xml:space="preserve">${escapeXml(line)}</text>`,
		);
	}
	parts.push("</svg>");
	return parts.join("");
}

export async function renderFramePng(layout: FrameLayout): Promise<Buffer> {
	// Text frames need four tones at most; palettizing keeps a dense frame an order of magnitude
	// smaller than a full-colour PNG, which is what every request has to re-upload.
	return await sharp(Buffer.from(buildFrameSvg(layout), "utf8"))
		.png({ compressionLevel: 9, palette: true, colours: 4, dither: 0 })
		.toBuffer();
}
