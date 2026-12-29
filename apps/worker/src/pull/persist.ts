/**
 * Saving a pull. Every pull is one `db.batch` (D1 runs a batch as one transaction: all of it lands or none of it does):
 * the run, its pull-log lines, and, for a live run, the entries it adds and changes with an audit line each, the roll
 * state, the bank's balances and the job-health row. A dry run saves the run, the log lines and the health row only.
 *
 * Nothing of the record is replaced or deleted (`bank_links`, which only says which entry a bank line is, is rewritten):
 * entries are inserted or updated (guarded on the `updated_at` the pull read, so a
 * change a person made in between wins and the pull's change to that entry is skipped), and an audit line follows each.
 * Audit lines and the run row hold counts, ids and dates, never the bank's text (but for a connection's name in the run's
 * note, to say which login to renew).
 */

import type { EntryStatus, IsoDate, PullAdd, PullMove, PullUpdate, RollState } from "@home-budget/core";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { entryRows, type StoredEntry } from "../db/map.ts";
import type { BankAccount } from "../simplefin/client.ts";
import type { AccountMatch } from "./accounts.ts";

/** How a pull ended. */
export type RunOutcome = "ok" | "error" | "needs-relogin";

/** The reconcile run row a pull saves. */
export interface RunRecord {
	readonly id: string;
	readonly now: string;
	readonly mode: "live" | "dry-run";
	readonly outcome: RunOutcome;
	readonly windowFrom: IsoDate;
	readonly windowTo: IsoDate;
	readonly today: IsoDate;
	readonly counts: {
		readonly matched: number;
		readonly amountDiffers: number;
		readonly missing: number;
		readonly extra: number;
		readonly pending: number;
	};
	readonly added: number;
	readonly updated: number;
	/** Why it failed, or a note on a run that worked. Our own words; the only bank text is a connection's name. */
	readonly error?: string;
}

/** How one account's pull went. */
export interface PullLogLine {
	readonly accountId: string;
	readonly ok: boolean;
	readonly error?: string;
	readonly itemCount: number;
	readonly pendingCount: number;
	readonly bankUpdatedOn?: IsoDate;
}

/** The job-health fields a pull changes; a field left out stays as it was. */
export interface HealthUpdate {
	readonly lastGoodPullAt?: string;
	readonly lastGoodLiveRunAt?: string;
	/** `null` clears the last error; undefined leaves it. */
	readonly lastError?: string | null;
	readonly needsRelogin?: boolean;
}

/** What a live pull changes besides its run and log. */
export interface LiveWrites {
	readonly adds: readonly PullAdd[];
	readonly updates: readonly PullUpdate[];
	readonly moves: readonly PullMove[];
	/** The entries as they were read, by id (their `updatedAt` is what a change is guarded on). */
	readonly stored: ReadonlyMap<string, StoredEntry>;
	readonly oldRollState: ReadonlyMap<string, RollState>;
	readonly nextRollState: ReadonlyMap<string, RollState>;
	/** Bank lines newly paired with an entry: pending ones, and removed ones that have posted (MR-499). */
	readonly links: readonly { readonly bankLineId: string; readonly entryId: string }[];
	readonly accounts: readonly AccountMatch[];
}

/** Everything one pull saves in one batch; `live` is absent for a dry run or a failure. */
export interface PullSave {
	readonly run: RunRecord;
	readonly log: readonly PullLogLine[];
	readonly health: HealthUpdate;
	readonly live?: LiveWrites;
}

const stamp = (now: string): string => now.replace(/[^0-9A-Za-z]/g, "");

/**
 * When the stored balance counts as taken: the later of the bank's own balance-date and its newest posted line. The
 * balance-date can lag the lines in the same answer (over a weekend it may still say Friday while Monday's lines are
 * posted), yet the balance already holds every posted line it lists. An as-of day before such a line would make the
 * app add the line on top again. Pending lines never count. This trusts the lines over the balance-date: a balance
 * that really is stale (lines posted after it that it does not hold) would be under-counted; the answer can't tell
 * the two apart.
 */
