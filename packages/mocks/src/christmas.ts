/**
 * The Christmas season the Addams household keeps (MR-491 to MR-495): a gift list for one year, a budget per buyer and the one fund
 * envelope the household has (Uncle Fester's gift). The page shows a season with nothing in it (`empty`), the usual list (`list`), one
 * that went over a budget (`over`) and one that was wrapped up (`closed`). Every name and amount is made up; each call builds a fresh
 * copy and nothing is stored. The people are Gomez (admin) and Morticia (member).
 */

import {
	compareDates,
	parseIsoDate,
	type IsoDate,
	type ChristmasBudget,
	type ChristmasCard,
	type ChristmasBuyer,
	type ChristmasData,
	type ChristmasFund,
	type ChristmasGift,
	type ChristmasPerson,
	type ChristmasPlanItem,
	type ChristmasReceipt,
} from "@home-budget/core";

/** The seasons the page shows. */
export type ChristmasScenario = "list" | "empty" | "over" | "closed";

/** The fund envelope a Fund gift may be paid from. */
export const christmasFundFixtures = (): readonly ChristmasFund[] => [
	{ id: "fester", name: "Uncle Fester's gift" },
];

const gift = (
	year: number,
	id: string,
	recipient: string,
	item: string,
	buyer: ChristmasBuyer,
	plannedCents: number,
	extra: Partial<Omit<ChristmasGift, "buyer" | "plannedCents">> = {},
): ChristmasGift => ({
	id,
	year,
	recipient,
	item,
	buyer,
	plannedCents,
	links: [],
	wrapped: false,
	sent: false,
	archived: false,
	...extra,
});

/** The gifts of a season, in the order they were added. */
export function christmasGiftFixtures(
	year = 2026,
	scenario: ChristmasScenario = "list",
	today?: IsoDate,
): ChristmasGift[] {
	if (scenario === "empty") return [];
	// A day in the season, never later than `today` when one is given (a gift can't have been bought in the future).
	const on = (day: string): IsoDate => {
		const wanted = parseIsoDate(`${String(year)}-${day}`);
		return today !== undefined && compareDates(wanted, today) > 0 ? today : wanted;
	};
	const gifts = [
		gift(year, "xmas-1", "Wednesday", "Crossbow kit", "santa", 8_000, {
			purchasedOn: on("11-27"),
			actualCents: 7_500,
			wrapped: true,
			store: "Curio Toy Shop",
			links: ["https://example.com/crossbow"],
		}),
		gift(year, "xmas-2", "Wednesday", "Black velvet cloak", "santa", 6_000, {
			links: ["https://example.com/cloak", "https://example.org/cloak-second-shop"],
			note: "Size small, hooded",
		}),
		gift(year, "xmas-3", "Pugsley", "Chess set", "family", 4_000, { purchasedOn: on("11-28") }),
		gift(year, "xmas-4", "Pugsley", "Dynamite plunger", "santa", 3_500),
		gift(year, "xmas-5", "Grandmama", "Herbal tea tin", "fund", 2_500, {
			fundId: "fester",
			fundName: "Uncle Fester's gift",
		}),
		gift(year, "xmas-6", "Uncle Fester", "Spare light bulbs", "secret_santa", 1_500, {
			purchasedOn: on("12-01"),
			wrapped: true,
			sent: true,
		}),
		gift(year, "xmas-7", "Lurch", "Organ sheet music", "family", 2_800, {
			note: "Ask Morticia about the key",
		}),
	];
	if (scenario === "over") {
		return gifts.map((g) => (g.id === "xmas-4" ? { ...g, purchasedOn: on("12-02"), actualCents: 9_000 } : g));
	}
	if (scenario === "closed") {
		return gifts.map((g) => (g.purchasedOn === undefined ? { ...g, archived: true } : g));
	}
	return gifts;
}

/** People listed by name: one with no gifts yet ("Stockings" is a recipient like any other). */
export const christmasPeopleFixtures = (
	year = 2026,
	scenario: ChristmasScenario = "list",
): ChristmasPerson[] => (scenario === "empty" ? [] : [{ id: "xmas-person-1", year, name: "Stockings" }]);

/** The card list: one sent for the coming Christmas, one sent last year and one new. Addresses are made up. */
export const christmasCardFixtures = (year = 2026, scenario: ChristmasScenario = "list"): ChristmasCard[] =>
	scenario === "empty"
		? []
		: [
				{
					id: "xmas-card-1",
					name: "Cousin Itt",
					delivery: "shipping",
					address: "1 Example Lane",
					fromBuyer: "family",
					sentYear: year,
				},
				{
					id: "xmas-card-2",
					name: "The Frumps",
					delivery: "email",
					note: "Email is in the family contacts",
					sentYear: year - 1,
				},
				{ id: "xmas-card-3", name: "Lurch", delivery: "shipping", note: "Hand it over" },
			];

export const christmasReceiptFixtures = (
	year = 2026,
	scenario: ChristmasScenario = "list",
): ChristmasReceipt[] =>
	scenario === "empty"
		? []
		: [
				{ id: "xmas-receipt-1", year, item: "Crossbow", store: "Curio Toy Shop", totalCents: 7_500 },
				{
					id: "xmas-receipt-2",
					year,
					item: "Bulbs",
					store: "Bulb Barn",
					number: "DEMO-1002",
					totalCents: 1_250,
				},
			];

export const christmasPlanFixtures = (
	year = 2026,
	scenario: ChristmasScenario = "list",
): ChristmasPlanItem[] =>
	scenario === "empty"
		? []
		: [
				{ id: "xmas-plan-1", year, day: 12, what: "Put up the tree", done: true },
				{ id: "xmas-plan-2", year, day: 19, time: "18:00", what: "See the lights", done: false },
				{ id: "xmas-plan-3", year, day: 24, what: "Bake cookies", done: false },
			];

/** The budgets of a season: a budget for three of the four buyers (Secret Santa has none yet). */
export function christmasBudgetFixtures(scenario: ChristmasScenario = "list"): ChristmasBudget[] {
	if (scenario === "empty") return [];
	return [
		{ buyer: "santa", cents: scenario === "over" ? 15_000 : 25_000 },
		{ buyer: "family", cents: 10_000 },
		{ buyer: "fund", cents: 2_500 },
	];
}

/** What the page reads for a season, as the viewer's role sees it. */
export function christmasFixtures(
	scenario: ChristmasScenario = "list",
	viewerRole: "admin" | "member" = "admin",
	year = 2026,
	today = parseIsoDate(`${String(year)}-${scenario === "closed" ? "12-27" : "12-03"}`),
): ChristmasData {
	return {
		today,
		year,
		years: [year, year - 1],
		...(scenario === "closed" ? { closedOn: parseIsoDate(`${String(year)}-12-26`) } : {}),
		gifts: christmasGiftFixtures(year, scenario),
		people: christmasPeopleFixtures(year, scenario),
		cards: christmasCardFixtures(year, scenario),
		receipts: christmasReceiptFixtures(year, scenario),
		plans: christmasPlanFixtures(year, scenario),
		budgets: christmasBudgetFixtures(scenario),
		funds: christmasFundFixtures().slice(),
		viewerRole,
	};
}
