/**
 * The other lists kept beside the gifts (MR-498, MR-520, MR-521): people, Christmas cards and December plans. Each is added to,
 * changed and removed (archived) the same way, checked here on what was typed and again on the Worker's own rows. Pure: nothing is
 * written here.
 */

import {
	activeGifts,
	CHRISTMAS_CLOSED_WORDS,
	CHRISTMAS_GONE_WORDS,
	CHRISTMAS_NOTE_MAX,
	CHRISTMAS_RECIPIENT_MAX,
	CHRISTMAS_STALE_WORDS,
	upcomingChristmasYear,
	type ChristmasGift,
} from "./christmas.ts";
import {
	cardEntryOf,
	christmasEntryBasis,
	planEntryOf,
	type ChristmasCard,
	type ChristmasDelivery,
	type ChristmasEntry,
	type ChristmasList,
	type ChristmasPerson,
	type ChristmasPlanItem,
} from "./christmas-entry.ts";
import { CHRISTMAS_BUYER_WORDS } from "./christmas.ts";
import type { ChristmasBuyer } from "./christmas-buyers.ts";
import { plainText } from "./christmas-text.ts";
import type { IsoDate } from "./dates.ts";

/** Longest name on the Christmas card list. */
export const CHRISTMAS_CARD_NAME_MAX = 80;
/** Longest card address. */
export const CHRISTMAS_ADDRESS_MAX = 200;
/** Longest description of a December plan. */
export const CHRISTMAS_WHAT_MAX = 120;

/** Most people the list holds. */
export const CHRISTMAS_MAX_PEOPLE = 100;
/** Most Christmas cards the list holds. */
export const CHRISTMAS_MAX_CARDS = 300;
/** Most December plans the list holds. */
export const CHRISTMAS_MAX_PLANS = 200;

/** The fields in the order a form shows them: the first with a mistake gets focus. */
export const CHRISTMAS_ENTRY_FIELD_ORDER = [
	"name",
	"delivery",
	"address",
	"from",
	"note",
	"day",
	"time",
	"what",
] as const;

/** The entry form fields that can carry an error. */
export type ChristmasEntryField = (typeof CHRISTMAS_ENTRY_FIELD_ORDER)[number];

/** One message per entry form field that has a mistake. */
export type ChristmasEntryErrors = Readonly<Partial<Record<ChristmasEntryField, string>>>;

// ---------------------------------------------------------------------------------------------------------------
// The forms

/** What was typed for one entry. */
export type ChristmasEntryForm =
	| { readonly list: "person"; readonly name: string }
	| {
			readonly list: "card";
			readonly name: string;
			readonly delivery: ChristmasDelivery;
			readonly address: string;
			readonly fromBuyer: ChristmasBuyer;
			readonly note: string;
			readonly sent: boolean;
	  }
	| {
			readonly list: "plan";
			readonly day: string;
			readonly time: string;
			readonly what: string;
			readonly done: boolean;
	  };

/** The empty form for adding to a list. */
export function christmasEntryBlank(list: ChristmasList): ChristmasEntryForm {
	switch (list) {
		case "person":
			return { list, name: "" };
		case "card":
			return { list, name: "", delivery: "shipping", address: "", fromBuyer: "", note: "", sent: false };
		case "plan":
			return { list, day: "", time: "", what: "", done: false };
	}
}

/** A saved entry put back into the form for editing. */
export function christmasEntryFormFor(entry: ChristmasEntry): ChristmasEntryForm {
	switch (entry.list) {
		case "person":
			return entry;
		case "card":
			return {
				...entry,
				address: entry.address ?? "",
				fromBuyer: entry.fromBuyer ?? "",
				note: entry.note ?? "",
			};
		case "plan":
			return { ...entry, day: String(entry.day), time: entry.time ?? "" };
	}
}

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^(?:[1-9]|[12]\d|3[01])$/;

