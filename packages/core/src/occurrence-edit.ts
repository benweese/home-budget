/**
 * Edit this one, Skip this one and Put it back: the Ledger's way to change one planned date of a recurring item without
 * touching the item (MR-251 to MR-254). Core decides, the caller writes: each check answers with a plan (the override to store,
 * or none for "put it back"), words for the confirmation and the audit line's fixed words. The forecast (`buildForecast`)
 * applies what is stored, so every reader of the forecast (the Ledger, the spend check, Bob, Discord) sees it with no extra step.
 *
 * - **Only an unplaced date:** a date an entry already stands for (the bank posted it, or it was placed) has its own line to
 *   edit; its override, if any, is ignored while the entry exists (MR-253).
 * - **The way the money goes never changes**, and a name or a day that equals the schedule's is not stored.
 * - **A day moves at most {@link OCCURRENCE_MOVE_DAYS} days** from the schedule's own day, and never into the past.
 */

import { daysBetween, type IsoDate } from "./dates.ts";
import { dayFromText, parseAmountText, signedMoney } from "./format.ts";
import type { RecurringLine, SkippedOccurrence } from "./forecast.ts";
import { ledgerContext, shortDay } from "./ledger-columns.ts";
import type { LedgerSnapshot } from "./ledger.ts";
import {
	OCCURRENCE_MOVE_DAYS,
	OCCURRENCE_NAME_MAX,
	type OccurrenceOverride,
} from "./occurrence-overrides.ts";
import { MORTGAGE_TRANSFER_ID } from "./mortgage-split.ts";

/** The largest amount a typed size may be (the same bound a request carries). */
const MAX_CENTS = 1_000_000_000;

/** An occurrence of a recurring item, by the item and the day its schedule gave it. */
export interface OccurrenceRef {
	readonly itemId: string;
	readonly scheduled: IsoDate;
}

/** The audit line's fixed words: never an amount, a name or a day. */
export const OCCURRENCE_AUDIT_NOTES = {
	edit: "Changed one planned date",
	skip: "Skipped one planned date",
	restore: "Put one planned date back",
} as const;

/** Said when the date is no longer a planned, unplaced one (an entry stands for it now, or the item changed). */
export const OCCURRENCE_GONE =
	"That planned line isn't on the Ledger any more. It may have been posted, or the item changed. Reload the page.";

/** The save button's words on a variable bill's line (MR-255). */
export const OCCURRENCE_SET_MONTH_WORDS = "Set this month's amount";

/** What an edit says about itself everywhere: the item and the schedule stay. */
export const OCCURRENCE_ONLY_THIS =
	"Changes only this date. The recurring item and every other date stay as they are.";

/** The form for one planned date, as words. */
export interface OccurrenceForm {
	readonly ref: OccurrenceRef;
	/** "Edit this one: Crypt insurance". */
	readonly title: string;
	/** "Planned for Thu Dec 24." (the day it sits on now). */
	readonly dayText: string;
	/** {@link OCCURRENCE_ONLY_THIS}. */
	readonly onlyThis: string;
	readonly direction: "out" | "in";
	readonly directionWords: string;
	readonly values: { readonly amountText: string; readonly name: string; readonly date: IsoDate };
	/** The earliest and latest day it may be moved to. */
	readonly minDate: IsoDate;
	readonly maxDate: IsoDate;
	/** What the schedule says for this date: "The schedule says Crypt insurance, −$120.00 on Thu Dec 24." */
	readonly scheduleWords: string;
	/** This date was changed on its own before: "Put it back to the schedule" is offered. */
	readonly changed: boolean;
	/** The item is a variable bill: the form says "Set this month's amount" (MR-255). */
	readonly variable: boolean;
	/** The amount is the last charge the bank posted, not the rule's: "Planned at the last charge, ..." (MR-255). */
	readonly lastChargeWords?: string;
	/** What the rule says, signed: the Recurring page's amount, which "Update the recurring amount from now on?" would change (MR-256). */
	readonly ruleAmountCents: number;
	readonly saveLabel: string;
	readonly skipLabel: string;
	readonly skipHint: string;
	readonly putBackLabel: string;
}

