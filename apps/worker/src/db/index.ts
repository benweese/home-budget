/**
 * The database layer. `createDb(env.DB)` is the one way the Worker talks to D1; the tables are in `schema.ts`, the
 * pure row ↔ core-type mapping in `map.ts`, effective-dated Settings reads in `settings.ts`, and the Addams seed in
 * `seed.ts` (tests and the local database only: nothing in `src/index.ts` imports it).
 */

import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema.ts";

export * from "./schema.ts";
export * from "./enums.ts";

/** A typed Drizzle handle on a D1 database. */
export function createDb(d1: D1Database) {
	return drizzle(d1, { schema });
}

/** The database handle passed to every loader and writer. */
export type Db = ReturnType<typeof createDb>;
