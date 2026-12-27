/**
 * Planned costs (MR-430 to MR-435): things the household knows it will pay for, and whether it can afford the ones it only wants.
 *
 * A planned cost has a name, an amount, a day or an event name (or both), a kind (a need or a want) and who added it.
 * - A **need** feeds the forecast: with a day it is money out on that day, like any planned item (`plannedNeedsOf`, read by
 *   `buildForecast`). With only an event it waits for a day and counts for nothing yet.
 * - A **want** never touches the forecast. It gets a "Can we afford it?" answer from the same cash-flow check "Can I spend this?" runs
 *   (`checkCashFlow` against the cushion), over the forecast that already holds the needs (`wantAnswer`).
 *
 * Pure: the rows, the snapshot and the moment come in; nothing is written here. The Worker stores what a save check passes
 * (`plannedSaveCheck`, `plannedRemoveCheck`), and the page draws `plannedCostsPage`.
 */

import { addDays, compareDates, dateInZone, daysBetween, isIsoDate, type IsoDate } from "./dates.ts";
import {
	buildForecast,
	FORECAST_DAYS,
	latestSpendDate,
	type Forecast,
	type ForecastPlannedCost,
} from "./forecast.ts";
import { judgeFreshness } from "./freshness.ts";
import { formatDay, formatMoney, parseAmountText } from "./format.ts";
import { underWords, type PartnerPerson, type PartnerSnapshot } from "./partner.ts";
import { checkCashFlow, spendAnswer, type CashFlowResult } from "./spend.ts";

/** A need is something the household has to pay; a want is something it would like to. */
export type PlannedKind = "need" | "want";

/** A planned cost as stored. `amountCents` is the cost itself (above 0); the forecast counts a need as money out. */
export interface PlannedCost {
	readonly id: string;
	readonly name: string;
	readonly amountCents: number;
	readonly kind: PlannedKind;
	/** The day it is planned for. None while it only has an event. */
	readonly date?: IsoDate;
	/** A free-text event name, such as a sale. The day may be unknown until the event sets it. */
	readonly event?: string;
	/** Who added it (a person id). */
	readonly addedBy: string;
}

/** The longest name of a planned cost. */
export const PLANNED_NAME_MAX = 100;
/** The longest event name. */
export const PLANNED_EVENT_MAX = 60;
/** How many planned costs may be on the list at once. */
export const PLANNED_MAX_ACTIVE = 100;
/** The most one planned cost may be: $1,000,000.00. */
export const PLANNED_MAX_CENTS = 100_000_000;
/** How far ahead a day may be set: two years. */
export const PLANNED_AHEAD_DAYS = 730;

const NOT_PLAIN_TEXT = /[\p{C}\p{Zl}\p{Zp}]/u;

/** What the page reads: the household's snapshot (its forecast already holds the needs) and the list. */
export interface PlannedCostsData {
	readonly snapshot: PartnerSnapshot;
	readonly costs: readonly PlannedCost[];
}

// ---------------------------------------------------------------------------------------------------------------
// The forecast

/** The needs that have a day, as the forecast reads them (MR-430). A want, and a need with only an event, are left out. */
export function plannedNeedsOf(costs: readonly PlannedCost[]): ForecastPlannedCost[] {
	return costs.flatMap((c): ForecastPlannedCost[] =>
		c.kind === "need" && c.date !== undefined
			? [{ id: c.id, name: c.name, costCents: c.amountCents, date: c.date }]
			: [],
	);
}

// ---------------------------------------------------------------------------------------------------------------
// The form

/** A field of the planned cost form. */
export type PlannedField = "name" | "amount" | "kind" | "date" | "event";

/** The fields in the order the form shows them: the first with a mistake gets focus. */
export const PLANNED_FIELD_ORDER: readonly PlannedField[] = ["name", "amount", "kind", "date", "event"];

/** Mistakes by field. */
export type PlannedErrors = Readonly<Partial<Record<PlannedField, string>>>;

/** What was typed. `id` and `basis` are set when changing a row. */
export interface PlannedFormInput {
	readonly id?: string;
	readonly basis?: string;
	readonly name: string;
	readonly amountText: string;
	readonly kind: PlannedKind | "";
	/** A day as YYYY-MM-DD, or "" for none. */
	readonly date: string;
	readonly event: string;
}

