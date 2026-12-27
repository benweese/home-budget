/**
 * The Cards page (MR-126): the admin's list of "last four digits of a card -> who it belongs to, from which day to which day".
 * Pure: a plain-JSON {@link CardsSnapshot} comes in, the page's words and checks go out, and a good form comes back as the
 * request to send. Nothing here reads or writes a database; the Worker runs the same checks again on its own rows before it
 * writes.
 *
 * The rules are not here. A row's problems are `cardRowProblems`, the row a card falls under on a day is `cardRowOn` (through
 * `resolveOwner`), and a pasted bank line is read by `matchLine` then `resolveOwner`: the same functions reconcile calls, so what
 * the page says about a line is what reconcile will do with it. The page words their answers and asks them with the table as it is.
 *
 * Nothing here ever holds a pasted bank line beyond the call: the look-up reads it and returns words; it is not part of any
 * snapshot, request or answer.
 */

import { addDays, compareDates, isIsoDate, parseIsoDate, type IsoDate } from "./dates.ts";
import { matchLine, type AliasRow, type BankLineWords, type MovementRow } from "./matching.ts";
import { cardRowProblems, HOUSEHOLD, resolveOwner, type CardRow, type OwnerReason } from "./owners.ts";

/** Longest note the page takes (the Worker enforces the same). */
export const CARD_MAX_NOTES = 200;

/** The first and last day a card's row may name (the same calendar every page uses). */
export const CARD_FIRST_DAY: IsoDate = parseIsoDate("2000-01-01");
/** The latest day a card's row may name, and what an open-ended row is read as running to. */
export const CARD_LAST_DAY: IsoDate = parseIsoDate("2100-12-31");

/** One saved row. `id` is the row's own; the rest is a core {@link CardRow} plus the notes. */
export interface CardRecord extends CardRow {
	readonly id: string;
	readonly notes: string;
}

/** A choice in a dropdown: the stored value and the name shown. */
export interface CardChoice {
	readonly value: string;
	readonly label: string;
}

/**
 * Everything the page reads. `people` are the people a card may belong to (those with a login). `aliases`, `movements`, `words`
 * and `virtualCardOwner` are what reconcile reads a bank line with, so the look-up can read a pasted line the same way.
 */
export interface CardsSnapshot {
	readonly today: IsoDate;
	readonly cards: readonly CardRecord[];
	readonly people: readonly CardChoice[];
	readonly aliases: readonly AliasRow[];
	readonly movements: readonly MovementRow[];
	readonly words: BankLineWords;
	readonly virtualCardOwner: string;
}

