import { describe, it, expect, vi } from "vitest";
import { moveCompletedTasks, MoveTasksOptions } from "../../src/completedTasks";
import { moveCompleted } from "../../src/commands/moveCompletedTasks";

const doc = (...lines: string[]) => lines.join("\n");

function move(content: string, options: Partial<MoveTasksOptions> = {}) {
	return moveCompletedTasks(content, { heading: "Completed", ...options });
}

/** Asserts the output, and that running again changes nothing. */
function expectMove(input: string, expected: string, options: Partial<MoveTasksOptions> = {}) {
	const result = move(input, options);
	expect(result.content).toBe(expected);
	expect(move(result.content, options).content).toBe(expected);
	return result;
}

describe("moving under an existing heading", () => {
	it("appends completed tasks in their original order", () => {
		const result = expectMove(
			doc("- [x] one", "- [ ] two", "- [X] three", "", "## Completed", "", "- [x] old", ""),
			doc("- [ ] two", "", "## Completed", "", "- [x] old", "- [x] one", "- [X] three", ""),
		);
		expect(result.count).toBe(2);
	});

	it("fills an empty section and keeps the gap before the next heading", () => {
		expectMove(
			doc("- [x] one", "## Completed", "", "## Later", "text"),
			doc("## Completed", "", "- [x] one", "", "## Later", "text"),
		);
	});

	it("separates tasks from prose already in the section", () => {
		expectMove(
			doc("- [x] one", "## Completed", "Archive below."),
			doc("## Completed", "Archive below.", "", "- [x] one"),
		);
	});

	it("matches the heading ignoring case and closing hashes, first match wins", () => {
		expectMove(
			doc("- [x] one", "### COMPLETED ###", "", "### completed", ""),
			doc("### COMPLETED ###", "", "- [x] one", "", "### completed", ""),
		);
	});

	it("accepts a configured heading that includes hashes", () => {
		expect(move(doc("- [x] a", "## Done"), { heading: "## Done" }).content).toBe(doc("## Done", "", "- [x] a"));
	});

	it("inserts before subheadings and leaves tasks inside them alone", () => {
		expectMove(
			doc("- [x] new", "## Completed", "- [x] old", "### 2025", "- [x] older"),
			doc("## Completed", "- [x] old", "- [x] new", "", "### 2025", "- [x] older"),
		);
	});

	it("moves tasks that appear after the section", () => {
		expectMove(
			doc("## Completed", "", "## Todo", "- [x] a", "- [ ] b"),
			doc("## Completed", "", "- [x] a", "", "## Todo", "- [ ] b"),
		);
	});

	it("does not leave a double blank line behind", () => {
		expectMove(
			doc("intro", "", "- [x] a", "", "outro", "## Completed"),
			doc("intro", "", "outro", "## Completed", "", "- [x] a"),
		);
	});

	it("keeps Windows line endings", () => {
		const input = "- [x] a\r\n- [ ] b\r\n## Completed\r\n";
		expect(move(input).content).toBe("- [ ] b\r\n## Completed\r\n\r\n- [x] a\r\n");
	});
});

