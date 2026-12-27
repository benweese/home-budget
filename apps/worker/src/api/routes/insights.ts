/**
 * The Insights widgets' read (MR-230), Admin and Member: where the money is going, as core's `InsightsView`. Read-only: it
 * writes nothing. Everything is built for the person asking: another person's private envelope and a purchase they marked
 * Private keep their amount and lose their name (the same masking as the Ledger), so a Member learns no more than the Ledger
 * already shows them. The Worker reads only the last few months of entries and core does every sum and every sentence, so
 * the browser never downloads the history.
 */

import { insightsViewSchema } from "@home-budget/core/wire";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env.ts";
import { loadInsights } from "../insights-data.ts";
import { validate } from "../schemas.ts";

const insightsQuery = z
	.object({
		months: z
			.string()
			.regex(/^\d{1,2}$/, { error: "Use a whole number of months." })
			.transform(Number)
			.pipe(z.number().int().min(2).max(12))
			.optional(),
	})
	.strict();

/** The Insights widgets' one read, masked for whoever asks (MR-230). */
export const insightsRoutes = new Hono<AppEnv>().get(
	"/insights",
	validate("query", insightsQuery),
	async (c) => {
		const { months } = c.req.valid("query");
		const view = await loadInsights(c.get("db"), c.get("clock"), c.get("viewer"), months);
		// Checked on the way out: the page parses the same schema.
		return c.json(insightsViewSchema.parse(view));
	},
);