/** A field that may be left empty (null). */
function optional(
	errors: Partial<Record<ChristmasEntryField, string>>,
	field: ChristmasEntryField,
	text: string,
	max: number,
): string | null {
	if (text.trim() === "") return null;
	const read = plainText(text, max, "");
	if ("problem" in read) {
		// eslint-disable-next-line security/detect-object-injection -- `field` is a ChristmasEntryField
		errors[field] = read.problem;
		return null;
	}
	return read.text;
}

function required(
	errors: Partial<Record<ChristmasEntryField, string>>,
	field: ChristmasEntryField,
	text: string,
	max: number,
	empty: string,
): string {
	const read = plainText(text, max, empty);
	if ("problem" in read) {
		// eslint-disable-next-line security/detect-object-injection -- `field` is a ChristmasEntryField
		errors[field] = read.problem;
		return "";
	}
	return read.text;
}

/** A typed entry turned into a good value, or the errors by field. */
export type ChristmasEntryFormCheck =
	| { readonly ok: true; readonly entry: ChristmasEntry }
	| { readonly ok: false; readonly errors: ChristmasEntryErrors; readonly first: ChristmasEntryField };

/** Checks what was typed: the one place an entry's rules live, run by the page and again by the Worker. */
export function christmasEntryFormCheck(form: ChristmasEntryForm): ChristmasEntryFormCheck {
	const errors: Partial<Record<ChristmasEntryField, string>> = {};
	const entry = ((): ChristmasEntry => {
		switch (form.list) {
			case "person":
				return {
					list: form.list,
					name: required(errors, "name", form.name, CHRISTMAS_RECIPIENT_MAX, "Enter a name."),
				};
			case "card":
				return {
					list: form.list,
					name: required(errors, "name", form.name, CHRISTMAS_CARD_NAME_MAX, "Enter a name."),
					delivery: form.delivery,
					address: optional(errors, "address", form.address, CHRISTMAS_ADDRESS_MAX),
					fromBuyer: form.fromBuyer === "" ? null : form.fromBuyer,
					note: optional(errors, "note", form.note, CHRISTMAS_NOTE_MAX),
					sent: form.sent,
				};
			case "plan": {
				if (!DAY.test(form.day)) errors.day = "Pick a day in December.";
				const time = form.time.trim();
				if (time !== "" && !TIME.test(time)) errors.time = "Use the 24-hour clock, like 18:00.";
				return {
					list: form.list,
					day: Number(form.day),
					time: time === "" ? null : time,
					what: required(errors, "what", form.what, CHRISTMAS_WHAT_MAX, "Enter what is planned."),
					done: form.done,
				};
			}
		}
	})();
	const first = CHRISTMAS_ENTRY_FIELD_ORDER.find((field) => field in errors);
	return first === undefined ? { ok: true, entry } : { ok: false, errors, first };
}

// ---------------------------------------------------------------------------------------------------------------
// The checks the Worker runs on its own rows

/** A save of one entry: `id` and `basis` are given when changing an existing one. */
export interface ChristmasEntryRequest {
	readonly id?: string;
	readonly basis?: string;
	readonly year: number;
	readonly entry: ChristmasEntry;
}

/** A request to remove one entry. */
export interface ChristmasEntryRemoveRequest {
	readonly list: ChristmasList;
	readonly id: string;
	readonly basis: string;
}

/** What a check reads: the season's year, whether it is closed, today, and the live rows of every list. */
export interface ChristmasEntryRows {
	readonly year: number;
	readonly closed: boolean;
	readonly today: IsoDate;
	readonly gifts: readonly ChristmasGift[];
	readonly people: readonly ChristmasPerson[];
	readonly cards: readonly ChristmasCard[];
	readonly plans: readonly ChristmasPlanItem[];
	/** The buyers on the list now (MR-581): the ones a card may be from. */
	readonly buyerIds: ReadonlySet<ChristmasBuyer>;
}

/** What saving an entry will write. */
export type ChristmasEntryPlan =
	| { readonly kind: "create"; readonly entry: ChristmasEntry; readonly sentYear: number | null }
	| {
			readonly kind: "edit";
			readonly id: string;
			readonly before: ChristmasEntry;
			readonly entry: ChristmasEntry;
			/** A card's "sent for" year before and after. */
			readonly sentYearBefore: number | null;
			readonly sentYear: number | null;
	  }
	| { readonly kind: "same"; readonly id: string };

