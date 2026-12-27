/**
 * The spending breakdown (MR-510 to MR-513), Admin and Member: one fund's or one tag's lines and totals, to send to someone
 * outside the household. Read-only. It reads every line the viewer may see (the snapshot's window doesn't apply); a line the
 * viewer may not read is marked `hidden`, so neither its words nor the bank's name for it can reach the report.
 */

import { breakdownPage } from "@home-budget/core";
import { breakdownPageSchema, breakdownQuerySchema } from "@home-budget/core/wire";
import { Hono } from "hono";
import type { AppEnv } from "../env.ts";
import { hiddenFrom } from "../ledger-bulk.ts";
import { privacyFor } from "../privacy.ts";
import { loadReceiptView } from "../receipts-data.ts";
import { validate } from "../schemas.ts";
import { ledgerSnapshotOf } from "../snapshots.ts";
import { readInput } from "./pages.ts";

/**
 * One fund's or tag's spending lines, to send outside the household; read-only, anyone signed in (MR-510 to
 * MR-513).
 */
export const breakdownRoutes = new Hono<AppEnv>().get(
	"/breakdown",
	validate("query", breakdownQuerySchema),
	async (c) => {
		const query = c.req.valid("query");
		const input = await readInput(c.get("db"), c.get("clock"), c.get("viewer"));
		const privacy = privacyFor(input.household, c.get("viewer"));
		const snapshot = ledgerSnapshotOf(input, { whole: true });
		const extras = input.household.entries.map((e) => ({
			id: e.id,
			merchant: e.merchant,
			...(hiddenFrom(privacy, e) ? { hidden: true as const } : {}),
		}));
		// Only what this viewer may see of the receipts; core keeps the checked ones of the report's own lines (MR-513).
		const { receipts } = await loadReceiptView(c.get("db"), c.get("viewer"));
		return c.json(
			breakdownPageSchema.parse(breakdownPage(snapshot, c.get("clock").now, query, extras, receipts)),
		);
	},
);
