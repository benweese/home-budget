/**
 * The places the sales tax can be worked out for (MR-182): one table, one row per place, every figure a whole number of basis
 * points (hundredths of a percent). Plain retail only: the restaurant, hotel, car-rental and other special rates are not here.
 * The first row is the app's default place: a household that has not picked one gets it, and the Can I spend page starts there.
 *
 * Each row says how its rate is made (`pieces` add up to `rateBp`), whether the state taxes groceries (food for home use, which
 * decides what the "No sales tax on this" box says), the official page the rate comes from and the day it was last checked.
 * A rate here is a starting point, not tax advice: a rate changes by act of the state or city, so the `source` says where to look
 * and `asOf` says when somebody did. Pure data; the money math is `salesTaxCents`.
 */

import type { IsoDate } from "./dates.ts";
import { parseIsoDate } from "./dates.ts";
import { formatMoney } from "./format.ts";
import { salesTaxRateText, type PriceBreakdown } from "./sales-tax.ts";

/** One part of a combined rate: "Nebraska state 5.5%". */
export interface TaxPiece {
	readonly name: string;
	readonly rateBp: number;
}

/** A place's sales tax: its combined rate, how it is made and where that was checked (MR-182). */
export interface TaxPlace {
	/** Stable key, kept in the Settings row and on the wire: lower case letters and dashes. */
	readonly id: string;
	/** What people see: "Lincoln, NE". */
	readonly label: string;
	/** The name of the city, as it is said in a question ("Sioux Falls"). */
	readonly city: string;
	/** "NE" and "Nebraska". */
	readonly stateCode: string;
	readonly state: string;
	/** The combined rate in basis points: 725 is 7.25%. The pieces add up to it. */
	readonly rateBp: number;
	readonly pieces: readonly TaxPiece[];
	/** Whether the state (or city) taxes groceries: food for home use. Prepared food and the like are not what this is about. */
	readonly groceriesTaxed: boolean;
	/** Other spellings people use for the city, lower case, for Bob and Discord ("council bluffs"). The city itself always counts. */
	readonly aliases: readonly string[];
	/** The official page the rate and the grocery rule come from, and how well it was confirmed. */
	readonly source: string;
	/** The day the rate and the grocery rule were last checked. */
	readonly asOf: IsoDate;
	/** A change that is already scheduled, or a thing to watch; empty when there is none. */
	readonly watch: string;
}

const CHECKED: IsoDate = parseIsoDate("2026-12-10");

/**
 * The state rates (plain retail) as they stand on {@link CHECKED}, and where each came from. The official sites could not be opened
 * from the build network: every figure here was confirmed from secondary rate tables that agree with each other, and the
 * `source` says so. The official table is the thing to look at when a rate is wanted to the penny.
 */
const NEBRASKA_STATE_BP = 550;
const SOUTH_DAKOTA_STATE_BP = 420;
const IOWA_STATE_BP = 600;

/** The places the spend check can add sales tax for; the first is the default. */
export const TAX_PLACES: readonly TaxPlace[] = [
	{
		id: "lincoln-ne",
		label: "Lincoln, NE",
		city: "Lincoln",
		stateCode: "NE",
		state: "Nebraska",
		rateBp: 725,
		pieces: [
			{ name: "Nebraska state", rateBp: NEBRASKA_STATE_BP },
			{ name: "Lincoln city", rateBp: 175 },
		],
		groceriesTaxed: false,
		aliases: [],
		source:
			"Nebraska Department of Revenue sales and use tax rate table (state 5.5%, city rate by city ordinance; the city's renewal was approved in April 2025 and runs to 2033). Groceries: Nebraska exempts food for home consumption. Confirmed via secondary sources, check the official table.",
		asOf: CHECKED,
		watch: "",
	},
	{
		id: "omaha-ne",
		label: "Omaha, NE",
		city: "Omaha",
		stateCode: "NE",
		state: "Nebraska",
		rateBp: 700,
		pieces: [
			{ name: "Nebraska state", rateBp: NEBRASKA_STATE_BP },
			{ name: "Omaha city", rateBp: 150 },
		],
		groceriesTaxed: false,
		aliases: [],
		source:
			"Nebraska Department of Revenue sales and use tax rate table (state 5.5%, Omaha city 1.5%, plain retail: the restaurant tax is not here). Groceries: Nebraska exempts food for home consumption. Confirmed via secondary sources, check the official table.",
		asOf: CHECKED,
		watch: "A few districts inside Omaha's mail area have another rate; the table is for the city itself.",
	},
	{
		id: "sioux-falls-sd",
		label: "Sioux Falls, SD",
		city: "Sioux Falls",
		stateCode: "SD",
		state: "South Dakota",
		rateBp: 620,
		pieces: [
			{ name: "South Dakota state", rateBp: SOUTH_DAKOTA_STATE_BP },
			{ name: "Sioux Falls city", rateBp: 200 },
		],
		groceriesTaxed: true,
		aliases: ["siouxfalls"],
		source:
			"South Dakota Department of Revenue sales and use tax page (state 4.2% for now, municipal 2% for Sioux Falls). Groceries: South Dakota taxes food; the 2024 ballot measure to end that failed. Confirmed via secondary sources, check the official table.",
		asOf: CHECKED,
		watch:
			"The state's 4.2% is a temporary cut that ends June 30, 2027, when 4.5% returns (6.5% here). A 2026 law only redirects what the extra 0.3% raises, and a vote to refer it was being sought; check before July 2027.",
	},
	{
		id: "council-bluffs-ia",
		label: "Council Bluffs, IA",
		city: "Council Bluffs",
		stateCode: "IA",
		state: "Iowa",
		rateBp: 700,
		pieces: [
			{ name: "Iowa state", rateBp: IOWA_STATE_BP },
			{ name: "Pottawattamie County local option", rateBp: 100 },
		],
		groceriesTaxed: false,
		aliases: [],
		source:
			"Iowa Department of Revenue sales tax rate pages and its Iowa Sales Tax on Food page (state 6%, county local option 1%, no city tax). Groceries: Iowa exempts food for home use (Iowa Administrative Code 701-231 says so); candy, soft drinks and prepared food are taxed. Confirmed via secondary sources, check the official table.",
		asOf: CHECKED,
		watch: "",
	},
];