/** What "Edit this one" sends for one planned date (MR-252). */
export interface OccurrenceEditRequest extends OccurrenceRef {
	/** Dollars and cents, as typed: the way the money goes is the item's, so a minus or plus is not read. */
	readonly amountText: string;
	readonly name: string;
	readonly date: string;
}

/** A field of the one-date form. */
export type OccurrenceField = "amount" | "name" | "day";

/** A mistake on one of its fields. */
export interface OccurrenceProblem {
	readonly field: OccurrenceField;
	readonly message: string;
}

/** What a check plans for the caller to write. `override` none = the stored change for this date is taken away. */
export interface OccurrencePlan {
	readonly ref: OccurrenceRef;
	readonly kind: "edit" | "skip" | "restore";
	readonly override?: OccurrenceOverride;
	/** What the person is told, in words. */
	readonly confirmation: string;
	/** The audit line's fixed words. */
	readonly audit: string;
}

/** The override to store, field problems, or nothing to change. */
export type OccurrenceResult =
	| { readonly ok: true; readonly plan: OccurrencePlan }
	| {
			readonly ok: false;
			readonly kind: "fields";
			readonly problems: readonly OccurrenceProblem[];
			readonly firstField: OccurrenceField;
			readonly summary: string;
	  }
	| { readonly ok: false; readonly kind: "gone" | "same"; readonly message: string };

interface Found {
	readonly today: IsoDate;
	readonly last: IsoDate;
	/** The date as the forecast has it now; for a skipped one, the day it would have fallen on. */
	readonly line: RecurringLine | undefined;
	readonly skipped: SkippedOccurrence | undefined;
}

function find(
	snapshot: LedgerSnapshot,
	ref: OccurrenceRef,
	now: Date,
): (Found & { date: IsoDate }) | undefined {
	if (ref.itemId === MORTGAGE_TRANSFER_ID) return undefined;
	const { forecast } = ledgerContext(snapshot, now);
	for (const day of forecast.days) {
		for (const line of day.lines) {
			if (line.kind === "recurring" && line.itemId === ref.itemId && line.scheduled === ref.scheduled) {
				return { today: forecast.today, last: forecast.last, line, skipped: undefined, date: day.date };
			}
		}
	}
	const skipped = forecast.skipped.find((s) => s.itemId === ref.itemId && s.scheduled === ref.scheduled);
	return skipped === undefined
		? undefined
		: { today: forecast.today, last: forecast.last, line: undefined, skipped, date: skipped.actual };
}

const centsText = (cents: number): string => {
	const abs = Math.abs(cents);
	return `${String(Math.floor(abs / 100))}.${String(abs % 100).padStart(2, "0")}`;
};

/** What the schedule says for a line: its own name and amount, or the ones a change replaced. */
const ruleOf = (line: RecurringLine, date: IsoDate) => ({
	name: line.rule?.name ?? line.name,
	amountCents: line.rule?.amountCents ?? line.lastCharge?.ruleCents ?? line.amountCents,
	actual: line.rule?.actual ?? date,
});

/** The form for one planned date, or none when no such unplaced date is on the Ledger. A skipped date has no form: it is put back. */
export function occurrenceForm(
	snapshot: LedgerSnapshot,
	ref: OccurrenceRef,
	now: Date,
): OccurrenceForm | undefined {
	const found = find(snapshot, ref, now);
	if (found?.line === undefined) return undefined;
	const { line, date } = found;
	const rule = ruleOf(line, date);
	const direction = rule.amountCents < 0 ? "out" : "in";
	return {
		ref,
		title: `Edit this one: ${rule.name}`,
		dayText: `Planned for ${shortDay(date)}.`,
		onlyThis: OCCURRENCE_ONLY_THIS,
		direction,
		directionWords: direction === "out" ? "Money out" : "Money in",
		values: { amountText: centsText(line.amountCents), name: line.name, date },
		minDate: found.today,
		maxDate: found.last,
		scheduleWords: `The schedule says ${rule.name}, ${signedMoney(rule.amountCents).text} on ${shortDay(rule.actual)}.`,
		changed: line.rule !== undefined,
		variable: line.variable === true,
		...(line.lastCharge === undefined
			? {}
			: {
					lastChargeWords: `Planned at the last charge, ${signedMoney(line.amountCents).text}. The schedule says ${signedMoney(line.lastCharge.ruleCents).text}.`,
				}),
		ruleAmountCents: rule.amountCents,
		saveLabel: line.variable === true ? OCCURRENCE_SET_MONTH_WORDS : "Save for this date only",
		skipLabel: "Skip this one",
		skipHint: `Skips only ${shortDay(date)}. You can put it back, and later dates still come.`,
		putBackLabel: "Put it back to the schedule",
	};
}

