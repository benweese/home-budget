/**
 * A small hand-built ledger for the Lynx Ledger tests: two people, one weekly envelope, a fresh bank, a $500 cushion and a
 * $1,000 balance with nothing in it, so each test adds exactly the entries it is about. Thu Dec 3 2026, 10:00 in New York.
 */

import {
	parseIsoDate,
	type Envelope,
	type ForecastEntry,
	type ForecastRecurring,
	type LedgerEntryFacts,
	type LedgerSnapshot,
} from "../src/index.ts";

export const d = parseIsoDate;
export const now = new Date("2026-12-03T15:00:00Z");
export const today = d("2026-12-03");

export const weekly = (id: string, name: string, cents: number, extra: Partial<Envelope> = {}): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents }] },
	private: false,
	createdBy: "gomez",
	builtIn: true,
	...extra,
});

export const base: LedgerSnapshot = {
	viewerId: "gomez",
	people: [
		{ id: "gomez", name: "Gomez", role: "admin", avatar: null },
		{ id: "morticia", name: "Morticia", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 50_000,
	sanityCapCents: 500_000,
	freshness: { mode: "live", lastLiveOkAt: now.getTime() - 5 * 3_600_000, needsReauth: false },
	tagVocabulary: {
		envelopes: [
			{ tag: "groceries", envelopeId: "groceries" },
			{ tag: "shopping", envelopeId: "shopping" },
		],
		owners: [
			{ tag: "gomez", ownerId: "gomez" },
			{ tag: "morticia", ownerId: "morticia" },
		],
	},
	escrow: [],
	familyLoanOwed: [],
	ledger: { openingCents: 100_000, entries: [], recurring: [], envelopes: [], moves: [], setAside: [] },
	entryFacts: [],
};

/** The base household with some entries (and their facts), recurring items and envelopes. */
export function ledgerOf(
	parts: {
		entries?: readonly ForecastEntry[];
		facts?: readonly LedgerEntryFacts[];
		recurring?: readonly ForecastRecurring[];
		envelopes?: readonly Envelope[];
		openingCents?: number;
		viewerId?: string;
	} = {},
): LedgerSnapshot {
	return {
		...base,
		viewerId: parts.viewerId ?? base.viewerId,
		ledger: {
			...base.ledger,
			openingCents: parts.openingCents ?? base.ledger.openingCents,
			entries: parts.entries ?? [],
			recurring: parts.recurring ?? [],
			envelopes: parts.envelopes ?? [],
		},
		entryFacts: parts.facts ?? [],
	};
}

let counter = 0;
/** An entry on `date` (money out when negative); `id` defaults to a fresh one. */
export function entry(date: string, amountCents: number, extra: Partial<ForecastEntry> = {}): ForecastEntry {
	counter += 1;
	return {
		id: `e${String(counter)}`,
		date: d(date),
		amountCents,
		status: "charged",
		note: "Something",
		parts: [],
		...extra,
	};
}

/** A Posted entry that the bank confirmed (locked), with its facts. */
export function lockedEntry(
	date: string,
	amountCents: number,
	note = "Bank row",
): { entry: ForecastEntry; facts: LedgerEntryFacts } {
	const e = entry(date, amountCents, { status: "posted", note });
	return { entry: e, facts: { entryId: e.id, source: "bank", confirmed: true } };
}