/** The place a household has until it picks one, and the Can I spend page starts on: the first row. */
export const DEFAULT_TAX_PLACE_ID = "lincoln-ne";

/** The Settings value (and the page's choice) for a household that adds no sales tax at all. */
export const NO_TAX_PLACE_ID = "none";

/** The words for that choice. */
export const NO_TAX_PLACE_LABEL = "No sales tax added";

/** The place with that id, if there is one. */
export function taxPlaceById(id: string | undefined): TaxPlace | undefined {
	return id === undefined ? undefined : TAX_PLACES.find((place) => place.id === id);
}

const firstPlace = (): TaxPlace => {
	const [first] = TAX_PLACES;
	if (first === undefined) throw new Error("The tax places table is empty");
	return first;
};

/** The default place. */
export const DEFAULT_TAX_PLACE: TaxPlace = firstPlace();

/**
 * The household's place from a stored Settings value. No row, or a blank (turned-off) row, is the default place; "none" is a
 * household that adds no tax; a value that names no place is the default too, with `bad` set so the caller can say so.
 */
export function taxPlaceFrom(stored: string | undefined): { readonly placeId: string; readonly bad?: true } {
	if (stored === undefined || stored === "") return { placeId: DEFAULT_TAX_PLACE_ID };
	if (stored === NO_TAX_PLACE_ID || taxPlaceById(stored) !== undefined) return { placeId: stored };
	return { placeId: DEFAULT_TAX_PLACE_ID, bad: true };
}

/** The places as the Settings page offers them: each place, then "no sales tax added". */
export const TAX_PLACE_CHOICES: readonly { readonly value: string; readonly label: string }[] = [
	...TAX_PLACES.map((place) => ({
		value: place.id,
		label: `${place.label} (${salesTaxRateText(place.rateBp)})`,
	})),
	{ value: NO_TAX_PLACE_ID, label: NO_TAX_PLACE_LABEL },
];

/** "Omaha, NE 7%": the place and its rate, for a line of the answer. */
export function taxPlaceNameWithRate(place: TaxPlace): string {
	return `${place.label} ${salesTaxRateText(place.rateBp)}`;
}

/**
 * What the "No sales tax on this" box says under its label, for the place chosen: where the state taxes groceries it says so
 * and asks for care; where it doesn't, groceries are the example. The app never ticks the box itself.
 */
export function noTaxHint(place: TaxPlace): string {
	return place.groceriesTaxed
		? `${place.state} taxes groceries, so tick this only for things that really are tax free. Otherwise ${salesTaxRateText(place.rateBp)} sales tax is added to the amount.`
		: `Tick this for things with no sales tax, for example groceries. Otherwise ${salesTaxRateText(place.rateBp)} sales tax is added to the amount.`;
}

/** The label of the box: where groceries are exempt it gives them as the example. */
export function noTaxLabel(place: TaxPlace): string {
	return place.groceriesTaxed ? "No sales tax on this" : "No sales tax on this (for example groceries)";
}

// ---------------------------------------------------------------------------------------------------------------
// Reading a place out of a question

/** A place is said after a word like "in" ("can I spend $40 in Omaha"); the bare name is not read. */
const PLACE_LEAD = /\b(?:in|at|near|around|from|within)(?: the)?(?: city of)?\s+/gi;
/** The state a place may be followed by: "NE", ", Nebraska", "south dakota", "IA". */
const STATE_AFTER = /^,?\s+(ne|nebraska|sd|south\s+dakota|ia|iowa)(?![\w])/i;

