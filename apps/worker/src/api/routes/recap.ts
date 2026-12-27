/**
 * The monthly recap's read (MR-410 to MR-416), Admin and Member: one month's spending against the average of the months before it,
 * and who spent it, as core's `RecapView`. Read-only: it writes nothing. Everything is built for the person asking: another
 * person's private envelope and a purchase they marked Private keep their amount and lose their name (the same masking as
 * Insights and the year in review). The Worker reads seven months of entries and core does every sum and every sentence, so the
 * browser never downloads the history.
 */

import { monthOf } from "@home-budget/core";
import { recapViewSchema } from "@home-budget/core/wire";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env.ts";
import { ApiError } from "../errors.ts";
import { loadRecap } from "../recap-data.ts";
import { validate } from "../schemas.ts";

const recapQuery = z
	.object({
		month: z
			.string()
			.regex(/^\d{4}-(0[1-9]|1[0-2])$/, { error: "Use a month like 2026-11." })
			.optional(),
		owner: z
			.string()
			.regex(/^[A-Za-z0-9_-]{1,64}$/, { error: "Use a person in the household, or household." })
			.optional(),
	})
	.strict();

/** The monthly recap's one read, masked for whoever asks (MR-410 to MR-416). */
export const recapRoutes = new Hono<AppEnv>().get("/recap", validate("query", recapQuery), async (c) => {
	const { month, owner } = c.req.valid("query");
	const clock = c.get("clock");
	// A month that has not started is a mistake, not "last month".
	if (month !== undefined && month > monthOf(clock.today)) {
		throw new ApiError(400, "invalid_request", "Some of what you sent isn't valid.", [
			{ path: "month", message: `Use a month up to ${monthOf(clock.today)}.` },
		]);
	}
	const view = await loadRecap(c.get("db"), clock, c.get("viewer"), {
		month,
		ownerId: owner,
	});
	// Checked on the way out: the page parses the same schema.
	return c.json(recapViewSchema.parse(view));
});
