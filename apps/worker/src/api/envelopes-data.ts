/**
 * What the Envelopes page reads (MR-130 to MR-133), built from the household's rows: each envelope's numbers from the envelope
 * rules, then cut for the viewer through `privacyFor`, so another person's private envelope reaches a Member as an opaque id with
 * only its amount, spent and left (the Admin, who changes every envelope, reads them all in full). One loader serves the page's read and the write's re-check, so a save is checked against the
 * data the page was shown (plus every tag, which the viewer may not be told about).
 */

import {
	compareDates,
	envelopeSummary,
	envelopeWeek,
	envelopesSnapshotOf,
	normalizeEnvelopeTag,
	type Envelope,
	type EnvelopeFacts,
	type EnvelopesSnapshot,
	type IsoDate,
	type TakenTag,
	type WeeklyLater,
} from "@home-budget/core";
import { sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { everyTagAlias } from "../db/settings.ts";
import type { Clock, Viewer } from "./env.ts";
import { loadHousehold, type Household } from "./load.ts";
import { privacyFor, type Privacy } from "./privacy.ts";

/**
 * The privacy the Envelopes page works under. The Admin changes every envelope (MR-132), a Member's private one included, and
 * can't change what has no name: so for the Admin nothing here is hidden (it is the Admin who reads the page and the Admin's
 * writes that are checked against it). Anyone else gets the household's one privacy. Only this page and its writes use it: the
 * ledger, the dashboard and every note keep `privacyFor`, so another person's private envelope is still "Private" there.
 */
export function envelopesPrivacy(household: Household, viewer: Viewer): Privacy {
	const base = privacyFor(household, viewer);
	if (viewer.role !== "admin") return base;
	// A private savings plan is stronger than a private envelope (MR-220): even the Admin sees only its amount, never its name or tag.
	const plans = new Set(household.everyEnvelope.filter((e) => e.plan === true).map((e) => e.id));
	const hides = (id: string): boolean => plans.has(id) && base.hides(id);
	return { ...base, hides, id: (id) => (hides(id) ? base.id(id) : id) };
}

/** Each envelope's version: how many lines its history holds. A save made from an older count is stale. */
export async function loadEnvelopeVersions(db: Db): Promise<Map<string, number>> {
	const rows = await db
		.select({ id: t.auditLog.recordId, n: sql<number>`count(*)` })
		.from(t.auditLog)
		.where(sql`${t.auditLog.tableName} = 'envelopes'`)
		.groupBy(t.auditLog.recordId);
	return new Map(rows.map((r) => [r.id, r.n]));
}

/** A weekly envelope's next change that has not started yet: the earliest amount that begins after this week's first day (MR-183). */
function laterAmount(e: Envelope, today: IsoDate): WeeklyLater | undefined {
	if (e.cadence.kind !== "weekly") return undefined;
	const thisWeek = envelopeWeek(today).start;
	let next: WeeklyLater | undefined;
	for (const a of e.cadence.amounts) {
		if (compareDates(a.from, thisWeek) > 0 && (next === undefined || compareDates(a.from, next.from) < 0)) {
			next = { from: a.from, cents: a.cents };
		}
	}
	return next;
}

/** Every envelope that isn't archived, with its numbers, before any privacy applies. Only the Worker's own checks read this. */
export function envelopeFactsOf(
	household: Household,
	versions: ReadonlyMap<string, number>,
	clock: Clock,
): EnvelopeFacts[] {
	const moves = household.moves.map((m) => m.move);
	// A savings plan's envelope is changed on the Savings plans page, never here (its amount is what is set aside).
	return household.envelopes
		.filter((e) => e.plan !== true)
		.map((e): EnvelopeFacts => {
			const cadence = e.cadence;
			const at = cadence.kind === "custom" ? cadence.start : clock.today;
			const summary = envelopeSummary(e, at, clock.today, household.entries, moves, household.envelopes);
			const later = laterAmount(e, clock.today);
			return {
				id: e.id,
				name: e.name,
				tag: e.tag,
				kind: e.kind,
				cadence: cadence.kind,
				...(cadence.kind === "custom" ? { start: cadence.start, end: cadence.end } : {}),
				amountCents: summary?.budget ?? null,
				spentCents: summary?.spent ?? 0,
				leftCents: summary?.left ?? null,
				// A fund's parts: what it started with (the form's Total), what came out of it, what was paid back. Core worked them out.
				...(summary?.fund === undefined || cadence.kind !== "custom"
					? {}
					: {
							fund: {
								startCents: summary.fund.start,
								spentCents: summary.fund.spent,
								returnedCents: summary.fund.returned,
								paidBackCents: summary.fund.paidBack,
								...(summary.fund.adjusted === undefined ? {} : { adjustedCents: summary.fund.adjusted }),
							},
						}),
				...(e.closedOn === undefined ? {} : { closedOn: e.closedOn }),
				private: e.private,
				createdBy: e.createdBy,
				builtIn: e.builtIn,
				version: versions.get(e.id) ?? 0,
				// A weekly envelope closed for this week (MR-184): the page says so and offers Reopen.
				...(summary?.closed === true ? { closedThisWeek: true as const } : {}),
				...(later === undefined ? {} : { later }),
			};
		});
}

/**
 * The words a tag may not be. `forViewer` is what the page may be told: another person's private envelope contributes nothing,
 * and neither do the other spellings of its tag, so the list never says what it holds. Without it (the Worker's own check) every
 * tag counts, and an envelope is named only when the viewer may see it.
 */
export function takenTags(household: Household, privacy: Privacy, forViewer: boolean): TakenTag[] {
	const envelopeTags = household.everyEnvelope.flatMap((e): TakenTag[] => {
		if (!privacy.hides(e.id)) return [{ tag: e.tag, by: e.name }];
		return forViewer ? [] : [{ tag: e.tag }];
	});
	const hiddenTags = new Set(
		household.everyEnvelope.filter((e) => privacy.hides(e.id)).map((e) => normalizeEnvelopeTag(e.tag)),
	);
	const spellings = Object.entries(everyTagAlias(household.settingRows)).flatMap(([tag, words]) =>
		forViewer && hiddenTags.has(normalizeEnvelopeTag(tag)) ? [] : [tag, ...words],
	);
	const own = new Set(envelopeTags.map((x) => normalizeEnvelopeTag(x.tag)));
	const words = ["none", "private", "household", ...household.people.map((p) => p.tag), ...spellings].filter(
		(w) => !own.has(normalizeEnvelopeTag(w)),
	);
	return [...envelopeTags, ...words.map((tag): TakenTag => ({ tag, word: true }))];
}

/** The page's data for one viewer, from rows already read. */
export function envelopesSnapshotFrom(
	household: Household,
	versions: ReadonlyMap<string, number>,
	clock: Clock,
	viewer: Viewer,
): EnvelopesSnapshot {
	const privacy = envelopesPrivacy(household, viewer);
	return envelopesSnapshotOf(
		{
			today: clock.today,
			viewerId: viewer.id,
			viewerRole: viewer.role === "admin" ? "admin" : "member",
			people: household.people.map((p) => ({ id: p.id, name: p.name })),
			facts: envelopeFactsOf(household, versions, clock),
			taken: takenTags(household, privacy, true),
		},
		privacy,
	);
}

/** Reads everything the Envelopes page needs, fresh. */
export async function loadEnvelopesSnapshot(
	db: Db,
	clock: Clock,
	viewer: Viewer,
): Promise<EnvelopesSnapshot> {
	const [household, versions] = await Promise.all([loadHousehold(db), loadEnvelopeVersions(db)]);
	return envelopesSnapshotFrom(household, versions, clock, viewer);
}