/** Checks one edit of a planned date and plans its write. Problems come back one per field, in the form's order. */
export function occurrenceEditCheck(
	snapshot: LedgerSnapshot,
	request: OccurrenceEditRequest,
	now: Date,
): OccurrenceResult {
	const found = find(snapshot, request, now);
	if (found?.line === undefined) return { ok: false, kind: "gone", message: OCCURRENCE_GONE };
	const { line, date } = found;
	const rule = ruleOf(line, date);
	const problems: OccurrenceProblem[] = [];

	const typed = parseAmountText(request.amountText);
	let cents = 0;
	if ("problem" in typed) problems.push({ field: "amount", message: typed.problem });
	else if (typed.cents <= 0) problems.push({ field: "amount", message: "Enter an amount above $0.00." });
	else if (typed.cents > MAX_CENTS) {
		problems.push({ field: "amount", message: "That number is too large to work with." });
	} else cents = typed.cents;

	const name = request.name.trim();
	if (name === "") problems.push({ field: "name", message: "Say what it is." });
	else if (name.length > OCCURRENCE_NAME_MAX) {
		problems.push({
			field: "name",
			message: `Keep the name under ${String(OCCURRENCE_NAME_MAX)} characters.`,
		});
	}

	const typedDay = dayFromText(request.date);
	const dayProblem = ((): string | undefined => {
		if (typedDay === undefined) return "Pick a day.";
		if (daysBetween(found.today, typedDay) < 0) return "Pick today or a day ahead.";
		if (daysBetween(typedDay, found.last) < 0) return "That day is past what the Ledger plans ahead.";
		if (Math.abs(daysBetween(request.scheduled, typedDay)) > OCCURRENCE_MOVE_DAYS) {
			return `A planned date can move up to ${String(OCCURRENCE_MOVE_DAYS)} days from ${shortDay(request.scheduled)}.`;
		}
		return undefined;
	})();
	if (dayProblem !== undefined) problems.push({ field: "day", message: dayProblem });

	const first = problems.at(0);
	if (first !== undefined || typedDay === undefined) {
		return {
			ok: false,
			kind: "fields",
			problems,
			firstField: first?.field ?? "day",
			summary: `Nothing was saved. Fix the ${String(problems.length)} marked ${problems.length === 1 ? "field" : "fields"} and try again.`,
		};
	}

	// The way the money goes is the item's: only the size is typed.
	const amountCents = rule.amountCents < 0 ? -cents : cents;
	const day = typedDay;
	const override: OccurrenceOverride = {
		itemId: request.itemId,
		scheduled: request.scheduled,
		action: "override",
		...(amountCents === rule.amountCents ? {} : { amountCents }),
		...(name === rule.name ? {} : { name }),
		...(day === rule.actual ? {} : { day }),
	};
	if (override.amountCents === undefined && override.name === undefined && override.day === undefined) {
		// Typed back to what the schedule says.
		if (line.rule === undefined) {
			return {
				ok: false,
				kind: "same",
				message: "That is what the schedule says already, so nothing was saved.",
			};
		}
		return {
			ok: true,
			plan: {
				ref: request,
				kind: "restore",
				confirmation: `${rule.name} on ${shortDay(rule.actual)} is back to the schedule.`,
				audit: OCCURRENCE_AUDIT_NOTES.restore,
			},
		};
	}
	return {
		ok: true,
		plan: {
			ref: request,
			kind: "edit",
			override,
			confirmation: `Changed ${name} for ${shortDay(day)} only. The recurring item and every other date are unchanged.`,
			audit: OCCURRENCE_AUDIT_NOTES.edit,
		},
	};
}

