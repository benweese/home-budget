/**
 * The household as the bot sees it: the same snapshots the pages read (`GET /api/snapshot/partner`, `/dashboard` and the
 * Envelopes page), built from fresh rows with a made-up Member viewer who matches no person. So every private envelope is
 * masked exactly as for the other person in the app, nothing admin-only is in any snapshot, and core's own view models and checks
 * run on them unchanged. No money rule lives here.
 *
 * Core's page functions look their viewer up among the snapshot's people, so the made-up viewer is added to that list as a plain
 * Member (no avatar, no private envelope, never the admin). It is never stored anywhere.
 */

import { type EnvelopesSnapshot, type PartnerPerson, type PartnerSnapshot } from "@home-budget/core";
import type { DashboardSnapshot } from "@home-budget/core";
import { eq } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import type { Bindings, Clock, Viewer } from "../api/env.ts";
import { envelopesSnapshotFrom, loadEnvelopeVersions } from "../api/envelopes-data.ts";
import { readInput } from "../api/routes/pages.ts";
import { dashboardSnapshotOf, partnerSnapshotOf, type SnapshotInput } from "../api/snapshots.ts";
import { createDb, settingColumns, settings, type Db } from "../db/index.ts";
import { SETTING_KEYS } from "../db/settings.ts";
import { HOUSEHOLD_ASKER } from "./ask-bob.ts";

/** Who the bot answers as: the household, a Member who is no one in particular. */
export const HOUSEHOLD_VIEWER: Viewer = HOUSEHOLD_ASKER;

const HOUSEHOLD_PERSON: PartnerPerson = {
	id: HOUSEHOLD_VIEWER.id,
	name: HOUSEHOLD_VIEWER.name,
	role: "member",
	avatar: null,
};

/** The snapshot with the household viewer among its people, so core's pages can find who is looking. */
export function withHousehold<S extends PartnerSnapshot>(snapshot: S): S {
	return { ...snapshot, people: [...snapshot.people, HOUSEHOLD_PERSON] };
}

/** The clock at `now`, on the household's time zone (the same rule every request's clock follows). */
export async function clockFor(db: Db, now: Date): Promise<Clock> {
	const rows = await db.select(settingColumns).from(settings).where(eq(settings.key, SETTING_KEYS.timeZone));
	return clockAt(now, false, rows);
}

async function inputFor(env: Bindings, now: Date): Promise<{ input: SnapshotInput; db: Db }> {
	const db = createDb(env.DB);
	return { input: await readInput(db, await clockFor(db, now), HOUSEHOLD_VIEWER), db };
}

/** What Partner's page reads, as the household would read it. Throws what the route would (the bank hasn't reported yet). */
export async function partnerView(env: Bindings, now: Date): Promise<PartnerSnapshot> {
	const { input } = await inputFor(env, now);
	return withHousehold(partnerSnapshotOf(input));
}

/** What the dashboard reads (a Member's), as the household would read it. */
export async function dashboardView(env: Bindings, now: Date): Promise<DashboardSnapshot> {
	const { input } = await inputFor(env, now);
	return withHousehold(dashboardSnapshotOf(input));
}

/** What the Envelopes page reads, as the household would read it. */
export async function envelopesView(env: Bindings, now: Date): Promise<EnvelopesSnapshot> {
	const { input, db } = await inputFor(env, now);
	const versions = await loadEnvelopeVersions(db);
	return envelopesSnapshotFrom(input.household, versions, input.clock, HOUSEHOLD_VIEWER);
}