function balanceAsOf(bank: BankAccount, at: string): string {
	if (bank.balanceAt === undefined) return at;
	let latest = bank.balanceAt;
	for (const tx of bank.transactions) {
		if (!tx.pending && tx.postedAt !== undefined && Date.parse(tx.postedAt) > Date.parse(latest))
			latest = tx.postedAt;
	}
	// A line dated after the pull itself (clock skew) must not push the stamp past the pull.
	return Date.parse(latest) > Date.parse(at) ? at : latest;
}

/** `db.batch` wants a non-empty tuple; there is always at least the run row. */
async function runBatch(db: Db, statements: readonly BatchItem<"sqlite">[]): Promise<unknown[]> {
	const [first, ...rest] = statements;
	if (first === undefined) return [];
	return db.batch([first, ...rest]);
}

const auditCreate = (db: Db, at: string, table: string, recordId: string, after: unknown, runId: string) =>
	db.insert(t.auditLog).values({
		at,
		actorKind: "system",
		actorId: null,
		action: "create",
		tableName: table,
		recordId,
		before: null,
		after: JSON.stringify(after),
		runId,
	});

/** An audit line written only while the entry carries this pull's stamp: a change that lost a race leaves no line. */
const auditAfterUpdate = (
	db: Db,
	at: string,
	entryId: string,
	before: unknown,
	after: unknown,
	runId: string,
): BatchItem<"sqlite"> =>
	db.insert(t.auditLog).select(
		sql`SELECT NULL, ${at}, 'system', NULL, 'update', 'entries', ${entryId}, ${JSON.stringify(before)}, ${JSON.stringify(after)}, ${runId}
			WHERE EXISTS (SELECT 1 FROM entries WHERE id = ${entryId} AND updated_at = ${at})`,
	);

/**
 * What an undo needs to put a changed entry back (MR-370): the columns a pull writes, as they were, and the entry's roll state.
 * Held as JSON in `reconcile_changes.before_json`; `undo.ts` reads it with {@link parseBefore} (kept next to it).
 */
export const beforeJson = (
	before: StoredEntry,
	roll: RollState | undefined,
	rollAfter: RollState | undefined,
	/** The envelope part the run moved along with the amount, if it did. */
	part?: { readonly was: number; readonly now: number },
): string =>
	JSON.stringify({
		date: before.date,
		amountCents: before.amountCents,
		previousAmountCents: before.previousAmountCents ?? null,
		status: before.status,
		confirmed: before.confirmed,
		unlocked: before.unlocked === true,
		postedOn: before.postedOn ?? null,
		owner: before.owner,
		sortOrder: before.sortOrder ?? null,
		expectedFinalCents: before.expectedFinalCents ?? null,
		part: part ?? null,
		roll: roll === undefined ? null : { origin: roll.origin ?? null, vanishedOn: roll.vanishedOn ?? null },
		// What the run left as the roll state (null: none). An undo puts `roll` back only where the roll state is still this.
		rollAfter:
			rollAfter === undefined
				? null
				: { origin: rollAfter.origin ?? null, vanishedOn: rollAfter.vanishedOn ?? null },
	});

/** A row kept for the undo, written only while the entry carries this pull's stamp: a change that lost a race leaves none. */
const changeRowAfterUpdate = (
	db: Db,
	run: string,
	entryId: string,
	at: string,
	before: string,
): BatchItem<"sqlite"> =>
	db.insert(t.reconcileChanges).select(
		sql`SELECT NULL, ${run}, ${entryId}, 'changed', NULL, ${before}, NULL
			WHERE EXISTS (SELECT 1 FROM entries WHERE id = ${entryId} AND updated_at = ${at})`,
	);

/**
 * Remembers that a bank line is this entry (MR-499). Written only while the entry is there, so a Remove that got in
 * first keeps its mark; the old row for the line goes first (no upserts here).
 */
