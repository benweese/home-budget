/**
 * Searching the Lynx Ledger on the wire (MR-196): the request (a query string) and its answer. The Worker checks every request
 * with {@link ledgerFindQuerySchema}; the page parses every answer with {@link ledgerFoundSchema}. Core's own checks
 * (`findFormCheck`, `searchLedger`) decide; the wire only carries.
 */

import { z } from "zod";
import { AVATAR_KEYS } from "./avatars.ts";
import { isIsoDate, type IsoDate } from "./dates.ts";
import type { MoneyPart } from "./format.ts";
import {
	FIND_AMOUNT_MAX_CENTS,
	FIND_PAGE_DEFAULT,
	FIND_PAGE_MAX,
	FIND_TAG_MARKS,
	FIND_TEXT_MAX,
	findTagsOf,
	type FindDirection,
	type FindStatus,
	type FoundDay,
	type FoundLine,
	type LedgerFindQuery,
	type LedgerFound,
} from "./ledger-find.ts";
import { LINE_NOTE_MAX } from "./line-note.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;

const day = z.custom<IsoDate>((value) => typeof value === "string" && isIsoDate(value), {
	error: "Use a real day written YYYY-MM-DD.",
});

const whole = (max: number) =>
	z
		.string()
		.regex(/^\d{1,12}$/, { error: "Use a whole number." })
		.transform(Number)
		.pipe(z.number().int().min(0).max(max));

/** A cursor as {@link searchLedger} makes it: `YYYY-MM-DD|<line id>`. */
const cursor = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}\|.{1,128}$/, { error: "That page marker isn't one we made." });

const DIRECTIONS = ["any", "out", "in"] as const satisfies readonly FindDirection[];
const STATUSES = ["any", "planned", "charged", "pending", "posted"] as const satisfies readonly FindStatus[];

/**
 * `GET /api/ledger/find?q=&tag=&from=&to=&min=&max=&direction=&envelope=&owner=&status=&recurring=1&limit=&cursor=`: every field
 * optional, nothing else allowed. `min` and `max` are whole cents (the page turns the dollars typed into cents first).
 */
export const ledgerFindQuerySchema: z.ZodType<LedgerFindQuery, Record<string, string | undefined>> = z
	.object({
		q: z.string().max(FIND_TEXT_MAX).optional(),
		tag: z
			.string()
			.max(FIND_TEXT_MAX)
			.refine((tag) => tag.trim() === "" || findTagsOf(tag).length > 0, { error: FIND_TAG_MARKS })
			.optional(),
		from: z.union([day, z.literal("")]).optional(),
		to: z.union([day, z.literal("")]).optional(),
		min: whole(FIND_AMOUNT_MAX_CENTS).optional(),
		max: whole(FIND_AMOUNT_MAX_CENTS).optional(),
		direction: z.enum(DIRECTIONS).optional(),
		envelope: z.string().max(64).optional(),
		owner: z.string().max(64).optional(),
		status: z.enum(STATUSES).optional(),
		recurring: z.enum(["1", "0"]).optional(),
		limit: whole(FIND_PAGE_MAX)
			.pipe(z.number().min(1, { error: "Ask for at least one line." }))
			.optional(),
		cursor: cursor.optional(),
	})
	.strict()
	.refine((raw) => raw.min === undefined || raw.max === undefined || raw.min <= raw.max, {
		error: "The largest amount can't be less than the smallest.",
		path: ["max"],
	})
	.transform((raw): LedgerFindQuery => ({
		text: (raw.q ?? "").trim(),
		tag: (raw.tag ?? "").trim(),
		...(raw.from === undefined || raw.from === "" ? {} : { from: raw.from }),
		...(raw.to === undefined || raw.to === "" ? {} : { to: raw.to }),
		...(raw.min === undefined ? {} : { minCents: raw.min }),
		...(raw.max === undefined ? {} : { maxCents: raw.max }),
		direction: raw.direction ?? "any",
		envelope: raw.envelope ?? "",
		owner: raw.owner ?? "",
		status: raw.status ?? "any",
		recurring: raw.recurring === "1",
		limit: raw.limit ?? FIND_PAGE_DEFAULT,
		...(raw.cursor === undefined ? {} : { cursor: raw.cursor }),
	}));

/** The query as the query string says it: only what is set, so the address stays short. */
export function findParamsOf(query: LedgerFindQuery): Record<string, string> {
	return {
		...(query.text === "" ? {} : { q: query.text }),
		...(query.tag === "" ? {} : { tag: query.tag }),
		...(query.from === undefined ? {} : { from: query.from }),
		...(query.to === undefined ? {} : { to: query.to }),
		...(query.minCents === undefined ? {} : { min: String(query.minCents) }),
		...(query.maxCents === undefined ? {} : { max: String(query.maxCents) }),
		...(query.direction === "any" ? {} : { direction: query.direction }),
		...(query.envelope === "" ? {} : { envelope: query.envelope }),
		...(query.owner === "" ? {} : { owner: query.owner }),
		...(query.status === "any" ? {} : { status: query.status }),
		...(query.recurring ? { recurring: "1" } : {}),
		limit: String(query.limit),
		...(query.cursor === undefined ? {} : { cursor: query.cursor }),
	};
}

const lineSchema: z.ZodType<FoundLine> = z.object({
	id: z.string(),
	date: day,
	name: z.string(),
	withheld: z.boolean(),
	amountCents: z.number().int(),
	status: z.enum(["planned", "charged", "pending", "posted"]),
	statusWord: z.string(),
	envelope: z.string(),
	owner: opt(z.object({ id: z.string(), name: z.string(), avatar: z.enum(AVATAR_KEYS).nullable() })),
	recurring: z.boolean(),
	userNote: opt(z.string().max(LINE_NOTE_MAX)),
});

const dayGroupSchema: z.ZodType<FoundDay> = z.object({
	date: day,
	dayText: z.string(),
	lines: z.array(lineSchema),
});

const partSchema: z.ZodType<MoneyPart> = z.union([
	z.string(),
	z.object({ cents: z.number().int(), plain: opt(z.boolean()) }),
]);

const size = z.number().int().min(0);

/** A page of Ledger search results on the wire (MR-196). */
export const ledgerFoundSchema: z.ZodType<LedgerFound> = z.object({
	count: size,
	outCents: size,
	inCents: size,
	days: z.array(dayGroupSchema),
	shown: size,
	nextCursor: opt(z.string()),
	countParts: z.array(partSchema),
	countText: z.string(),
});
