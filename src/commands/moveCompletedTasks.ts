import type { GetCommandFn } from "commands";
import { CompletedAction, MissingHeading, moveCompletedTasks } from "completedTasks";
import type ObsidianRuleEnginePlugin from "main";
import type { SettingGroupItem, TFile } from "obsidian";

export const MOVE_COMPLETED_ID = "move-completed-tasks";

export interface MoveCompletedParams extends Record<string, unknown> {
	action?: CompletedAction;
	heading?: string;
	missingHeading?: MissingHeading;
	headingLevel?: number;
}

const DEFAULT_HEADING = "Completed";
const DEFAULT_HEADING_LEVEL = 2;

export const moveCompleted: GetCommandFn<MoveCompletedParams> = (plugin) => ({
	id: MOVE_COMPLETED_ID,
	name: "Move completed tasks",
	description: "Moves completed tasks in the active file under a heading, or deletes them.",
	settingCallback: (): SettingGroupItem[] => [
		{
			name: "Action",
			desc: "Delete removes every completed task in the file, including those under the heading. The settings below only apply to moving.",
			control: {
				type: "dropdown",
				key: "action",
				defaultValue: "move",
				options: { move: "Move under a heading", delete: "Delete" },
			},
		},
		{
			name: "Heading",
			desc: "Completed tasks are moved under this heading.",
			control: { type: "text", key: "heading", defaultValue: DEFAULT_HEADING },
		},
		{
			name: "If the heading is missing",
			desc: "Where to create it, or whether to leave the file unchanged.",
			control: {
				type: "dropdown",
				key: "missingHeading",
				defaultValue: "append",
				options: {
					append: "Create at the end of the file",
					prepend: "Create at the top of the file",
					skip: "Do nothing",
				},
			},
		},
		{
			name: "Missing heading level",
			desc: "Heading level to use when the heading has to be created (1-6).",
			control: {
				type: "number",
				key: "headingLevel",
				defaultValue: DEFAULT_HEADING_LEVEL,
				min: 1,
				max: 6,
			},
		},
	],
	checkCallback: (checking: boolean) => {
		const file = plugin?.app.workspace.getActiveFile();
		if (checking) {
			return !!plugin && !!file && file.extension === "md";
		}
		if (!plugin || !file || file.extension !== "md") return false;

		const config = plugin.getCommandConfig<MoveCompletedParams>(MOVE_COMPLETED_ID);
		if (!config?.enabled) return false;

		void runMoveCompleted(plugin, file, config.params);
		return true;
	},
});

async function runMoveCompleted(
	plugin: ObsidianRuleEnginePlugin,
	file: TFile,
	params: MoveCompletedParams,
): Promise<void> {
	const options = {
		// Anything unrecognised must fall back to the non-destructive action.
		action: params.action === "delete" ? "delete" as const : "move" as const,
		heading: String(params.heading ?? "").trim() || DEFAULT_HEADING,
		missingHeading: params.missingHeading ?? "append",
		headingLevel: params.headingLevel ?? DEFAULT_HEADING_LEVEL,
	};

	try {
		// Read first: process() would touch the file even when nothing changes.
		const preview = moveCompletedTasks(await plugin.app.vault.read(file), options);
		if (preview.skipped) {
			plugin.notify(`Heading "${options.heading}" not found, no tasks moved`);
			return;
		}
		if (!preview.count) {
			plugin.debug("moveCompletedTasks: nothing to move");
			return;
		}

		let count = 0;
		await plugin.app.vault.process(file, (data) => {
			const result = moveCompletedTasks(data, options);
			count = result.count;
			return result.content;
		});
		const tasks = `${count} completed task${count === 1 ? "" : "s"}`;
		plugin.notify(
			options.action === "delete" ? `Deleted ${tasks}` : `Moved ${tasks} to "${options.heading}"`,
		);
	} catch (e) {
		plugin.debug(e);
	}
}
