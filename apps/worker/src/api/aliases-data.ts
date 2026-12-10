/**
 * What the Aliases page reads (MR-118), built from the household's rows: the active aliases, the choices an alias may
 * point at, the money movements, the household's bank words and the recent lines to compare. One loader serves the
 * page's read and the write's re-check, so a save is checked against exactly the data the page was shown.
 *
 * The Worker never stores the bank's raw text, so the "recent lines" are the notes of the entries that came from the
 * bank in the last {@link RECENT_LINE_DAYS} days (tags stripped), newest first. A line that would show another
 * person's private envelope, or a charge another person ticked Private, is left out, never masked.
 * `skip` (the entries a person has changed: "Tidy up with Bob" passes them) leaves out lines whose note may hold typed words.
 */

import {
	addDays,
	aliasApplyPlan,
	aliasMergeApplyPlan,
	canonicalKey,
	stripNoteTags,
	varyPriorCents,
	varyWindowStart,
	varyingSpend,
	VARY_ENTRY_LIMIT,
	type AliasApplyEntry,
	type AliasApplyPlan,
	type AliasChoice,
	type AliasName,
	type AliasMergePlan,
	type AliasRecord,
	type AliasSaveRequest,
	type AliasesSnapshot,
	type MovementLine,
	type VaryEntry,
	type VaryingStore,
} from "@home-budget/core";
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { aliasFromRow, type StoredEntry } from "../db/map.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { loadHousehold, type Household } from "./load.ts";
import { privacyFor, type Privacy } from "./privacy.ts";
import { settingsOn } from "./views.ts";

/** How far back the recent lines reach, in days before today. */
export const RECENT_LINE_DAYS = 90;
/** Most recent lines the page is sent. */
export const RECENT_LINE_LIMIT = 200;

/** The active aliases (a removed one is archived and never read), in id order. */
export async function loadAliasRecords(db: Db): Promise<AliasRecord[]> {
	const rows = await db
		.select()
		.from(t.aliases)
		.where(isNull(t.aliases.archivedAt))
		.orderBy(asc(t.aliases.id));
	return rows.map((row) => ({ id: row.id, ...aliasFromRow(row), notes: row.notes }));
}

/**
 * The alias names the type-ahead suggests from (MR-201), for one viewer. An alias tied to a private envelope the viewer didn't
 * create is left out (its name might say what the envelope is for). The admin also gets each alias's Match, so the bank's words
 * can be typed; a Member gets names only.
 */
export function aliasNamesFor(
	aliases: readonly AliasRecord[],
	privacy: Privacy,
	viewer: Viewer,
): AliasName[] {
	return aliases
		.filter((a) => a.envelopeId === undefined || !privacy.hides(a.envelopeId))
		.map((a) => ({ name: a.merchant, ...(viewer.role === "admin" ? { match: a.match } : {}) }));
}

/** Envelopes an alias may point at: open, shared (never a private one, so no private name leaves) and for spending. */
const envelopeChoices = (household: Household): AliasChoice[] =>
	household.envelopes
		.filter((e) => !e.private && e.closedOn === undefined && e.kind === "budget")
		.map((e) => ({ value: e.id, label: e.name }));

/** People who may own an entry: those with a login (a child has none). */
const ownerChoices = (household: Household): AliasChoice[] =>
	household.people.flatMap((p) => (p.role === null ? [] : [{ value: p.id, label: p.name }]));

/**
 * Recent bank lines as the page compares them. The household's entries come oldest first, so the newest is last. `withNotes`
 * (the Money movements page) also carries the whole note when it has `#tags`: a money movement reads them as words.
 */
function recentLines(
	household: Household,
	privacy: Privacy,
	today: Clock["today"],
	withNotes: boolean,
	skip: ReadonlySet<string>,
): MovementLine[] {
	const from = addDays(today, -RECENT_LINE_DAYS);
	const lines = household.entries.flatMap((entry): MovementLine[] => {
		if (entry.source !== "bank" || entry.date < from || skip.has(entry.id)) return [];
		// Another person's private envelope, or a note that names one: the line is not sent at all.
		if (entry.parts.some((p) => privacy.hides(p.envelopeId)) || privacy.note(entry.note) !== entry.note) {
			return [];
		}
		// A charge another person ticked Private: nothing that says what it was leaves, even to the Admin.
		if (privacy.entryHidden(entry.id)) return [];
		const text = stripNoteTags(entry.note);
		if (text === "") return [];
		return [
			{
				text,
				...(withNotes && entry.note !== text ? { note: entry.note } : {}),
				amountCents: entry.amountCents,
			},
		];
	});
	return lines.reverse().slice(0, RECENT_LINE_LIMIT);
}

/**
 * The posted money out of the stores marked "The amount is different every time" (MR-211), in the months the numbers read, newest first
 * and at most {@link VARY_ENTRY_LIMIT} for a store: only these are handed to core, so the work and the answer stay small however long
 * the history is. The rows are already in memory (`loadHousehold`), so no query is made and no bound parameter is spent. A line that would
 * show another person's private envelope, or a charge another person ticked Private, is left out, as in {@link recentLines}.
 */
