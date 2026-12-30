/**
 * Free-form reminders (MR-471 to MR-474): a line of plain text and a day, tied to no bill or charge ("cancel the trial on the 28th",
 * "call the insurance guy Friday"). The household shares one list. Anyone signed in adds, changes, ticks off or removes a reminder.
 *
 * When the day arrives, Bob says so twice: in the app (the Reminders page, with a count beside its name in the sidebar) and once in the
 * household's Discord channel (`remindersToPing`, `reminderPingText`). A reminder that is still open after its day stays on the page as
 * overdue until someone ticks it off or removes it.
 *
 * Pure: the rows and today's day come in; nothing is written here. The Worker stores what a check passes (`reminderSaveCheck`,
 * `reminderDoneCheck`, `reminderRemoveCheck`), and the page draws `remindersPage`. No money is involved.
 */

import { addDays, compareDates, daysBetween, isIsoDate, type IsoDate } from "./dates.ts";
import { formatDay } from "./format.ts";

/** A reminder as stored. */
export interface Reminder {
	readonly id: string;
	readonly text: string;
	/** The day it is for, in the household's time zone. */
	readonly date: IsoDate;
	/** Ticked off. */
	readonly done: boolean;
	/** Who added it (a person id). */
	readonly createdBy: string;
}

/** What the page reads: the household's day (its time zone's today) and the list. */
export interface RemindersData {
	readonly today: IsoDate;
	readonly reminders: readonly Reminder[];
}

/** A reminder with whether Bob has already pinged for it (the Worker's own column; the page never reads it). */
export interface PingCandidate extends Reminder {
	readonly notified: boolean;
}

/** The most characters a reminder's text may have. */
export const REMINDER_TEXT_MAX = 200;
/** How many reminders may be on the list at once, done or not. */
export const REMINDER_MAX_ACTIVE = 200;
/** How far ahead a day may be set: two years. */
export const REMINDER_AHEAD_DAYS = 730;
/** The most reminders one Discord message lists; the rest are counted. */
export const REMINDER_PING_MAX_LISTED = 5;

const NOT_PLAIN_TEXT = /[\p{C}\p{Zl}\p{Zp}]/u;

// ---------------------------------------------------------------------------------------------------------------
// The form

/** A field of the reminder form. */
export type ReminderField = "text" | "date";

/** The fields in the order the form shows them: the first with a mistake gets focus. */
export const REMINDER_FIELD_ORDER: readonly ReminderField[] = ["text", "date"];

/** The form's mistakes in words, by field. */
export type ReminderErrors = Readonly<Partial<Record<ReminderField, string>>>;

/** What was typed. `id` and `basis` are set when changing a row. */
export interface ReminderFormInput {
	readonly id?: string;
	readonly basis?: string;
	readonly text: string;
	/** A day as YYYY-MM-DD, or "" for none. */
	readonly date: string;
}

/** The write: the row's fields, tidied. `id` and `basis` name the row to change (none = a new row). */
export interface ReminderSaveRequest {
	readonly id?: string;
	readonly basis?: string;
	readonly text: string;
	readonly date: IsoDate;
}

/** The fields a save changes, as the Worker stores and compares them. */
export interface ReminderFields {
	readonly text: string;
	readonly date: IsoDate;
}

/** The Add form as it opens. */
export const reminderBlankForm = (): ReminderFormInput => ({ text: "", date: "" });

/** The part of a row a save can change. */
export const reminderFieldsOf = (reminder: Reminder): ReminderFields => ({
	text: reminder.text,
	date: reminder.date,
});

/** What a page read: it changes when the words, the day or the tick does, so a save from a page that is out of date is refused. */
export const reminderBasis = (reminder: Reminder): string =>
	JSON.stringify([reminder.text, reminder.date, reminder.done]);

