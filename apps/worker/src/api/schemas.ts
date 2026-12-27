/**
 * Zod schemas for what the routes read from a request (query strings, path parameters). A request that doesn't fit
 * gets a 400 in the one error shape, with one issue per field.
 */

import { parseIsoDate, type IsoDate } from "@home-budget/core";
import { zValidator } from "@hono/zod-validator";
import type { ValidationTargets } from "hono";
import { z } from "zod";
import { ENTRY_SOURCES, ENTRY_STATUSES } from "../db/enums.ts";
import { defineMiddleware } from "hono/handler";
import type { AppEnv } from "./env.ts";
import { ApiError, errorBody, type Issue } from "./errors.ts";
import { LAYOUTS } from "./dashboard.ts";
import { FIRST_DAY, isDayInRange, LAST_DAY } from "./limits.ts";

/** A calendar day, `YYYY-MM-DD`. */
export const isoDateSchema = z
	.string()
	.refine(isDayInRange, { error: `Use a real day written YYYY-MM-DD, from ${FIRST_DAY} to ${LAST_DAY}.` })
	.transform((value): IsoDate => parseIsoDate(value));

const flag = z.enum(["true", "false"]).transform((value) => value === "true");

/** The widest range /api/entries answers for. */
export const MAX_ENTRY_RANGE_DAYS = 366;

/** The filters of `GET /api/entries`. */
export const entriesQuery = z
	.object({
		from: isoDateSchema.optional(),
		to: isoDateSchema.optional(),
		/** One or more statuses, comma separated. */
		status: z
			.string()
			.transform((value) => value.split(","))
			.pipe(z.array(z.enum(ENTRY_STATUSES)).min(1))
			.optional(),
		source: z.enum(ENTRY_SOURCES).optional(),
		needsNote: flag.optional(),
		owner: z.string().min(1).max(64).optional(),
	})
	.strict();

/** The query of `GET /api/envelopes`: which day's periods, and whether to include closed envelopes. */
export const envelopesQuery = z
	.object({ date: isoDateSchema.optional(), includeClosed: flag.optional() })
	.strict();

/** The query of `GET /api/forecast`: how many days to answer with, 1 to 90. */
export const forecastQuery = z
	.object({
		days: z
			.string()
			.regex(/^\d+$/, { error: "Use a whole number of days." })
			.transform(Number)
			.pipe(z.number().int().min(1).max(90))
			.optional(),
	})
	.strict();

/** The query of `GET /api/dashboard`: which layout, the viewer's own role when left out. */
export const dashboardQuery = z.object({ layout: z.enum(LAYOUTS).optional() }).strict();

/** The query of `GET /api/reconcile`: one run's id to show alone. */
export const reconcileQuery = z.object({ run: z.string().min(1).max(64).optional() }).strict();

/** For routes that take no query: any parameter is a 400. */
export const emptyQuery = z.object({}).strict();

/** The `:id` of a route path. */
export const idParam = z.object({ id: z.string().min(1).max(64) });
/** A fund and one of its corrections. */
export const fundCorrectionParam = z.object({
	id: z.string().min(1).max(64),
	cid: z.string().min(1).max(80),
});
/** The `:key` of a Settings route path. */
export const keyParam = z.object({ key: z.string().min(1).max(64) });
/** A setting's key and the day of one of its rows. */
export const keyDayParam = z.object({ key: z.string().min(1).max(64), day: isoDateSchema });
/** The `:date` of a route path. */
export const dateParam = z.object({ date: isoDateSchema });

/** A Zod error as the API's issues: one per field. */
export const issuesOf = (error: { readonly issues: readonly z.core.$ZodIssue[] }): Issue[] =>
	error.issues.map((issue) => ({ path: issue.path.map(String).join("."), message: issue.message }));

/** Checks path parameters in a route registered from a table (where Hono's own typing can't follow). */
export const checkParams = (schema: z.ZodType) =>
	defineMiddleware<AppEnv>(async (c, next) => {
		const result = schema.safeParse(c.req.param());
		if (!result.success) {
			throw new ApiError(
				400,
				"invalid_request",
				"Some of what you sent isn't valid.",
				issuesOf(result.error),
			);
		}
		await next();
	});

/** `zValidator` with the API's error shape for a request that doesn't fit. */
export const validate = <T extends keyof ValidationTargets, S extends z.ZodType>(target: T, schema: S) =>
	zValidator(target, schema, (result, c) => {
		if (result.success) return undefined;
		return c.json(
			errorBody("invalid_request", "Some of what you sent isn't valid.", issuesOf(result.error)),
			400,
		);
	});