export function varyingEntries(
	household: Household,
	privacy: Privacy,
	aliases: readonly AliasRecord[],
	today: Clock["today"],
): VaryEntry[] {
	const tracked = new Set(aliases.filter((a) => a.varies === true).map((a) => canonicalKey(a.merchant)));
	tracked.delete("");
	if (tracked.size === 0) return [];
	const from = varyWindowStart(today);
	const taken = new Map<string, number>();
	const out: VaryEntry[] = [];
	// Newest first, so a busy store's cap drops its oldest lines.
	for (const entry of [...household.entries].reverse()) {
		if (entry.status !== "posted" || entry.amountCents >= 0 || entry.date < from || entry.date > today)
			continue;
		if (entry.merchant === undefined) continue;
		const key = canonicalKey(entry.merchant);
		if (!tracked.has(key) || (taken.get(key) ?? 0) >= VARY_ENTRY_LIMIT) continue;
		if (entry.parts.some((p) => privacy.hides(p.envelopeId)) || privacy.note(entry.note) !== entry.note)
			continue;
		if (privacy.entryHidden(entry.id)) continue;
		taken.set(key, (taken.get(key) ?? 0) + 1);
		out.push({
			id: entry.id,
			date: entry.date,
			amountCents: entry.amountCents,
			status: entry.status,
			merchant: entry.merchant,
		});
	}
	return out;
}

/**
 * For each of these entries that sits at a marked store (by its saved merchant): the store's name and its earlier posted amounts,
 * newest first, at most 8 (core's `varyPriorCents`; MR-210). An entry at no marked store has none. The history read is the one
 * {@link varyingEntries} keeps, so the months before it are not looked at.
 */
export function varyingPriors(
	household: Household,
	aliases: readonly AliasRecord[],
	clock: Clock,
	viewer: Viewer,
	lines: readonly StoredEntry[],
): Map<string, { readonly merchant: string; readonly priorCents: readonly number[] }> {
	const tracked = new Set(aliases.filter((a) => a.varies === true).map((a) => canonicalKey(a.merchant)));
	const out = new Map<string, { readonly merchant: string; readonly priorCents: readonly number[] }>();
	if (tracked.size === 0) return out;
	const pool = varyingEntries(household, privacyFor(household, viewer), aliases, clock.today);
	for (const line of lines) {
		if (line.merchant === undefined || !tracked.has(canonicalKey(line.merchant))) continue;
		out.set(line.id, {
			merchant: line.merchant,
			priorCents: varyPriorCents(pool, line.merchant, { id: line.id, date: line.date }),
		});
	}
	return out;
}

/** The numbers of every marked alias (MR-211), from rows already read. */
export function varyingStoresOf(
	household: Household,
	aliases: readonly AliasRecord[],
	clock: Clock,
	viewer: Viewer,
): VaryingStore[] {
	const entries = varyingEntries(household, privacyFor(household, viewer), aliases, clock.today);
	return varyingSpend(entries, aliases, clock.now, clock.timeZone);
}

/** The page's data, from rows already read. `withVarying` adds the marked stores' numbers (only the page's own read asks). */
export function aliasesSnapshotOf(
	household: Household,
	aliases: readonly AliasRecord[],
	clock: Clock,
	viewer: Viewer,
	withNotes = false,
	skip: ReadonlySet<string> = new Set(),
	withVarying = false,
): AliasesSnapshot & { readonly lines: readonly MovementLine[] } {
	return {
		...(withVarying ? { varying: varyingStoresOf(household, aliases, clock, viewer) } : {}),
		aliases,
		envelopes: envelopeChoices(household),
		people: ownerChoices(household),
		movements: household.movementRows,
		words: settingsOn(household, clock).bankLineWords,
		lines: recentLines(household, privacyFor(household, viewer), clock.today, withNotes, skip),
	};
}

/** Reads everything the Aliases page needs, fresh. */
export async function loadAliasesSnapshot(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	withNotes = false,
	withVarying = false,
): Promise<AliasesSnapshot & { readonly lines: readonly MovementLine[] }> {
	const [household, aliases] = await Promise.all([loadHousehold(db), loadAliasRecords(db)]);
	return aliasesSnapshotOf(household, aliases, clock, viewer, withNotes, new Set(), withVarying);
}

/** The ids of the entries a person has changed since they were added: any audit line by a person that isn't an alias apply. */
export async function loadPersonEditedIds(db: Db): Promise<Set<string>> {
	const rows = await db
		.selectDistinct({ id: t.auditLog.recordId })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, "entries"),
				eq(t.auditLog.actorKind, "person"),
				ne(t.auditLog.action, "create"),
				sql`(${t.auditLog.after} IS NULL OR json_extract(${t.auditLog.after}, '$.viaAlias') IS NULL)`,
			),
		);
	return new Set(rows.map((r) => r.id));
}

/** One earlier entry as the apply reads it: core's facts and the stored row the write guards on. */
export interface ApplyCandidate {
	readonly fact: AliasApplyEntry;
	readonly stored: StoredEntry;
}

