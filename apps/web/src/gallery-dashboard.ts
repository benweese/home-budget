/**
 * Made-up dashboards for `/gallery`: one household ("Sample 1" the admin, "Wednesday" the member) read through core's
 * `dashboardHome`, so each state the dashboard can be in is drawn from the real view model. Nothing here is real
 * data, and none of it is the mock household (the API build must not carry that).
 */

import { DataSourceError } from "./data/data-source.ts";
import { GALLERY_INSIGHTS } from "./gallery-insights.tsx";
import { galleryNetWorthView } from "./gallery-net-worth.tsx";
import { galleryYearReviewView } from "./gallery-year-review.tsx";
import type { DashboardSource } from "./pages/dashboard/dashboard-controller.ts";
import {
	dashboardHome,
	parseIsoDate,
	type DashboardHome,
	type DashboardSnapshot,
	type Envelope,
	type ForecastEntry,
	type ForecastRecurring,
	type StoredLayout,
	type JobHealthFacts,
} from "@home-budget/core";

const d = parseIsoDate;
const HOUR = 3_600_000;
/** Thu Dec 3 2026, 10:00 in New York. */
export const GALLERY_NOW = new Date("2026-12-03T15:00:00Z");

const weekly = (id: string, name: string, cents: number): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents }] },
	private: false,
	createdBy: "sample-1",
	builtIn: true,
});

/** Posted already: part of the bank's balance, and spent from its envelope. */
const spent = (id: string, date: string, cents: number, envelopeId: string, note: string): ForecastEntry => ({
	id,
	date: d(date),
	amountCents: -cents,
	status: "posted",
	note,
	parts: [{ envelopeId, cents }],
});

const planned = (id: string, date: string, amountCents: number, note: string): ForecastEntry => ({
	id,
	date: d(date),
	amountCents,
	status: "planned",
	note,
	parts: [],
});

/** A paycheck on the `day` of every month. */
const payday = (id: string, day: number, amountCents: number): ForecastRecurring => ({
	id,
	name: `Sample pay ${id}`,
	amountCents,
	paycheck: "paycheck",
	schedule: { unit: "month", every: 1, day, start: d("2026-01-01"), shift: "none" },
});

const fresh: JobHealthFacts = {
	mode: "live",
	lastLiveOkAt: GALLERY_NOW.getTime() - 5 * HOUR,
	needsReauth: false,
};

