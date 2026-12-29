/**
 * The Net worth card's read (MR-640 to MR-643), Admin and Member. Read-only: it writes nothing. It carries balances and the names
 * of accounts, debts, kids and retirement accounts, all of which both people already see on their own pages.
 */

import { netWorthViewSchema } from "@home-budget/core/wire";
import { Hono } from "hono";
import type { AppEnv } from "../env.ts";
import { loadNetWorth } from "../net-worth-data.ts";

/** The Net worth card's one read. */
export const netWorthRoutes = new Hono<AppEnv>().get("/net-worth", async (c) => {
	const view = await loadNetWorth(c.get("db"), c.get("clock"));
	// Checked on the way out: the page parses the same schema.
	return c.json(netWorthViewSchema.parse(view));
});
