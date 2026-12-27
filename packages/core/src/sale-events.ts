/**
 * Sale events (MR-440 to MR-443): a one-off sale (Black Friday) with a name, a first and a last day, a budget and a `#word`. A purchase
 * is tagged by writing the word in its note, exactly like every other tag, so nothing about an entry changes: the event only reads the
 * notes. The money drawn down is the tagged lines' spending on the event's days; what is left (the budget minus that) is told in words,
 * and an event is closed the day after its last day (computed, never stored). Going over is a warning, never a block. Pure: the events,
 * the lines and today come in, the rows, the words and the checks go out. The Worker runs the same checks on its own rows.
 */

import { compareDates, daysBetween, isIsoDate, type IsoDate } from "./dates.ts";
import {
	labelKey,
	tagNameProblem,
	takenWordProblem,
	tidyTagName,
	type PickerTag,
	type TagWord,
} from "./defined-tags.ts";
import { amountText } from "./envelopes-page.ts";
import { formatDay, formatMoney, parseAmountText } from "./format.ts";
import { noteTags, tagKey } from "./tags.ts";

/** The limits (the Worker enforces the same). The budget is whole cents. */
export const SALE_EVENT_LIMITS = {
	name: 40,
	maxCents: 10_000_000,
	maxDays: 60,
	maxEvents: 200,
} as const;

/** One sale event as stored. `tag` is the word a note writes after `#`; it never changes once saved. */
export interface SaleEvent {
	readonly id: string;
	readonly name: string;
	readonly tag: string;
	readonly start: IsoDate;
	readonly end: IsoDate;
	readonly budgetCents: number;
}

/** What a person edits: an event without its id. */
export type SaleEventFields = Omit<SaleEvent, "id">;

/** Where an event stands by its days. */
export type SaleEventStatus = "upcoming" | "active" | "closed";

/** Upcoming before the first day, active from it to the last day (both included), closed from the day after. */
export function saleEventStatus(event: Pick<SaleEvent, "start" | "end">, today: IsoDate): SaleEventStatus {
	if (compareDates(today, event.start) < 0) return "upcoming";
	if (compareDates(today, event.end) <= 0) return "active";
	return "closed";
}

/** A line as an event reads it: day, signed amount (money out is negative), the note (masked for the viewer) and whether the viewer may read the line. */
export interface SaleEventEntry {
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly note: string;
	readonly hidden: boolean;
}

/** What went on an event: lines on its days that carry its word and that the viewer may read; money out adds, money in takes off, never below nothing. */
export function saleEventSpend(
	event: Pick<SaleEvent, "tag" | "start" | "end">,
	entries: readonly SaleEventEntry[],
): { readonly spentCents: number; readonly lineCount: number } {
	const key = tagKey(event.tag);
	let net = 0;
	let lineCount = 0;
	for (const entry of entries) {
		if (entry.hidden) continue;
		if (compareDates(entry.date, event.start) < 0 || compareDates(entry.date, event.end) > 0) continue;
		if (!noteTags(entry.note).some((found) => tagKey(found.name) === key)) continue;
		net -= entry.amountCents;
		lineCount += 1;
	}
	return { spentCents: Math.max(0, net), lineCount };
}

/** The text that says what a person last saw of an event: a save that finds it different is stale. */
export const saleEventBasis = (e: SaleEventFields): string =>
	JSON.stringify([e.name, e.tag, e.start, e.end, e.budgetCents]);

const fieldsOf = (e: SaleEvent): SaleEventFields => ({
	name: e.name,
	tag: e.tag,
	start: e.start,
	end: e.end,
	budgetCents: e.budgetCents,
});

// ---------------------------------------------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------------------------------------------

/** One event with what is left of its budget, in words (MR-442). */
export interface SaleEventRow {
	readonly id: string;
	readonly name: string;
	/** "#black-friday": what a note writes. */
	readonly tagText: string;
	readonly status: SaleEventStatus;
	/** "On now, ends Mon, Nov 30" / "Starts Fri, Nov 27" / "Closed". */
	readonly statusText: string;
	/** "Fri, Nov 27 to Mon, Nov 30, 2026". */
	readonly datesText: string;
	readonly budgetCents: number;
	readonly spentCents: number;
	/** Budget minus spent: below zero when over. */
	readonly remainingCents: number;
	readonly over: boolean;
	/** Whole percent of the budget spent, 0 to 100. */
	readonly usedPercent: number;
	readonly lineCount: number;
	/** "$125.00 left of $200.00" or "$25.00 over the $50.00 budget". */
	readonly figuresText: string;
	/** "$75.00 spent on 2 lines" or "Nothing spent yet". */
	readonly spentText: string;
	/** Only when over budget. */
	readonly warningText?: string;
	/** Only once closed: what was left over (or over budget). */
	readonly leftoverText?: string;
	/** For the edit form. */
	readonly fields: SaleEventFields;
	readonly basis: string;
}

