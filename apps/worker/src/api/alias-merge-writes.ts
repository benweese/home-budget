/**
 * The write behind "Merge aliases" (MR-175): the picked rows take one name, envelope and owner, the rows the kept words already
 * catch are archived, and (when the admin said Yes) the earlier entries are applied, all in ONE `db.batch`, so it is all or
 * nothing. Like `alias-writes.ts`: core decides (`aliasMergeCheck`), this file persists exactly that.
 *
 * The kept row's audit line carries the request id, what was asked and the answer (so a repeat of the same press gets the first
 * answer back and writes nothing) and is written only while every picked row is still active and unchanged since it was read, and no line has this request id yet.
 * Every other row's change follows only when that line was written, and its own line says which merge it belongs to
 * (`mergeRequestId`, never `requestId`, so the replay lookup finds the kept row's line alone). Each line keeps the row as it was, so
 * a merge can be read back from the log.
 */

import type { BatchItem } from "drizzle-orm/batch";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { auditWhen } from "./item-writes.ts";
import {
	applyNote,
	applyStatements,
	lineWritten,
	requestUnseen,
	type AliasApplyWrite,
	type AliasFields,
	type Applies,
	type Common,
} from "./alias-writes.ts";
import type { ApplyReading } from "./aliases-data.ts";

/** One picked row: as it is now, and as it will be (a removed row is archived and keeps its fields). */
export interface MergeRowWrite {
	readonly id: string;
	readonly before: AliasFields;
	readonly after: AliasFields;
	readonly removed: boolean;
}

/** A merge of aliases that core accepted (Admin only, MR-175), as {@link persistAliasMerge} saves it. */
export interface MergeAliasWrite extends Common, Applies {
	/** The row that keeps its words; it is one of `rows`. */
	readonly keptId: string;
	readonly rows: readonly MergeRowWrite[];
}

/**
 * The entries a "Yes" is applied to: the newest `count` the question was about (the window is cut first), minus any that changed
 * since it was asked (dropped, and said so in the answer), so an entry the admin was not shown never slips in behind one.
 */
export function applyWriteOf(reading: ApplyReading, count: number, shownAt: number): AliasApplyWrite {
	const window = reading.plan.changes.slice(0, count);
	const chosen = window.flatMap((change) => {
		const stored = reading.stored.get(change.entryId);
		return stored === undefined || Date.parse(stored.updatedAt) > shownAt ? [] : [{ change, stored }];
	});
	return {
		expected: count,
		rest: reading.plan.changes.length - window.length,
		entries: chosen.map(({ change, stored }) => ({
			entryId: stored.id,
			updatedAt: stored.updatedAt,
			amountCents: stored.amountCents,
			before: {
				merchant: stored.merchant ?? null,
				owner: stored.owner,
				envelopeId: stored.parts.at(0)?.envelopeId ?? null,
			},
			...(change.merchant === undefined ? {} : { merchant: change.merchant }),
			...(change.owner === undefined ? {} : { owner: change.owner }),
			...(change.envelopeId === undefined ? {} : { envelopeId: change.envelopeId }),
		})),
	};
}

/**
 * Every picked row is active and every field of it is still what core checked (`IS` so a null matches a null): a change made
 * meanwhile is not written over. The rows travel as ONE json parameter, so forty rows bind one value (D1 allows 100 per statement).
 */
const rowsAre = (rows: readonly MergeRowWrite[]) => {
	const asked = JSON.stringify(
		rows.map((row) => ({ ...row.before, id: row.id, cardPayment: row.before.cardPayment ? 1 : 0 })),
	);
	return sql`(SELECT COUNT(*) FROM aliases a, json_each(${asked}) j
		WHERE a.id = json_extract(j.value, '$.id') AND a.archived_at IS NULL
		AND a.match IS json_extract(j.value, '$.match') AND a.merchant IS json_extract(j.value, '$.merchant')
		AND a.envelope_id IS json_extract(j.value, '$.envelopeId') AND a.owner IS json_extract(j.value, '$.owner')
		AND a.card_payment IS json_extract(j.value, '$.cardPayment') AND a.notes IS json_extract(j.value, '$.notes')) = ${rows.length}`;
};

/** Writes a merge. Returns false when it wasn't written: a picked row isn't active any more or was changed since it was read, or this request id was already used. */
export async function persistAliasMerge(db: Db, write: MergeAliasWrite): Promise<boolean> {
	const { keptId, rows, requestId, request, viewer, clock, answer, apply } = write;
	const at = clock.now.toISOString();
	const kept = rows.find((row) => row.id === keptId);
	if (kept === undefined) throw new Error("The kept row is not among the merged rows.");
	const allActive = rowsAre(rows);
	const written = lineWritten(keptId, requestId, at);
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "aliases",
				recordId: keptId,
				before: kept.before,
				after: {
					...kept.after,
					requestId,
					request,
					answer,
					merge: {
						ids: rows.map((row) => row.id),
						removed: rows.filter((row) => row.removed).map((row) => row.id),
					},
					...applyNote(apply),
				},
			},
			sql`${allActive} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.aliases)
			.set(kept.after)
			.where(and(eq(t.aliases.id, keptId), isNull(t.aliases.archivedAt), written))
			.returning({ id: t.aliases.id }),
	];
	for (const row of rows) {
		if (row.id === keptId) continue;
		statements.push(
			auditWhen(
				db,
				{
					at,
					actorId: viewer.id,
					action: row.removed ? "archive" : "update",
					table: "aliases",
					recordId: row.id,
					before: { ...row.before, archivedAt: null },
					after: row.removed
						? { archivedAt: at, mergeRequestId: requestId, mergedInto: keptId }
						: { ...row.after, mergeRequestId: requestId, mergedInto: keptId },
				},
				written,
			),
			db
				.update(t.aliases)
				.set(row.removed ? { archivedAt: at } : row.after)
				.where(and(eq(t.aliases.id, row.id), isNull(t.aliases.archivedAt), written)),
		);
	}
	if (apply !== undefined) statements.push(...applyStatements(db, keptId, write, apply));
	const results: unknown[] = await db.batch(statements);
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length > 0;
}