const WITHOUT_SAVINGS: DashboardSnapshot = {
	viewerId: "sample-1",
	people: [
		{ id: "sample-1", name: "Sample 1", role: "admin", avatar: "badge-1" },
		{ id: "sample-b", name: "Wednesday", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 50_000,
	freshness: fresh,
	tagVocabulary: { envelopes: [], owners: [{ tag: "bo", ownerId: "sample-b" }] },
	escrow: [{ from: d("2026-01-01"), cents: 150_000 }],
	familyLoanOwed: [{ from: d("2026-01-01"), cents: 1_300_000 }],
	ledger: {
		openingCents: 900_000,
		// Groceries is over its week ($300.00 spent of $245.00) and Fun has all of its $70.00 left.
		entries: [
			planned("rent", "2026-12-10", -150_000, "Sample rent"),
			spent("market", "2026-12-02", 30_000, "groceries", "Sample market"),
		],
		recurring: [payday("a", 4, 300_000), payday("b", 18, 300_000)],
		moves: [],
		envelopes: [weekly("groceries", "Groceries", 24_500), weekly("fun", "Fun", 7_000)],
	},
};

/** Savings are connected: $8,400.00, as of three hours ago, and the Settings row names who the family loan is owed to. */
const SAVINGS = { cents: 840_000, asOfAt: GALLERY_NOW.getTime() - 3 * HOUR };
const BASE: DashboardSnapshot = {
	...WITHOUT_SAVINGS,
	familyLenderName: "Uncle Fester",
	savings: SAVINGS,
};

/** Names the made-up dashboard that `galleryDashboard` and `galleryDashboardSource` build. */
export type GalleryDashboard =
	| "okay"
	| "tight"
	| "bad"
	| "two-stretches"
	| "no-paycheck"
	| "no-paycheck-overdrawn"
	| "never-read"
	| "dry-run-only"
	| "member-never-read"
	| "stale"
	| "member"
	| "dry-run"
	| "no-lender"
	| "not-set-up"
	| "owed-credit"
	| "owed-credit-no-lender"
	| "owed-paid-off";

function snapshotFor(which: GalleryDashboard): DashboardSnapshot {
	const { ledger } = BASE;
	switch (which) {
		case "okay":
			return BASE;
		case "tight":
			// Down to -$500.00 for one day, then paid.
			return {
				...BASE,
				ledger: {
					...ledger,
					openingCents: 100_000,
					entries: [planned("big", "2026-12-03", -150_000, "Sample repair")],
					recurring: [payday("a", 4, 300_000), payday("b", 18, 300_000)],
				},
			};
		case "bad":
			// Under zero until the 18th.
			return {
				...BASE,
				ledger: { ...ledger, openingCents: -300_000, recurring: [payday("b", 18, 700_000)] },
			};
		case "two-stretches":
			// Two dips: today's, and one in the middle of January.
			return {
				...BASE,
				ledger: {
					...ledger,
					openingCents: 100_000,
					entries: [
						planned("big", "2026-12-03", -150_000, "Sample repair"),
						planned("trip", "2027-01-08", -900_000, "Sample trip"),
						planned("refund", "2027-01-12", 400_000, "Sample refund"),
					],
					recurring: [payday("a", 4, 300_000), payday("b", 18, 300_000)],
				},
			};
		case "no-paycheck":
			return { ...BASE, ledger: { ...ledger, recurring: [] } };
		case "no-paycheck-overdrawn":
			// No paycheck is set up, but the account is already below zero today: a fact, so it keeps its verdict.
			return { ...BASE, ledger: { ...ledger, openingCents: -200_000, recurring: [] } };
		case "never-read":
			return { ...BASE, freshness: { mode: "live", needsReauth: false } };
		case "dry-run-only":
			// Pulls work, but only as a dry run, so no live run has ever updated the numbers.
			return {
				...BASE,
				freshness: {
					mode: "dry-run",
					needsReauth: false,
					lastGoodPullAt: GALLERY_NOW.getTime() - 2 * HOUR,
				},
			};
		case "member-never-read":
			// Partner's small facts: she can't tell a dry run from a bank that was never read.
			return { ...BASE, viewerId: "sample-b", freshness: { trouble: false } };
		case "stale":
			return { ...BASE, freshness: { ...fresh, lastLiveOkAt: GALLERY_NOW.getTime() - 40 * HOUR } };
		case "member":
			return {
				...BASE,
				viewerId: "sample-b",
				freshness: { trouble: false, lastLiveOkAt: fresh.lastLiveOkAt ?? 0 },
			};
		case "dry-run":
			return {
				...BASE,
				freshness: { ...fresh, mode: "dry-run", lastFailedAt: GALLERY_NOW.getTime() - 2 * HOUR },
			};
		case "no-lender":
			// The optional Settings row isn't filled in: the card says "Owed to family".
			return { ...WITHOUT_SAVINGS, savings: SAVINGS };
		case "not-set-up":
			return { ...WITHOUT_SAVINGS, familyLoanOwed: [], escrow: [] };
		// More paid back than was owed ($13,250.00 against $13,000.00): not a debt, so green with no sign.
		case "owed-credit":
			return { ...BASE, familyLoanMoves: [{ date: d("2026-02-01"), cents: -1_325_000 }] };
		case "owed-credit-no-lender":
			return {
				...WITHOUT_SAVINGS,
				savings: SAVINGS,
				familyLoanMoves: [{ date: d("2026-02-01"), cents: -1_325_000 }],
			};
		// Paid off to the cent: neutral.
		case "owed-paid-off":
			return { ...BASE, familyLoanMoves: [{ date: d("2026-02-01"), cents: -1_300_000 }] };
	}
}

/** The dashboard as the page would read it in the given state. */
export function galleryDashboard(which: GalleryDashboard): DashboardHome {
	return dashboardHome(snapshotFor(which), GALLERY_NOW);
}

/**
 * A tiny in-memory source for the editable states (made-up facts, nothing saved anywhere): it reads the state's snapshot with
 * whatever layouts have been "saved" laid over it, or, with `failSaves`, refuses every save so the failure shows.
 */
export function galleryDashboardSource(which: GalleryDashboard, failSaves = false): DashboardSource {
	let layout: StoredLayout = {};
	return {
		dashboardSnapshot: () =>
			Promise.resolve({
				...snapshotFor(which),
				...(layout.wide === undefined && layout.phone === undefined ? {} : { dashboardLayout: layout }),
			}),
		saveDashboardLayout: (mode, entries) => {
			if (failSaves) return Promise.reject(new DataSourceError("Couldn't save that."));
			const wide = mode === "wide" ? entries : (layout.wide ?? null);
			const phone = mode === "phone" ? entries : (layout.phone ?? null);
			layout = { ...(wide === null ? {} : { wide }), ...(phone === null ? {} : { phone }) };
			return Promise.resolve();
		},
		addCharge: () => Promise.resolve({ kind: "problem", problems: ["Not in the gallery."] }),
		getInsights: () => Promise.resolve(GALLERY_INSIGHTS),
		getYearReview: () => Promise.resolve(galleryYearReviewView()),
		getNetWorth: () => Promise.resolve(galleryNetWorthView()),
		now: () => GALLERY_NOW,
	};
}