describe("which tasks move", () => {
	it("recognises other list markers but not custom statuses", () => {
		const result = move(doc("* [x] a", "+ [x] b", "1. [x] c", "2) [x] d", "- [-] e", "- [/] f", "- [x]no space", "## Completed"));
		expect(result.content).toBe(
			doc("- [-] e", "- [/] f", "- [x]no space", "## Completed", "", "* [x] a", "+ [x] b", "1. [x] c", "2) [x] d"),
		);
		expect(result.count).toBe(4);
	});

	it("takes indented children and notes with the task", () => {
		expectMove(
			doc("- [x] parent", "\t- [x] child", "\ta note", "", "\tmore", "- [ ] next", "## Completed"),
			doc("- [ ] next", "## Completed", "", "- [x] parent", "\t- [x] child", "\ta note", "", "\tmore"),
		);
	});

	it.each(["[ ]", "[/]", "[>]"])("keeps the whole block when a subtask is %s", (status) => {
		const input = doc("- [x] parent", `  - ${status} child`, "  - [x] sibling", "## Completed");
		expect(move(input)).toEqual({ content: input, count: 0, skipped: false });
	});

	it("moves a parent whose only unfinished subtask is cancelled", () => {
		expect(move(doc("- [x] parent", "  - [-] dropped", "## Completed")).count).toBe(1);
	});

	it("keeps a completed subtask under an open task, however deep", () => {
		const input = doc("- [ ] parent", "  - [x] child", "  - plain", "    - [x] grandchild", "## Completed");
		expect(move(input).content).toBe(input);
	});

	it("moves and outdents a task nested under a plain bullet", () => {
		expectMove(
			doc("- project", "  - [x] a", "    note", "## Completed"),
			doc("- project", "## Completed", "", "- [x] a", "  note"),
		);
	});

	it("ignores frontmatter", () => {
		const input = doc("---", "list:", "- [x] yaml", "---", "text");
		expect(move(input).content).toBe(input);
	});

	it.each(["```", "~~~~"])("ignores tasks and headings inside a %s block", (fence) => {
		const input = doc(fence, "## Completed", "- [x] code", fence, "- [x] real");
		expect(move(input).content).toBe(doc(fence, "## Completed", "- [x] code", fence, "", "## Completed", "", "- [x] real"));
	});

	it("moves a code block inside a task as one piece", () => {
		expectMove(
			doc("- [x] a", "  ```", "  - [ ] sample", "", "unindented", "  ```", "- [ ] b", "## Completed"),
			doc("- [ ] b", "## Completed", "", "- [x] a", "  ```", "  - [ ] sample", "", "unindented", "  ```"),
		);
	});

	it.each(["append", "prepend"] as const)("creates no heading when there is nothing to move (%s)", (missingHeading) => {
		const input = doc("# Title", "- [ ] a", "");
		expect(move(input, { missingHeading })).toEqual({ content: input, count: 0, skipped: false });
	});

	it("does nothing for a blank heading name", () => {
		expect(move("- [x] a", { heading: "  " }).content).toBe("- [x] a");
	});
});

describe.each([
	["emoji", "📅 2026-01-02", "✅ 2026-01-03"],
	["dataview brackets", "[due:: 2026-01-02]", "[completion:: 2026-01-03]"],
	["dataview parentheses", "(due:: 2026-01-02)", "(completion:: 2026-01-03)"],
	["dataview bare", "due:: 2026-01-02", "completion:: 2026-01-03"],
])("%s task format", (_name, due, done) => {
	const finished = `- [x] pay ${due} ${done}`;
	const open = `- [ ] file ${due}`;

	it("moves completed tasks with their metadata intact", () => {
		expectMove(doc(finished, open, "## Completed"), doc(open, "## Completed", "", finished));
	});

	it("deletes completed tasks only", () => {
		expectMove(doc(finished, open), open, { action: "delete" });
	});

	it("goes by the checkbox, not the completion date", () => {
		const input = doc(`- [ ] reopened ${done}`, "## Completed");
		expect(move(input).content).toBe(input);
		expect(move(input, { action: "delete" }).content).toBe(input);
	});
});

describe("unterminated code block", () => {
	it("never appends tasks into it", () => {
		for (const input of [doc("- [x] a", "```", "code"), doc("- [x] a", "## Completed", "```", "code")]) {
			expect(move(input).content).toBe(input);
		}
	});
});

describe("missing heading", () => {
	it("appends a new section at the end by default", () => {
		expectMove(
			doc("- [x] a", "- [ ] b", "", ""),
			doc("- [ ] b", "", "## Completed", "", "- [x] a", ""),
		);
	});

	it("uses the configured level, clamped, falling back to 2", () => {
		const heading = (headingLevel: unknown) =>
			move("- [x] a", { headingLevel: headingLevel as number }).content.split("\n")[0];
		expect(heading(4)).toBe("#### Completed");
		expect(heading("3")).toBe("### Completed");
		expect(heading(9)).toBe("###### Completed");
		expect(heading("junk")).toBe("## Completed");
	});

	it("leaves the file alone and reports it with 'skip'", () => {
		expect(move("- [x] a", { missingHeading: "skip" })).toEqual({ content: "- [x] a", count: 0, skipped: true });
	});

	it("prepends below frontmatter, above the first heading", () => {
		expectMove(
			doc("---", "a: 1", "---", "## Todo", "- [x] a", "- [ ] b"),
			doc("---", "a: 1", "---", "## Completed", "", "- [x] a", "", "## Todo", "- [ ] b"),
			{ missingHeading: "prepend" },
		);
	});

	it("prepends after loose text so the new section does not swallow it", () => {
		expectMove(
			doc("intro", "- [ ] b", "- [x] a", "## Todo"),
			doc("intro", "- [ ] b", "", "## Completed", "", "- [x] a", "", "## Todo"),
			{ missingHeading: "prepend" },
		);
	});

	it("deepens a prepended heading so the next heading still closes its section", () => {
		expectMove(
			doc("### Todo", "- [x] a"),
			doc("### Completed", "", "- [x] a", "", "### Todo"),
			{ missingHeading: "prepend" },
		);
	});

	it("prepends in a file with no headings", () => {
		expectMove(
			doc("- [ ] b", "- [x] a"),
			doc("- [ ] b", "", "## Completed", "", "- [x] a", ""),
			{ missingHeading: "prepend" },
		);
	});
});