/** An entry save that may be written, or why not. */
export type ChristmasEntryCheck =
	| { readonly ok: true; readonly plan: ChristmasEntryPlan }
	| {
			readonly ok: false;
			readonly kind: "refused";
			readonly errors: ChristmasEntryErrors;
			readonly first: ChristmasEntryField;
	  }
	| { readonly ok: false; readonly kind: "gone" | "closed" | "stale" | "full"; readonly message: string };

/** Refuses a person who is already on the list. */
export const CHRISTMAS_LISTED_WORDS = "That person is already on the list.";
/** Refuses removing a person who still has gifts. */
export const CHRISTMAS_HAS_GIFTS_WORDS = "That person still has gifts. Remove them first.";
/** Refuses a change to an entry that is no longer there. */
export const CHRISTMAS_LIST_GONE_WORDS = "That isn't on the list any more.";

const LIMITS: Readonly<Record<ChristmasList, number>> = {
	person: CHRISTMAS_MAX_PEOPLE,
	card: CHRISTMAS_MAX_CARDS,
	plan: CHRISTMAS_MAX_PLANS,
};

/** Most entries a list holds. */
// eslint-disable-next-line security/detect-object-injection -- `list` is one of CHRISTMAS_LISTS
export const christmasEntryLimit = (list: ChristmasList): number => LIMITS[list];

/** The refusal when a list is full. */
export const christmasFullWords = (list: ChristmasList): string => {
	// eslint-disable-next-line security/detect-object-injection -- `list` is one of CHRISTMAS_LISTS
	const things = { person: "people", card: "cards", plan: "plans" }[list];
	// eslint-disable-next-line security/detect-object-injection -- `list` is one of CHRISTMAS_LISTS
	return `That list holds at most ${String(LIMITS[list])} ${things}. Remove one first.`;
};

/** Cards stand from year to year; everything else belongs to a season and is read-only once it closes. */
export const isByYear = (list: ChristmasList): boolean => list !== "card";

const lower = (text: string): string => text.toLowerCase();

interface Stored {
	readonly entry: ChristmasEntry;
	readonly sentYear: number | null;
}

function storedEntry(rows: ChristmasEntryRows, list: ChristmasList, id: string): Stored | undefined {
	switch (list) {
		case "person": {
			const person = rows.people.find((p) => p.id === id);
			return person === undefined ? undefined : { entry: { list, name: person.name }, sentYear: null };
		}
		case "card": {
			const card = rows.cards.find((c) => c.id === id);
			return card === undefined
				? undefined
				: {
						entry: cardEntryOf(card, upcomingChristmasYear(rows.today)),
						sentYear: card.sentYear ?? null,
					};
		}
		case "plan": {
			const plan = rows.plans.find((p) => p.id === id);
			return plan === undefined ? undefined : { entry: planEntryOf(plan), sentYear: null };
		}
	}
}

const countOf = (rows: ChristmasEntryRows, list: ChristmasList): number =>
	// eslint-disable-next-line security/detect-object-injection -- `list` is one of CHRISTMAS_LISTS
	({ person: rows.people, card: rows.cards, plan: rows.plans })[list].length;

/** The "sent for" year a card gets: this Christmas when ticked; unticking clears this one only, never an older record. */
function sentYearOf(entry: ChristmasEntry, before: number | null, today: IsoDate): number | null {
	if (entry.list !== "card") return null;
	const upcoming = upcomingChristmasYear(today);
	if (entry.sent) return upcoming;
	return before === upcoming ? null : before;
}

