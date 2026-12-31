import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import {
	CustomEditor,
	parseFrontmatter,
	type ExtensionAPI,
	type SlashCommandInfo,
} from "@earendil-works/pi-coding-agent";
import {
	CURSOR_MARKER,
	Key,
	matchesKey,
	renderFakeCursor,
	truncateToWidth,
	visibleWidth,
	type AutocompleteProvider,
} from "@earendil-works/pi-tui";
import {
	expandSkillInvocation,
	parseSkillInvocation,
	skillNameFromCommandValue,
	SKILL_COMMAND_PREFIX,
	type SkillArgumentMetadata,
} from "./skill-arguments.ts";

const COLLECT_INLINE_SKILLS = "pi-inline-skills:collect";
const EXPAND_SKILL_ARGUMENTS = "pi-skill-arguments:expand";
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

interface SkillHint {
	text: string;
	line: number;
	col: number;
	prompt: string;
}

function parseArgumentNames(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === "string");
	return typeof value === "string" ? value.split(/\s+/).filter(Boolean) : [];
}

function readSkill(command: SlashCommandInfo): SkillArgumentMetadata | undefined {
	if (command.source !== "skill" || !command.name.startsWith(SKILL_COMMAND_PREFIX)) return;
	const filePath = command.sourceInfo.path;
	let content: string;
	try {
		content = readFileSync(filePath, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
		throw error;
	}
	const { frontmatter, body } = parseFrontmatter<Record<string, unknown>>(content);
	const hint = frontmatter["argument-hint"];
	return {
		name: command.name.slice(SKILL_COMMAND_PREFIX.length),
		filePath,
		baseDir: dirname(filePath),
		body: body.trim(),
		argumentHint: typeof hint === "string" ? hint.replace(/\s+/g, " ").trim() || undefined : undefined,
		argumentNames: parseArgumentNames(frontmatter.arguments),
	};
}

export function collectSkillMetadata(commands: SlashCommandInfo[]): Map<string, SkillArgumentMetadata> {
	const skills = new Map<string, SkillArgumentMetadata>();
	for (const command of commands) {
		const skill = readSkill(command);
		if (skill) skills.set(skill.name, skill);
	}
	return skills;
}

export function createSkillHintProvider(
	current: AutocompleteProvider,
	getSkill: (name: string) => SkillArgumentMetadata | undefined,
	showHint?: (hint: SkillHint | undefined) => void,
): AutocompleteProvider {
	return {
		...(current.triggerCharacters ? { triggerCharacters: current.triggerCharacters } : {}),
		getSuggestions(lines, cursorLine, cursorCol, options) {
			return current.getSuggestions(lines, cursorLine, cursorCol, options);
		},
		applyCompletion(lines, cursorLine, cursorCol, item, prefix) {
			const state = current.applyCompletion(lines, cursorLine, cursorCol, item, prefix);
			const name = skillNameFromCommandValue(item.value);
			const hint = name ? getSkill(name)?.argumentHint : undefined;
			const line = state.lines[state.cursorLine] ?? "";
			showHint?.(hint && state.cursorCol === line.length ? {
				text: hint,
				line: state.cursorLine,
				col: state.cursorCol,
				prompt: state.lines.join("\n"),
			} : undefined);
			return state;
		},
		shouldTriggerFileCompletion(lines, cursorLine, cursorCol) {
			return current.shouldTriggerFileCompletion?.(lines, cursorLine, cursorCol) ?? true;
		},
	};
}

function renderHint(line: string, hint: string, width: number, dim: (text: string) => string): string {
	const marker = line.indexOf(CURSOR_MARKER);
	if (marker < 0) return line;
	const prefix = line.slice(0, marker);
	const remaining = width - visibleWidth(prefix);
	if (remaining <= 0) return line;
	const visibleHint = truncateToWidth(hint, remaining, "");
	const first = graphemes.segment(visibleHint)[Symbol.iterator]().next().value?.segment;
	if (!first) return line;
	return prefix + CURSOR_MARKER + renderFakeCursor(first) + dim(visibleHint.slice(first.length));
}

export default function skillArguments(pi: ExtensionAPI): void {
	let hint: SkillHint | undefined;

	function getSkill(name: string): SkillArgumentMetadata | undefined {
		const command = pi.getCommands().find(item => item.source === "skill" && item.name === SKILL_COMMAND_PREFIX + name);
		return command && readSkill(command);
	}

	function expand(text: string): string | null {
		const invocation = parseSkillInvocation(text);
		if (!invocation) return null;
		const skill = getSkill(invocation.skillName);
		return skill ? expandSkillInvocation(text, new Map([[skill.name, skill]])) : null;
	}

	pi.on("session_start", (_event, ctx) => {
		hint = undefined;
		if (ctx.mode !== "tui") return;
		ctx.ui.setEditorComponent((tui, theme, keybindings) => {
			class HintEditor extends CustomEditor {
				private currentHint(): SkillHint | undefined {
					const cursor = this.getCursor();
					if (hint && cursor.line === hint.line && cursor.col === hint.col && this.getText() === hint.prompt) return hint;
					return undefined;
				}

				override handleInput(data: string): void {
					const dismiss = this.currentHint() && matchesKey(data, Key.backspace);
					hint = undefined;
					if (dismiss) {
						tui.requestRender();
						return;
					}
					super.handleInput(data);
				}

				override render(width: number): string[] {
					const lines = super.render(width);
					const active = this.currentHint();
					return active ? lines.map(line => renderHint(line, active.text, width, text => ctx.ui.theme.fg("dim", text))) : lines;
				}
			}
			return new HintEditor(tui, theme, keybindings);
		});
	});

	// Add the hint outside the inline-skills provider regardless of package load order.
	pi.on("resources_discover", (_event, ctx) => {
		ctx.ui.addAutocompleteProvider(current => createSkillHintProvider(current, getSkill, next => { hint = next; }));
	});

	pi.events.on(EXPAND_SKILL_ARGUMENTS, request => {
		if (request && typeof request === "object" && "text" in request && typeof request.text === "string" &&
			"expand" in request && typeof request.expand === "function") {
			const expanded = expand(request.text);
			if (expanded) request.expand(expanded);
		}
	});

	pi.on("input", event => {
		if (event.source === "extension") return;
		const expanded = expand(event.text);
		if (!expanded) return;
		const additions: string[] = [];
		pi.events.emit(COLLECT_INLINE_SKILLS, {
			text: event.text,
			add: (blocks: string[]) => additions.push(...blocks),
		});
		return { action: "transform", text: [expanded, ...additions].join("\n\n") };
	});
}