/**
 * The earlier entries an alias may be applied to (MR-123), from rows already read: bank entries dated today or earlier. Another
 * person's Private entries, every Private entry, and entries that touch another person's private envelope (by part or by a
 * note's tag) are left out entirely, so nothing about them is counted, worded or written.
 */
export function applyCandidates(
	household: Household,
	privacy: Privacy,
	today: Clock["today"],
	edited: ReadonlySet<string>,
): ApplyCandidate[] {
	return household.entries.flatMap((entry): ApplyCandidate[] => {
		if (entry.source !== "bank" || entry.date > today || entry.privateBy !== undefined) return [];
		if (entry.parts.some((p) => privacy.hides(p.envelopeId))) return [];
		if (privacy.note(entry.note) !== entry.note) return [];
		return [
			{
				stored: entry,
				fact: {
					id: entry.id,
					date: entry.date,
					note: entry.note,
					amountCents: entry.amountCents,
					status: entry.status,
					confirmed: entry.confirmed,
					...(entry.merchant === undefined ? {} : { merchant: entry.merchant }),
					owner: entry.owner,
					parts: entry.parts,
					...(entry.movementKind === undefined ? {} : { movementKind: entry.movementKind }),
					neededNote: entry.neededNote === true,
					handEdited: edited.has(entry.id),
				},
			},
		];
	});
}

/** Reads what the apply needs, fresh: the candidates, with who has changed them. */
export async function loadApplyCandidates(
	db: Db,
	household: Household,
	clock: Clock,
	viewer: Viewer,
): Promise<ApplyCandidate[]> {
	const edited = await loadPersonEditedIds(db);
	return applyCandidates(household, privacyFor(household, viewer), clock.today, edited);
}

/** The alias as the form would save it, for the plan: the row's fields with an id (a new row has none yet). */
export function recordOfRequest(id: string, request: AliasSaveRequest): AliasRecord {
	return {
		id,
		match: request.match,
		merchant: request.merchant,
		...(request.envelopeId === undefined ? {} : { envelopeId: request.envelopeId }),
		...(request.owner === undefined ? {} : { owner: request.owner }),
		cardPayment: request.cardPayment,
		...(request.varies === true ? { varies: true } : {}),
		notes: request.notes,
	};
}

/** What the apply would do now: core's plan over fresh rows, and the stored rows its changes point at. */
export interface ApplyReading {
	readonly plan: AliasApplyPlan;
	readonly stored: ReadonlyMap<string, StoredEntry>;
}

/**
 * Works out what saving `after` would change on the earlier entries, on rows read now. Only entries that existed at `shownAt`
 * (a millisecond time) are looked at, so an entry the bank added after the question was asked is never swept in.
 */
export async function readApply(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	snapshot: AliasesSnapshot,
	args: {
		readonly before?: AliasRecord;
		readonly after: AliasRecord;
		readonly again: boolean;
		readonly shownAt?: number;
		readonly cap: number;
	},
): Promise<ApplyReading> {
	const household = await loadHousehold(db);
	const all = await loadApplyCandidates(db, household, clock, viewer);
	const { shownAt } = args;
	const known = shownAt === undefined ? all : all.filter((c) => Date.parse(c.stored.createdAt) <= shownAt);
	const plan = aliasApplyPlan({
		snapshot,
		...(args.before === undefined ? {} : { before: args.before }),
		after: args.after,
		today: clock.today,
		envelopes: household.envelopes,
		entries: known.map((c) => c.fact),
		again: args.again,
		cap: args.cap,
	});
	return { plan, stored: new Map(known.map((c) => [c.stored.id, c.stored])) };
}

/**
 * What a merge would change on the earlier entries (MR-175, MR-123 for the group): the same reading as {@link readApply}, over the
 * table as the merge leaves it. Only entries that existed at `shownAt` are looked at.
 */
export async function readMergeApply(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	snapshot: AliasesSnapshot,
	args: {
		readonly plan: AliasMergePlan;
		readonly shownAt?: number;
		readonly cap: number;
	},
): Promise<ApplyReading> {
	const household = await loadHousehold(db);
	const all = await loadApplyCandidates(db, household, clock, viewer);
	const { shownAt } = args;
	const known = shownAt === undefined ? all : all.filter((c) => Date.parse(c.stored.createdAt) <= shownAt);
	const plan = aliasMergeApplyPlan({
		snapshot,
		plan: args.plan,
		today: clock.today,
		envelopes: household.envelopes,
		entries: known.map((c) => c.fact),
		cap: args.cap,
	});
	return { plan, stored: new Map(known.map((c) => [c.stored.id, c.stored])) };
}

/** Reads the names the type-ahead suggests from, fresh, for this viewer. */
export async function loadAliasNames(db: Db, viewer: Viewer): Promise<AliasName[]> {
	const [household, aliases] = await Promise.all([loadHousehold(db), loadAliasRecords(db)]);
	return aliasNamesFor(aliases, privacyFor(household, viewer), viewer);
}
