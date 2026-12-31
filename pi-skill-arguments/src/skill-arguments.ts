/**
 * Claude Code compatible skill argument handling.
 *
 * This module stays free of Pi imports so it can be unit tested with `node --test`.
 */

/** Prefix Pi uses for skill commands: `/skill:<name>`. */
export const SKILL_COMMAND_PREFIX = "skill:";

export interface SkillArgumentMetadata {
	/** Skill name as declared in SKILL.md frontmatter (or the directory name). */
	name: string;
	/** Absolute path of the SKILL.md file. */
	filePath: string;
	/** Directory that contains the SKILL.md file. */
	baseDir: string;
	/** Skill body without frontmatter. */
	body: string;
	/** Value of the `argument-hint` frontmatter field. */
	argumentHint?: string | undefined;
	/** Names declared through the `arguments` frontmatter field. */
	argumentNames: string[];
}

/** Editor state as the autocomplete provider receives and returns it. */
export interface EditorState {
	lines: string[];
	cursorLine: number;
	cursorCol: number;
}

export interface SkillArgumentSubstitution {
	/** Skill body with every placeholder replaced. */
	body: string;
	/** True when a placeholder consumed one of the passed arguments. */
	receivedArgument: boolean;
}

/**
 * Split a command argument string into positional arguments.
 *
 * Quotes only open at the start of an argument, so apostrophes inside words stay literal.
 * A backslash before the quote character keeps that character as text.
 * An unclosed quote stays literal.
 */
export function splitArguments(argsString: string): string[] {
	const args: string[] = [];
	let index = 0;

	while (index < argsString.length) {
		while (index < argsString.length && /\s/.test(argsString[index] ?? "")) {
			index++;
		}
		if (index >= argsString.length) {
			break;
		}

		const quote = argsString[index];
		if (quote === '"' || quote === "'") {
			index++;
			let value = "";
			let closed = false;
			while (index < argsString.length) {
				const char = argsString[index];
				if (char === "\\" && argsString[index + 1] === quote) {
					value += quote;
					index += 2;
					continue;
				}
				if (char === quote) {
					closed = true;
					index++;
					break;
				}
				value += char;
				index++;
			}
			args.push(closed ? value : `${quote}${value}`);
			continue;
		}

		let value = "";
		while (index < argsString.length && !/\s/.test(argsString[index] ?? "")) {
			value += argsString[index];
			index++;
		}
		args.push(value);
	}

	return args;
}

/**
 * Replace the Claude Code placeholders inside a skill body.
 *
 * - `$ARGUMENTS` expands to the argument string exactly as typed.
 * - `$ARGUMENTS[N]` and `$N` expand to the argument at the 0-based position N.
 *   A position without an argument keeps the placeholder literal.
 * - `$name` expands to the argument at the position of `name` in the `arguments` list,
 *   or to an empty string when that position has no argument.
 * - A placeholder that is not declared stays literal.
 *
 * Returns null when the body contains no placeholder at all, so the caller can leave the
 * skill invocation to Pi's own expansion.
 */
export function substituteSkillArguments(
	body: string,
	rawArguments: string,
	argumentNames: string[],
): SkillArgumentSubstitution | null {
	const args = splitArguments(rawArguments);
	let hasPlaceholder = false;
	let receivedArgument = false;

	const substituted = body.replace(
		/\$ARGUMENTS(?:\[(\d+)\](?![\w-])|(?![\w[\]-]))|\$(\d+)(?![\w-])|\$([A-Za-z_][A-Za-z0-9_-]*)/g,
		(match, bracketIndex: string | undefined, plainIndex: string | undefined, name: string | undefined) => {
			if (match === "$ARGUMENTS") {
				hasPlaceholder = true;
				if (rawArguments.length > 0) {
					receivedArgument = true;
				}
				return rawArguments;
			}

			if (bracketIndex !== undefined) {
				hasPlaceholder = true;
				const value = args[Number(bracketIndex)];
				if (value === undefined) {
					return match;
				}
				receivedArgument = true;
				return value;
			}

			if (plainIndex !== undefined) {
				hasPlaceholder = true;
				const value = args[Number(plainIndex)];
				if (value === undefined) {
					return match;
				}
				receivedArgument = true;
				return value;
			}

			const position = argumentNames.indexOf(name ?? "");
			if (position === -1) {
				return match;
			}
			hasPlaceholder = true;
			const value = args[position];
			if (value !== undefined) receivedArgument = true;
			return value ?? "";
		},
	);

	if (!hasPlaceholder) {
		return null;
	}

	// Claude Code appends the raw arguments when no placeholder received one of them.
	const bodyWithFallback =
		rawArguments.length > 0 && !receivedArgument ? `${substituted}\n\nARGUMENTS: ${rawArguments}` : substituted;

	return { body: bodyWithFallback, receivedArgument };
}

/**
 * Build the skill block Pi sends to the model. The layout matches Pi's own expansion so
 * that skills expanded by this extension look identical to natively expanded skills.
 */
export function buildSkillBlock(metadata: SkillArgumentMetadata, body: string): string {
	return `<skill name="${metadata.name}" location="${metadata.filePath}">\nReferences are relative to ${metadata.baseDir}.\n\n${body}\n</skill>`;
}

/**
 * Expand a `/skill:<name> <arguments>` invocation with Claude Code placeholder semantics.
 *
 * Returns null when the text is not a skill invocation, when the skill is unknown, or when
 * the skill body has no placeholder. In those cases Pi expands the invocation itself.
 */
export function expandSkillInvocation(
	text: string,
	skills: Map<string, SkillArgumentMetadata>,
): string | null {
	const invocation = parseSkillInvocation(text);
	if (!invocation) return null;
	const { skillName, rawArguments } = invocation;

	const metadata = skills.get(skillName);
	if (!metadata) {
		return null;
	}

	const substitution = substituteSkillArguments(metadata.body, rawArguments, metadata.argumentNames);
	if (!substitution) {
		return null;
	}

	return buildSkillBlock(metadata, substitution.body);
}

export function parseSkillInvocation(text: string): { skillName: string; rawArguments: string } | undefined {
	const match = /^\/skill:([^\s]+)(?:\s+([\s\S]*))?$/.exec(text);
	return match?.[1] ? { skillName: match[1], rawArguments: match[2]?.trim() ?? "" } : undefined;
}

/**
 * The skill name a completion item points to.
 * Covered forms: `skill:demo`, `/skill:demo` and the inline marker `$demo`.
 */
export function skillNameFromCommandValue(value: string): string | undefined {
	let command = value;
	if (command.startsWith("/")) {
		command = command.slice(1);
	}
	if (command.startsWith("$")) {
		const name = command.slice(1);
		return /^[a-z0-9-]+$/.test(name) ? name : undefined;
	}
	if (command.startsWith(SKILL_COMMAND_PREFIX)) {
		return command.slice(SKILL_COMMAND_PREFIX.length);
	}
	return undefined;
}