/** The household as an owner (it is never a card's owner, but an alias or a rule may give a line to it). */
export const CARD_HOUSEHOLD_LABEL = "Household";
const GONE_OWNER_LABEL = "Someone who isn't listed";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** '2026-12-15' -> "Dec 15, 2026". */
function dayWords(date: IsoDate): string {
	const month = MONTHS.at(Number(date.slice(5, 7)) - 1) ?? "";
	return `${month} ${String(Number(date.slice(8, 10)))}, ${date.slice(0, 4)}`;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** Plain code-unit order: the same on every device, never the browser's locale. */
function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** The text that says what a person last saw of a row: a save that finds the row different is stale. */
export function cardBasis(card: CardRow & { readonly notes: string }): string {
	return JSON.stringify([card.last4, card.owner, card.from ?? null, card.to ?? null, card.notes]);
}

/** The words for a row that isn't there, and for one that changed (shared by the Worker and the mock). */
export const CARD_GONE_WORDS = "That card is already gone. The list has been read again.";
/** Refuses a write when the card row changed after the page read it. */
export const CARD_STALE_WORDS =
	"That card changed since you opened it, so nothing was saved. The list has been read again: look at it, then change it again.";

const inRange = (date: IsoDate): boolean =>
	compareDates(date, CARD_FIRST_DAY) >= 0 && compareDates(date, CARD_LAST_DAY) <= 0;

/** The days a row covers, in words ("Every day", "From Oct 1, 2026", "Through Sep 30, 2026", "Oct 1, 2026 through Dec 31, 2026"). */
export function cardDaysText(row: CardRow): string {
	if (row.from === undefined && row.to === undefined) return "Every day, no first or last day";
	if (row.to === undefined && row.from !== undefined) return `From ${dayWords(row.from)}, still in use`;
	if (row.from === undefined && row.to !== undefined) return `Through ${dayWords(row.to)}`;
	return `${dayWords(row.from ?? CARD_FIRST_DAY)} through ${dayWords(row.to ?? CARD_LAST_DAY)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Problems
// ---------------------------------------------------------------------------------------------------------------

/** One thing wrong with a row, and which kind it is (the form puts an overlap on the card field). */
interface CardProblem {
	readonly kind: "digits" | "reversed" | "overlap" | "owner" | "other";
	readonly text: string;
	/** For an overlap: the other row. */
	readonly other?: CardRecord;
}

/**
 * Every problem in a table, by row id: what `cardRowProblems` finds (a card that isn't four digits, a last day before the first,
 * the same card on two rows with overlapping days) in the words the page uses, plus an owner who isn't one of the people. The shared
 * check says "row 3" by table order; this names the other row's days instead.
 */
function problemsOf(
	rows: readonly CardRecord[],
	people: readonly CardChoice[],
): Map<string, readonly CardProblem[]> {
	const found = cardRowProblems(rows);
	const out = new Map<string, readonly CardProblem[]>();
	rows.forEach((row, i) => {
		const own: CardProblem[] = (found.get(i) ?? []).map((text): CardProblem => {
			const other = /^same card as row (\d+) with overlapping dates$/.exec(text)?.at(1);
			const twin = other === undefined ? undefined : rows.at(Number(other) - 1);
			if (twin !== undefined) {
				return {
					kind: "overlap",
					other: twin,
					text: `Its days overlap another row for this card (${cardDaysText(twin)}), so reconcile ignores both until one is fixed.`,
				};
			}
			if (text === "card must be the last 4 digits") {
				return {
					kind: "digits",
					text: "The card has to be exactly 4 digits, so reconcile ignores this row.",
				};
			}
			if (text === "effective to is before effective from") {
				return {
					kind: "reversed",
					text: "The last day is before the first day, so reconcile ignores this row.",
				};
			}
			return { kind: "other", text: `${text.charAt(0).toUpperCase()}${text.slice(1)}.` };
		});
		if (!people.some((p) => p.value === row.owner)) {
			own.push({
				kind: "owner",
				text: "The owner is not one of the people any more. Pick who the card belongs to.",
			});
		}
		if (own.length > 0) out.set(row.id, own);
	});
	return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------------------------------------------

/** Where a card row's dates sit against today. */
export type CardStatus = "in use" | "upcoming" | "ended";

/** One row of the list, in words. */
export interface CardRowView {
	readonly id: string;
	/** "Card ending 1031". */
	readonly title: string;
	readonly last4: string;
	readonly ownerLabel: string;
	/** The days it covers, both ends inclusive. */
	readonly daysText: string;
	readonly status: CardStatus;
	/** "In use", "Starts Oct 1, 2026", "Ended Sep 30, 2026"; an end still ahead says "In use through Dec 31, 2026". */
	readonly statusText: string;
	readonly notes: string;
	/** True when the row has a last day (the End box offers "No last day" only then). */
	readonly hasLastDay: boolean;
	/** Plain-words problems with the row. Empty = fine. */
	readonly problems: readonly string[];
}

/** Everything the Cards page draws for one snapshot, filter and show-ended choice (MR-126). */
export interface CardsPage {
	readonly rows: readonly CardRowView[];
	/** "3 cards." / "1 card." / "No cards yet." and, with a filter, "Showing 2 of 3." */
	readonly countText: string;
	/** "2 need fixing." or an empty string. */
	readonly problemText: string;
	/** "2 ended cards are hidden." / "Showing the 2 ended cards." or an empty string. */
	readonly endedText: string;
	readonly endedCount: number;
	/** True when the table has no rows at all (the empty state), whatever the filter. */
	readonly empty: boolean;
	/** True when a filter hides every row (a different empty state). */
	readonly noneShown: boolean;
	/** The people a card may belong to, after "Pick a person". */
	readonly ownerChoices: readonly CardChoice[];
}

/** How the card list is narrowed. */
export interface CardsPageOptions {
	/** Words from the card, owner or notes to narrow the list to. */
	readonly filter?: string;
	/** Ended rows are hidden unless this is true (or they have a problem). */
	readonly showEnded?: boolean;
}

/** "Pick a person" is the empty choice of the owner dropdown. */
export const CARD_NO_OWNER_LABEL = "Pick a person";

const statusOf = (row: CardRow, today: IsoDate): CardStatus => {
	if (row.to !== undefined && compareDates(row.to, today) < 0) return "ended";
	return row.from !== undefined && compareDates(row.from, today) > 0 ? "upcoming" : "in use";
};

function statusWords(row: CardRow, status: CardStatus): string {
	if (status === "ended" && row.to !== undefined) return `Ended ${dayWords(row.to)}`;
	if (status === "upcoming" && row.from !== undefined) return `Starts ${dayWords(row.from)}`;
	return row.to === undefined ? "In use" : `In use through ${dayWords(row.to)}`;
}

const ownerLabelOf = (people: readonly CardChoice[], owner: string): string =>
	owner === HOUSEHOLD
		? CARD_HOUSEHOLD_LABEL
		: (people.find((p) => p.value === owner)?.label ?? GONE_OWNER_LABEL);

/** The words of a filter: lower case, split on anything that is not a letter or digit. */
const filterWords = (text: string): string[] =>
	text
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((w) => w !== "");

/**
 * The page's list: open rows first (in use, then yet to start), then ended ones, each by card then first day. `filter` narrows it to
 * rows whose card, owner or notes contain the typed words; the counts and "N need fixing" always cover the whole table, so a filter
 * never hides a problem.
 */
export function cardsPage(snapshot: CardsSnapshot, options: CardsPageOptions = {}): CardsPage {
	const { today, cards, people } = snapshot;
	const problems = problemsOf(cards, people);
	const order: Readonly<Record<CardStatus, number>> = { "in use": 0, upcoming: 1, ended: 2 };
	const views = cards
		.map((card): CardRowView => {
			const status = statusOf(card, today);
			return {
				id: card.id,
				title: `Card ending ${card.last4}`,
				last4: card.last4,
				ownerLabel: ownerLabelOf(people, card.owner),
				daysText: cardDaysText(card),
				status,
				statusText: statusWords(card, status),
				notes: card.notes,
				hasLastDay: card.to !== undefined,
				problems: (problems.get(card.id) ?? []).map((p) => p.text),
			};
		})
		.sort(
			(x, y) =>
				order[x.status] - order[y.status] ||
				compareText(x.last4, y.last4) ||
				compareText(firstDayOf(cards, x.id), firstDayOf(cards, y.id)) ||
				compareText(x.id, y.id),
		);
	const words = filterWords(options.filter ?? "");
	const byWords = (v: CardRowView): boolean => {
		if (words.length === 0) return true;
		const hay = filterWords(`${v.last4} ${v.ownerLabel} ${v.notes}`);
		return words.every((w) => hay.some((h) => h.includes(w)));
	};
	const endedCount = views.filter((v) => v.status === "ended").length;
	const shown = views.filter(
		(v) => byWords(v) && (v.status !== "ended" || options.showEnded === true || v.problems.length > 0),
	);
	const hiddenEnded = views.filter(
		(v) => byWords(v) && v.status === "ended" && options.showEnded !== true && v.problems.length === 0,
	).length;
	const open = views.length - endedCount;
	const fixing = views.filter((v) => v.problems.length > 0).length;
	return {
		rows: shown,
		countText:
			views.length === 0
				? "No cards yet."
				: words.length === 0
					? `${plural(open, "card", "cards")}.`
					: `Showing ${String(shown.filter((v) => v.status !== "ended").length)} of ${String(open)}.`,
		problemText: fixing === 0 ? "" : `${String(fixing)} ${fixing === 1 ? "needs" : "need"} fixing.`,
		endedText:
			endedCount === 0
				? ""
				: options.showEnded === true
					? `Showing the ${plural(endedCount, "ended card", "ended cards")}.`
					: hiddenEnded === 0
						? ""
						: `${plural(hiddenEnded, "ended card is", "ended cards are")} hidden.`,
		endedCount,
		empty: views.length === 0,
		noneShown: views.length > 0 && shown.length === 0,
		ownerChoices: [{ value: "", label: CARD_NO_OWNER_LABEL }, ...people],
	};
}

/** A row's first day as text for sorting ("" = since always, so it sorts first). */
const firstDayOf = (cards: readonly CardRecord[], id: string): string =>
	cards.find((c) => c.id === id)?.from ?? "";

// ---------------------------------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------------------------------

/** The card form's fields that can carry an error. */
export type CardFormField = "last4" | "owner" | "from" | "to" | "notes";

/** The fields in the order the form shows them: the first with a mistake gets focus. */
export const CARD_FIELD_ORDER: readonly CardFormField[] = ["last4", "owner", "from", "to", "notes"];

/** One message per card form field that has a mistake. */
export type CardErrors = Readonly<Partial<Record<CardFormField, string>>>;

/** What was typed and picked. "" in the two days means "since always" / "still in use". `id` and `basis` are set when changing a row. */
export interface CardFormInput {
	readonly id?: string;
	readonly basis?: string;
	readonly last4: string;
	readonly owner: string;
	readonly from: string;
	readonly to: string;
	readonly notes: string;
}

/** The write: the row's fields, trimmed, with nothing for an open day. `id` and `basis` name the row to change (none = a new row). */
export interface CardSaveRequest {
	readonly id?: string;
	readonly basis?: string;
	readonly last4: string;
	readonly owner: string;
	readonly from?: IsoDate;
	readonly to?: IsoDate;
	readonly notes: string;
}

/** A blank form for a new row. */
export function cardBlankForm(): CardFormInput {
	return { last4: "", owner: "", from: "", to: "", notes: "" };
}

/** The form filled from a saved row (the page adds `id` and `basis`). */
export function cardFormFor(card: CardRecord): CardFormInput {
	return {
		last4: card.last4,
		owner: card.owner,
		from: card.from ?? "",
		to: card.to ?? "",
		notes: card.notes,
	};
}

/** The request as the form it came from (so the Worker checks a request with the very same rules as the page's form). */
export function cardFormOfRequest(request: CardSaveRequest): CardFormInput {
	return {
		...(request.id === undefined ? {} : { id: request.id }),
		...(request.basis === undefined ? {} : { basis: request.basis }),
		last4: request.last4,
		owner: request.owner,
		from: request.from ?? "",
		to: request.to ?? "",
		notes: request.notes,
	};
}

/** A checked card form: the save request with any warnings, or the errors by field. */
export type CardFormCheck =
	| { readonly ok: true; readonly request: CardSaveRequest; readonly warnings: readonly string[] }
	| {
			readonly ok: false;
			readonly errors: CardErrors;
			/** The first field to fix, in the order the form shows them. */
			readonly first: CardFormField;
	  };

const draftId = "draft";

/** The table as it would be after the row is saved (the row with the same id replaced, else added at the end). */
function withRow(cards: readonly CardRecord[], row: CardRecord): CardRecord[] {
	const at = cards.findIndex((c) => c.id === row.id);
	return at < 0 ? [...cards, row] : cards.map((c, i) => (i === at ? row : c));
}

/**
 * Checks the form against the table before anything is sent: each mistake on its own field (a card that isn't four digits, nobody
 * picked or someone who isn't listed, a day that isn't real or is outside 2000 to 2100, a last day before the first, notes that are
 * too long, days that overlap another row for the same card). A good form comes back as the request to send, with warnings that don't block.
 */
export function cardFormCheck(snapshot: CardsSnapshot, input: CardFormInput): CardFormCheck {
	const mistakes = new Map<CardFormField, string>();
	const last4 = input.last4.trim();
	const notes = input.notes.trim();
	const fromText = input.from.trim();
	const toText = input.to.trim();

	if (last4 === "") mistakes.set("last4", "Enter the last 4 digits of the card.");
	else if (!/^\d{4}$/.test(last4)) {
		mistakes.set("last4", "Use exactly 4 digits, 0 to 9. Keep a zero at the start if the card has one.");
	}
	if (input.owner === "") mistakes.set("owner", "Pick who the card belongs to.");
	else if (!snapshot.people.some((p) => p.value === input.owner)) {
		mistakes.set("owner", "Pick one of the people in the list.");
	}
	const day = (text: string): IsoDate | undefined | "bad" => {
		if (text === "") return undefined;
		if (!isIsoDate(text)) return "bad";
		return inRange(text) ? text : "bad";
	};
	const from = day(fromText);
	const to = day(toText);
	if (from === "bad") {
		mistakes.set(
			"from",
			isIsoDate(fromText)
				? "Pick a day from 2000 through 2100."
				: "Pick a real day, or leave it empty for since always.",
		);
	}
	if (to === "bad") {
		mistakes.set(
			"to",
			isIsoDate(toText)
				? "Pick a day from 2000 through 2100."
				: "Pick a real day, or leave it empty for still in use.",
		);
	}
	if (
		from !== undefined &&
		from !== "bad" &&
		to !== undefined &&
		to !== "bad" &&
		compareDates(to, from) < 0
	) {
		mistakes.set("to", "The last day can't be before the first day.");
	}
	if (notes.length > CARD_MAX_NOTES) {
		mistakes.set("notes", `Keep the notes to ${String(CARD_MAX_NOTES)} characters or fewer.`);
	}

	// The same card on two rows with overlapping days: the check reconcile uses, on the table as it would be after the save.
	if (!mistakes.has("last4") && !mistakes.has("from") && !mistakes.has("to")) {
		const draft: CardRecord = {
			id: input.id ?? draftId,
			last4,
			owner: input.owner,
			...(from === undefined || from === "bad" ? {} : { from }),
			...(to === undefined || to === "bad" ? {} : { to }),
			notes,
		};
		const clash = problemsOf(withRow(snapshot.cards, draft), snapshot.people)
			.get(draft.id)
			?.find((p) => p.kind === "overlap");
		if (clash?.other !== undefined) {
			mistakes.set(
				"last4",
				`This card already has a row for some of these days (${cardDaysText(clash.other)}). End that one first, or pick other days here.`,
			);
		}
	}

	const first = CARD_FIELD_ORDER.find((f) => mistakes.has(f));
	if (first !== undefined) {
		return {
			ok: false,
			errors: Object.fromEntries(
				CARD_FIELD_ORDER.flatMap((f) => {
					const text = mistakes.get(f);
					return text === undefined ? [] : [[f, text]];
				}),
			),
			first,
		};
	}
	const request: CardSaveRequest = {
		...(input.id === undefined ? {} : { id: input.id }),
		...(input.basis === undefined ? {} : { basis: input.basis }),
		last4,
		owner: input.owner,
		...(from === undefined || from === "bad" ? {} : { from }),
		...(to === undefined || to === "bad" ? {} : { to }),
		notes,
	};
	const warnings =
		input.id === undefined
			? []
			: [
					"Entries already placed keep the owner they have. Only bank lines read from now on use this change.",
				];
	return { ok: true, request, warnings };
}

// ---------------------------------------------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------------------------------------------

/** What a save does: add a row, change one where it is, or nothing (nothing is different). */
export type CardPlan =
	| { readonly kind: "create"; readonly fields: CardRecordFields }
	| {
			readonly kind: "edit";
			readonly id: string;
			readonly before: CardRecordFields;
			readonly fields: CardRecordFields;
	  }
	| { readonly kind: "same"; readonly id: string };

/** A row without its id. */
export type CardRecordFields = CardRow & { readonly notes: string };

/** What saving a card will write, or why it won't (bad values, a stale page or a missing row). */
export type CardSaveCheck =
	| { readonly ok: true; readonly plan: CardPlan; readonly warnings: readonly string[] }
	| {
			readonly ok: false;
			readonly kind: "refused";
			readonly errors: CardErrors;
			readonly first: CardFormField;
	  }
	/** The row has changed since the page read it. */
	| { readonly ok: false; readonly kind: "stale"; readonly message: string }
	/** The row isn't there any more (removed, or never was). */
	| { readonly ok: false; readonly kind: "gone"; readonly message: string };

const fieldsOf = (card: CardRecordFields): CardRecordFields => ({
	last4: card.last4,
	owner: card.owner,
	...(card.from === undefined ? {} : { from: card.from }),
	...(card.to === undefined ? {} : { to: card.to }),
	notes: card.notes,
});

/**
 * Decides what a save does and whether it may: the row must still be as the person saw it, and the form must be good against
 * the table as it is now.
 */
export function cardSaveCheck(snapshot: CardsSnapshot, request: CardSaveRequest): CardSaveCheck {
	const current = request.id === undefined ? undefined : snapshot.cards.find((c) => c.id === request.id);
	if (request.id !== undefined && current === undefined) {
		return { ok: false, kind: "gone", message: CARD_GONE_WORDS };
	}
	if (current !== undefined && request.basis !== cardBasis(current)) {
		return { ok: false, kind: "stale", message: CARD_STALE_WORDS };
	}
	const checked = cardFormCheck(snapshot, cardFormOfRequest(request));
	if (!checked.ok) return { ok: false, kind: "refused", errors: checked.errors, first: checked.first };
	const fields = fieldsOf({ ...checked.request, notes: checked.request.notes });
	if (current === undefined)
		return { ok: true, plan: { kind: "create", fields }, warnings: checked.warnings };
	const before = fieldsOf(current);
	if (cardBasis(before) === cardBasis(fields)) {
		return { ok: true, plan: { kind: "same", id: current.id }, warnings: [] };
	}
	return { ok: true, plan: { kind: "edit", id: current.id, before, fields }, warnings: checked.warnings };
}

/** What saving will do, in one sentence (shown once the form is good). */
export function cardPlanWords(plan: CardPlan): string {
	switch (plan.kind) {
		case "create":
			return "A new row for this card.";
		case "edit":
			return "The row is changed where it is.";
		case "same":
			return "Nothing is different, so nothing will change.";
	}
}

// ---------------------------------------------------------------------------------------------------------------
// End and remove
// ---------------------------------------------------------------------------------------------------------------

/** Ending a row: the last day it covers, or `null` for no last day. The row stays, so the past keeps its owner. */
export interface CardEndRequest {
	readonly id: string;
	readonly basis: string;
	readonly on: IsoDate | null;
}

/** What ending (or reopening) a card will write, or why it won't. */
export type CardEndCheck =
	| {
			readonly ok: true;
			readonly plan: {
				readonly id: string;
				readonly before: CardRecordFields;
				readonly endOn: IsoDate | null;
			};
			readonly same: boolean;
			/** What the end gives: the day a replacement card may start from. */
			readonly warnings: readonly string[];
	  }
	| { readonly ok: false; readonly kind: "refused"; readonly message: string }
	| { readonly ok: false; readonly kind: "stale"; readonly message: string }
	| { readonly ok: false; readonly kind: "gone"; readonly message: string };

/**
 * Whether a row may end on a day: a real day in 2000 to 2100, not before the row's first day, and not leaving the card's days
 * overlapping another row for the same card. `on: null` clears the last day (so a mistaken End can be undone), under the same
 * overlap rule.
 */
export function cardEndCheck(snapshot: CardsSnapshot, request: CardEndRequest): CardEndCheck {
	const current = snapshot.cards.find((c) => c.id === request.id);
	if (current === undefined) return { ok: false, kind: "gone", message: CARD_GONE_WORDS };
	if (request.basis !== cardBasis(current)) return { ok: false, kind: "stale", message: CARD_STALE_WORDS };
	if (request.on !== null) {
		if (!inRange(request.on)) {
			return { ok: false, kind: "refused", message: "Pick a last day from 2000 through 2100." };
		}
		if (current.from !== undefined && compareDates(request.on, current.from) < 0) {
			return {
				ok: false,
				kind: "refused",
				message: `It can't end before it starts (${dayWords(current.from)}).`,
			};
		}
	}
	const changed: CardRecord = {
		id: current.id,
		last4: current.last4,
		owner: current.owner,
		...(current.from === undefined ? {} : { from: current.from }),
		...(request.on === null ? {} : { to: request.on }),
		notes: current.notes,
	};
	const clash = problemsOf(withRow(snapshot.cards, changed), snapshot.people)
		.get(current.id)
		?.find((p) => p.kind === "overlap");
	if (clash?.other !== undefined) {
		return {
			ok: false,
			kind: "refused",
			message: `Its days would still overlap another row for this card (${cardDaysText(clash.other)}). End or change that one first.`,
		};
	}
	return {
		ok: true,
		plan: { id: current.id, before: fieldsOf(current), endOn: request.on },
		same: (current.to ?? null) === request.on,
		warnings:
			request.on === null
				? []
				: [`A replacement card can start on ${dayWords(addDays(request.on, 1))}, the day after.`],
	};
}