/** Checks a skip of one planned date. */
export function occurrenceSkipCheck(
	snapshot: LedgerSnapshot,
	ref: OccurrenceRef,
	now: Date,
): OccurrenceResult {
	const found = find(snapshot, ref, now);
	if (found?.line === undefined) return { ok: false, kind: "gone", message: OCCURRENCE_GONE };
	const { line, date } = found;
	const rule = ruleOf(line, date);
	return {
		ok: true,
		plan: {
			ref,
			kind: "skip",
			override: { itemId: ref.itemId, scheduled: ref.scheduled, action: "skip" },
			confirmation: `Skipped ${rule.name} for ${shortDay(date)} only. Later dates still come. Put it back any time.`,
			audit: OCCURRENCE_AUDIT_NOTES.skip,
		},
	};
}

/** Checks putting one planned date back to the schedule: it was skipped or changed on its own. */
export function occurrenceRestoreCheck(
	snapshot: LedgerSnapshot,
	ref: OccurrenceRef,
	now: Date,
): OccurrenceResult {
	const found = find(snapshot, ref, now);
	const changed = found?.skipped !== undefined || found?.line?.rule !== undefined;
	if (found === undefined || !changed) {
		return { ok: false, kind: "gone", message: "There is nothing to put back there. Reload the page." };
	}
	const name = found.skipped?.name ?? (found.line === undefined ? "" : ruleOf(found.line, found.date).name);
	const day =
		found.skipped?.actual ?? (found.line === undefined ? found.date : ruleOf(found.line, found.date).actual);
	return {
		ok: true,
		plan: {
			ref,
			kind: "restore",
			confirmation: `${name} is back on ${shortDay(day)}, as the schedule says.`,
			audit: OCCURRENCE_AUDIT_NOTES.restore,
		},
	};
}

/** The overrides after a plan: the stored change for the date replaced, or taken away. Used by the mock; the Worker writes a row. */
export function applyOccurrencePlan(
	overrides: readonly OccurrenceOverride[],
	plan: OccurrencePlan,
): readonly OccurrenceOverride[] {
	const others = overrides.filter(
		(o) => !(o.itemId === plan.ref.itemId && o.scheduled === plan.ref.scheduled),
	);
	return plan.override === undefined ? others : [...others, plan.override];
}

// ---------------------------------------------------------------------------------------------------------------
// "Update the recurring amount from now on?" (MR-256)
// ---------------------------------------------------------------------------------------------------------------

/** The question asked after one date's amount was set to another size. Asked only of the person who may change the rule. */
export interface RuleAmountQuestion extends OccurrenceRef {
	/** The new size and the rule's size, in cents with no sign. */
	readonly newCents: number;
	readonly ruleCents: number;
	readonly question: string;
	/** "This date is now $12.00. The rule says $10.00." */
	readonly detail: string;
	readonly yesLabel: string;
	readonly noLabel: string;
	/** What the "No" button leaves: the change for this date stays. */
	readonly noHint: string;
}

/** Asked after one date's amount differs from the recurring amount (MR-256). */
export const RULE_AMOUNT_QUESTION = "Update the recurring amount from now on?";

/**
 * The question to ask after a save, or none when the saved size is the rule's (or not a size). `typed` is the Amount field as typed; the
 * form is the one the person saved from. Pure: the page asks only an admin, because only an admin changes the Recurring page.
 */
export function ruleAmountQuestion(form: OccurrenceForm, typed: string): RuleAmountQuestion | undefined {
	const parsed = parseAmountText(typed);
	if ("problem" in parsed) return undefined;
	const cents = parsed.cents;
	if (cents <= 0) return undefined;
	const ruleCents = Math.abs(form.ruleAmountCents);
	if (cents === ruleCents) return undefined;
	return {
		...form.ref,
		newCents: cents,
		ruleCents,
		question: RULE_AMOUNT_QUESTION,
		detail: `This date is now ${signedMoney(form.ruleAmountCents < 0 ? -cents : cents).text}. The recurring amount is ${signedMoney(form.ruleAmountCents).text}.`,
		yesLabel: "Yes, update the recurring amount",
		noLabel: "No, just this time",
		noHint: "This date keeps its own amount and the recurring amount stays as it is.",
	};
}

// ---------------------------------------------------------------------------------------------------------------
// "/bill <name> <amount>" (MR-258): find the next planned date of a named bill
// ---------------------------------------------------------------------------------------------------------------