const isWord = (char: string | undefined): boolean => char !== undefined && /\w/.test(char);

/** The names a place goes by in a question: its city and its aliases, lower case. */
const namesOf = (place: TaxPlace): readonly string[] => [place.city.toLowerCase(), ...place.aliases];

/** Whether `name` stands in `text` as whole words (both lower case). */
function mentions(text: string, name: string): boolean {
	for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
		const before = at === 0 ? undefined : text.at(at - 1);
		if (!isWord(before) && !isWord(text.at(at + name.length))) return true;
	}
	return false;
}

/** The place the text following a lead word starts with, and how many characters its name and state take; none when no place starts it. */
function placeAt(after: string): { readonly place: TaxPlace; readonly length: number } | undefined {
	const lower = after.toLowerCase();
	for (const place of TAX_PLACES) {
		for (const name of namesOf(place)) {
			if (!lower.startsWith(name) || isWord(lower.at(name.length))) continue;
			const state = STATE_AFTER.exec(after.slice(name.length));
			const own = [place.stateCode.toLowerCase(), place.state.toLowerCase()];
			const said = state?.[1]?.toLowerCase().replace(/\s+/g, " ");
			const extra = state !== null && said !== undefined && own.includes(said) ? state[0].length : 0;
			return { place, length: name.length + extra };
		}
	}
	return undefined;
}

/**
 * The place a question says ("in Omaha", "at Sioux Falls", "in council bluffs, iowa"), and the question with that phrase taken out.
 * `place` is undefined when it names none; `undefined` as the whole answer when it names two different places, or a place's name
 * outside the "in Omaha" form (not plain: the person is asked, or the model reads it).
 */
export function placeInQuestion(
	text: string,
): { readonly place: TaxPlace | undefined; readonly rest: string } | undefined {
	const squashed = text.replace(/\s+/g, " ");
	const found = new Set<TaxPlace>();
	let rest = "";
	let from = 0;
	for (const lead of squashed.matchAll(PLACE_LEAD)) {
		const start = lead.index;
		const after = squashed.slice(start + lead[0].length);
		const hit = placeAt(after);
		if (hit === undefined) continue;
		found.add(hit.place);
		rest += `${squashed.slice(from, start)} `;
		from = start + lead[0].length + hit.length;
	}
	rest += squashed.slice(from);
	if (found.size > 1) return undefined;
	// A place name left over ("... or Sioux Falls", "... omaha") was not said as a place the check can use: not read, so the
	// price is never worked out at a place the person did not mean.
	const left = rest.toLowerCase();
	if (TAX_PLACES.some((place) => namesOf(place).some((name) => mentions(left, name)))) return undefined;
	return { place: [...found].at(0), rest: rest.replace(/\s+/g, " ").trim() };
}

/** Whether a question names this place in a way {@link placeInQuestion} reads (the model's pick of a place has to be one). */
export function questionNamesPlace(question: string, placeId: string): boolean {
	return placeInQuestion(question)?.place?.id === placeId;
}

/** " in Omaha, NE" when the check ran for a place that is not the household's default one; nothing otherwise. */
export function taxPlaceWhere(b: PriceBreakdown, defaultPlaceId?: string): string {
	const place = taxPlaceById(b.placeId);
	return place !== undefined && place.id !== defaultPlaceId ? ` in ${place.label}` : "";
}

/**
 * The tax line in words, for a reply that is plain text (Bob, Discord). Nothing when the household adds no tax. The place is
 * named only when it is not the household's default place (`defaultPlaceId`): the usual case needs no extra words. The page
 * draws the same three figures itself, each through the Money component.
 */
export function salesTaxLine(b: PriceBreakdown, defaultPlaceId?: string): string {
	const where = taxPlaceWhere(b, defaultPlaceId);
	switch (b.kind) {
		case "taxed":
			return `${formatMoney(b.priceCents)} plus ${formatMoney(b.taxCents)} sales tax (${salesTaxRateText(b.rateBp)}${where}) is ${formatMoney(b.totalCents)}.`;
		case "exempt":
			return `No sales tax on this${where}, so it stays ${formatMoney(b.priceCents)}.`;
		case "none":
			return "";
	}
}

/** The name of the tax line on the page: "Sales tax (Omaha, NE 7%)"; the rate alone for a rate that has no place. */
export function salesTaxName(b: PriceBreakdown): string {
	const place = taxPlaceById(b.placeId);
	return place === undefined
		? `Sales tax (${salesTaxRateText(b.rateBp)})`
		: `Sales tax (${place.label} ${salesTaxRateText(place.rateBp)})`;
}
