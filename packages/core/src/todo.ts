/**
 * The dashboard's To do list (MR-475): one list of what wants attention, so nothing nags from its own corner. It holds bank
 * problems (the admin's), the warning flags, the reminders that are due, the yearly Social Security ask and the payments that need
 * a note. It only puts in order what other rules worked out: no money maths, and nothing is judged again here.
 */

import type { JobHealthLine } from "./dashboard.ts";
import type { Flag } from "./flags/types.ts";
import { formatMoment } from "./format.ts";
import type { FlagsReminderRow } from "./reminders.ts";
import type { RetirementReminder } from "./retirement/reminder.ts";

/** The card's name. */
export const TODO_TITLE = "To do";
/** What the card says when there is nothing on it. */
export const TODO_EMPTY_TEXT = "Nothing to do.";
/** What the Bank status card says in place of its warnings while the To do card is carrying them. */
export const TODO_POINTER_TEXT = "Something needs a look. It is on the To do list.";

/** The bank's row: what is wrong or waiting, and the way to the page that fixes it. */
export interface TodoBankRow {
	readonly title: "Bank";
	/** High when the pulls are unhealthy (the numbers may be wrong); medium when entries only wait for an answer. */
	readonly severity: "high" | "medium";
	readonly lines: readonly string[];
	/** "Open Reconcile". */
	readonly linkText: string;
}

/** The Settings rows that want filling in or fixing, in the warnings' own words. */
export interface TodoSettingsRow {
	readonly title: "Settings";
	readonly lines: readonly string[];
}

/** The warnings that are about the bank pulls, not the Settings rows. */
const pullWarnings = (health: JobHealthLine): readonly string[] =>
	health.warnings.filter((w) => !(health.settings ?? []).includes(w));

/**
 * The bank's to-do, the admin's only (a Member can't fix it): the pull warnings with the last good pull, then how many entries
 * wait on the Reconcile page (`needsCount`). None of either is no row. The page's name is the link's own, so a renamed page
 * reads right.
 */
export function bankTodo(
	health: JobHealthLine,
	needsCount: number,
	isAdmin: boolean,
): TodoBankRow | undefined {
	if (!isAdmin) return undefined;
	const page = health.reconcile.label;
	const warnings = pullWarnings(health);
	const last = health.lastGood === undefined ? [] : [`The last good pull ${formatMoment(health.lastGood)}.`];
	const lines = [
		...(warnings.length === 0 ? [] : [[...warnings, ...last].join(" ")]),
		...(needsCount > 0
			? [`${String(needsCount)} ${needsCount === 1 ? "item needs" : "items need"} you on ${page}.`]
			: []),
	];
	if (lines.length === 0) return undefined;
	return {
		title: "Bank",
		severity: warnings.length === 0 ? "medium" : "high",
		lines,
		linkText: `Open ${page}`,
	};
}

/** The Settings to-do, the admin's only: what the Bank status line would have said about the Settings rows. */
export function settingsTodo(health: JobHealthLine, isAdmin: boolean): TodoSettingsRow | undefined {
	const lines = health.settings ?? [];
	return !isAdmin || lines.length === 0 ? undefined : { title: "Settings", lines };
}

/** One row of the list. `key` is unique within it. */
export type TodoRow =
	| { readonly kind: "bank"; readonly key: "bank"; readonly bank: TodoBankRow }
	| { readonly kind: "settings"; readonly key: "settings"; readonly settings: TodoSettingsRow }
	| { readonly kind: "flag"; readonly key: string; readonly flag: Flag }
	| { readonly kind: "reminder"; readonly key: string; readonly reminder: FlagsReminderRow }
	| { readonly kind: "retirement"; readonly key: "retirement"; readonly nudge: RetirementReminder }
	| { readonly kind: "needs-note"; readonly key: "needs-note"; readonly text: string };

/** What the list is made of; anything not read (or not there) is left out. */
export interface TodoInput {
	readonly bank?: TodoBankRow | undefined;
	readonly settings?: TodoSettingsRow | undefined;
	/** The open flags, already highest first (`flagsFor`). */
	readonly flags?: readonly Flag[] | undefined;
	/** The due reminders, already oldest first (`dueRemindersForFlags`). */
	readonly reminders?: readonly FlagsReminderRow[] | undefined;
	readonly nudge?: RetirementReminder | undefined;
	/** `NeedsNoteLine.text`: "" when no payment needs a note. */
	readonly needsNote?: string | undefined;
}

/**
 * The list, most urgent first: the bank and the Settings rows (nothing else can be trusted while they are wrong), the "Check
 * soon" flags, what has a date (the January ask, then the reminders), the other flags, and the payments that need a note.
 */
export function todoRows(input: TodoInput): TodoRow[] {
	const flags = input.flags ?? [];
	const flagRow = (flag: Flag): TodoRow => ({ kind: "flag", key: flag.id, flag });
	return [
		...(input.bank === undefined ? [] : [{ kind: "bank", key: "bank", bank: input.bank } as const]),
		...(input.settings === undefined
			? []
			: [{ kind: "settings", key: "settings", settings: input.settings } as const]),
		...flags.filter((f) => f.severity === "high").map(flagRow),
		...(input.nudge === undefined
			? []
			: [{ kind: "retirement", key: "retirement", nudge: input.nudge } as const]),
		...(input.reminders ?? []).map((reminder): TodoRow => ({ kind: "reminder", key: reminder.id, reminder })),
		...flags.filter((f) => f.severity !== "high").map(flagRow),
		...(input.needsNote === undefined || input.needsNote === ""
			? []
			: [{ kind: "needs-note", key: "needs-note", text: input.needsNote } as const]),
	];
}
