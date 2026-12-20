import type { Page } from "@playwright/test";
import { expect, openNote, test } from "./fixtures";

const COMMAND_ID = "move-completed-tasks";
const TASK_DATE_ID = "apply-task-due-date";
const NOTE = "completed-tasks.md";

type CommandParams = Record<string, unknown>;

async function setContent(page: Page, content: string): Promise<void> {
	await page.evaluate(
		async ({ name, content }) => {
			const app = window.app as unknown as {
				vault: {
					getMarkdownFiles(): Array<{ name: string }>;
					create(path: string, data: string): Promise<unknown>;
					modify(file: unknown, data: string): Promise<void>;
				};
			};
			const file = app.vault.getMarkdownFiles().find((f) => f.name === name);
			if (file) await app.vault.modify(file, content);
			else await app.vault.create(`Notes/${name}`, content);
		},
		{ name: NOTE, content },
	);
	// Let an open editor pick the new content up before a command reads or edits it.
	await page.waitForTimeout(800);
}

async function getContent(page: Page): Promise<string> {
	return page.evaluate(async (name) => {
		const file = window.app.vault.getMarkdownFiles().find((f) => f.name === name);
		const app = window.app as unknown as { vault: { read(f: unknown): Promise<string> } };
		return app.vault.read(file);
	}, NOTE);
}

async function configure(page: Page, commandId: string, enabled: boolean, params: CommandParams = {}): Promise<void> {
	await page.evaluate(
		async ({ commandId, enabled, params }) => {
			const plugin = window.app.plugins.plugins["rule-engine"] as unknown as {
				updateCommandConfig(id: string, cfg: { enabled: boolean; params: CommandParams }): Promise<void>;
			};
			await plugin.updateCommandConfig(commandId, { enabled, params });
		},
		{ commandId, enabled, params },
	);
}

async function run(page: Page, params: CommandParams, content: string): Promise<void> {
	await setContent(page, content);
	// Params persist between tests, so every run states all of them.
	await configure(page, COMMAND_ID, true, {
		action: "move",
		heading: "Completed",
		missingHeading: "append",
		headingLevel: 2,
		...params,
	});
	await openNote(page, NOTE);
	const ok = await page.evaluate((id) => {
		const app = window.app as unknown as { commands: { executeCommandById(id: string): boolean } };
		return app.commands.executeCommandById(`rule-engine:${id}`);
	}, COMMAND_ID);
	expect(ok).toBe(true);
}

test.afterEach(async ({ page }) => {
	await configure(page, COMMAND_ID, false);
	await configure(page, TASK_DATE_ID, false);
});

const TASKS = [
	"- [x] emoji 📅 2026-01-02 ✅ 2026-01-03",
	"- [x] dataview [due:: 2026-01-02] [completion:: 2026-01-03]",
	"- [ ] open 📅 2026-01-02",
	"",
	"## Completed",
	"",
].join("\n");

test("moves completed tasks of both formats under the heading", async ({ page }) => {
	await run(page, {}, TASKS);

	await expect.poll(() => getContent(page)).toBe(
		[
			"- [ ] open 📅 2026-01-02",
			"",
			"## Completed",
			"",
			"- [x] emoji 📅 2026-01-02 ✅ 2026-01-03",
			"- [x] dataview [due:: 2026-01-02] [completion:: 2026-01-03]",
			"",
		].join("\n"),
	);
});

test("deletes completed tasks of both formats", async ({ page }) => {
	await run(page, { action: "delete" }, TASKS);

	await expect.poll(() => getContent(page)).toBe("- [ ] open 📅 2026-01-02\n\n## Completed\n");
});

test("creates a missing heading at the end", async ({ page }) => {
	await run(page, {}, "# Title\n\n- [x] a\n- [ ] b\n");

	await expect.poll(() => getContent(page)).toBe("# Title\n\n- [ ] b\n\n## Completed\n\n- [x] a\n");
});

test("creates a missing heading at the top, below frontmatter", async ({ page }) => {
	await run(page, { missingHeading: "prepend" }, "---\na: 1\n---\n# Title\n\n- [x] a\n");

	await expect.poll(() => getContent(page)).toMatch(/^---\na: 1\n---\n## Completed\n\n- \[x\] a\n\n# Title\n/);
});

test("leaves the file alone when set to skip a missing heading", async ({ page }) => {
	await run(page, { missingHeading: "skip" }, "- [x] a\n");
	await page.waitForTimeout(1500);

	expect(await getContent(page)).toBe("- [x] a\n");
});

// Fill task due dates edits the editor while this command writes the file, so
// running both from one rule must not let either overwrite the other.
for (const [format, due] of [["emoji", /📅 \d{4}-\d{2}-\d{2}/], ["dataview", /\[due:: \d{4}-\d{2}-\d{2}\]/]] as const) {
	for (const action of ["move", "delete"] as const) {
		test(`keeps both changes when a rule fills ${format} due dates and then runs ${action}`, async ({ page }) => {
			await setContent(page, "- [x] done\n- [ ] open\n\n## Completed\n");
			await configure(page, TASK_DATE_ID, true, { format });
			await configure(page, COMMAND_ID, true, { action, heading: "Completed" });

			await page.evaluate(
				async ({ name, ids }) => {
					const plugin = window.app.plugins.plugins["rule-engine"] as unknown as {
						executeCommands(mode: string, ids: string[], file?: unknown, leaf?: unknown): Promise<void>;
					};
					const workspace = window.app.workspace as unknown as {
						getLeaf(a: string, b: string): { setGroup(id: string): void; detach(): void };
					};
					const file = window.app.vault.getMarkdownFiles().find((f) => f.name === name);
					const leaf = workspace.getLeaf("split", "vertical");
					leaf.setGroup("ore-leaf-group");
					try {
						await plugin.executeCommands("file", ids, file, leaf);
						// Outlast Obsidian's delayed editor save before the leaf closes.
						await new Promise((resolve) => window.setTimeout(resolve, 3000));
					} finally {
						leaf.detach();
					}
				},
				{ name: NOTE, ids: [TASK_DATE_ID, COMMAND_ID].map((id) => `rule-engine:${id}`) },
			);
			await page.waitForTimeout(1000);

			const content = await getContent(page);
			expect(content).toMatch(due);
			const [before, after] = content.split("## Completed");
			expect(before).toContain("- [ ] open");
			expect(before).not.toContain("done");
			if (action === "move") expect(after).toContain("- [x] done");
			else expect(content).not.toContain("done");
		});
	}
}