/** Decides an add or a change of an entry on the Worker's own rows. A person is only added or removed, never renamed. */
export function christmasEntrySaveCheck(
	rows: ChristmasEntryRows,
	request: ChristmasEntryRequest,
): ChristmasEntryCheck {
	const { list } = request.entry;
	if (isByYear(list) && request.year !== rows.year) {
		return { ok: false, kind: "gone", message: CHRISTMAS_GONE_WORDS };
	}
	const checked = christmasEntryFormCheck(christmasEntryFormFor(request.entry));
	if (!checked.ok) return { ok: false, kind: "refused", errors: checked.errors, first: checked.first };
	const { entry } = checked;
	if (isByYear(list) && rows.closed) return { ok: false, kind: "closed", message: CHRISTMAS_CLOSED_WORDS };
	// A card keeps a removed buyer it already has; nothing else takes one.
	if (entry.list === "card" && entry.fromBuyer !== null && !rows.buyerIds.has(entry.fromBuyer)) {
		const before = rows.cards.find((c) => c.id === request.id)?.fromBuyer;
		if (before !== entry.fromBuyer) {
			return { ok: false, kind: "refused", errors: { from: CHRISTMAS_BUYER_WORDS }, first: "from" };
		}
	}
	if (request.id !== undefined) {
		const stored = list === "person" ? undefined : storedEntry(rows, list, request.id);
		if (stored === undefined) return { ok: false, kind: "gone", message: CHRISTMAS_LIST_GONE_WORDS };
		if (request.basis !== christmasEntryBasis(stored.entry)) {
			return { ok: false, kind: "stale", message: CHRISTMAS_STALE_WORDS };
		}
		if (christmasEntryBasis(stored.entry) === christmasEntryBasis(entry)) {
			return { ok: true, plan: { kind: "same", id: request.id } };
		}
		return {
			ok: true,
			plan: {
				kind: "edit",
				id: request.id,
				before: stored.entry,
				entry,
				sentYearBefore: stored.sentYear,
				sentYear: sentYearOf(entry, stored.sentYear, rows.today),
			},
		};
	}
	if (entry.list === "person") {
		const listed = [...rows.people.map((p) => p.name), ...activeGifts(rows.gifts).map((g) => g.recipient)];
		if (listed.some((other) => lower(other) === lower(entry.name))) {
			return { ok: false, kind: "refused", errors: { name: CHRISTMAS_LISTED_WORDS }, first: "name" };
		}
	}
	// eslint-disable-next-line security/detect-object-injection -- `list` is one of CHRISTMAS_LISTS
	if (countOf(rows, list) >= LIMITS[list]) {
		return { ok: false, kind: "full", message: christmasFullWords(list) };
	}
	return { ok: true, plan: { kind: "create", entry, sentYear: sentYearOf(entry, null, rows.today) } };
}

/** Whether an entry may be removed, or why not. */
export type ChristmasEntryRemoveCheck =
	| { readonly ok: true; readonly before: ChristmasEntry; readonly sentYear: number | null }
	| { readonly ok: false; readonly kind: "stale" | "gone" | "closed" | "refused"; readonly message: string };

/** Removes (archives) an entry: there, as the page read it, its season open, and a person only with no gifts. */
export function christmasEntryRemoveCheck(
	rows: ChristmasEntryRows,
	request: ChristmasEntryRemoveRequest,
): ChristmasEntryRemoveCheck {
	const stored = storedEntry(rows, request.list, request.id);
	if (stored === undefined) return { ok: false, kind: "gone", message: CHRISTMAS_LIST_GONE_WORDS };
	if (isByYear(request.list) && rows.closed) {
		return { ok: false, kind: "closed", message: CHRISTMAS_CLOSED_WORDS };
	}
	if (request.basis !== christmasEntryBasis(stored.entry)) {
		return { ok: false, kind: "stale", message: CHRISTMAS_STALE_WORDS };
	}
	const { entry } = stored;
	if (
		entry.list === "person" &&
		activeGifts(rows.gifts).some((g) => lower(g.recipient) === lower(entry.name))
	) {
		return { ok: false, kind: "refused", message: CHRISTMAS_HAS_GIFTS_WORDS };
	}
	return { ok: true, before: entry, sentYear: stored.sentYear };
}