/** The form filled from a saved row (with its `id` and `basis`). */
export const reminderFormFor = (reminder: Reminder): ReminderFormInput => ({
	id: reminder.id,
	basis: reminderBasis(reminder),
	text: reminder.text,
	date: reminder.date,
});

/** Spaces trimmed and every run of whitespace made one space. */
export const tidyReminderText = (text: string): string => text.trim().replace(/\s+/gu, " ");

/** The typed form checked: the request to send, or each mistake and where focus goes. */
export type ReminderFormCheck =
	| { readonly ok: true; readonly request: ReminderSaveRequest }
	| { readonly ok: false; readonly errors: ReminderErrors; readonly first: ReminderField };

const firstOf = (errors: ReminderErrors): ReminderField | undefined =>
	REMINDER_FIELD_ORDER.find((field) => Object.keys(errors).includes(field));

/** The mistakes in the form's order, so the first one is the first entry. */
const inFormOrder = (errors: ReminderErrors): ReminderErrors =>
	Object.fromEntries(
		REMINDER_FIELD_ORDER.flatMap((field) => Object.entries(errors).filter(([key]) => key === field)),
	);

/**
 * Every mistake in a reminder, each on its own field. A day before today is refused unless it is the day the saved row already has
 * (a reminder whose day has gone by can still be saved, to change its words or give it a new day).
 */
function fieldErrors(
	text: string,
	date: string,
	today: IsoDate,
	current: Reminder | undefined,
): ReminderErrors {
	const errors: Partial<Record<ReminderField, string>> = {};
	if (text === "") errors.text = "Enter what to remember, like Cancel the trial.";
	else if (NOT_PLAIN_TEXT.test(text)) errors.text = "Use plain text.";
	else if (Array.from(text).length > REMINDER_TEXT_MAX) {
		errors.text = `Use at most ${String(REMINDER_TEXT_MAX)} characters.`;
	}
	if (date === "") errors.date = "Pick the day it is for.";
	else if (!isIsoDate(date)) errors.date = "Pick a real day.";
	else if (compareDates(date, today) < 0 && date !== current?.date) {
		errors.date = "Pick today or a later day.";
	} else if (daysBetween(today, date) > REMINDER_AHEAD_DAYS) {
		errors.date = "Pick a day within two years.";
	}
	return errors;
}

/**
 * Checks what was typed before anything is sent: each mistake on its own field, in the form's order. A good form comes back as the
 * request to send, with the words tidied.
 */
