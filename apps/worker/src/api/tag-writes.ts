/**
 * The writes behind the Tags page (MR-190 to MR-193): a new row, a change to a row's label or note, and archive or restore. Like
 * `card-writes.ts`: core decides (`tagSaveCheck`, `tagArchiveCheck`), this file persists exactly that in one `db.batch`, with an audit
 * line that also keeps the request id, what was asked and the answer, so a repeat of the same request gets the first answer back and
 * writes nothing. Nothing is deleted: archiving sets `archived_at`, and a tag's name never changes (a trigger holds it).
 *
 * A write goes through only while the row is still as the person read it (`rowIs`) and no audit line has this request id; the UPDATE
 * only when that line exists. A new row's id is made from the request id, so two copies of one press can only insert once, and a
 * name that differs from another row's only by hyphens (the note reader treats them as one word) writes nothing (`noTwin`).
 */

import type { TagFields } from "@home-budget/core";
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new tag row gets from the request that made it (its own prefix, so it never meets a seeded id). */
export const tagIdFor = (requestId: string): string => `tag-req-${requestId}`;

const USED = "That request id was already used for something else. Make a new request.";

/**
 * The answer a request id got the first time, or undefined when it has none yet. A request id belongs to the person who made it
 * (someone else's repeat is a 409), and to one request: the same id with other changes, another row or another button is a 409 too.
 */
export async function replayTag<S extends z.ZodType>(
	db: Db,
	requestId: string,
	viewer: Viewer,
	request: string,
	answer: S,
): Promise<z.output<S> | undefined> {
	const line = await db
		.select({ after: t.auditLog.after, actorId: t.auditLog.actorId })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, "tags"),
				sql`json_extract(${t.auditLog.after}, '$.requestId') = ${requestId}`,
			),
		)
		.get();
	if (line === undefined) return undefined;
	const used = new ApiError(409, "conflict", USED);
	if (line.actorId !== viewer.id) throw used;
	let parsed: unknown;
	try {
		parsed = line.after === null ? undefined : JSON.parse(line.after);
	} catch {
		parsed = undefined;
	}
	if (typeof parsed !== "object" || parsed === null) throw used;
	if (!("request" in parsed) || parsed.request !== request) throw used;
	const result = answer.safeParse("answer" in parsed ? parsed.answer : undefined);
	if (!result.success) throw used;
	return result.data;
}

/** This request's audit line for the row, written at this moment. */
const lineWritten = (id: string, requestId: string, at: string) =>
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'tags' AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

/** No line has this request id yet. */
const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'tags' AND json_extract(after, '$.requestId') = ${requestId})`;

/** The row is as core checked: every field, and whether it is archived (`IS` so a null matches a null). */
const rowIs = (id: string, f: TagFields, archived: boolean) =>
	sql`EXISTS (SELECT 1 FROM tags WHERE id = ${id} AND name IS ${f.name} AND label IS ${f.label} AND note IS ${f.note}
		AND (archived_at IS NOT NULL) = ${archived ? 1 : 0})`;

/** No other row has this name once hyphens are ignored (the note reader reads `eating-out` and `eatingout` as one word). */
const noTwin = (name: string) =>
	sql`NOT EXISTS (SELECT 1 FROM tags AS other WHERE replace(other.name, '-', '') = ${name.replaceAll("-", "")})`;

interface Common {
	readonly requestId: string;
	/** What was asked, as `replayTag` compares it. */
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

/** The row's fields as the audit log keeps them. */
export const auditFieldsOf = (fields: TagFields) => ({
	name: fields.name,
	label: fields.label,
	note: fields.note,
});

/** A new defined tag that core accepted (Admin only, MR-190). */
export interface NewTagWrite extends Common {
	readonly fields: TagFields;
}

/**
 * Inserts a new row and its audit line, in one batch, only while no line has this request id and no other row has the name. Returns
 * the new id, or undefined when nothing was written (a copy of the same press already wrote it, or another tab added the word).
 */
export async function persistNewTag(db: Db, write: NewTagWrite): Promise<string | undefined> {
	const { requestId, request, viewer, clock, fields, answer } = write;
	const id = tagIdFor(requestId);
	const at = clock.now.toISOString();
	const results: unknown[] = await db.batch([
		db
			.insert(t.tags)
			.select(
				sql`SELECT ${id}, ${fields.name}, ${fields.label}, ${fields.note}, ${at}, NULL
					WHERE ${requestUnseen(requestId)} AND ${noTwin(fields.name)}`,
			)
			.returning({ id: t.tags.id }),
		// The audit line of a create has no `before` (a real NULL, not the text "null"), so it is written here rather than by `auditWhen`.
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'create', 'tags', ${id}, NULL,
				${JSON.stringify({ ...auditFieldsOf(fields), requestId, request, answer })}, NULL
				WHERE EXISTS (SELECT 1 FROM tags WHERE id = ${id} AND created_at = ${at}) AND ${requestUnseen(requestId)}`,
		),
	]);
	const inserted = results.at(0);
	return Array.isArray(inserted) && inserted.length > 0 ? id : undefined;
}

/** A change to a tag's label or note (Admin only); its name never changes. */
export interface EditTagWrite extends Common {
	readonly id: string;
	readonly before: TagFields;
	readonly fields: TagFields;
	/** Whether the row is archived now (an archived tag's label can be fixed too). */
	readonly archived: boolean;
}

/** Changes a row's label and note in place, with its audit line. Returns false when the row isn't as it was read (or the line was already written). */
export async function persistTagEdit(db: Db, write: EditTagWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, fields, archived, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "tags",
				recordId: id,
				before: auditFieldsOf(before),
				after: { ...auditFieldsOf(fields), requestId, request, answer },
			},
			sql`${rowIs(id, before, archived)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.tags)
			.set({ label: fields.label, note: fields.note })
			.where(and(eq(t.tags.id, id), lineWritten(id, requestId, at)))
			.returning({ id: t.tags.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length > 0;
}

/** Archiving a tag, or restoring it (Admin only). */
export interface ArchiveTagWrite extends Common {
	readonly id: string;
	readonly before: TagFields;
	/** True to archive, false to restore. */
	readonly archive: boolean;
}

/** Archives or restores a row, with its audit line. Returns false when the row isn't as it was read (or the line was already written). */
export async function persistTagArchive(db: Db, write: ArchiveTagWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, archive, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: archive ? "archive" : "restore",
				table: "tags",
				recordId: id,
				before: { archivedAt: archive ? null : "archived" },
				after: { archivedAt: archive ? at : null, requestId, request, answer },
			},
			sql`${rowIs(id, before, !archive)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.tags)
			.set({ archivedAt: archive ? at : null })
			.where(and(eq(t.tags.id, id), lineWritten(id, requestId, at)))
			.returning({ id: t.tags.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const done = results.at(1);
	return Array.isArray(done) && done.length > 0;
}