/** The write: the row's fields, tidied. `id` and `basis` name the row to change (none = a new row). */
export interface PlannedSaveRequest {
	readonly id?: string;
	readonly basis?: string;
	readonly name: string;
	readonly amountCents: number;
	readonly kind: PlannedKind;
	readonly date: IsoDate | null;
	readonly event: string | null;
}

/** The empty form for adding a planned cost. */
export const plannedBlankForm = (): PlannedFormInput => ({
	name: "",
	amountText: "",
	kind: "",
	date: "",
	event: "",
});

/** The fields a save changes, as the Worker stores and compares them. */
export interface PlannedFields {
	readonly name: string;
	readonly amountCents: number;
	readonly kind: PlannedKind;
	readonly date: IsoDate | null;
	readonly event: string | null;
}

/** The editable fields of a stored cost, with none written as `null`. */
export const plannedFieldsOf = (cost: PlannedCost): PlannedFields => ({
	name: cost.name,
	amountCents: cost.amountCents,
	kind: cost.kind,
	date: cost.date ?? null,
	event: cost.event ?? null,
});

/** What a page read: it changes when any field does, so a save from a page that is out of date is refused. */
export const plannedBasis = (cost: PlannedCost): string =>
	JSON.stringify(Object.values(plannedFieldsOf(cost)));

/** The form filled from a saved row (with its `id` and `basis`). */
export const plannedFormFor = (cost: PlannedCost): PlannedFormInput => ({
	id: cost.id,
	basis: plannedBasis(cost),
	name: cost.name,
	amountText: `${String(Math.trunc(cost.amountCents / 100))}.${String(cost.amountCents % 100).padStart(2, "0")}`,
	kind: cost.kind,
	date: cost.date ?? "",
	event: cost.event ?? "",
});

/** Trims and collapses spaces in a typed name or event. */
export const tidyPlannedText = (text: string): string => text.trim().replace(/\s+/gu, " ");

/** A form ready to send, or what to fix. */
export type PlannedFormCheck =
	| { readonly ok: true; readonly request: PlannedSaveRequest }
	| { readonly ok: false; readonly errors: PlannedErrors; readonly first: PlannedField };

/** The fields that have a mistake, in the form's order. */
const withMistakes = (errors: PlannedErrors): PlannedField[] =>
	PLANNED_FIELD_ORDER.filter((f) => Object.keys(errors).includes(f));

const inFormOrder = (errors: PlannedErrors): PlannedErrors =>
	Object.fromEntries(
		withMistakes(errors).flatMap((f) => Object.entries(errors).filter(([key]) => key === f)),
	);

const firstOf = (errors: PlannedErrors): PlannedField | undefined => withMistakes(errors).at(0);

/**
 * Every mistake in a request, each on its own field. A day that is before today is refused unless it is the day the saved row already
 * has (a row whose day has gone by can still be saved, to change something else or to give it a new day). Used by the form and, on the
 * Worker's own rows, by the save check, so the words and the limits are the same in both.
 */
/** The fields as typed: the day is still text until it has been checked. */
type TypedFields = Omit<PlannedFields, "date"> & { readonly date: string | null };

function fieldErrors(fields: TypedFields, today: IsoDate, current: PlannedCost | undefined): PlannedErrors {
	const errors: Partial<Record<PlannedField, string>> = {};
	const length = Array.from(fields.name).length;
	if (fields.name === "") errors.name = "Enter what it is, like Gargoyle repair.";
	else if (NOT_PLAIN_TEXT.test(fields.name)) errors.name = "Use plain text, with no line breaks.";
	else if (length > PLANNED_NAME_MAX) errors.name = `Use at most ${String(PLANNED_NAME_MAX)} characters.`;

	if (!Number.isSafeInteger(fields.amountCents) || fields.amountCents <= 0) {
		errors.amount = "Enter an amount above $0.00.";
	} else if (fields.amountCents > PLANNED_MAX_CENTS) {
		errors.amount = `Enter an amount of ${formatMoney(PLANNED_MAX_CENTS)} or less.`;
	}

	if (fields.date !== null) {
		if (!isIsoDate(fields.date)) errors.date = "Pick a real day.";
		else if (compareDates(fields.date, today) < 0 && fields.date !== current?.date) {
			errors.date = "Pick today or a later day.";
		} else if (daysBetween(today, fields.date) > PLANNED_AHEAD_DAYS) {
			errors.date = "Pick a day within two years.";
		}
	}

	if (fields.event !== null) {
		if (fields.event === "") errors.event = "Leave the event out, or give it a name.";
		else if (NOT_PLAIN_TEXT.test(fields.event)) errors.event = "Use plain text, with no line breaks.";
		else if (Array.from(fields.event).length > PLANNED_EVENT_MAX) {
			errors.event = `Use at most ${String(PLANNED_EVENT_MAX)} characters.`;
		}
	}

	if (fields.date === null && fields.event === null && errors.date === undefined) {
		errors.date = "Give a day, or the event it waits for.";
	}
	return errors;
}

