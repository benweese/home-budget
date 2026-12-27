/**
 * "Tidy up with Bob" (MR-212 to MR-214): the admin asks Bob's model to propose which aliases and bank names are one place.
 * Admin only (a Member is a 403 before the body is read). A batch that Bob can't make (resting, no model, an answer that
 * couldn't be read) is still a 200 whose `kind` says so; only a body that doesn't fit is a 400. The route only proposes: it
 * writes no alias, and what it stores is one audit line of counts (`bob/cleanup.ts`). Applying a group is the Aliases page's own
 * merge and save routes.
 *
 * The merchant cleanup wizard's read (MR-228) is here too: `GET /aliases/cleanup-wizard`, admin only, read only.
 */

import {
	aliasCleanupBodySchema,
	aliasCleanupResultSchema,
	cleanupWizardSnapshotSchema,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import { proposeAliasCleanup } from "../../bob/cleanup.ts";
import { requireAdmin } from "../auth.ts";
import { loadCleanupWizard } from "../cleanup-wizard-data.ts";
import type { AppEnv } from "../env.ts";
import { emptyQuery, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

/** The merchant cleanup wizard and Bob's alias proposals (Admin only); they propose and write no alias. */
export const aliasCleanupRoutes = new Hono<AppEnv>()
	// The merchant cleanup wizard's steps (MR-228): the names no alias catches, a few lines each. Read only; admin only (403 first).
	// The saves are the Aliases page's own routes.
	.get("/aliases/cleanup-wizard", requireAdmin("aliases"), validate("query", emptyQuery), async (c) => {
		const snapshot = await loadCleanupWizard(c.get("db"), c.get("clock"), c.get("viewer"));
		return c.json(cleanupWizardSnapshotSchema.parse(snapshot));
	})
	.post(
		"/aliases/cleanup-proposal",
		requireAdmin("aliases"),
		smallBody,
		validate("json", aliasCleanupBodySchema),
		async (c) => {
			const result = await proposeAliasCleanup(
				c.env,
				{
					db: c.get("db"),
					clock: c.get("clock"),
					viewer: c.get("viewer"),
				},
				c.req.valid("json"),
			);
			// Checked on the way out against the schema the page parses with.
			return c.json(aliasCleanupResultSchema.parse(result));
		},
	);