export function reminderFormCheck(
	input: ReminderFormInput,
	today: IsoDate,
	current?: Reminder,
): ReminderFormCheck {
	const text = tidyReminderText(input.text);
	const date = input.date.trim();
	const errors = fieldErrors(text, date, today, current);
	const first = firstOf(errors);
	if (first !== undefined || !isIsoDate(date)) {
		return { ok: false, errors: inFormOrder(errors), first: first ?? "date" };
	}
	return {
		ok: true,
		request: {
			...(input.id === undefined ? {} : { id: input.id }),
			...(input.basis === undefined ? {} : { basis: input.basis }),
			text,
			date,
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Saving, ticking off and removing

/** Said when the row is no longer on the list. */
export const REMINDER_GONE_WORDS = "That reminder isn't there any more. The list has been read again.";
/** Said when the row changed while it was open. */
export const REMINDER_STALE_WORDS =
	"That reminder changed while you had it open. The list has been read again; check it and try again.";
/** Said when a new row would pass the list's limit. */
export const REMINDER_FULL_WORDS = `The list holds at most ${String(REMINDER_MAX_ACTIVE)} reminders. Remove one first.`;

/** What a good save does to the list. */
export type ReminderPlan =
	| { readonly kind: "create"; readonly fields: ReminderFields }
	| {
			readonly kind: "edit";
			readonly id: string;
			readonly before: ReminderFields;
			readonly fields: ReminderFields;
	  }
	| { readonly kind: "same"; readonly id: string };

/** `reminderSaveCheck`'s answer: the plan to persist, or why not. */
export type ReminderSaveCheck =
	| { readonly ok: true; readonly plan: ReminderPlan }
	| {
			readonly ok: false;
			readonly kind: "refused";
			readonly errors: ReminderErrors;
			readonly first: ReminderField;
	  }
	| { readonly ok: false; readonly kind: "gone" | "stale" | "full"; readonly message: string };

/**
 * Decides a save on the household's own rows (the Worker runs it, whatever the page checked). A new row is refused past
 * {@link REMINDER_MAX_ACTIVE}. A change names the row and what the page read of it (`basis`): a row that is gone is `gone`, one that has
 * changed since is `stale`. A change that matches the row says `same` and writes nothing. Anyone signed in may change any row.
 */
export function reminderSaveCheck(
	reminders: readonly Reminder[],
	request: ReminderSaveRequest,
	today: IsoDate,
): ReminderSaveCheck {
	const current = request.id === undefined ? undefined : reminders.find((r) => r.id === request.id);
	// Tidied again here: the Worker never trusts that the page did it, and a blank text must not reach the table.
	const fields: ReminderFields = { text: tidyReminderText(request.text), date: request.date };
	const errors = fieldErrors(fields.text, fields.date, today, current);
	const first = firstOf(errors);
	if (first !== undefined) return { ok: false, kind: "refused", errors, first };
	if (request.id === undefined) {
		if (reminders.length >= REMINDER_MAX_ACTIVE) {
			return { ok: false, kind: "full", message: REMINDER_FULL_WORDS };
		}
		return { ok: true, plan: { kind: "create", fields } };
	}
	if (current === undefined) return { ok: false, kind: "gone", message: REMINDER_GONE_WORDS };
	if (request.basis !== reminderBasis(current)) {
		return { ok: false, kind: "stale", message: REMINDER_STALE_WORDS };
	}
	const before = reminderFieldsOf(current);
	if (before.text === fields.text && before.date === fields.date) {
		return { ok: true, plan: { kind: "same", id: current.id } };
	}
	return { ok: true, plan: { kind: "edit", id: current.id, before, fields } };
}

/** Ticking a reminder off, or back. */
export interface ReminderDoneRequest {
	readonly id: string;
	/** Tick it off (true) or put it back on the list (false). */
	readonly done: boolean;
}

/** Whether a tick can be made and whether it changes anything. */
export type ReminderDoneCheck =
	| { readonly ok: true; readonly done: boolean; readonly changed: boolean }
	| { readonly ok: false; readonly kind: "gone"; readonly message: string };

/** Decides a tick or an un-tick. Ticking what is already ticked is fine and writes nothing (`changed` false). */
export function reminderDoneCheck(
	reminders: readonly Reminder[],
	request: ReminderDoneRequest,
): ReminderDoneCheck {
	const current = reminders.find((r) => r.id === request.id);
	if (current === undefined) return { ok: false, kind: "gone", message: REMINDER_GONE_WORDS };
	return { ok: true, done: request.done, changed: current.done !== request.done };
}

/** Whether a remove can be made. */
export type ReminderRemoveCheck =
	{ readonly ok: true } | { readonly ok: false; readonly kind: "gone"; readonly message: string };

/** Decides a remove: the row has to be on the list. */
export function reminderRemoveCheck(reminders: readonly Reminder[], id: string): ReminderRemoveCheck {
	return reminders.some((r) => r.id === id)
		? { ok: true }
		: { ok: false, kind: "gone", message: REMINDER_GONE_WORDS };
}

// ---------------------------------------------------------------------------------------------------------------
// When the day arrives

/** Where a reminder stands against today (MR-472). */
export type ReminderStatus = "upcoming" | "due" | "overdue" | "done";

/** Done wins; otherwise today is `due`, an earlier day `overdue` and a later one `upcoming`. */
export function reminderStatus(reminder: Pick<Reminder, "date" | "done">, today: IsoDate): ReminderStatus {
	if (reminder.done) return "done";
	const order = compareDates(reminder.date, today);
	if (order < 0) return "overdue";
	return order === 0 ? "due" : "upcoming";
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** The status in words: "Due today", "Overdue by 3 days", "Due tomorrow", "Due in 5 days", "Done". */
export function reminderStatusText(reminder: Pick<Reminder, "date" | "done">, today: IsoDate): string {
	switch (reminderStatus(reminder, today)) {
		case "done":
			return "Done";
		case "due":
			return "Due today";
		case "overdue":
			return `Overdue by ${plural(daysBetween(reminder.date, today), "day", "days")}`;
		case "upcoming": {
			const days = daysBetween(today, reminder.date);
			return days === 1 ? "Due tomorrow" : `Due in ${String(days)} days`;
		}
	}
}

/** The reminders Bob should ping for now: open, not yet pinged and due today or earlier. Oldest day first. */
export function remindersToPing(candidates: readonly PingCandidate[], today: IsoDate): PingCandidate[] {
	return candidates.filter((r) => !r.done && !r.notified && compareDates(r.date, today) <= 0).toSorted(byDay);
}

/**
 * The Discord message for the reminders that just came due: one line each ("Today: ..." or "Overdue since Fri, Dec 4: ..."), at most
 * {@link REMINDER_PING_MAX_LISTED} of them, the rest counted. None means no message (`undefined`).
 */
export function reminderPingText(due: readonly Reminder[], today: IsoDate): string | undefined {
	if (due.length === 0) return undefined;
	const listed = due.toSorted(byDay).slice(0, REMINDER_PING_MAX_LISTED);
	const lines = listed.map((r) =>
		compareDates(r.date, today) < 0 ? `• ${r.text} (was ${formatDay(r.date)})` : `• ${r.text}`,
	);
	const more = due.length - listed.length;
	return [
		due.length === 1 ? "Reminder for today:" : `${String(due.length)} reminders for today:`,
		...lines,
		...(more > 0 ? [`…and ${String(more)} more in the app.`] : []),
	].join("\n");
}

// ---------------------------------------------------------------------------------------------------------------
// The dashboard's To do card

/** How many due reminders the To do card lists; the rest are counted and left to the Reminders page. */
export const TODO_REMINDERS_MAX_LISTED = 5;
/** How many days "Remind me in a week" moves a reminder on from today. */
export const REMINDER_SNOOZE_DAYS = 7;

/** One due reminder in the To do card. */
export interface FlagsReminderRow {
	readonly id: string;
	readonly text: string;
	/** "Due today", "Overdue by 2 days": words, never colour alone. */
	readonly statusText: string;
	readonly date: IsoDate;
	/** What the card read of it ({@link reminderBasis}), so a move from an out-of-date card is refused. */
	readonly basis: string;
}

/** The due reminders of the dashboard's To do card (MR-475). */
export interface FlagsRemindersView {
	/** Oldest day first, at most {@link TODO_REMINDERS_MAX_LISTED}. Empty when nothing is due. */
	readonly rows: readonly FlagsReminderRow[];
	/** Due reminders past the cap. */
	readonly moreCount: number;
	/** "And 2 more in Reminders.", or "" when all are listed. */
	readonly moreText: string;
}

/** The open reminders due today or overdue, as the To do card lists them (MR-475). */
export function dueRemindersForFlags(reminders: readonly Reminder[], today: IsoDate): FlagsRemindersView {
	const due = reminders.filter((r) => !r.done && compareDates(r.date, today) <= 0).toSorted(byDay);
	const moreCount = due.length - Math.min(due.length, TODO_REMINDERS_MAX_LISTED);
	return {
		rows: due.slice(0, TODO_REMINDERS_MAX_LISTED).map((r) => ({
			id: r.id,
			text: r.text,
			statusText: reminderStatusText(r, today),
			date: r.date,
			basis: reminderBasis(r),
		})),
		moreCount,
		moreText: moreCount > 0 ? `And ${String(moreCount)} more in Reminders.` : "",
	};
}

/** "Remind me in a week" on a due reminder: the save that moves its day to a week from today. */
export function reminderSnoozeRequest(row: FlagsReminderRow, today: IsoDate): ReminderSaveRequest {
	return { id: row.id, basis: row.basis, text: row.text, date: addDays(today, REMINDER_SNOOZE_DAYS) };
}

/**
 * The Undo of {@link reminderSnoozeRequest}: due today again. Only a due or overdue reminder can be moved, and a day gone by can't
 * be picked again, so an overdue one comes back due today too. `movedTo` is the day the move gave it, which is how the row now reads.
 */
export function reminderUnsnoozeRequest(
	row: FlagsReminderRow,
	movedTo: IsoDate,
	today: IsoDate,
): ReminderSaveRequest {
	return {
		id: row.id,
		basis: reminderBasis({ id: row.id, text: row.text, date: movedTo, done: false, createdBy: "" }),
		text: row.text,
		date: today,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The page

/** One row of the Reminders page, with the form filled for editing it. */
export interface ReminderRowView {
	readonly id: string;
	readonly text: string;
	readonly date: IsoDate;
	/** "Fri, Dec 18". */
	readonly dateText: string;
	readonly status: ReminderStatus;
	/** "Due today", "Overdue by 2 days", ... */
	readonly statusText: string;
	readonly form: ReminderFormInput;
}

/** The Reminders page's view model. */
export interface RemindersPage {
	readonly today: IsoDate;
	/** Not ticked off: overdue first (oldest day first), then today, then what is coming. */
	readonly open: readonly ReminderRowView[];
	/** Ticked off: the most recent day first. */
	readonly done: readonly ReminderRowView[];
	/** Open reminders whose day is today or has gone by: the sidebar's count. */
	readonly dueCount: number;
	/** "2 due or overdue" or "Nothing due". */
	readonly dueText: string;
	/** "3 open, 1 done." */
	readonly countText: string;
	/** Nothing on the list: the page says how to start. */
	readonly empty: boolean;
	readonly canAdd: boolean;
	readonly full: boolean;
}

/** Earliest day first, then text, then id (so the order never depends on the list's). */
const byDay = (a: Reminder, b: Reminder): number => {
	const order = compareDates(a.date, b.date);
	if (order !== 0) return order;
	if (a.text !== b.text) return a.text < b.text ? -1 : 1;
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/** How many open reminders are due today or overdue. */
export const dueReminderCount = (reminders: readonly Reminder[], today: IsoDate): number =>
	reminders.filter((r) => !r.done && compareDates(r.date, today) <= 0).length;

/** Everything the Reminders page shows, on `today`. */
export function remindersPage(reminders: readonly Reminder[], today: IsoDate): RemindersPage {
	const row = (r: Reminder): ReminderRowView => ({
		id: r.id,
		text: r.text,
		date: r.date,
		dateText: formatDay(r.date),
		status: reminderStatus(r, today),
		statusText: reminderStatusText(r, today),
		form: reminderFormFor(r),
	});
	const open = reminders.filter((r) => !r.done).toSorted(byDay);
	const done = reminders.filter((r) => r.done).toSorted((a, b) => byDay(b, a));
	const dueCount = dueReminderCount(reminders, today);
	return {
		today,
		open: open.map(row),
		done: done.map(row),
		dueCount,
		dueText: dueCount === 0 ? "Nothing due" : `${String(dueCount)} due or overdue`,
		countText: `${String(open.length)} open, ${String(done.length)} done.`,
		empty: reminders.length === 0,
		canAdd: reminders.length < REMINDER_MAX_ACTIVE,
		full: reminders.length >= REMINDER_MAX_ACTIVE,
	};
}