const linkRows = (
	db: Db,
	run: string,
	link: { readonly bankLineId: string; readonly entryId: string },
): BatchItem<"sqlite">[] => {
	const there = sql`EXISTS (SELECT 1 FROM entries WHERE id = ${link.entryId} AND archived_at IS NULL)`;
	return [
		db.delete(t.bankLinks).where(and(eq(t.bankLinks.bankLineId, link.bankLineId), there)),
		db.insert(t.bankLinks).select(
			sql`SELECT ${link.bankLineId}, ${link.entryId}, ${run}, NULL WHERE ${there}
				AND NOT EXISTS (SELECT 1 FROM bank_links WHERE bank_line_id = ${link.bankLineId})`,
		),
	];
};

const facts = (e: {
	date: IsoDate;
	amountCents: number;
	status: EntryStatus;
	confirmed: boolean;
	postedOn?: IsoDate | undefined;
	previousAmountCents?: number | undefined;
}) => ({
	date: e.date,
	amountCents: e.amountCents,
	status: e.status,
	confirmed: e.confirmed,
	postedOn: e.postedOn ?? null,
	previousAmountCents: e.previousAmountCents ?? null,
});

/** Saves one pull. Returns how many entries it really added and changed (a guarded change that lost a race isn't counted). */
export async function savePull(db: Db, save: PullSave): Promise<{ added: number; changed: number }> {
	const { run, log, health, live } = save;
	const at = run.now;
	const statements: BatchItem<"sqlite">[] = [];
	const updateAt: number[] = [];

	statements.push(
		db.insert(t.reconcileRuns).values({
			id: run.id,
			startedAt: at,
			finishedAt: at,
			mode: run.mode,
			outcome: run.outcome,
			windowFrom: run.windowFrom,
			windowTo: run.windowTo,
			today: run.today,
			...run.counts,
			added: run.mode === "live" ? run.added : 0,
			updated: run.mode === "live" ? run.updated : 0,
			balanceDiffCents: null,
			error: run.error ?? null,
		}),
	);
	for (const line of log) {
		statements.push(
			db.insert(t.pullLog).values({
				id: `pull-${stamp(at)}-${line.accountId}`,
				runId: run.id,
				accountId: line.accountId,
				pulledAt: at,
				ok: line.ok,
				error: line.error ?? null,
				itemCount: line.itemCount,
				pendingCount: line.pendingCount,
				bankUpdatedOn: line.bankUpdatedOn ?? null,
			}),
		);
	}

	let added = 0;
	if (live !== undefined && run.mode === "live") {
		live.adds.forEach((add, i) => {
			const id = `bank-${stamp(at)}-${String(i + 1).padStart(4, "0")}`;
			const stored: StoredEntry = {
				...add.entry,
				id,
				note: add.note,
				owner: add.owner,
				...(add.merchant === undefined ? {} : { merchant: add.merchant }),
				...(add.movementKind === undefined ? {} : { movementKind: add.movementKind }),
				...(add.neededNote === true ? { neededNote: true } : {}),
				parts: add.parts,
				createdAt: at,
				updatedAt: at,
			};
			const rows = entryRows(stored);
			statements.push(db.insert(t.entries).values(rows.entry));
			if (rows.parts.length > 0) statements.push(db.insert(t.entryParts).values(rows.parts));
			statements.push(
				auditCreate(db, at, "entries", id, { ...facts(add.entry), source: "bank", pull: run.id }, run.id),
			);
			// What the undo needs: this entry is the run's, and the bank's own id for its line (never the line's text).
			statements.push(
				db.insert(t.reconcileChanges).values({
					runId: run.id,
					entryId: id,
					kind: "added",
					bankLineId: add.bank.id,
				}),
			);
			if (add.bank.id.trim() !== "") {
				if (add.bank.pending) {
					statements.push(...linkRows(db, run.id, { bankLineId: add.bank.id, entryId: id }));
				} else {
					// A removed pending line that posted is this entry now, so that Remove can no longer be undone.
					statements.push(
						db
							.update(t.bankLinks)
							.set({ entryId: id, runId: run.id, removedAt: null })
							.where(and(eq(t.bankLinks.bankLineId, add.bank.id), isNotNull(t.bankLinks.removedAt))),
					);
				}
			}
			added++;
		});
		for (const link of live.links) statements.push(...linkRows(db, run.id, link));

		// One UPDATE per changed entry: the bank's change (status, amount, confirmation) and the roll's day together.
		const moveTo = new Map(live.moves.map((m) => [m.entryId, m.to]));
		const changes = new Map<
			string,
			{ before: StoredEntry; after: ReturnType<typeof facts>; why: string; owner?: string }
		>();
		for (const u of live.updates) {
			const before = live.stored.get(u.before.id);
			if (before === undefined) continue;
			changes.set(before.id, {
				before,
				after: facts({ ...u.after, date: moveTo.get(before.id) ?? u.after.date }),
				why: u.why,
				...(u.owner === undefined ? {} : { owner: u.owner }),
			});
		}
		for (const [entryId, to] of moveTo) {
			const before = live.stored.get(entryId);
			if (before === undefined || changes.has(entryId)) continue;
			changes.set(entryId, { before, after: facts({ ...before, date: to }), why: "roll" });
		}
		for (const [entryId, change] of changes) {
			const { before, after } = change;
			updateAt.push(statements.length);
			statements.push(
				db
					.update(t.entries)
					.set({
						date: after.date,
						amountCents: after.amountCents,
						previousAmountCents: after.previousAmountCents,
						status: after.status,
						confirmed: after.confirmed,
						// Whatever the bank did to an entry an admin had unlocked (locked it again, took its amount, moved its
						// status), the unlock is over (MR-140).
						unlocked: false,
						postedOn: after.postedOn,
						// The owner the bank line gave an entry nobody owned (MR-186); otherwise the column is left as it is.
						...(change.owner === undefined ? {} : { owner: change.owner }),
						// A line rolled to another day is a new line there: it loses its place among its old day's lines (MR-155).
						...(after.date === before.date ? {} : { sortOrder: null }),
						// A tip's expected final only lives on a Pending entry.
						expectedFinalCents: after.status === "pending" ? (before.expectedFinalCents ?? null) : null,
						updatedAt: at,
					})
					.where(
						and(
							eq(t.entries.id, entryId),
							isNull(t.entries.archivedAt),
							eq(t.entries.updatedAt, before.updatedAt),
						),
					)
					.returning({ id: t.entries.id }),
			);
			statements.push(
				auditAfterUpdate(
					db,
					at,
					entryId,
					change.owner === undefined ? facts(before) : { ...facts(before), owner: before.owner },
					{
						...after,
						...(change.owner === undefined ? {} : { owner: change.owner }),
						why: change.why,
						pull: run.id,
					},
					run.id,
				),
			);
			// An envelope that held the whole old amount follows the new one, so it isn't charged what the bank didn't take.
			const only = before.parts.length === 1 ? before.parts.at(0) : undefined;
			const part =
				only?.cents === Math.abs(before.amountCents) && after.amountCents !== before.amountCents
					? { was: only.cents, now: Math.abs(after.amountCents) }
					: undefined;
			if (part !== undefined) {
				statements.push(
					db
						.update(t.entryParts)
						.set({ cents: part.now })
						.where(
							and(
								eq(t.entryParts.entryId, entryId),
								sql`EXISTS (SELECT 1 FROM entries WHERE id = ${entryId} AND updated_at = ${at})`,
							),
						),
				);
			}
			// What the undo needs to put it back, only if this change landed.
			statements.push(
				changeRowAfterUpdate(
					db,
					run.id,
					entryId,
					at,
					beforeJson(before, live.oldRollState.get(entryId), live.nextRollState.get(entryId), part),
				),
			);
		}
		// The run's own count of changes is the ones that landed, so a run whose changes all lost a race to a person's edit
		// counts as having written nothing (and is never the run an undo offers).
		if (changes.size > 0) {
			statements.push(
				db
					.update(t.reconcileRuns)
					.set({
						updated: sql`(SELECT count(*) FROM reconcile_changes WHERE run_id = ${run.id} AND kind = 'changed')`,
					})
					.where(eq(t.reconcileRuns.id, run.id)),
			);
		}

		// The roll state: what changed against what was stored. For an entry whose change above was refused (a person edited it
		// meanwhile), the roll state is left alone too: it would describe a move that didn't happen.
		const landed = (entryId: string) =>
			changes.has(entryId)
				? sql`EXISTS (SELECT 1 FROM entries WHERE id = ${entryId} AND updated_at = ${at})`
				: sql`1 = 1`;
		for (const [entryId, state] of live.nextRollState) {
			const old = live.oldRollState.get(entryId);
			if (old === undefined) {
				statements.push(
					db.insert(t.rollState).select(
						sql`SELECT ${entryId}, ${state.origin ?? null}, ${state.vanishedOn ?? null}
							WHERE EXISTS (SELECT 1 FROM entries WHERE id = ${entryId} AND archived_at IS NULL)
							AND NOT EXISTS (SELECT 1 FROM roll_state WHERE entry_id = ${entryId}) AND ${landed(entryId)}`,
					),
				);
			} else if (old.origin !== state.origin || old.vanishedOn !== state.vanishedOn) {
				statements.push(
					db
						.update(t.rollState)
						.set({ origin: state.origin ?? null, vanishedOn: state.vanishedOn ?? null })
						.where(and(eq(t.rollState.entryId, entryId), landed(entryId))),
				);
			}
		}
		for (const entryId of live.oldRollState.keys()) {
			if (!live.nextRollState.has(entryId))
				statements.push(db.delete(t.rollState).where(and(eq(t.rollState.entryId, entryId), landed(entryId))));
		}

		// The bank's reported balances (the only stored balances).
		for (const match of live.accounts) {
			// An account found by its name or last 4 is remembered by its bank id from now on.
			if (match.rebind !== undefined) {
				statements.push(
					db.update(t.accounts).set({ bankAccountId: match.rebind }).where(eq(t.accounts.id, match.row.id)),
				);
			}
			const bank = match.bank;
			if (bank === undefined || bank.balanceCents === null) continue;
			statements.push(
				db
					.update(t.accounts)
					.set({
						balanceCents: bank.balanceCents,
						availableCents: bank.availableCents,
						balanceAsOf: balanceAsOf(bank, at),
					})
					.where(eq(t.accounts.id, match.row.id)),
			);
		}
	}

	// The job-health row: make it if the database has none, then set what this pull learned.
	statements.push(
		db
			.insert(t.jobHealth)
			.select(
				sql`SELECT 1, NULL, NULL, NULL, NULL, 0, ${at} WHERE NOT EXISTS (SELECT 1 FROM job_health WHERE id = 1)`,
			),
	);
	statements.push(
		db
			.update(t.jobHealth)
			.set({
				...(health.lastGoodPullAt === undefined ? {} : { lastGoodPullAt: health.lastGoodPullAt }),
				...(health.lastGoodLiveRunAt === undefined ? {} : { lastGoodLiveRunAt: health.lastGoodLiveRunAt }),
				...(health.lastError === undefined
					? {}
					: health.lastError === null
						? { lastError: null, lastErrorAt: null }
						: { lastError: health.lastError, lastErrorAt: at }),
				...(health.needsRelogin === undefined ? {} : { needsRelogin: health.needsRelogin }),
				updatedAt: at,
			})
			.where(eq(t.jobHealth.id, 1)),
	);

	const results = await runBatch(db, statements);
	const changed = updateAt.filter((i) => {
		const rows = results.at(i);
		return Array.isArray(rows) && rows.length > 0;
	}).length;
	return { added, changed };
}