/** The sale events section as a viewer sees it. */
export interface SaleEventsView {
	readonly state: "empty" | "ok";
	readonly canEdit: boolean;
	readonly rows: readonly SaleEventRow[];
	readonly emptyText?: string;
}

/** Fixed sentences the section and the save share, so the page and the Worker say the same. */
export const SALE_EVENT_WORDS = {
	emptyAdmin: "No sale events yet. Add one, like Black Friday, to see how much of its budget is left.",
	emptyMember: "No sale events yet. The admin adds them.",
	nothingSpent: "Nothing spent yet",
	closed: "Closed",
	gone: "That sale event isn't there any more. The list has been read again.",
	stale:
		"That sale event changed since you opened it, so nothing was saved. The list has been read again: look at it, then change it again.",
	full: `The list holds at most ${String(SALE_EVENT_LIMITS.maxEvents)} sale events.`,
} as const;

const lines = (n: number): string => `${String(n)} ${n === 1 ? "line" : "lines"}`;
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const datesText = (e: Pick<SaleEvent, "start" | "end">): string => {
	const first = e.start.slice(0, 4);
	const last = e.end.slice(0, 4);
	if (e.start === e.end) return `${formatDay(e.start)}, ${last}`;
	// A sale over New Year's names both years, so neither day reads as the wrong one.
	return first === last
		? `${formatDay(e.start)} to ${formatDay(e.end)}, ${last}`
		: `${formatDay(e.start)}, ${first} to ${formatDay(e.end)}, ${last}`;
};

const ORDER: Readonly<Record<SaleEventStatus, number>> = { active: 0, upcoming: 1, closed: 2 };

function rowOf(event: SaleEvent, today: IsoDate, entries: readonly SaleEventEntry[]): SaleEventRow {
	const status = saleEventStatus(event, today);
	const { spentCents, lineCount } = saleEventSpend(event, entries);
	const remainingCents = event.budgetCents - spentCents;
	const over = remainingCents < 0;
	const budget = formatMoney(event.budgetCents);
	const statusText =
		status === "closed"
			? SALE_EVENT_WORDS.closed
			: status === "upcoming"
				? `Starts ${formatDay(event.start)}`
				: event.end === today
					? "On now, last day today"
					: `On now, ends ${formatDay(event.end)}`;
	const leftoverText =
		status !== "closed"
			? undefined
			: over
				? `Closed ${formatMoney(-remainingCents)} over the ${budget} budget.`
				: remainingCents === 0
					? "Closed with nothing left over."
					: `Closed with ${formatMoney(remainingCents)} left over.`;
	return {
		id: event.id,
		name: event.name,
		tagText: `#${event.tag}`,
		status,
		statusText,
		datesText: datesText(event),
		budgetCents: event.budgetCents,
		spentCents,
		remainingCents,
		over,
		usedPercent: Math.min(100, Math.floor((spentCents * 100) / event.budgetCents)),
		lineCount,
		figuresText: over
			? `${formatMoney(-remainingCents)} over the ${budget} budget`
			: `${formatMoney(remainingCents)} left of ${budget}`,
		spentText:
			lineCount === 0
				? SALE_EVENT_WORDS.nothingSpent
				: `${formatMoney(spentCents)} spent on ${lines(lineCount)}`,
		...(over
			? {
					warningText: `Over budget by ${formatMoney(-remainingCents)}. Nothing is stopped; this is only a heads-up.`,
				}
			: {}),
		...(leftoverText === undefined ? {} : { leftoverText }),
		fields: fieldsOf(event),
		basis: saleEventBasis(event),
	};
}

