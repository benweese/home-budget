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
 * An ISO timestamp in UTC: 'YYYY-MM-DDTHH:MM:SS', then 'Z' or '.' + 1 to 9 digits + 'Z'. NULL passes. Built from short
 * pieces: D1 refuses a GLOB or LIKE pattern over 50 bytes (a pattern for the whole timestamp is longer).
 */
export function isoTimestamp(col: AnySQLiteColumn): SQL {
	return sql`(${col} IS NULL OR (substr(${col}, 11, 1) = 'T'
		AND substr(${col}, 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr(${col}, 1, 10)) IS substr(${col}, 1, 10)
		AND substr(${col}, 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr(${col}, 12, 8)) IS substr(${col}, 12, 8)
		AND ((length(${col}) = 20 AND substr(${col}, 20, 1) = 'Z')
			OR (length(${col}) BETWEEN 22 AND 30 AND substr(${col}, 20, 1) = '.' AND substr(${col}, -1) = 'Z'
				AND substr(${col}, 21, length(${col}) - 21) NOT GLOB '*[^0-9]*'))))`;
}

/**
 * Whole cents within JavaScript's safe integers: SQLite would otherwise keep 12.5 as a real number in an INTEGER
 * column, and a 64-bit integer the Worker can't read back exactly. NULL passes.
 */
export function wholeCents(col: AnySQLiteColumn): SQL {
	return sql`(${col} IS NULL OR (typeof(${col}) = 'integer' AND ${col} BETWEEN -9007199254740991 AND 9007199254740991))`;
}

/** A boolean column holds 0 or 1 (SQLite would keep 2, or the text 'abc', in an INTEGER column). NULL passes. */
export function isFlag(col: AnySQLiteColumn): SQL {
	return sql`(${col} IS NULL OR ${col} IN (0, 1))`;
}

/** Exactly four digits, as text (a leading zero stays). NULL passes. */
export function fourDigits(col: AnySQLiteColumn): SQL {
	return sql`(${col} IS NULL OR ${col} GLOB '[0-9][0-9][0-9][0-9]')`;
}
