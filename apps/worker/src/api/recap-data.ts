/**
 * What the monthly recap reads (MR-410 to MR-416), built from the household's rows. The Worker reads the entries from seven months
 * before the month asked for (the six the average looks at, and a month of margin), plus the day of the very first entry, hides what
 * the viewer may not see the way Insights does (another person's private envelope: an opaque id and no name; a Private purchase:
 * no description), adds who each entry belongs to and who the people are, and hands the rest to core's `buildMonthlyRecap`. No money
 * rule lives here, and nothing is written.
 */

import {
	addMonths,
	buildMonthlyRecap,
	monthOf,
	monthStart,
	RECAP_HOUSEHOLD_OWNER,
	recapMonthOf,
	type RecapView,
} from "@home-budget/core";
import { isNull, min } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { insightsInputOf } from "./insights-data.ts";
import { loadHousehold } from "./load.ts";
import { privacyFor } from "./privacy.ts";
import { settingsOn } from "./views.ts";

/** How many months before the month asked for the Worker reads. */
export const RECAP_READ_MONTHS_BACK = 7;

/** Which month and whose spending a recap is asked for. */
export interface RecapAsk {
	/** `YYYY-MM`; none = last month. */
	readonly month?: string | undefined;
	/** A person id or `household`; none = everyone. */
	readonly ownerId?: string | undefined;
}

/** Reads the household and builds the recap of the month asked for, for `viewer`. A person who is not in the household is a 400. */
export async function loadRecap(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	ask: RecapAsk = {},
): Promise<RecapView> {
	const month = recapMonthOf(ask.month, monthOf(clock.today));
	const [household, first] = await Promise.all([
		loadHousehold(db, { entriesFrom: monthStart(addMonths(month, -RECAP_READ_MONTHS_BACK)) }),
		db
			.select({ day: min(t.entries.date) })
			.from(t.entries)
			.where(isNull(t.entries.archivedAt))
			.get(),
	]);
	if (
		ask.ownerId !== undefined &&
		ask.ownerId !== RECAP_HOUSEHOLD_OWNER &&
		!household.people.some((p) => p.id === ask.ownerId)
	) {
		throw new ApiError(400, "invalid_request", "Some of what you sent isn't valid.", [
			{ path: "owner", message: "Use a person in the household, or household." },
		]);
	}
	const settings = settingsOn(household, clock);
	return buildMonthlyRecap(
		{
			...insightsInputOf(household, settings, privacyFor(household, viewer), viewer, first?.day),
			entryOwners: Object.fromEntries(household.entries.map((entry) => [entry.id, entry.owner])),
			people: household.people.map((p) => ({ id: p.id, name: p.name })),
		},
		{
			now: clock.now,
			month,
			...(ask.ownerId === undefined ? {} : { ownerId: ask.ownerId }),
		},
	);
}
