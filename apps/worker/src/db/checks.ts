/**
 * SQL for the CHECK constraints the schema shares: dates, timestamps, whole cents and fixed choices. Plain
 * expressions, so they land in the migration as written and SQLite enforces them on every insert and update.
 */

import { sql, type SQL } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

/** `col` is one of `values` (NULL passes: pair it with NOT NULL when the column is required). */
export function oneOf(col: AnySQLiteColumn, values: readonly string[]): SQL {
	const list = sql.join(
		values.map((v) => sql.raw(`'${v}'`)),
		sql`, `,
	);
	return sql`${col} IN (${list})`;
}

/**
 * A real calendar day written 'YYYY-MM-DD' (not 2026-02-30 or 2026-13-01). NULL passes. `IS`, not `=`: date() gives
 * NULL for a nonsense day, and a CHECK treats NULL as passing.
 */
export function isoDate(col: AnySQLiteColumn): SQL {
	return sql`(${col} IS NULL OR (${col} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(${col}) IS ${col}))`;
}

/**
 * An ISO timestamp in UTC, 'YYYY-MM-DDTHH:MM:SS' + optional fraction + 'Z'. NULL passes. Built from short pieces:
 * D1 refuses a GLOB or LIKE pattern over 50 bytes (the whole timestamp pattern is longer).
 */
export function isoTimestamp(col: AnySQLiteColumn): SQL {
	return sql`(${col} IS NULL OR (substr(${col}, 11, 1) = 'T' AND substr(${col}, -1) = 'Z'
		AND substr(${col}, 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr(${col}, 1, 10)) IS substr(${col}, 1, 10)
		AND substr(${col}, 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr(${col}, 12, 8)) IS substr(${col}, 12, 8)))`;
}

/** Whole cents: SQLite would otherwise keep 12.5 as a real number in an INTEGER column. NULL passes. */
export function wholeCents(col: AnySQLiteColumn): SQL {
	return sql`(${col} IS NULL OR typeof(${col}) = 'integer')`;
}

/** Exactly four digits, as text (a leading zero stays). NULL passes. */
export function fourDigits(col: AnySQLiteColumn): SQL {
	return sql`(${col} IS NULL OR ${col} GLOB '[0-9][0-9][0-9][0-9]')`;
}
