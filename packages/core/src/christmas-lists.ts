/**
 * The other lists kept beside the gifts (MR-498): each is added to, changed and removed (archived) the same way, checked here on the
 * Worker's own rows. Pure: nothing is written here.
 */

import {
	activeGifts,
	CHRISTMAS_CLOSED_WORDS,
	CHRISTMAS_GONE_WORDS,
	CHRISTMAS_RECIPIENT_MAX,
	CHRISTMAS_STALE_WORDS,
	type ChristmasGift,
} from "./christmas.ts";
import {
	christmasEntryBasis,
	type ChristmasEntry,
	type ChristmasList,
	type ChristmasPerson,
} from "./christmas-entry.ts";
import { plainText } from "./christmas-text.ts";

export const CHRISTMAS_MAX_PEOPLE = 100;

export type ChristmasEntryField = "name";

export interface ChristmasEntryRequest {
	readonly id?: string;
	readonly basis?: string;
	readonly year: number;
	readonly entry: ChristmasEntry;
}

export interface ChristmasEntryRemoveRequest {
	readonly list: ChristmasList;
	readonly id: string;
	readonly basis: string;
}

/** What a check reads: the season's year, whether it is closed and its rows (the live ones). */
export interface ChristmasEntryRows {
	readonly year: number;
	readonly closed: boolean;
	readonly gifts: readonly ChristmasGift[];
	readonly people: readonly ChristmasPerson[];
}

export type ChristmasEntryPlan =
	| { readonly kind: "create"; readonly entry: ChristmasEntry }
	| {
			readonly kind: "edit";
			readonly id: string;
			readonly before: ChristmasEntry;
			readonly entry: ChristmasEntry;
	  }
	| { readonly kind: "same"; readonly id: string };

export type ChristmasEntryCheck =
	| { readonly ok: true; readonly plan: ChristmasEntryPlan }
	| {
			readonly ok: false;
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<ChristmasEntryField, string>>>;
			readonly first: ChristmasEntryField;
	  }
	| { readonly ok: false; readonly kind: "gone" | "closed" | "stale" | "full"; readonly message: string };

export const CHRISTMAS_LISTED_WORDS = "That person is already on the list.";
export const CHRISTMAS_HAS_GIFTS_WORDS = "That person still has gifts. Remove them first.";
export const CHRISTMAS_LIST_GONE_WORDS = "That isn't on the list any more.";
export const CHRISTMAS_PEOPLE_FULL_WORDS = `A year holds at most ${String(CHRISTMAS_MAX_PEOPLE)} people.`;

const lower = (text: string): string => text.toLowerCase();

/** Decides an add or a change of an entry on the Worker's own rows. A person is only added or removed, never renamed. */
export function christmasEntrySaveCheck(
	rows: ChristmasEntryRows,
	request: ChristmasEntryRequest,
): ChristmasEntryCheck {
	if (request.year !== rows.year) return { ok: false, kind: "gone", message: CHRISTMAS_GONE_WORDS };
	const name = plainText(request.entry.name, CHRISTMAS_RECIPIENT_MAX, "Enter a name.");
	if ("problem" in name) return { ok: false, kind: "refused", errors: { name: name.problem }, first: "name" };
	if (rows.closed) return { ok: false, kind: "closed", message: CHRISTMAS_CLOSED_WORDS };
	if (request.id !== undefined) return { ok: false, kind: "gone", message: CHRISTMAS_LIST_GONE_WORDS };
	const listed = [...rows.people.map((p) => p.name), ...activeGifts(rows.gifts).map((g) => g.recipient)];
	if (listed.some((other) => lower(other) === lower(name.text))) {
		return { ok: false, kind: "refused", errors: { name: CHRISTMAS_LISTED_WORDS }, first: "name" };
	}
	if (rows.people.length >= CHRISTMAS_MAX_PEOPLE) {
		return { ok: false, kind: "full", message: CHRISTMAS_PEOPLE_FULL_WORDS };
	}
	return { ok: true, plan: { kind: "create", entry: { list: "person", name: name.text } } };
}

export type ChristmasEntryRemoveCheck =
	| { readonly ok: true; readonly before: ChristmasEntry }
	| { readonly ok: false; readonly kind: "stale" | "gone" | "closed" | "refused"; readonly message: string };

/** Removes (archives) an entry: there, as the page read it, the season open, and a person only with no gifts. */
export function christmasEntryRemoveCheck(
	rows: ChristmasEntryRows,
	request: ChristmasEntryRemoveRequest,
): ChristmasEntryRemoveCheck {
	const person = rows.people.find((p) => p.id === request.id);
	if (person === undefined) return { ok: false, kind: "gone", message: CHRISTMAS_LIST_GONE_WORDS };
	if (rows.closed) return { ok: false, kind: "closed", message: CHRISTMAS_CLOSED_WORDS };
	const before: ChristmasEntry = { list: "person", name: person.name };
	if (request.basis !== christmasEntryBasis(before)) {
		return { ok: false, kind: "stale", message: CHRISTMAS_STALE_WORDS };
	}
	if (activeGifts(rows.gifts).some((g) => lower(g.recipient) === lower(person.name))) {
		return { ok: false, kind: "refused", message: CHRISTMAS_HAS_GIFTS_WORDS };
	}
	return { ok: true, before };
}
