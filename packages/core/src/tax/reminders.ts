/**
 * Tax reminders (MR-450): worked out from the day, the year's forms and the appointment, every time, and never stored (a stored
 * reminder goes stale the moment a form arrives). Three of them: a kickoff on Jan 2 of the filing year, a missing-forms check on
 * Feb 15, and a week before the appointment. Each lists the forms it is about; none holds a number from a form.
 */

import { addDays, daysBetween, parseIsoDate, type IsoDate } from "../dates.ts";
import { formatDay } from "../format.ts";
import { filingYear, type TaxItem } from "./checklist.ts";

/** Which of the three tax reminders (MR-450). */
export type TaxReminderId = "kickoff" | "missing_docs" | "appointment";
/** Not yet its day, on it (or in the 6 days after), or more than 6 days late. */
export type TaxReminderState = "upcoming" | "due" | "overdue";

/** A reminder stays "due" for this many days after its day, then reads "overdue". */
export const TAX_REMINDER_DUE_DAYS = 7;
/** How many days before the appointment its reminder falls. */
export const TAX_APPOINTMENT_LEAD_DAYS = 7;

/** A tax reminder, worked out from the day and never stored. */
export interface TaxReminder {
	readonly id: TaxReminderId;
	/** The day it falls on. */
	readonly date: IsoDate;
	readonly state: TaxReminderState;
	/** The forms it is about, in the checklist's order. */
	readonly itemIds: readonly string[];
	readonly title: string;
	/** The reminder in plain words, with when it falls and which forms. */
	readonly text: string;
}

const forms = (n: number): string => `${String(n)} ${n === 1 ? "form" : "forms"}`;

const listOf = (items: readonly TaxItem[]): string => items.map((item) => item.label).join(", ");

/** "Due Jan 2" / "Overdue since Jan 2" / "Coming up Mon, Jan 2" in words. */
function whenWords(state: TaxReminderState, date: IsoDate): string {
	const day = formatDay(date);
	return state === "upcoming" ? `Coming up ${day}` : state === "due" ? `Due ${day}` : `Overdue since ${day}`;
}

/**
 * The reminders for tax year `taxYear` as of `today`, most pressing first (overdue, then due, then upcoming by day).
 * - **Kickoff**, Jan 2 of the filing year: lists every form still **expected**. Gone from Feb 15 on, when the missing-forms check takes over.
 * - **Missing forms**, Feb 15: lists every form still **expected**.
 * - **Appointment**, 7 days before `appointmentDate` (when there is one): lists every form not yet **entered**. Gone once the appointment day has passed.
 * A reminder with no forms to list is not given. Once the filing year is over (Dec 31) there are none. A reminder is "due" on its day and
 * the 6 days after it, "overdue" after that, "upcoming" before; the appointment reminder is never overdue (it stays due until the
 * appointment day is over).
 */
export function remindersFor(
	taxYear: number,
	today: IsoDate,
	items: readonly TaxItem[],
	appointmentDate?: IsoDate,
): TaxReminder[] {
	const year = String(filingYear(taxYear));
	if (today > `${year}-12-31`) return [];
	const expected = items.filter((item) => item.status === "expected");
	const notEntered = items.filter((item) => item.status !== "entered");
	const out: TaxReminder[] = [];
	const stateOf = (date: IsoDate, mayBeOverdue: boolean): TaxReminderState => {
		const late = daysBetween(date, today);
		return late < 0 ? "upcoming" : late < TAX_REMINDER_DUE_DAYS || !mayBeOverdue ? "due" : "overdue";
	};
	const add = (
		id: TaxReminderId,
		date: IsoDate,
		title: string,
		list: readonly TaxItem[],
		lead: string,
		listWord: string,
		mayBeOverdue = true,
	): void => {
		if (list.length === 0) return;
		const state = stateOf(date, mayBeOverdue);
		out.push({
			id,
			date,
			state,
			itemIds: list.map((item) => item.id),
			title,
			text: `${whenWords(state, date)}. ${lead} ${listWord} (${forms(list.length)}): ${listOf(list)}.`,
		});
	};
	const missingDay = parseIsoDate(`${year}-02-15`);
	if (today < missingDay) {
		add(
			"kickoff",
			parseIsoDate(`${year}-01-02`),
			"Tax season kickoff",
			expected,
			"Tax season is starting: ask for the forms.",
			"Still expected",
		);
	}
	add(
		"missing_docs",
		missingDay,
		"Missing tax forms",
		expected,
		"Time to chase the missing forms.",
		"Still expected",
	);
	if (appointmentDate !== undefined && today <= appointmentDate) {
		add(
			"appointment",
			addDays(appointmentDate, -TAX_APPOINTMENT_LEAD_DAYS),
			"Tax appointment coming",
			notEntered,
			`The appointment is ${formatDay(appointmentDate)}.`,
			"Not entered yet",
			false,
		);
	}
	const rank: Record<TaxReminderState, number> = { overdue: 0, due: 1, upcoming: 2 };
	return out.sort(
		(a, b) => rank[a.state] - rank[b.state] || a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
	);
}
