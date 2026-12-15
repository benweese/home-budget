/**
 * What the Year in review reads (MR-291 to MR-300), built from the household's rows. The Worker reads the entries from 13 weeks
 * before the period starts (so the runway can look back across New Year), plus the day of the very first entry, hides what the
 * viewer may not see the way Insights does (another person's private envelope: an opaque id and no name; a Private purchase: no
 * description), reads the checking balance and the money the open envelopes hold back exactly as Can-I-spend does, and hands the
 * rest to core's `buildYearReview`. No money rule lives here, and nothing is written.
 */

import {
	addDays,
	buildYearReview,
	partnerHome,
	RUNWAY_DAYS,
	yearPeriod,
	type YearReviewBalances,
	type YearReviewView,
} from "@home-budget/core";
import { isNull, min } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { insightsInputOf } from "./insights-data.ts";
import { loadHousehold, type Household } from "./load.ts";
import { forecastRecurringOf } from "./model.ts";
import { privacyFor } from "./privacy.ts";
import { loadJobHealth } from "./reconcile-data.ts";
import { partnerSnapshotOf } from "./snapshots.ts";
import { settingsOn } from "./views.ts";

/**
 * Checking and the money held back, the same two figures Can I spend this? starts from: today's end-of-day balance in the forecast,
 * and the open envelopes' reserves (MR-054). `undefined` while the bank hasn't reported checking, so the runway says it can't be
 * worked out and nothing else changes.
 */
async function balancesOf(
	db: Db,
	household: Household,
	clock: Clock,
	viewer: Viewer,
): Promise<YearReviewBalances | undefined> {
	const jobHealth = await loadJobHealth(db);
	try {
		const snapshot = partnerSnapshotOf({
			household,
			clock,
			viewer,
			settings: settingsOn(household, clock),
			jobHealth,
		});
		// Discord's shared guest is a viewer with no person row (a Member with no private envelopes): the page's own functions read
		// the viewer from the people, so the snapshot gets that Member's row, as Bob's tools give one.
		const known = snapshot.people.some((p) => p.id === viewer.id);
		const home = partnerHome(
			known
				? snapshot
				: {
						...snapshot,
						people: [...snapshot.people, { id: viewer.id, name: viewer.name, role: "member", avatar: null }],
					},
			clock.now,
		);
		return { checkingCents: home.checkingCents, heldBackCents: home.envelopes.openCents };
	} catch (error) {
		if (error instanceof ApiError && error.code === "balance_unknown") return undefined;
		throw error;
	}
}

/** Reads the household and builds the review of `year` (the year of today when none is asked) for `viewer`. */
export async function loadYearReview(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	year?: number,
): Promise<YearReviewView> {
	const period = yearPeriod(clock.today, year);
	const [household, first] = await Promise.all([
		loadHousehold(db, { entriesFrom: addDays(period.start, -RUNWAY_DAYS) }),
		db
			.select({ day: min(t.entries.date) })
			.from(t.entries)
			.where(isNull(t.entries.archivedAt))
			.get(),
	]);
	const settings = settingsOn(household, clock);
	const balances = await balancesOf(db, household, clock, viewer);
	return buildYearReview(
		{
			...insightsInputOf(household, settings, privacyFor(household, viewer), viewer, first?.day),
			recurring: forecastRecurringOf(household, settings),
			...(settings.hoursPerWeek === undefined ? {} : { hoursPerWeek: settings.hoursPerWeek }),
			...(balances === undefined ? {} : { balances }),
		},
		{ now: clock.now, year: period.year },
	);
}