/**
 * Checks what was typed before anything is sent: each mistake on its own field, in the form's order. A good form comes back as the
 * request to send, with the name and event tidied (spaces trimmed and runs of them made one) and the amount in whole cents.
 */
export function plannedFormCheck(
	input: PlannedFormInput,
	today: IsoDate,
	current?: PlannedCost,
): PlannedFormCheck {
	const amount = parseAmountText(input.amountText);
	const event = tidyPlannedText(input.event);
	const date = input.date.trim();
	const kind = input.kind === "need" || input.kind === "want" ? input.kind : "need";
	const fields: TypedFields = {
		name: tidyPlannedText(input.name),
		amountCents: "problem" in amount ? 0 : amount.cents,
		kind,
		date: date === "" ? null : date,
		event: event === "" ? null : event,
	};
	const errors: Partial<Record<PlannedField, string>> = { ...fieldErrors(fields, today, current) };
	if ("problem" in amount) errors.amount = amount.problem;
	if (input.kind !== "need" && input.kind !== "want") errors.kind = "Pick need or want.";
	const first = firstOf(errors);
	if (first !== undefined) return { ok: false, errors: inFormOrder(errors), first };
	return {
		ok: true,
		request: {
			...(input.id === undefined ? {} : { id: input.id }),
			...(input.basis === undefined ? {} : { basis: input.basis }),
			...fields,
			date: isIsoDate(date) ? date : null,
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Saving and removing

/** Said when the cost was removed meanwhile. */
export const PLANNED_GONE_WORDS = "That planned cost isn't there any more. The list has been read again.";
/** Said when the cost changed meanwhile. */
export const PLANNED_STALE_WORDS =
	"That planned cost changed while you had it open. The list has been read again; check it and try again.";
/** Refuses a change by someone who is neither its adder nor the admin. */
export const PLANNED_NOT_YOURS_WORDS =
	"Only the person who added a planned cost, or the admin, can change it.";
/** Refuses a new cost when the list is full. */
export const PLANNED_FULL_WORDS = `The list holds at most ${String(PLANNED_MAX_ACTIVE)} planned costs. Remove one first.`;

/** Who is asking: the person and their role. */
export interface PlannedViewer {
	readonly id: string;
	readonly role: "admin" | "member";
}

/** Only the person who added it, or the admin, may change or remove a planned cost. */
export const canChangePlanned = (cost: Pick<PlannedCost, "addedBy">, viewer: PlannedViewer): boolean =>
	viewer.role === "admin" || cost.addedBy === viewer.id;

/** What a save writes: a new row, an edit, or nothing. */
export type PlannedPlan =
	| { readonly kind: "create"; readonly fields: PlannedFields }
	| {
			readonly kind: "edit";
			readonly id: string;
			readonly before: PlannedFields;
			readonly fields: PlannedFields;
	  }
	| { readonly kind: "same"; readonly id: string };

/** A save to write, or why not. */
export type PlannedSaveCheck =
	| { readonly ok: true; readonly plan: PlannedPlan }
	| {
			readonly ok: false;
			readonly kind: "refused";
			readonly errors: PlannedErrors;
			readonly first: PlannedField;
	  }
	| { readonly ok: false; readonly kind: "gone" | "stale" | "not yours" | "full"; readonly message: string };

/**
 * Decides a save on the household's own rows (the Worker runs it, whatever the page checked). A new row is refused past
 * {@link PLANNED_MAX_ACTIVE}. A change names the row and what the page read of it (`basis`): a row that is gone is `gone`, one that has changed
 * since is `stale`, one that someone else added (the admin may) is `not yours`. A change that matches the row says `same` and writes nothing.
 */
export function plannedSaveCheck(
	costs: readonly PlannedCost[],
	viewer: PlannedViewer,
	request: PlannedSaveRequest,
	today: IsoDate,
): PlannedSaveCheck {
	const current = request.id === undefined ? undefined : costs.find((c) => c.id === request.id);
	// Tidied again here: the Worker never trusts that the page did it, and a blank name must not reach the table.
	const fields: PlannedFields = {
		name: tidyPlannedText(request.name),
		amountCents: request.amountCents,
		kind: request.kind,
		date: request.date,
		event: request.event === null ? null : tidyPlannedText(request.event),
	};
	const errors = fieldErrors(fields, today, current);
	const first = firstOf(errors);
	if (first !== undefined) return { ok: false, kind: "refused", errors, first };
	if (request.id === undefined) {
		if (costs.length >= PLANNED_MAX_ACTIVE) return { ok: false, kind: "full", message: PLANNED_FULL_WORDS };
		return { ok: true, plan: { kind: "create", fields } };
	}
	if (current === undefined) return { ok: false, kind: "gone", message: PLANNED_GONE_WORDS };
	if (!canChangePlanned(current, viewer)) {
		return { ok: false, kind: "not yours", message: PLANNED_NOT_YOURS_WORDS };
	}
	if (request.basis !== plannedBasis(current)) {
		return { ok: false, kind: "stale", message: PLANNED_STALE_WORDS };
	}
	const before = plannedFieldsOf(current);
	if (JSON.stringify(Object.values(before)) === JSON.stringify(Object.values(fields))) {
		return { ok: true, plan: { kind: "same", id: current.id } };
	}
	return { ok: true, plan: { kind: "edit", id: current.id, before, fields } };
}

/** A removal, with the version the page read. */
export interface PlannedRemoveRequest {
	readonly id: string;
	readonly basis: string;
}

/** A removal to carry out, or why not. */
export type PlannedRemoveCheck =
	| { readonly ok: true; readonly before: PlannedFields }
	| { readonly ok: false; readonly kind: "gone" | "stale" | "not yours"; readonly message: string };

/** Decides a remove on the household's own rows, with the same gone, stale and not-yours answers as a save. */
export function plannedRemoveCheck(
	costs: readonly PlannedCost[],
	viewer: PlannedViewer,
	request: PlannedRemoveRequest,
): PlannedRemoveCheck {
	const current = costs.find((c) => c.id === request.id);
	if (current === undefined) return { ok: false, kind: "gone", message: PLANNED_GONE_WORDS };
	if (!canChangePlanned(current, viewer)) {
		return { ok: false, kind: "not yours", message: PLANNED_NOT_YOURS_WORDS };
	}
	if (request.basis !== plannedBasis(current))
		return { ok: false, kind: "stale", message: PLANNED_STALE_WORDS };
	return { ok: true, before: plannedFieldsOf(current) };
}

// ---------------------------------------------------------------------------------------------------------------
// "Can we afford it?" for a want

/** The verdict on a want; "undated" can't be checked yet. */
export type WantAnswerKind = "yes" | "ask" | "no" | "unknown" | "undated";

/** "Can we afford it?" for a want (MR-432). */
export interface WantAnswer {
	readonly answer: WantAnswerKind;
	/** "Yes", "No", "Ask Gomez", "Can't tell yet" or "Needs a day". */
	readonly headline: string;
	readonly reason: string;
	/** The day it was checked for: its own day, or today when that has gone by. None for `undated`. */
	readonly checkedFor?: IsoDate;
}

/** What `wantAnswer` reads that is not the want: the forecast (needs in), the cushion, whether the numbers are stale, and the admin's name. */
export interface WantContext {
	readonly forecast: Forecast;
	readonly today: IsoDate;
	readonly cushionCents: number;
	readonly stale: boolean;
	readonly adminName: string;
}

const staleWords = (adminName: string): string => `Numbers may be out of date. Ask ${adminName}.`;

function cashReason(cash: CashFlowResult, cushionCents: number, amountCents: number): string {
	switch (cash.status) {
		case "yes":
			return cash.lowest === undefined
				? "Nothing new leaves the account."
				: `Afterwards the lowest balance through ${formatDay(cash.horizon)} is ${formatMoney(cash.lowest.cents)} on ${formatDay(cash.lowest.date)}, at or above the ${formatMoney(cushionCents)} cushion.`;
		case "no":
			return cash.reason === "pot too small"
				? `Not right now. The mortgage pot can't cover it on ${formatDay(cash.needBy)}. That day would end ${formatMoney(cash.shortfall)} under the ${formatMoney(cushionCents)} cushion.`
				: `Not right now. It would leave the account under the ${formatMoney(cushionCents)} cushion on ${formatDay(cash.lowest.date)}, while the mortgage money is locked.`;
		case "ask":
			return `It would need ${formatMoney(cash.shortfall)} from the mortgage pot by ${formatDay(cash.needBy)}.${underWords(cash, cushionCents)}`;
		case "unknown":
			return `It is too far ahead to check yet (${formatMoney(amountCents)}). The forecast can check days through ${formatDay(cash.horizon)}.`;
	}
}

/**
 * "Can we afford it?" for a want (MR-432): the same cash-flow check "Can I spend this?" runs, for the want's whole amount on its day, over the
 * forecast that already holds every need. Yes when no day from then to the horizon ends under the cushion (exactly the cushion is
 * fine); No when a day under it is in the mortgage lock window, or the pot can't cover it; Ask the admin when only the pot can. Old numbers
 * ask the admin, whatever the forecast says. A want with no day can't be checked ("Needs a day"). A day that has gone by is checked
 * for today. Each want is checked on its own: another want is never taken off first.
 */
export function wantAnswer(want: PlannedCost, ctx: WantContext): WantAnswer {
	if (want.date === undefined) {
		return {
			answer: "undated",
			headline: "Needs a day",
			reason: "Add the day it will be bought on, and this will say whether the money is there.",
		};
	}
	const day = compareDates(want.date, ctx.today) < 0 ? ctx.today : want.date;
	const cash = checkCashFlow(
		want.amountCents,
		day,
		ctx.today,
		ctx.cushionCents,
		ctx.forecast.balances,
		ctx.forecast.mortgage,
	);
	const answer = spendAnswer(cash, undefined, ctx.stale);
	const reasonOf = (): string => cashReason(cash, ctx.cushionCents, want.amountCents);
	switch (answer.answer) {
		case "yes":
			return { answer: "yes", headline: "Yes", reason: reasonOf(), checkedFor: day };
		case "no":
			return { answer: "no", headline: "No", reason: reasonOf(), checkedFor: day };
		case "unknown":
			return {
				answer: "unknown",
				headline: "Can't tell yet",
				reason: `It is too far ahead to check yet. The forecast can check days through ${formatDay(latestSpendDate(ctx.today))}.`,
				checkedFor: day,
			};
		case "pull":
			// Never offered here: no envelope is given, so the check has nothing to pull from.
			return { answer: "ask", headline: `Ask ${ctx.adminName}`, reason: reasonOf(), checkedFor: day };
		case "ask":
			return {
				answer: "ask",
				headline: `Ask ${ctx.adminName}`,
				reason:
					answer.reason === "stale data"
						? staleWords(ctx.adminName)
						: `${reasonOf()} Ask ${ctx.adminName} first.`,
				checkedFor: day,
			};
	}
}

// ---------------------------------------------------------------------------------------------------------------
// The page

/** One planned cost on the page. */
export interface PlannedRowView {
	readonly id: string;
	readonly name: string;
	/** The cost, above 0. The page draws it as money out. */
	readonly amountCents: number;
	readonly kind: PlannedKind;
	readonly kindText: string;
	/** "Fri, Dec 18", "Spring sale", or both: "Fri, Dec 18 (Spring sale)". */
	readonly whenText: string;
	readonly addedBy: PartnerPerson;
	/** Only the person who added it, or the admin. */
	readonly canChange: boolean;
	/** For a need: whether and when the forecast counts it. */
	readonly forecastText?: string;
	/** For a want: the answer. */
	readonly answer?: WantAnswer;
	readonly form: PlannedFormInput;
}

/** The Planned costs page in words. */
export interface PlannedCostsPage {
	readonly today: IsoDate;
	readonly viewer: PartnerPerson;
	readonly admin: PartnerPerson;
	/** The stale banner; none when the numbers are fresh. */
	readonly banner?: { readonly text: string };
	readonly needs: readonly PlannedRowView[];
	readonly wants: readonly PlannedRowView[];
	/** "2 needs, 1 want." */
	readonly countText: string;
	/** What the needs the forecast counts add up to, and the sentence for it; none when it counts none. */
	readonly needsCountedCents: number;
	readonly needsCountedText?: string;
	/** Nothing on the list: the page says how to start. */
	readonly empty: boolean;
	readonly canAdd: boolean;
	readonly full: boolean;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

const sameDay = (a: IsoDate | undefined, b: IsoDate): boolean => a !== undefined && a === b;

/** Earliest day first, rows with no day last, then by name (so the order never depends on the list's). */
const byWhen = (a: PlannedCost, b: PlannedCost): number => {
	if (a.date !== b.date) {
		if (a.date === undefined) return 1;
		if (b.date === undefined) return -1;
		return compareDates(a.date, b.date);
	}
	return a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

function whenTextOf(cost: PlannedCost): string {
	const day = cost.date === undefined ? undefined : formatDay(cost.date);
	if (day !== undefined && cost.event !== undefined) return `${day} (${cost.event})`;
	return day ?? cost.event ?? "";
}

function needText(cost: PlannedCost, today: IsoDate, last: IsoDate): string {
	if (cost.date === undefined) {
		return "Waiting for a day. It isn't in the forecast until it has one.";
	}
	if (compareDates(cost.date, today) < 0) {
		return `It was planned for ${formatDay(cost.date)}. The forecast counts it today until you remove it or give it a new day.`;
	}
	if (compareDates(cost.date, last) > 0) {
		return `The forecast counts it from ${formatDay(addDays(cost.date, -(FORECAST_DAYS - 1)))}, when its day comes into the next ${String(FORECAST_DAYS)} days.`;
	}
	return sameDay(cost.date, today)
		? "The forecast counts it today."
		: `The forecast counts it on ${formatDay(cost.date)}.`;
}

/**
 * Everything the Planned costs page shows, at `now`: needs and wants apart, each earliest day first; for a need whether the forecast counts it, for a
 * want its "Can we afford it?" answer (MR-432). A person is the one who added it; `canChange` says whether the viewer may edit or remove it.
 */
export function plannedCostsPage(data: PlannedCostsData, now: Date): PlannedCostsPage {
	const { snapshot, costs } = data;
	const viewer = snapshot.people.find((p) => p.id === snapshot.viewerId);
	if (viewer === undefined) throw new RangeError(`The snapshot has no person ${snapshot.viewerId}`);
	const admin = snapshot.people.find((p) => p.role === "admin");
	if (admin === undefined) throw new RangeError("The snapshot has no admin");
	const today = dateInZone(now, snapshot.timeZone);
	const freshness = judgeFreshness(snapshot.freshness, now, today, snapshot.timeZone);
	const forecast = buildForecast({ ...snapshot.ledger, today });
	const ctx: WantContext = {
		forecast,
		today,
		cushionCents: snapshot.cushionCents,
		stale: freshness.stale,
		adminName: admin.name.trim(),
	};
	const personOf = (id: string): PartnerPerson =>
		snapshot.people.find((p) => p.id === id) ?? { id, name: "Someone", role: "member", avatar: null };
	const row = (cost: PlannedCost): PlannedRowView => ({
		id: cost.id,
		name: cost.name,
		amountCents: cost.amountCents,
		kind: cost.kind,
		kindText: cost.kind === "need" ? "Need" : "Want",
		whenText: whenTextOf(cost),
		addedBy: personOf(cost.addedBy),
		canChange: canChangePlanned(cost, viewer),
		...(cost.kind === "need"
			? { forecastText: needText(cost, today, forecast.last) }
			: { answer: wantAnswer(cost, ctx) }),
		form: plannedFormFor(cost),
	});
	const sorted = costs.toSorted(byWhen);
	const needs = sorted.filter((c) => c.kind === "need");
	const wants = sorted.filter((c) => c.kind === "want");
	const counted = needs.filter((c) => c.date !== undefined && compareDates(c.date, forecast.last) <= 0);
	const needsCountedCents = counted.reduce((sum, c) => sum + c.amountCents, 0);
	return {
		today,
		viewer,
		admin: { ...admin, name: admin.name.trim() },
		...(freshness.stale ? { banner: { text: staleWords(admin.name.trim()) } } : {}),
		needs: needs.map(row),
		wants: wants.map(row),
		countText: `${plural(needs.length, "need", "needs")}, ${plural(wants.length, "want", "wants")}.`,
		needsCountedCents,
		...(counted.length === 0
			? {}
			: {
					needsCountedText: `${plural(counted.length, "need is", "needs are")} counted in the next ${String(FORECAST_DAYS)} days: ${formatMoney(needsCountedCents)}.`,
				}),
		empty: costs.length === 0,
		canAdd: costs.length < PLANNED_MAX_ACTIVE,
		full: costs.length >= PLANNED_MAX_ACTIVE,
	};
}