describe("delete", () => {
	const remove = { action: "delete" } as const;

	it("removes completed tasks everywhere, including under the heading", () => {
		const result = expectMove(
			doc("- [x] a", "  - note", "- [ ] b", "", "## Completed", "", "- [x] old", ""),
			doc("- [ ] b", "", "## Completed", ""),
			remove,
		);
		expect(result.count).toBe(2);
	});

	it("follows the same subtask rules as moving", () => {
		const input = doc("- [x] parent", "  - [ ] child", "- [ ] open", "  - [x] done", "```", "- [x] code", "```");
		expect(move(input, remove)).toEqual({ content: input, count: 0, skipped: false });
	});

	it("never creates a heading, whatever the heading settings say", () => {
		expectMove("- [x] a\n- [ ] b\n", "- [ ] b\n", { ...remove, heading: "", missingHeading: "skip" });
	});

	it.each([
		["- [ ] a\n- [x] b\n", "- [ ] a\n"],
		["- [ ] a\r\n- [x] b\r\n", "- [ ] a\r\n"],
		["- [ ] a\n- [x] b", "- [ ] a"],
		["- [x] a\n", ""],
	])("keeps the trailing newline as it was (%j)", (input, expected) => {
		expect(move(input, remove).content).toBe(expected);
	});

	it("still works with an unterminated code block", () => {
		expect(move(doc("- [x] a", "```", "code"), remove).content).toBe(doc("```", "code"));
	});
});

describe("command", () => {
	function setup(content: string, params: Record<string, unknown> = {}, enabled = true) {
		const file = { path: "a.md", extension: "md" };
		const state = { content };
		const process = vi.fn(async (_file: unknown, fn: (data: string) => string) => {
			state.content = fn(state.content);
		});
		const plugin = {
			app: {
				workspace: { getActiveFile: () => file },
				vault: { read: async () => state.content, process },
			},
			getCommandConfig: () => ({ enabled, params }),
			notify: vi.fn(),
			debug: vi.fn(),
		};
		const command = moveCompleted(plugin as never);
		return { command, plugin, process, state, file };
	}

	// The command starts async work without returning it.
	const settle = () => new Promise((resolve) => window.setTimeout(resolve));

	it("moves tasks with the default settings and says how many", async () => {
		const { command, plugin, state } = setup("- [x] a");
		expect(command.checkCallback?.(false)).toBe(true);
		await settle();
		expect(state.content).toBe("## Completed\n\n- [x] a");
		expect(plugin.notify).toHaveBeenCalledWith('Moved 1 completed task to "Completed"');
	});

	it("deletes when the action is delete", async () => {
		const { command, plugin, state } = setup("- [x] a\n- [x] b\n- [ ] c", { action: "delete" });
		command.checkCallback?.(false);
		await settle();
		expect(state.content).toBe("- [ ] c");
		expect(plugin.notify).toHaveBeenCalledWith("Deleted 2 completed tasks");
	});

	it("moves, rather than deletes, for an unrecognised action", async () => {
		const { command, state } = setup("- [x] a", { action: "Delete please" });
		command.checkCallback?.(false);
		await settle();
		expect(state.content).toContain("- [x] a");
	});

	it("does not write when there is nothing to move", async () => {
		const { command, process } = setup("- [ ] a");
		command.checkCallback?.(false);
		await settle();
		expect(process).not.toHaveBeenCalled();
	});

	it("notifies and does not write when skipping a missing heading", async () => {
		const { command, plugin, process } = setup("- [x] a", { missingHeading: "skip", heading: "Done" });
		command.checkCallback?.(false);
		await settle();
		expect(process).not.toHaveBeenCalled();
		expect(plugin.notify).toHaveBeenCalledWith('Heading "Done" not found, no tasks moved');
	});

	it("does nothing when disabled", async () => {
		const { command, process } = setup("- [x] a", {}, false);
		expect(command.checkCallback?.(false)).toBe(false);
		await settle();
		expect(process).not.toHaveBeenCalled();
	});

	it("is only available for markdown files", () => {
		const { command, file } = setup("");
		expect(command.checkCallback?.(true)).toBe(true);
		file.extension = "canvas";
		expect(command.checkCallback?.(true)).toBe(false);
	});
});