/** Removing a row (it is archived: it stops mapping that card, and nothing is deleted). */
export interface CardRemoveRequest {
	readonly id: string;
	readonly basis: string;
}

/** Whether a card row may be removed, with what removing it means, or why not. */
export type CardRemoveCheck =
	| { readonly ok: true; readonly before: CardRecordFields; readonly warnings: readonly string[] }
	| { readonly ok: false; readonly kind: "stale"; readonly message: string }
	| { readonly ok: false; readonly kind: "gone"; readonly message: string };

/** Checks a remove against the rows as they are now; the Worker runs it on its own rows. */
export function cardRemoveCheck(snapshot: CardsSnapshot, request: CardRemoveRequest): CardRemoveCheck {
	const current = snapshot.cards.find((c) => c.id === request.id);
	if (current === undefined) return { ok: false, kind: "gone", message: CARD_GONE_WORDS };
	if (request.basis !== cardBasis(current)) return { ok: false, kind: "stale", message: CARD_STALE_WORDS };
	return {
		ok: true,
		before: fieldsOf(current),
		warnings: [
			"From now on, bank lines for this card on these days have no owner of their own. Entries already placed keep theirs.",
		],
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Look up a card owner
// ---------------------------------------------------------------------------------------------------------------

/** What the test box is given: the pasted bank line, an optional day (empty = today) and which way the money went. */
export interface CardLookupInput {
	readonly text: string;
	readonly day: string;
	readonly moneyIn: boolean;
}

/** Which rule decided: one of the owner rules, or a money movement (which has no card owner at all). */
export type CardLookupRule = OwnerReason["rule"] | "movement";

/** Who a pasted bank line's card would give it to, read the way reconcile reads it. */
export type CardLookupResult =
	| { readonly kind: "empty"; readonly text: string }
	| { readonly kind: "badDay"; readonly text: string }
	| {
			readonly kind: "read";
			/** One sentence: who owns it and why. */
			readonly text: string;
			/** "Card ending 1031" or "No card number on the line". */
			readonly cardText: string;
			/** The card's last four digits when the line has them. */
			readonly last4: string | undefined;
			readonly ownerLabel: string;
			/** The owner's id (a person, or the household). */
			readonly owner: string;
			readonly rule: CardLookupRule;
			/** The rule that decided, in words. */
			readonly ruleText: string;
			/** The day it was read for, in words. */
			readonly dayText: string;
	  };

const LOOKUP_EMPTY = "Paste a bank line to see who it belongs to.";
const LOOKUP_BAD_DAY = "Pick a real day, or leave the day empty for today.";

/**
 * Reads one pasted bank line the way reconcile does: `matchLine` reads it (money movement, alias, virtual card, card payment, the card's last
 * four digits), then `resolveOwner` decides the owner on the day, with the cards as they are. The line is only read: it is not kept anywhere.
 * With no day typed the day is today.
 */
export function cardLookup(snapshot: CardsSnapshot, input: CardLookupInput): CardLookupResult {
	const text = input.text.trim();
	if (text === "") return { kind: "empty", text: LOOKUP_EMPTY };
	const dayText = input.day.trim();
	if (dayText !== "" && !isIsoDate(dayText)) return { kind: "badDay", text: LOOKUP_BAD_DAY };
	const day = dayText === "" ? snapshot.today : parseIsoDate(dayText);
	const when = dayWords(day);
	// Only the sign matters, and only to the money movements.
	const read = matchLine(text, input.moneyIn ? 1 : -1, snapshot.aliases, snapshot.movements, snapshot.words);
	const label = (owner: string): string => ownerLabelOf(snapshot.people, owner);
	if (read.kind === "movement") {
		return {
			kind: "read",
			text: `A money movement (${read.movement}), so no card rule applies. It counts as the household's.`,
			cardText: "No card rule applies",
			last4: undefined,
			ownerLabel: CARD_HOUSEHOLD_LABEL,
			owner: HOUSEHOLD,
			rule: "movement",
			ruleText: `A money movement: ${read.movement}.`,
			dayText: when,
		};
	}
	const alias = read.tied === undefined ? read.alias : undefined;
	const result = resolveOwner(
		{
			...(alias?.owner === undefined ? {} : { alias: { name: alias.merchant, owner: alias.owner } }),
			bankLine: {
				virtualCard: read.virtualCard,
				cardPayment: read.alias?.cardPayment === true,
				...(read.last4 === undefined ? {} : { last4: read.last4 }),
			},
		},
		day,
		snapshot.cards,
		{ virtualCardOwner: snapshot.virtualCardOwner },
	);
	const owner = label(result.owner);
	const reason = result.reason;
	const ruleText = ruleWords(reason, owner, when);
	return {
		kind: "read",
		text: `${owner}: ${ruleText}`,
		cardText: read.last4 === undefined ? "No card number on the line" : `Card ending ${read.last4}`,
		last4: read.last4,
		ownerLabel: owner,
		owner: result.owner,
		rule: reason.rule,
		ruleText,
		dayText: when,
	};
}

function ruleWords(reason: OwnerReason, owner: string, when: string): string {
	switch (reason.rule) {
		case "manual":
			return "Set by hand.";
		case "alias":
			return `The alias "${reason.alias}" gives it to ${owner}.`;
		case "recurring":
			return `It is matched to the recurring item "${reason.item}", so it is the household's.`;
		case "virtual-card":
			return `A virtual-card charge: ${owner} is the virtual-card owner (a Settings row).`;
		case "card-payment":
			return "A payment to a household credit card, so it is the household's.";
		case "card":
			return reason.from === undefined
				? `Card ending ${reason.last4} belongs to ${owner}.`
				: `Card ending ${reason.last4} has belonged to ${owner} since ${dayWords(reason.from)}.`;
		case "default":
			if (reason.cardRowProblem !== undefined) {
				return `A row for card ending ${reason.cardRowProblem} covers ${when}, but it has a problem, so reconcile ignores it and the household gets the line. Fix the row.`;
			}
			if (reason.unknownCard !== undefined) {
				return `No row says whose card ending ${reason.unknownCard} is on ${when}, so it counts as the household's and reconcile flags it: whose card is this? Add a row for it.`;
			}
			return "There is no card number on the line, and no alias or card rule names an owner, so it is the household's.";
	}
}
