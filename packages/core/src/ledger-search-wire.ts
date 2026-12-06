/**
 * Find and fix on the wire (MR-180): the search request (a query string) and its answer, the press of Fix them and what it
 * answers, and the Undo of a whole batch. The Worker checks every request with these and the page parses every answer; core's
 * own checks (`searchFormCheck`, `bulkFixCheck`) decide, the wire only carries.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "./dates.ts";
import {
	BULK_FIX_MAX,
	SEARCH_PAGE_DEFAULT,
	SEARCH_PAGE_MAX,
	SEARCH_TEXT_MAX,
	type LedgerSearchAnswer,
	type LedgerSearchQuery,
	type LedgerSearchRow,
	type SearchEnvelopeChoice,
} from "./ledger-search.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;

/** The same shape as `requestIdSchema` in wire.ts (not imported: wire.ts re-exports this file, and a cycle would leave it unset). */
const requestIdSchema = z
	.string()
	.regex(/^[A-Za-z0-9_-]{8,58}$/, { error: "Use 8 to 58 letters, digits, - or _." });

const day = z.custom<IsoDate>((value) => typeof value === "string" && isIsoDate(value), {
	error: "Use a real day written YYYY-MM-DD.",
});

const whole = (max: number) =>
	z
		.string()
		.regex(/^\d{1,9}$/, { error: "Use a whole number." })
		.transform(Number)
		.pipe(z.number().int().min(0).max(max));

/** `GET /api/ledger/search?q=&tag=&from=&to=&envelope=&direction=&offset=&limit=`: every field optional, nothing else allowed. */
export const ledgerSearchQuerySchema: z.ZodType<LedgerSearchQuery, Record<string, string | undefined>> = z
	.object({
		q: z.string().max(SEARCH_TEXT_MAX).optional(),
		tag: z.string().max(SEARCH_TEXT_MAX).optional(),
		from: z.union([day, z.literal("")]).optional(),
		to: z.union([day, z.literal("")]).optional(),
		envelope: z.string().max(64).optional(),
		direction: z.enum(["any", "out", "in"]).optional(),
		offset: whole(1_000_000).optional(),
		limit: whole(SEARCH_PAGE_MAX)
			.pipe(z.number().min(1, { error: "Ask for at least one line." }))
			.optional(),
	})
	.strict()
	.transform((raw): LedgerSearchQuery => ({
		q: (raw.q ?? "").trim(),
		tag: (raw.tag ?? "").trim(),
		...(raw.from === undefined || raw.from === "" ? {} : { from: raw.from }),
		...(raw.to === undefined || raw.to === "" ? {} : { to: raw.to }),
		envelope: raw.envelope ?? "",
		direction: raw.direction ?? "any",
		offset: raw.offset ?? 0,
		limit: raw.limit ?? SEARCH_PAGE_DEFAULT,
	}));

/** The query as the query string says it: only what is set, so the address stays short. */
export function searchParamsOf(query: LedgerSearchQuery): Record<string, string> {
	return {
		...(query.q === "" ? {} : { q: query.q }),
		...(query.tag === "" ? {} : { tag: query.tag }),
		...(query.from === undefined ? {} : { from: query.from }),
		...(query.to === undefined ? {} : { to: query.to }),
		...(query.envelope === "" ? {} : { envelope: query.envelope }),
		...(query.direction === "any" ? {} : { direction: query.direction }),
		offset: String(query.offset),
		limit: String(query.limit),
	};
}

const fixSchema = z.union([
	z.object({ ok: z.literal(true), envelopeIds: z.array(z.string()) }),
	z.object({ ok: z.literal(false), reason: z.string() }),
]);

const rowSchema: z.ZodType<LedgerSearchRow> = z.object({
	id: z.string(),
	date: day,
	dayText: z.string(),
	name: z.string(),
	amountCents: z.number().int(),
	stateText: z.string(),
	envelopeId: z.string(),
	envelopeLabel: z.string(),
	updatedAt: z.string(),
	fix: fixSchema,
});

const choiceSchema: z.ZodType<SearchEnvelopeChoice> = z.object({ value: z.string(), label: z.string() });

export const ledgerSearchAnswerSchema: z.ZodType<LedgerSearchAnswer> = z.object({
	rows: z.array(rowSchema),
	total: z.number().int().min(0),
	offset: z.number().int().min(0),
	limit: z.number().int().min(1),
	nextOffset: opt(z.number().int().min(1)),
	envelopes: z.array(choiceSchema),
});

// ---------------------------------------------------------------------------------------------------------------
// Fix them

/** `POST /api/ledger/bulk-fix`: the envelope ("" = none) and the lines with the versions they were listed at. Strict. */
export const bulkFixBodySchema = z
	.object({
		requestId: requestIdSchema,
		envelopeId: z.string().max(64),
		lines: z
			.array(z.object({ id: z.string().min(1).max(64), updatedAt: z.string().max(64) }).strict())
			.min(1, { error: "Pick at least one line first." })
			.max(BULK_FIX_MAX, { error: `Pick at most ${String(BULK_FIX_MAX)} lines at a time.` }),
	})
	.strict();

export interface BulkSkippedLine {
	readonly id: string;
	/** What it was called, for the admin's own list. */
	readonly name: string;
	readonly why: "stale" | "gone" | "refused";
	readonly message: string;
}

export interface BulkFixDone {
	readonly ok: true;
	/** The id to undo the whole batch with (the press's request id). */
	readonly batchId: string;
	readonly envelopeLabel: string;
	readonly fixed: number;
	readonly same: number;
	readonly stale: number;
	readonly gone: number;
	readonly refused: number;
	/** "18 fixed, 2 changed meanwhile and were skipped." */
	readonly summary: string;
	readonly skipped: readonly BulkSkippedLine[];
}

export type BulkFixAnswer = BulkFixDone | { readonly ok: false; readonly message: string };

const count = z.number().int().min(0);

export const bulkFixAnswerSchema: z.ZodType<BulkFixAnswer> = z.union([
	z.object({
		ok: z.literal(true),
		batchId: z.string(),
		envelopeLabel: z.string(),
		fixed: count,
		same: count,
		stale: count,
		gone: count,
		refused: count,
		summary: z.string(),
		skipped: z.array(
			z.object({
				id: z.string(),
				name: z.string(),
				why: z.enum(["stale", "gone", "refused"]),
				message: z.string(),
			}),
		),
	}),
	z.object({ ok: z.literal(false), message: z.string() }),
]);

/** `POST /api/ledger/bulk-fix/undo`: the batch to put back. */
export const bulkUndoBodySchema = z
	.object({ requestId: requestIdSchema, batchId: z.string().min(1).max(128) })
	.strict();

export type BulkUndoAnswer =
	| { readonly kind: "undone"; readonly undone: number; readonly refused: number; readonly message: string }
	| { readonly kind: "refused"; readonly message: string };

export const bulkUndoAnswerSchema: z.ZodType<BulkUndoAnswer> = z.union([
	z.object({ kind: z.literal("undone"), undone: count, refused: count, message: z.string() }),
	z.object({ kind: z.literal("refused"), message: z.string() }),
]);
