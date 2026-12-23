/** The shapes of the other Christmas lists' entries, apart from their checks (`christmas-lists.ts`) so the gift list can read them. */

export const CHRISTMAS_LISTS = ["person"] as const;
export type ChristmasList = (typeof CHRISTMAS_LISTS)[number];

/** A person listed by name, whether or not they have a gift yet. */
export interface ChristmasPerson {
	readonly id: string;
	readonly year: number;
	readonly name: string;
}

/** What was typed or sent for one entry of a list. */
export type ChristmasEntry = { readonly list: "person"; readonly name: string };

/** What a page read of an entry: it changes when the entry does. */
export const christmasEntryBasis = (entry: ChristmasEntry): string =>
	JSON.stringify([entry.list, entry.name]);
