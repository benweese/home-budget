/** The data tables the backup dumps: the schema's `TABLES`, parents before children (the order a restore needs). */

import { getTableName } from "drizzle-orm";
import { TABLES } from "../db/schema.ts";

export const DUMP_TABLES: readonly string[] = TABLES.map((table) => getTableName(table));
