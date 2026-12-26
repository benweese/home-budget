/**
 * The public demo's household (`npm run app:build:public-demo` only). It is the Lynx Ledger's, so Can I spend, the dashboard, the
 * Envelopes and Recurring pages and the Ledger all tell one story, with more money in the bank (small spends are a Yes in most weeks) and a few
 * extra lines so no page looks bare. The default build, the tests and the checks keep the plain fixtures. Every name and amount
 * is made up.
 */

import {
	parseIsoDate,
	type AddedFact,
	type ChristmasGift,
	type Envelope,
	type EnvelopeFacts,
	type IsoDate,
	type LedgerSnapshot,
	type RecurringRecord,
} from "@home-budget/core";
import { christmasGiftFixtures } from "./christmas.ts";
import { envelopeFacts } from "./envelopes.ts";
import { forecastRecurring } from "./forecast.ts";
import { bankPosted, ledgerRecurring, ledgerSnapshot, type LedgerExtras } from "./ledger.ts";
import { demoNow } from "./partner.ts";
import { recurringRecords } from "./recurring.ts";

const d = parseIsoDate;
const HOUR = 3_600_000;

/** "Family reunion", as a real envelope with a line drawn on it (the plain fixtures only state its numbers). */
const reunion: Envelope = {
	id: "reunion",
	name: "Family reunion",
	tag: "reunion",
	kind: "budget",
	cadence: { kind: "custom", start: d("2026-12-01"), end: d("2027-01-03"), cents: 60_000 },
	private: false,
	createdBy: "gomez",
	builtIn: false,
};

const extras: LedgerExtras = {
	openingCents: 300_000,
	envelopes: [reunion],
	rows: [
		// The charges the receipts are attached to (receipts.ts).
		bankPosted("2026-12-01", -3_250, "Spooky Toys", { id: "charge-toys", owner: "morticia" }),
		bankPosted("2026-11-28", -1_899, "Old Apothecary", { id: "charge-apothecary", owner: "gomez" }),
		bankPosted("2026-11-30", -4_210, "Crypt Hardware", { id: "charge-hardware", owner: "morticia" }),
		{
			id: "show-trains",
			date: "2026-12-02",
			cents: -12_900,
			note: "Model Rail Emporium",
			owner: "gomez",
			by: "gomez",
			envelope: "trains",
		},
		{
			id: "show-reunion",
			date: "2026-12-02",
			cents: -14_550,
			note: "Reunion hall deposit",
			by: "gomez",
			envelope: "reunion",
		},
		{
			id: "show-cobweb",
			date: "2026-12-03",
			cents: -2_140,
			note: "Cobweb Mart",
			owner: "morticia",
			by: "morticia",
			envelope: "groceries",
		},
	],
};

/** Who added which of those lines, and how many hours ago: what "Recently added" lists. */
const addedRows: readonly (readonly [string, "gomez" | "morticia", number])[] = [
	["show-cobweb", "morticia", 2],
	["show-trains", "gomez", 20],
	["show-reunion", "gomez", 26],
];

/** The demo's ledger, for Gomez or Morticia, redacted for that person. */
export function showcaseLedgerSnapshot(viewerId: "gomez" | "morticia" = "gomez"): LedgerSnapshot {
	const base = ledgerSnapshot(viewerId, extras);
	const added: AddedFact[] = addedRows.map(([entryId, addedBy, hoursAgo]) => {
		const at = new Date(demoNow.getTime() - hoursAgo * HOUR).toISOString();
		return { entryId, addedBy, addedAt: at, updatedAt: at, confirmed: false };
	});
	return {
		...base,
		added,
		tagVocabulary: {
			...base.tagVocabulary,
			envelopes: [...base.tagVocabulary.envelopes, { tag: reunion.tag, envelopeId: reunion.id }],
		},
	};
}

/** The Envelopes page's numbers, worked out from that ledger. Gomez's read holds every envelope under its own id. */
export function showcaseEnvelopeFacts(): EnvelopeFacts[] {
	const { envelopes, entries, moves } = showcaseLedgerSnapshot("gomez").ledger;
	return envelopeFacts("list", { envelopes, moves, entries });
}

/** The Recurring page's list: the household's items plus the bills the Ledger forecasts. */
export function showcaseRecurringRecords(): RecurringRecord[] {
	const listed = new Set(forecastRecurring.map((item) => item.id));
	const bills = ledgerRecurring
		.filter((item) => !listed.has(item.id))
		.map((item, i): RecurringRecord => ({
			id: `recurring-${String(101 + i)}`,
			name: item.name,
			amountCents: item.amountCents,
			kind: item.kind ?? "other",
			schedule: item.schedule,
			entriesAhead: 0,
		}));
	return [...recurringRecords(), ...bills];
}

/** Last Christmas, all done: what wasn't bought yet in the plain list was bought the week before. */
export function showcaseLastChristmas(year: number): ChristmasGift[] {
	return christmasGiftFixtures(year, "list").map((gift) => ({
		...gift,
		wrapped: true,
		sent: true,
		...(gift.purchasedOn === undefined
			? {
					purchasedOn: d(`${String(year)}-12-19`),
					...(gift.plannedCents === undefined ? {} : { actualCents: gift.plannedCents }),
				}
			: {}),
	}));
}

/** The next Christmas, months out: a few ideas, one already picked up in the January sales. */
export function showcaseNextChristmas(year: number, today: IsoDate): ChristmasGift[] {
	const ideas = ["xmas-2", "xmas-4", "xmas-7"];
	return christmasGiftFixtures(year, "list")
		.filter((gift) => ideas.includes(gift.id))
		.map((gift) => ({
			...gift,
			id: `next-${gift.id}`,
			...(gift.id === "xmas-2" ? { purchasedOn: today, actualCents: 4_500 } : {}),
		}));
}
