/**
 * The admin's dashboard for the Addams household: the snapshot the page reads (Gomez, the admin, is the one using it; Morticia
 * the member can open it too) at the demo's Thursday Dec 3, and the changes that put it in each state the page has
 * to show. It is Partner's snapshot plus the dashboard's own facts, so one in-memory store serves both pages.
 * Every name, number and amount here is made up.
 */

import { parseIsoDate, type DashboardSnapshot, type PartnerSnapshot } from "@home-budget/core";
import { settings } from "./addams.ts";
import { demoNow, partnerSnapshot } from "./partner.ts";

const d = parseIsoDate;
const HOUR = 3_600_000;

/** The household savings balance (made up). Never the trust. */
export const savingsCents = 840_000;

/** A Tuesday, 10:00 in the Addams' zone, in the middle of December's open mortgage window. */
export const unlockedNow = new Date("2026-12-08T15:00:00Z");

/** Partner's snapshot with the dashboard's facts: escrow, the savings balance and what's owed to the family. */
export function withDashboardFacts(snapshot: PartnerSnapshot): DashboardSnapshot {
	return {
		...snapshot,
		escrow: [{ from: d("2026-01-01"), cents: settings.escrowCents }],
		savings: { cents: savingsCents, asOfAt: demoNow.getTime() - 3 * HOUR },
		familyLoanOwed: [
			{ from: d("2026-01-01"), cents: settings.familyLoanOwedCents + 100_000 },
			{ from: d("2026-12-01"), cents: settings.familyLoanOwedCents },
		],
		familyLenderName: settings.familyLenderName,
		// Only the admin's snapshot carries the backup fund target (MR-380), as the Worker's does.
		...(snapshot.viewerId === "gomez" ? { backupFundTargetCents: settings.backupFundTargetCents } : {}),
	};
}

/** The snapshot Gomez (or Morticia, as `viewerId`) reads at `demoNow`. */
export function dashboardSnapshot(viewerId: "morticia" | "gomez" = "gomez"): DashboardSnapshot {
	return withDashboardFacts(partnerSnapshot(viewerId));
}

/** One day below zero (today, before the dividends land): the verdict is tight. */
export function tightSnapshot<S extends PartnerSnapshot>(snapshot: S): S {
	return {
		...snapshot,
		ledger: { ...snapshot.ledger, openingCents: snapshot.ledger.openingCents - 560_000 },
	};
}

/** Under zero for two weeks: the verdict is bad. */
export function badSnapshot<S extends PartnerSnapshot>(snapshot: S): S {
	return {
		...snapshot,
		ledger: { ...snapshot.ledger, openingCents: snapshot.ledger.openingCents - 900_000 },
	};
}

/**
 * The same household on Tue Dec 8 (read it at `unlockedNow`): the mortgage window is open, so the mortgage tile shows
 * the pot against the escrow target. The bank facts move with the day so the numbers are fresh.
 */
export function unlockedSnapshot<S extends PartnerSnapshot>(snapshot: S): S {
	return {
		...snapshot,
		freshness: {
			...snapshot.freshness,
			lastLiveOkAt: unlockedNow.getTime() - 5 * HOUR,
			bankDate: d("2026-12-07"),
		},
	};
}
