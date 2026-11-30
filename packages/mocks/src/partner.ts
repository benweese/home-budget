/**
 * Partner's page for the Addams household: the snapshot the page reads (Morticia, the member, is the one using
 * it; Gomez is the admin) at the demo's Thursday Dec 3, and the changes that put it in each state a page has to
 * show. Every name, number and amount here is made up.
 */

import {
	parseIsoDate,
	type Envelope,
	type ForecastEntry,
	type FreshnessFacts,
	type PartnerSnapshot,
} from "@home-budget/core";
import { people, settings, tagVocabulary } from "./addams.ts";
import { forecastInput } from "./forecast.ts";

const d = parseIsoDate;
const HOUR = 3_600_000;

/** The demo's clock: 10:00 in the Addams' time zone on Thu Dec 3 (the zone is UTC−5 in December). */
export const demoNow = new Date("2026-12-03T15:00:00Z");

/** Gomez's number for "Text Gomez", built from parts: made up, not a real line. */
export const demoAdminPhone = ["+1", "555", "010", "0199"].join("");

/** Venmo and Zelle payments: some need a note, some have one, and one is too old to list. */
export const paymentEntries: readonly ForecastEntry[] = [
	{
		id: "pay-1",
		date: d("2026-11-28"),
		amountCents: -2_000,
		status: "posted",
		note: "Venmo",
		parts: [],
	},
	{
		id: "pay-2",
		date: d("2026-12-01"),
		amountCents: 6_500,
		status: "posted",
		note: "Zelle payment #household",
		parts: [],
	},
	{
		id: "pay-3",
		date: d("2026-11-20"),
		amountCents: -1_500,
		status: "posted",
		note: "Venmo - Wednesday - swim lessons",
		parts: [],
	},
	{
		id: "pay-4",
		date: d("2026-10-02"),
		amountCents: -900,
		status: "posted",
		note: "Zelle",
		parts: [],
	},
];

/** Fresh numbers: the last live reconcile worked five hours ago, and the bank updated checking yesterday. */
export const freshFacts: FreshnessFacts = {
	mode: "live",
	lastLiveOkAt: demoNow.getTime() - 5 * HOUR,
	lastGoodPullAt: demoNow.getTime() - 5 * HOUR,
	needsReauth: false,
	bankDate: d("2026-12-02"),
};

/** The snapshot Morticia (or Gomez, as `viewerId`) reads at `demoNow`. */
export function partnerSnapshot(viewerId: "morticia" | "gomez" = "morticia"): PartnerSnapshot {
	return {
		viewerId,
		people: people.flatMap((p) => (p.role === "kid" ? [] : [{ id: p.id, name: p.name, role: p.role }])),
		timeZone: settings.timeZone,
		cushionCents: settings.cushionCents,
		adminPhone: demoAdminPhone,
		freshness: freshFacts,
		tagVocabulary,
		ledger: {
			openingCents: forecastInput.openingCents,
			entries: [...forecastInput.entries, ...paymentEntries],
			recurring: forecastInput.recurring,
			envelopes: forecastInput.envelopes,
			moves: forecastInput.moves,
			setAside: forecastInput.setAside,
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Scenarios: the same household in each state a page has to show.

/** No live reconcile for 40 hours: the numbers may be out of date. */
export function staleSnapshot(snapshot: PartnerSnapshot): PartnerSnapshot {
	return {
		...snapshot,
		freshness: { ...snapshot.freshness, lastLiveOkAt: demoNow.getTime() - 40 * HOUR },
	};
}

/** Nothing to catch up on: no Venmo / Zelle payments, no custom envelopes and no paychecks set up yet. */
export function emptySnapshot(snapshot: PartnerSnapshot): PartnerSnapshot {
	const { entries, recurring, envelopes } = snapshot.ledger;
	return {
		...snapshot,
		ledger: {
			...snapshot.ledger,
			entries: entries.filter((e) => e.recurring === undefined && !paymentEntries.includes(e)),
			recurring: recurring.filter((r) => r.paycheck === undefined),
			envelopes: envelopes.filter((e) => e.cadence.kind === "weekly"),
		},
	};
}

/** Groceries are over for the week: $20 past its amount, with Shopping and Eating out still holding money. */
export function overSnapshot(snapshot: PartnerSnapshot): PartnerSnapshot {
	const weekStart = d("2026-12-01");
	return {
		...snapshot,
		ledger: {
			...snapshot.ledger,
			moves: snapshot.ledger.moves.filter((m) => m.periodStart !== weekStart),
			entries: [
				...snapshot.ledger.entries,
				{
					id: "over-1",
					date: d("2026-12-02"),
					amountCents: -12_000,
					status: "posted",
					note: "Graveside Grocer",
					parts: [{ envelopeId: "groceries", cents: 12_000 }],
				},
			],
		},
	};
}

/** The checking balance is down to about $400 in the mortgage lock window: almost anything is a No. */
export function lockSnapshot(snapshot: PartnerSnapshot): PartnerSnapshot {
	return {
		...snapshot,
		ledger: { ...snapshot.ledger, openingCents: snapshot.ledger.openingCents - 480_000 },
	};
}

/** The envelope list as a viewer sees it, with another person's private envelope named "Private". */
export function visibleEnvelopes(snapshot: PartnerSnapshot): readonly Envelope[] {
	return snapshot.ledger.envelopes.map((e) =>
		e.private && e.createdBy !== snapshot.viewerId ? { ...e, name: "Private", tag: e.id } : e,
	);
}
