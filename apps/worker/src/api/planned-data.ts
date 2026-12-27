/** The planned costs that aren't removed, as core reads them: what a save or remove check runs on. */

import type { PlannedCost } from "@home-budget/core";
import { asc, isNull } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { plannedCostFromRow } from "./load.ts";

/** The planned costs that aren't removed, for a save or remove check. */
export async function plannedCostsOf(db: Db): Promise<PlannedCost[]> {
	const rows = await db
		.select()
		.from(t.plannedCosts)
		.where(isNull(t.plannedCosts.archivedAt))
		.orderBy(asc(t.plannedCosts.id));
	return rows.map(plannedCostFromRow);
}
