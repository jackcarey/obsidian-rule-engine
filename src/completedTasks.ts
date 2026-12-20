export type MissingHeading = "append" | "prepend" | "skip";

export type CompletedAction = "move" | "delete";

export interface MoveTasksOptions {
	action?: CompletedAction;
	heading: string;
	missingHeading?: MissingHeading;
	headingLevel?: number;
}

export interface MoveTasksResult {
	content: string;
	/** Number of tasks moved or deleted, not counting their children. */
	count: number;
	/** Set when there were tasks to move but the heading is missing and the option is 'skip'. */
	skipped: boolean;
}

interface Heading {
	line: number;
	level: number;
	text: string;
}

const LIST_ITEM = /^[ \t]*(?:[-*+]|\d+[.)])(?:[ \t]+|$)/;
const TASK = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[(.)\](?:[ \t]|$)/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})(.*)$/;

const isBlank = (line: string) => line.trim() === "";
const isDone = (status: string | undefined) => status === "x" || status === "X";

function indentOf(line: string): number {
	const space = /^[ \t]*/.exec(line)?.[0] ?? "";
	return space.replace(/\t/g, "    ").length;
}

/** Number of lines taken by frontmatter, including both delimiters. */
function frontmatterLength(lines: string[]): number {
	if (lines[0]?.trimEnd() !== "---") return 0;
	const end = lines.findIndex((l, i) => i > 0 && l.trimEnd() === "---");
	return end === -1 ? 0 : end + 1;
}

/** Marks frontmatter and fenced code, whose contents only look like tasks and headings. */
function findLiteralLines(lines: string[]): { literal: boolean[]; unclosed: boolean } {
	const skip = frontmatterLength(lines);
	const literal = lines.map((_, i) => i < skip);
	let fence = "";
	for (let i = skip; i < lines.length; i++) {
		const match = FENCE.exec(lines[i]!);
		const marker = match?.[1] ?? "";
		const rest = match?.[2] ?? "";
		if (fence) {
			literal[i] = true;
			if (marker.startsWith(fence) && isBlank(rest)) fence = "";
		} else if (marker && !(marker.startsWith("`") && rest.includes("`"))) {
			literal[i] = true;
			fence = marker;
		}
	}
	return { literal, unclosed: fence !== "" };
}

function findHeadings(lines: string[], literal: boolean[]): Heading[] {
	return lines.flatMap((line, i) => {
		const match = literal[i] ? null : HEADING.exec(line);
		return match ? [{ line: i, level: match[1]!.length, text: match[2]!.trim() }] : [];
	});
}

/** Index after the last line belonging to the list item at `start`. */
function blockEnd(lines: string[], literal: boolean[], start: number): number {
	const indent = indentOf(lines[start]!);
	let end = start + 1;
	for (let i = start + 1; i < lines.length; i++) {
		const line = lines[i]!;
		// Code inside the item may be blank or unindented; splitting it would break the fence.
		const insideFence = literal[i] && literal[i - 1] && end === i;
		if (insideFence || (!isBlank(line) && indentOf(line) > indent)) end = i + 1;
		else if (!isBlank(line)) break;
	}
	return end;
}

function findCompletedBlocks(
	lines: string[],
	literal: boolean[],
	isExcluded: (line: number) => boolean,
): Array<{ start: number; end: number }> {
	const blocks: Array<{ start: number; end: number }> = [];
	let parents: Array<{ indent: number; isTask: boolean }> = [];

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!;
		if (literal[i] || isBlank(line)) continue;
		const indent = indentOf(line);
		parents = parents.filter((p) => p.indent < indent);
		if (!LIST_ITEM.test(line)) continue;

		const status = TASK.exec(line)?.[1];
		if (isDone(status) && !isExcluded(i) && !parents.some((p) => p.isTask)) {
			const end = blockEnd(lines, literal, i);
			const hasOpenSubtask = lines.slice(i + 1, end).some((child, offset) => {
				const childStatus = literal[i + 1 + offset] ? undefined : TASK.exec(child)?.[1];
				// A cancelled subtask is finished with, so it shouldn't pin its parent forever.
				return childStatus !== undefined && childStatus !== "-" && !isDone(childStatus);
			});
			if (!hasOpenSubtask) blocks.push({ start: i, end });
			i = end - 1;
			continue;
		}
		parents.push({ indent, isTask: status !== undefined });
	}
	return blocks;
}

/**
 * Deletes completed tasks, or moves them under `heading` (case-insensitive,
 * first match wins), along with their indented children. Parses the text itself because cached
 * heading positions go stale when another command has just edited the file.
 */