/** The page's section: every event with what is left, the ones on now first, then the ones coming, then the ones that closed (newest first). */
export function saleEventsView(input: {
	readonly today: IsoDate;
	readonly isAdmin: boolean;
	readonly events: readonly SaleEvent[];
	readonly entries: readonly SaleEventEntry[];
}): SaleEventsView {
	const { today, isAdmin, events, entries } = input;
	const rows = events
		.map((event) => ({ event, row: rowOf(event, today, entries) }))
		.sort((a, b) => {
			const byStatus = ORDER[a.row.status] - ORDER[b.row.status];
			if (byStatus !== 0) return byStatus;
			const byDay =
				a.row.status === "upcoming"
					? compareDates(a.event.start, b.event.start)
					: a.row.status === "active"
						? compareDates(a.event.end, b.event.end)
						: compareDates(b.event.end, a.event.end);
			return byDay || compareText(a.event.name, b.event.name) || compareText(a.event.id, b.event.id);
		})
		.map((x) => x.row);
	return {
		state: rows.length === 0 ? "empty" : "ok",
		canEdit: isAdmin,
		rows,
		...(rows.length === 0
			? { emptyText: isAdmin ? SALE_EVENT_WORDS.emptyAdmin : SALE_EVENT_WORDS.emptyMember }
			: {}),
	};
}

/**
 * The events as tags a picker and a Ledger chip can use: the ones on now or coming (a closed event's lines keep their word in the
 * note, which Search still finds). A word reused across years is offered once, for the event on now, else the next to start.
 */
export function saleEventPickerTags(events: readonly SaleEvent[], today: IsoDate): PickerTag[] {
	const best = new Map<string, SaleEvent>();
	for (const event of events) {
		const status = saleEventStatus(event, today);
		if (status === "closed") continue;
		const key = tagKey(event.tag);
		const held = best.get(key);
		if (held === undefined) {
			best.set(key, event);
			continue;
		}
		const heldStatus = saleEventStatus(held, today);
		if (
			(status === "active" && heldStatus !== "active") ||
			(status === heldStatus && compareDates(event.start, held.start) < 0)
		) {
			best.set(key, event);
		}
	}
	return [...best.values()]
		.map((e): PickerTag => ({ id: `sale-${e.id}`, name: e.tag, label: e.name, archived: false }))
		.sort((a, b) => compareText(a.label.toLowerCase(), b.label.toLowerCase()) || compareText(a.name, b.name));
}

// ---------------------------------------------------------------------------------------------------------------
// The form and the save
// ---------------------------------------------------------------------------------------------------------------

/** A field of the sale event form. */
export type SaleEventField = "name" | "tag" | "start" | "end" | "budget";

/** What is typed and picked. */
export interface SaleEventFormInput {
	readonly name: string;
	readonly tag: string;
	readonly start: string;
	readonly end: string;
	readonly budget: string;
}

/** What a check reads besides the form: every event, the words that already mean something and the tag list. */
export interface SaleEventContext {
	readonly events: readonly SaleEvent[];
	readonly words: readonly TagWord[];
	readonly defined: readonly PickerTag[];
}

/** The checked fields, or each mistake and where focus goes. */
export type SaleEventFormCheck =
	| { readonly ok: true; readonly fields: SaleEventFields }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<SaleEventField, string>>>;
			readonly first: SaleEventField;
	  };

const FIELD_ORDER: readonly SaleEventField[] = ["name", "tag", "start", "end", "budget"];

