/** The shapes of the other Christmas lists' entries, apart from their checks (`christmas-lists.ts`) so the gift list can read them. */

import type { ChristmasBuyer } from "./christmas-buyers.ts";

/** The lists kept beside the gifts. */
export const CHRISTMAS_LISTS = ["person", "card", "plan"] as const;
/** One of the lists beside the gifts. */
export type ChristmasList = (typeof CHRISTMAS_LISTS)[number];

/** How a Christmas card can reach someone. */
export const CHRISTMAS_DELIVERIES = ["email", "shipping"] as const;
/** How one Christmas card is sent. */
export type ChristmasDelivery = (typeof CHRISTMAS_DELIVERIES)[number];

/** A person listed by name, whether or not they have a gift yet. */
export interface ChristmasPerson {
	readonly id: string;
	readonly year: number;
	readonly name: string;
}

/** A Christmas card to send. The list stands from year to year. `address` is personal data. */
export interface ChristmasCard {
	readonly id: string;
	readonly name: string;
	readonly delivery: ChristmasDelivery;
	readonly address?: string;
	readonly fromBuyer?: ChristmasBuyer;
	readonly note?: string;
	/** The last Christmas it was sent for. */
	readonly sentYear?: number;
}

/** A plan for a day of December. */
export interface ChristmasPlanItem {
	readonly id: string;
	readonly year: number;
	readonly day: number;
	/** 24-hour "HH:MM". */
	readonly time?: string;
	readonly what: string;
	readonly done: boolean;
}

/** What is sent to save one entry of a list. */
export type ChristmasEntry =
	| { readonly list: "person"; readonly name: string }
	| {
			readonly list: "card";
			readonly name: string;
			readonly delivery: ChristmasDelivery;
			readonly address: string | null;
			readonly fromBuyer: ChristmasBuyer | null;
			readonly note: string | null;
			/** Sent for the Christmas that is next. */
			readonly sent: boolean;
	  }
	| {
			readonly list: "plan";
			readonly day: number;
			readonly time: string | null;
			readonly what: string;
			readonly done: boolean;
	  };

/** The entry shape of one particular list. */
export type ChristmasEntryOf<L extends ChristmasList> = Extract<ChristmasEntry, { readonly list: L }>;

/** A saved card as an entry; it reads as sent only when it was sent for the `upcoming` season's year. */
export const cardEntryOf = (card: ChristmasCard, upcoming: number): ChristmasEntryOf<"card"> => ({
	list: "card",
	name: card.name,
	delivery: card.delivery,
	address: card.address ?? null,
	fromBuyer: card.fromBuyer ?? null,
	note: card.note ?? null,
	sent: card.sentYear === upcoming,
});

/** A saved December plan as an entry. */
export const planEntryOf = (plan: ChristmasPlanItem): ChristmasEntryOf<"plan"> => ({
	list: "plan",
	day: plan.day,
	time: plan.time ?? null,
	what: plan.what,
	done: plan.done,
});

/** What a page read of an entry: it changes when the entry does. */
export function christmasEntryBasis(entry: ChristmasEntry): string {
	switch (entry.list) {
		case "person":
			return JSON.stringify([entry.list, entry.name]);
		case "card":
			return JSON.stringify([
				entry.list,
				entry.name,
				entry.delivery,
				entry.address,
				entry.fromBuyer,
				entry.note,
				entry.sent,
			]);
		case "plan":
			return JSON.stringify([entry.list, entry.day, entry.time, entry.what, entry.done]);
	}
}