export function moveCompletedTasks(content: string, options: MoveTasksOptions): MoveTasksResult {
	const unchanged = { content, count: 0, skipped: false };
	const eol = content.includes("\r\n") ? "\r\n" : "\n";
	const lines = content.split(/\r?\n/);
	const name = options.heading.replace(/^\s*#+\s+/, "").trim();
	const deleting = options.action === "delete";
	if (!name && !deleting) return unchanged;

	const { literal, unclosed } = findLiteralLines(lines);
	const headings = findHeadings(lines, literal);
	// Deleting has no destination, so tasks already under the heading go too.
	const target = deleting ? undefined : headings.find((h) => h.text.toLowerCase() === name.toLowerCase());
	const sectionEnd = target
		? headings.find((h) => h.line > target.line && h.level <= target.level)?.line ?? lines.length
		: 0;

	const blocks = findCompletedBlocks(
		lines,
		literal,
		(i) => !!target && i > target.line && i < sectionEnd,
	);
	if (!blocks.length) return unchanged;
	if (!deleting && !target && options.missingHeading === "skip") return { ...unchanged, skipped: true };

	const moved = blocks.flatMap(({ start, end }) => {
		const prefix = /^[ \t]*/.exec(lines[start]!)![0];
		return lines
			.slice(start, end)
			.map((l) => (l.startsWith(prefix) ? l.slice(prefix.length) : l));
	});

	const removed = new Set<number>();
	for (const { start, end } of blocks) {
		for (let i = start; i < end; i++) removed.add(i);
	}

	// Removing a block between two blank lines would otherwise leave a double gap.
	const remaining = (from: number, to: number) => {
		const out: string[] = [];
		let justRemoved = false;
		for (let i = from; i < to; i++) {
			if (removed.has(i)) {
				justRemoved = true;
				continue;
			}
			const line = lines[i]!;
			const last = out[out.length - 1];
			if (justRemoved && isBlank(line) && last !== undefined && isBlank(last)) continue;
			justRemoved = false;
			out.push(line);
		}
		return out;
	};

	let result: string[];
	if (deleting) {
		result = remaining(0, lines.length);
	} else if (target) {
		// Stop at the first subheading so tasks land under the heading itself.
		let at = (headings.find((h) => h.line > target.line)?.line ?? lines.length) - 1;
		at = Math.min(at, sectionEnd - 1);
		while (at > target.line && isBlank(lines[at]!)) at--;
		// Appending into an unterminated code block would turn the tasks into code.
		if (unclosed && literal[at] && at === lines.map(isBlank).lastIndexOf(false)) return unchanged;

		const previous = lines[at]!;
		const joinsList = at > target.line && (LIST_ITEM.test(previous) || indentOf(previous) > 0);
		const inserted = joinsList ? moved : ["", ...moved];
		let rest = remaining(at + 1, lines.length);
		// Reuse the blank line already under an empty heading instead of adding another.
		if (at === target.line && rest.length > 1 && isBlank(rest[0]!)) rest = rest.slice(1);
		if (rest[0] !== undefined && HEADING.test(rest[0])) inserted.push("");
		result = [...remaining(0, at + 1), ...inserted, ...rest];
	} else {
		const requested = Math.round(Number(options.headingLevel ?? 2));
		let level = Number.isFinite(requested) ? Math.max(1, Math.min(6, requested)) : 2;
		const first = headings[0];
		if (options.missingHeading === "prepend") {
			// Sit before the first heading, not above loose text that the new section would swallow.
			const skip = frontmatterLength(lines);
			const at = first ? first.line : lines.length;
			const before = remaining(0, at);
			const after = remaining(at, lines.length);
			// The next heading has to close the new section, so it can't be deeper.
			if (first) level = Math.max(level, first.level);
			const separator = before.length > skip && !isBlank(before[before.length - 1]!) ? [""] : [];
			const section = [`${"#".repeat(level)} ${name}`, "", ...moved];
			result = [...before, ...separator, ...section, ...(after.length ? ["", ...after] : [""])];
		} else {
			if (unclosed) return unchanged;
			const kept = remaining(0, lines.length);
			while (kept.length && isBlank(kept[kept.length - 1]!)) kept.pop();
			const separator = kept.length ? [""] : [];
			result = [...kept, ...separator, `${"#".repeat(level)} ${name}`, "", ...moved];
			if (content.endsWith("\n")) result.push("");
		}
	}

	return { content: result.join(eol), count: blocks.length, skipped: false };
}
