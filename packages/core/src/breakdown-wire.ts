/**
 * The spending breakdown on the wire (MR-510 to MR-513): the request (a query string) and its answer. The Worker checks the
 * request and the page parses the answer; core's `breakdownPage` decides, the wire only carries.
 */

import { z } from "zod";
import {
	BREAKDOWN_TAG_MAX,
	type BreakdownLine,
	type BreakdownPage,
	type BreakdownQuery,
	type BreakdownReceipt,
	type BreakdownReport,
} from "./breakdown.ts";
import { isIsoDate, type IsoDate } from "./dates.ts";
import { RECEIPT_FILE_TYPES } from "./receipts.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;

const day = z.custom<IsoDate>((value) => typeof value === "string" && isIsoDate(value), {
	error: "Use a real day written YYYY-MM-DD.",
});

/** `GET /api/breakdown?fund=|tag=&from=&to=`: every field optional, a fund or a tag but not both, nothing else allowed. */
export const breakdownQuerySchema: z.ZodType<BreakdownQuery, Record<string, string | undefined>> = z
	.object({
		fund: z.string().min(1).max(64).optional(),
		tag: z.string().min(1).max(BREAKDOWN_TAG_MAX).optional(),
		from: day.optional(),
		to: day.optional(),
	})
	.strict()
	.refine((raw) => raw.fund === undefined || raw.tag === undefined, {
		error: "Pick a fund or a tag, not both.",
		path: ["tag"],
	})
	.refine((raw) => raw.from === undefined || raw.to === undefined || raw.from <= raw.to, {
		error: "The last day can't be before the first day.",
		path: ["to"],
	})
	.transform((raw): BreakdownQuery => ({
		...(raw.fund !== undefined
			? { pick: { kind: "fund", id: raw.fund } }
			: raw.tag !== undefined
				? { pick: { kind: "tag", tag: raw.tag } }
				: {}),
		...(raw.from === undefined ? {} : { from: raw.from }),
		...(raw.to === undefined ? {} : { to: raw.to }),
	}));

/** The query as the query string says it. */
export function breakdownParamsOf(query: BreakdownQuery): Record<string, string> {
	return {
		...(query.pick === undefined
			? {}
			: query.pick.kind === "fund"
				? { fund: query.pick.id }
				: { tag: query.pick.tag }),
		...(query.from === undefined ? {} : { from: query.from }),
		...(query.to === undefined ? {} : { to: query.to }),
	};
}

const lineSchema: z.ZodType<BreakdownLine> = z.object({
	id: z.string(),
	date: day,
	dayText: z.string(),
	name: z.string(),
	note: opt(z.string()),
	kind: z.enum(["spent", "back", "returned", "adjustment"]),
	amountCents: z.number().int(),
	partOfLarger: z.boolean(),
});

const receiptSchema: z.ZodType<BreakdownReceipt> = z.object({
	id: z.string(),
	lineId: z.string(),
	name: z.string(),
	dayText: z.string(),
	amountCents: z.number().int(),
	file: z.enum(RECEIPT_FILE_TYPES).nullable(),
	showsMore: z.boolean(),
});

const reportSchema: z.ZodType<BreakdownReport> = z.object({
	title: z.string(),
	periodText: z.string(),
	lines: z.array(lineSchema),
	figures: z.array(z.object({ label: z.string(), cents: z.number().int() })),
	plannedLeftOut: z.number().int().min(0),
	receipts: z.array(receiptSchema),
});

/** Checks the breakdown page's answer, so only the fields meant to leave the household are read (MR-510 to MR-513). */
export const breakdownPageSchema: z.ZodType<BreakdownPage> = z.object({
	today: day,
	funds: z.array(z.object({ id: z.string(), name: z.string() })),
	tags: z.array(z.object({ key: z.string(), label: z.string() })),
	report: opt(reportSchema),
	notFound: opt(z.literal(true)),
});
