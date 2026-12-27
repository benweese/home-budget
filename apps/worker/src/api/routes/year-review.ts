/**
 * The Year in review's read (MR-291 to MR-300), Admin and Member: where the year's money went, as core's `YearReviewView`.
 * Read-only: it writes nothing. Everything is built for the person asking: another person's private envelope and a purchase
 * they marked Private keep their amount and lose their name (the same masking as Insights and the Ledger). The Worker reads the
 * year's entries and core does every sum and every sentence, so the browser never downloads the history.
 */

import { YEAR_REVIEW_FIRST_YEAR } from "@home-budget/core";
import { yearReviewViewSchema } from "@home-budget/core/wire";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env.ts";
import { ApiError } from "../errors.ts";
import { validate } from "../schemas.ts";
import { loadYearReview } from "../year-review-data.ts";

const yearReviewQuery = z
	.object({
		year: z
			.string()
			.regex(/^\d{4}$/, { error: "Use a year with four digits, like 2026." })
			.transform(Number)
			.optional(),
	})
	.strict();

/** The Year in review's one read, masked for whoever asks (MR-291 to MR-300). */
export const yearReviewRoutes = new Hono<AppEnv>().get(
	"/year-review",
	validate("query", yearReviewQuery),
	async (c) => {
		const { year } = c.req.valid("query");
		const clock = c.get("clock");
		const thisYear = Number(clock.today.slice(0, 4));
		// A year before the first one the app looks back on, or one that has not started, is a mistake, not "this year".
		if (year !== undefined && (year < YEAR_REVIEW_FIRST_YEAR || year > thisYear)) {
			throw new ApiError(400, "invalid_request", "Some of what you sent isn't valid.", [
				{
					path: "year",
					message: `Use a year from ${String(YEAR_REVIEW_FIRST_YEAR)} to ${String(thisYear)}.`,
				},
			]);
		}
		const view = await loadYearReview(c.get("db"), clock, c.get("viewer"), year);
		// Checked on the way out: the page parses the same schema.
		return c.json(yearReviewViewSchema.parse(view));
	},
);