/** Checks a typed form. `editing` is the saved event being changed (its word can't change, and it doesn't clash with itself). */
export function saleEventFormCheck(
	context: SaleEventContext,
	input: SaleEventFormInput,
	editing?: SaleEvent,
): SaleEventFormCheck {
	const errors = new Map<SaleEventField, string>();
	const name = input.name.trim().replace(/\s+/g, " ");
	if (name === "") errors.set("name", "Enter a name for the sale.");
	else if (Array.from(name).length > SALE_EVENT_LIMITS.name)
		errors.set("name", `Use at most ${String(SALE_EVENT_LIMITS.name)} characters.`);

	const tag = tidyTagName(input.tag);
	const start = isIsoDate(input.start) ? input.start : undefined;
	const end = isIsoDate(input.end) ? input.end : undefined;
	if (start === undefined) errors.set("start", "Pick the first day.");
	if (end === undefined) errors.set("end", "Pick the last day.");
	if (start !== undefined && end !== undefined) {
		if (compareDates(end, start) < 0) errors.set("end", "The last day can't be before the first day.");
		else if (daysBetween(start, end) + 1 > SALE_EVENT_LIMITS.maxDays)
			errors.set(
				"end",
				`A sale event runs at most ${String(SALE_EVENT_LIMITS.maxDays)} days. Use the first and last day of this one sale.`,
			);
	}

	if (editing !== undefined && tag !== editing.tag) {
		errors.set("tag", "The word can't change once the sale is saved: notes already use it.");
	} else if (editing === undefined) {
		const problem =
			tagNameProblem(tag) ??
			takenWordProblem(tag, context.words) ??
			(context.defined.some((d) => tagKey(d.name) === tagKey(tag) || labelKey(d.label) === labelKey(tag))
				? `#${tag} is already on the tag list. Pick another word.`
				: undefined);
		if (problem !== undefined) errors.set("tag", problem);
	}
	if (!errors.has("tag") && start !== undefined && end !== undefined) {
		const clash = context.events.find(
			(e) =>
				e.id !== editing?.id &&
				tagKey(e.tag) === tagKey(tag) &&
				compareDates(start, e.end) <= 0 &&
				compareDates(e.start, end) <= 0,
		);
		if (clash !== undefined)
			errors.set(
				"tag",
				`#${tag} is already ${clash.name}'s word for some of those days. Pick other days or another word.`,
			);
	}

	const amount = parseAmountText(input.budget);
	let budgetCents = 0;
	if ("problem" in amount) errors.set("budget", amount.problem);
	else if (amount.cents === 0) errors.set("budget", "The budget must be more than $0.00.");
	else if (amount.cents > SALE_EVENT_LIMITS.maxCents)
		errors.set("budget", `The budget can be at most ${formatMoney(SALE_EVENT_LIMITS.maxCents)}.`);
	else budgetCents = amount.cents;

	const first = FIELD_ORDER.find((f) => errors.has(f));
	if (first !== undefined || start === undefined || end === undefined) {
		const ordered = FIELD_ORDER.flatMap((f): [SaleEventField, string][] => {
			const message = errors.get(f);
			return message === undefined ? [] : [[f, message]];
		});
		return { ok: false, errors: Object.fromEntries(ordered), first: first ?? "start" };
	}
	return { ok: true, fields: { name, tag, start, end, budgetCents } };
}

/** The write as the Worker and the mock receive it (no `id` = a new event; `basis` is what an edited event looked like when read). */
export interface SaleEventSaveRequest {
	readonly id?: string;
	readonly basis?: string;
	readonly name: string;
	readonly tag: string;
	readonly start: string;
	readonly end: string;
	readonly budgetCents: number;
}

/** What a good save does. */
export type SaleEventPlan =
	| { readonly kind: "create"; readonly fields: SaleEventFields }
	| {
			readonly kind: "edit";
			readonly id: string;
			readonly before: SaleEventFields;
			readonly fields: SaleEventFields;
	  }
	| { readonly kind: "same"; readonly id: string };

/** `saleEventSaveCheck`'s answer: the plan to persist, or why not. */
export type SaleEventSaveCheck =
	| { readonly ok: true; readonly plan: SaleEventPlan }
	| {
			readonly ok: false;
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<SaleEventField, string>>>;
			readonly first: SaleEventField;
	  }
	| { readonly ok: false; readonly kind: "gone" | "stale"; readonly message: string };

/** Decides a write on the events as they are now: the form's checks again, a row that is gone or changed, and nothing to change. */
export function saleEventSaveCheck(
	context: SaleEventContext,
	request: SaleEventSaveRequest,
): SaleEventSaveCheck {
	const editing = request.id === undefined ? undefined : context.events.find((e) => e.id === request.id);
	if (request.id !== undefined) {
		if (editing === undefined) return { ok: false, kind: "gone", message: SALE_EVENT_WORDS.gone };
		if (request.basis !== saleEventBasis(editing))
			return { ok: false, kind: "stale", message: SALE_EVENT_WORDS.stale };
	} else if (context.events.length >= SALE_EVENT_LIMITS.maxEvents) {
		return { ok: false, kind: "refused", errors: { name: SALE_EVENT_WORDS.full }, first: "name" };
	}
	const checked = saleEventFormCheck(
		context,
		{
			name: request.name,
			tag: request.tag,
			start: request.start,
			end: request.end,
			budget: amountText(request.budgetCents),
		},
		editing,
	);
	if (!checked.ok) return { ok: false, kind: "refused", errors: checked.errors, first: checked.first };
	if (editing === undefined) return { ok: true, plan: { kind: "create", fields: checked.fields } };
	const before = fieldsOf(editing);
	if (saleEventBasis(before) === saleEventBasis(checked.fields))
		return { ok: true, plan: { kind: "same", id: editing.id } };
	return { ok: true, plan: { kind: "edit", id: editing.id, before, fields: checked.fields } };
}