/** What finding a bill's next planned date says. */
export type NextBillResult =
	| {
			readonly ok: true;
			readonly ref: OccurrenceRef;
			/** The bill's own name (what the schedule calls it). */
			readonly name: string;
			/** The day it is planned for now. */
			readonly date: IsoDate;
			/** What the date says now, signed. */
			readonly amountCents: number;
	  }
	| { readonly ok: false; readonly message: string };

/** Said when no planned bill fits the typed name (MR-258). */
export const BILL_NOT_FOUND = (typed: string): string =>
	`I couldn't find a planned bill called "${typed}". Use the name the Lynx Ledger shows.`;

const nameKey = (text: string): string => text.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The next planned date of the money-out bill the words name, among the dates still coming that no transaction stands for and no one
 * has skipped. The name matches whole (not case-sensitive) first, then as part of a name; two different names that both fit are
 * asked about, never guessed. Paychecks, income, transfers and the mortgage's own lines are not bills here. Pure.
 */
export function nextBillOccurrence(snapshot: LedgerSnapshot, typed: string, now: Date): NextBillResult {
	const wanted = nameKey(typed);
	if (wanted === "") return { ok: false, message: "Say which bill, like /bill Water 84.50." };
	const { forecast } = ledgerContext(snapshot, now);
	const lines = forecast.days.flatMap((day) =>
		day.lines.flatMap((line) =>
			line.kind === "recurring" &&
			line.amountCents < 0 &&
			line.paycheck === undefined &&
			line.itemId !== MORTGAGE_TRANSFER_ID
				? [{ line, date: day.date, name: line.rule?.name ?? line.name }]
				: [],
		),
	);
	const whole = lines.filter((l) => nameKey(l.name) === wanted);
	const found = whole.length > 0 ? whole : lines.filter((l) => nameKey(l.name).includes(wanted));
	const names = [...new Set(found.map((l) => l.name))];
	if (names.length === 0) return { ok: false, message: BILL_NOT_FOUND(typed.trim()) };
	if (names.length > 1) {
		const shown = names.slice(0, 5).join(", ");
		return {
			ok: false,
			message: `More than one bill fits "${typed.trim()}": ${shown}${names.length > 5 ? ", and more" : ""}. Type more of the name.`,
		};
	}
	// The earliest by day (lines run in day order already).
	const next = found.at(0);
	if (next === undefined) return { ok: false, message: BILL_NOT_FOUND(typed.trim()) };
	return {
		ok: true,
		ref: { itemId: next.line.itemId, scheduled: next.line.scheduled },
		name: next.name,
		date: next.date,
		amountCents: next.line.amountCents,
	};
}

/** The single planned date of an item in a month, or why there isn't exactly one. */
export type BillInMonthResult =
	| {
			readonly ok: true;
			readonly ref: OccurrenceRef;
			readonly name: string;
			readonly date: IsoDate;
			readonly amountCents: number;
	  }
	| { readonly ok: false; readonly reason: "none" | "many" };

/**
 * The one planned date of one recurring item whose schedule day falls in `month` ("YYYY-MM"), among the dates still coming that no
 * transaction stands for and no one has skipped. None (the date has passed, a transaction stands for it, it was skipped, or the item
 * is not a bill) or more than one (a weekly-ish rule, or two lines in a month) is never guessed. Used by a forwarded bill (MR-340),
 * which names the item and the month and not the date. Pure.
 */
export function billOccurrenceInMonth(
	snapshot: LedgerSnapshot,
	itemId: string,
	month: string,
	now: Date,
): BillInMonthResult {
	if (itemId === MORTGAGE_TRANSFER_ID) return { ok: false, reason: "none" };
	const { forecast } = ledgerContext(snapshot, now);
	const found = forecast.days.flatMap((day) =>
		day.lines.flatMap((line) =>
			line.kind === "recurring" &&
			line.itemId === itemId &&
			line.amountCents < 0 &&
			line.paycheck === undefined &&
			line.scheduled.startsWith(`${month}-`)
				? [{ line, date: day.date }]
				: [],
		),
	);
	const only = found.at(0);
	if (only === undefined) return { ok: false, reason: "none" };
	if (found.length > 1) return { ok: false, reason: "many" };
	return {
		ok: true,
		ref: { itemId, scheduled: only.line.scheduled },
		name: only.line.name,
		date: only.date,
		amountCents: only.line.amountCents,
	};
}
