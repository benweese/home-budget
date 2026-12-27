/**
 * Made-up envelope cards for `/gallery` and the component tests: one household ("Sample 1" the admin, "Wednesday" the
 * member) read through core's `partnerHome`, so every state of the shared envelope widget is drawn from the real view
 * model (the Open total included). Nothing here is real data, and none of it is the mock household.
 */

import {
	parseIsoDate,
	partnerHome,
	type Envelope,
	type ForecastEntry,
	type PartnerHome,
	type PartnerSnapshot,
} from "@home-budget/core";

const d = parseIsoDate;
const HOUR = 3_600_000;
/** Thu Dec 3 2026, 10:00 in New York. */
export const GALLERY_ENVELOPES_NOW = new Date("2026-12-03T15:00:00Z");

const weekly = (id: string, name: string, cents: number, extra: Partial<Envelope> = {}): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents }] },
	private: false,
	createdBy: "sample-1",
	builtIn: true,
	...extra,
});

const gift: Envelope = {
	id: "gift",
	name: "Sample gift fund",
	tag: "gift",
	kind: "budget",
	cadence: { kind: "custom", start: d("2026-12-01"), end: d("2026-12-31"), cents: 25_000 },
	private: false,
	createdBy: "sample-1",
	builtIn: false,
};

const spent = (id: string, cents: number, envelopeId: string): ForecastEntry => ({
	id,
	date: d("2026-12-02"),
	amountCents: -cents,
	status: "posted",
	note: "Sample purchase",
	parts: [{ envelopeId, cents }],
});

/** Names the made-up week of envelopes that `galleryEnvelopes` and `snapshotFor` build. */
export type GalleryEnvelopes =
	| "week"
	| "over"
	| "closed"
	| "closed-over"
	| "no-amount"
	| "private-owner"
	| "private-other"
	| "stale"
	| "empty";

/** The first day of the week the sample household's Thursday is in. */
const THIS_WEEK = d("2026-12-01");

const BASE: PartnerSnapshot = {
	viewerId: "sample-b",
	people: [
		{ id: "sample-1", name: "Sample 1", role: "admin", avatar: "badge-1" },
		{ id: "sample-b", name: "Wednesday", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 50_000,
	sanityCapCents: 500_000,
	freshness: { mode: "live", lastLiveOkAt: GALLERY_ENVELOPES_NOW.getTime() - 5 * HOUR, needsReauth: false },
	tagVocabulary: { envelopes: [], owners: [] },
	ledger: {
		openingCents: 900_000,
		// Groceries has $127.60 left of $245.00, Shopping all $70.00, Eating out $48.50 of $75.00; the gift fund is whole.
		entries: [spent("g", 11_740, "groceries"), spent("e", 2_650, "eating")],
		recurring: [],
		moves: [],
		envelopes: [
			weekly("groceries", "Groceries", 24_500),
			weekly("shopping", "Shopping", 7_000),
			weekly("eating", "Eating out", 7_500),
			gift,
		],
	},
};

/** The made-up snapshot behind each state (the gallery's spend states check a purchase against it). */
export function snapshotFor(which: GalleryEnvelopes): PartnerSnapshot {
	const { ledger } = BASE;
	switch (which) {
		case "week":
			return BASE;
		case "over":
			// Groceries spent $300.00 of its $245.00: $55.00 over, so it holds back nothing.
			return { ...BASE, ledger: { ...ledger, entries: [spent("g", 30_000, "groceries")] } };
		case "closed":
			// Shopping is closed for the week (MR-184): nothing held back, nothing spent, so "Closed this week, nothing is held back".
			// Eating out is closed after $26.50 was spent: the card says what was spent.
			return {
				...BASE,
				ledger: {
					...ledger,
					envelopes: ledger.envelopes.map((e) =>
						e.id === "shopping" || e.id === "eating" ? { ...e, closedWeeks: [THIS_WEEK] } : e,
					),
				},
			};
		case "closed-over":
			// Groceries went $55.00 past its amount and was then closed for the week: closed, and still over.
			return {
				...BASE,
				ledger: {
					...ledger,
					entries: [spent("g", 30_000, "groceries")],
					envelopes: ledger.envelopes.map((e) =>
						e.id === "groceries" ? { ...e, closedWeeks: [THIS_WEEK] } : e,
					),
				},
			};
		case "no-amount":
			// A weekly envelope whose amount starts next month: "Not set up", and it holds back nothing.
			return {
				...BASE,
				ledger: {
					...ledger,
					envelopes: [
						...ledger.envelopes.slice(0, 2),
						weekly("later", "Sample holiday", 1_000, {
							cadence: { kind: "weekly", amounts: [{ from: d("2027-01-05"), cents: 1_000 }] },
							builtIn: false,
						}),
					],
				},
			};
		case "private-owner":
		case "private-other":
			// The admin's private envelope: the admin sees its name, Wednesday sees "Private". Both see its amount.
			return {
				...BASE,
				viewerId: which === "private-owner" ? "sample-1" : "sample-b",
				ledger: {
					...ledger,
					envelopes: [
						...ledger.envelopes,
						weekly("surprise", "Sample surprise", 30_000, { private: true, builtIn: false }),
					],
				},
			};
		case "stale":
			return {
				...BASE,
				freshness: { ...BASE.freshness, lastLiveOkAt: GALLERY_ENVELOPES_NOW.getTime() - 40 * HOUR },
			};
		case "empty":
			return { ...BASE, ledger: { ...ledger, envelopes: [] } };
	}
}

/** The home view model as a page would read it in the given state. */
export function galleryEnvelopes(which: GalleryEnvelopes): PartnerHome {
	return partnerHome(snapshotFor(which), GALLERY_ENVELOPES_NOW);
}
