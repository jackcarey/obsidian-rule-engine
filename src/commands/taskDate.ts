import { addOverrideHint } from "commandSettingsModal";
import { GetCommandFn } from "commands";
import { Editor, MarkdownView, MarkdownFileInfo } from "obsidian";
import { addPropertyInput } from "propertyInput";
import { formatLocalDate, getDateFieldOptions, readDateField, TaskDateFormat, withDueDate } from "taskDates";

export const TASK_DATE_ID = 'apply-task-due-date';
export interface TaskDateParams extends Record<string, unknown> {
    frontmatterField?: string;
    parseTitle?: boolean;
    format?: TaskDateFormat;
}

export const taskDate: GetCommandFn<TaskDateParams> = (plugin) => ({
    id: TASK_DATE_ID,
    name: 'Fill task due dates',
    description: 'The due date will always fall back to the last modified time of the file if the field or title are not parsed.',
    settingCallback: (currentConfig, saveFn) => {
        const params = currentConfig.params;
        return [
            {
                name: 'Frontmatter field',
                desc: 'Parse the date from a frontmatter field',
                render: (setting) => {
                    addPropertyInput(setting, plugin, {
                        value: params.frontmatterField ?? '',
                        placeholder: 'due',
                        properties: getDateFieldOptions(plugin.scanVaultProperties()),
                        onChange: (field) => {
                            saveFn({ params: { frontmatterField: field } }).catch(e => plugin.debug(e));
                        },
                    });
                    addOverrideHint(setting, TASK_DATE_ID, 'frontmatterField');
                },
            },
            {
                name: 'Parse from title',
                desc: 'If a date cannot be found in frontmatter, should one be parsed from the title (in yyyy-mm-dd format)?',
                control: { type: 'toggle', key: 'parseTitle' },
            },
            {
                name: 'Format',
                desc: 'Emoji adds "📅 date". Dataview adds "[due:: date]". Tasks with either are always skipped.',
                control: {
                    type: 'dropdown',
                    key: 'format',
                    defaultValue: 'emoji',
                    options: { emoji: 'Emoji (📅)', dataview: 'Dataview ([due:: ])' },
                },
            },
        ];
    },
    editorCallback: (editor: Editor, view: MarkdownView | MarkdownFileInfo) => {
        const file = view.file;
        if (!file) {
            plugin.debug('taskDate: no file, skipping');
            return;
        }

        const cache = plugin?.app.metadataCache.getFileCache(file);
        const config = plugin?.getCommandConfig<TaskDateParams>(TASK_DATE_ID);
        if (!config?.enabled) {
            plugin.debug('taskDate: command disabled, skipping');
            return;
        }

        let dateSource = 'frontmatter';
        const fieldKey = config.params.frontmatterField || 'due';
        let dtStr = readDateField(fieldKey, cache?.frontmatter, file.stat);

        const titleMatch = file.basename.match(/\d{4}-\d{2}-\d{2}/);
        if (!dtStr.length && config.params.parseTitle && titleMatch?.length) {
            dtStr = titleMatch[0];
            dateSource = 'title';
        }

        if (!dtStr?.length) {
            dtStr = formatLocalDate(file.stat.mtime);
            dateSource = 'file modified time';
        }

        const format: TaskDateFormat = config.params.format === 'dataview' ? 'dataview' : 'emoji';
        plugin.debug(`taskDate: format=${format}, date=${dtStr} (${dateSource})`);

        // Per-line edits keep the cursor and undo history intact; bottom-up so line numbers stay valid.
        let changed = 0;
        for (let i = editor.lineCount() - 1; i >= 0; i--) {
            const old = editor.getLine(i);
            const next = withDueDate(old, dtStr, format);
            if (next === old) continue;
            changed++;
            editor.replaceRange(next, { line: i, ch: 0 }, { line: i, ch: old.length });
        }
        plugin.debug(`taskDate: ${changed} line(s) changed`);
    }
});