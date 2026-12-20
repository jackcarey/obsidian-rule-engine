import { getFileProperty } from './consts';
import type { PropertyDef } from './types';

export type TaskDateFormat = 'emoji' | 'dataview';

// The only built-in properties that hold a date.
const FILE_DATE_FIELDS = ['file.ctime', 'file.mtime'] as const;

const OPEN_TASK = /^\s*-\s\[ \]\s/;
// [due:: x], (due:: x) or bare due:: x
const DATAVIEW_DUE = /(^|[\s[(])due::/;

/** Local YYYY-MM-DD; toISOString would shift the day for users far from UTC. */
export function formatLocalDate(ms: number): string {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Skips tasks dated in either format, so switching format never doubles up. */
export function withDueDate(line: string, date: string, format: TaskDateFormat = 'emoji'): string {
    if (!OPEN_TASK.test(line) || line.includes('📅') || DATAVIEW_DUE.test(line)) return line;
    return `${line.trimEnd()}${format === 'dataview' ? ` [due:: ${date}]` : ` 📅 ${date}`}`;
}

export function getDateFieldOptions(properties: PropertyDef[]): PropertyDef[] {
    return properties.filter(p => !getFileProperty(p.key) || (FILE_DATE_FIELDS as readonly string[]).includes(p.key));
}

export function readDateField(
    fieldKey: string,
    frontmatter: Record<string, unknown> | undefined,
    stat: { ctime: number; mtime: number },
): string {
    // File times live on the file itself, so a frontmatter lookup would silently miss them.
    if (fieldKey === 'file.ctime') return formatLocalDate(stat.ctime);
    if (fieldKey === 'file.mtime') return formatLocalDate(stat.mtime);
    const value = frontmatter?.[fieldKey] as string | undefined;
    return value ? String(value) : '';
}
