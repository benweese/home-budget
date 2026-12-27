/**
 * The backup file's text. Pure (no database, no bucket), shared by the Worker and the restore script.
 *
 * A backup is plain SQL text, encrypted before it is stored (`crypto.ts`): a header of `--` comment lines (the day, when
 * it was made, the migrations in force, the row count of every table), `PRAGMA defer_foreign_keys = ON;`, then one
 * `INSERT` per row. It holds the data only: the tables come from the migrations, so a restore is "apply the migrations to
 * an empty database, then run this file". Every statement is on one line (text with a line break or any control
 * character is written as hex), so nothing a row holds can add a statement or a line.
 *
 * The rows' values are never logged; only counts leave this module's callers.
 */

import { MAX_DUMP_BYTES } from "./compress.ts";
import { BackupError } from "./errors.ts";

export { MAX_DUMP_BYTES };

/** The first line of a dump, which names the file format and its version. */
export const FORMAT_LINE = "-- home-budget backup v1";

/** The row counts and facts at the top of a backup. */
export interface Manifest {
	readonly day: string;
	readonly createdAt: string;
	readonly migrations: readonly string[];
	readonly tables: readonly { readonly name: string; readonly rows: number }[];
}

/** One table's rows as read from the database, ready to be written as `INSERT`s. */
export interface TableRows {
	readonly name: string;
	readonly columns: readonly string[];
	readonly rows: readonly (readonly unknown[])[];
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// Printable text (anything but C0 controls and DEL) keeps its quoted form; the rest is hex.
// eslint-disable-next-line no-control-regex -- the control characters are the point
const NEEDS_HEX = /[\u0000-\u001f\u007f]/;
const hex = (bytes: Uint8Array | readonly number[]): string =>
	Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join("");

function isBytes(value: unknown): value is readonly number[] {
	return (
		Array.isArray(value) &&
		value.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 255)
	);
}

/** A database value as one SQL literal. Anything but null, text, a finite number or bytes throws (nothing is printed). */
export function sqlLiteral(value: unknown): string {
	if (value === null) return "NULL";
	if (typeof value === "number") {
		if (!Number.isFinite(value)) throw new BackupError("unsupported_value");
		return String(value); // -0 prints as 0 and 1e21 as 1e+21: both are valid SQL numbers
	}
	if (typeof value === "string") {
		if (NEEDS_HEX.test(value)) return `CAST(X'${hex(new TextEncoder().encode(value))}' AS TEXT)`;
		return `'${value.replaceAll("'", "''")}'`;
	}
	if (value instanceof ArrayBuffer) return `X'${hex(new Uint8Array(value))}'`;
	if (isBytes(value)) return `X'${hex(value)}'`;
	throw new BackupError("unsupported_value");
}

function identifier(name: string): string {
	if (!IDENTIFIER.test(name)) throw new BackupError("unsupported_value");
	return `"${name}"`;
}

/**
 * Tables whose rows a migration can seed, so a restore into a freshly migrated database meets the same key. Only these
 * are written with INSERT OR REPLACE (their guard triggers allow it; every other table's would refuse it).
 */
const SEEDED_TABLES: ReadonlySet<string> = new Set(["settings"]);

/**
 * The rows migration 0062 puts in `christmas_buyers`. Its guards refuse a replace, so a restore changes what a person may have
 * changed (the name, the tag, the order, removed or not) on the row that is there.
 */
const SEEDED_IDS: Readonly<Record<string, readonly string[]>> = {
	christmas_buyers: ["santa", "family", "fund", "secret_santa"],
};
const SEEDED_FIXED: ReadonlySet<string> = new Set(["id", "created_by", "created_at"]);

/** The whole file: header, then every table's rows in the order given. */
export function renderDump(
	meta: Pick<Manifest, "day" | "createdAt" | "migrations">,
	tables: readonly TableRows[],
): string {
	const lines = [
		FORMAT_LINE,
		`-- day: ${meta.day}`,
		`-- created: ${meta.createdAt}`,
		`-- migrations: ${meta.migrations.join(",")}`,
		...tables.map((table) => `-- table ${table.name} ${String(table.rows.length)}`),
		"PRAGMA defer_foreign_keys = ON;",
	];
	for (const table of tables) {
		const verb = SEEDED_TABLES.has(table.name) ? "INSERT OR REPLACE INTO" : "INSERT INTO";
		const head = `${verb} ${identifier(table.name)} (${table.columns.map(identifier).join(", ")}) VALUES (`;
		for (const row of table.rows) {
			if (row.length !== table.columns.length) throw new BackupError("unsupported_value");
			const id = row.at(table.columns.indexOf("id"));
			if (typeof id === "string" && SEEDED_IDS[table.name]?.includes(id) === true) {
				const set = table.columns.flatMap((column, i) =>
					SEEDED_FIXED.has(column) ? [] : [`${identifier(column)} = ${sqlLiteral(row.at(i))}`],
				);
				lines.push(`UPDATE ${identifier(table.name)} SET ${set.join(", ")} WHERE "id" = ${sqlLiteral(id)};`);
				continue;
			}
			lines.push(`${head}${row.map(sqlLiteral).join(", ")});`);
		}
	}
	return `${lines.join("\n")}\n`;
}

/** The header's facts, or undefined when the text doesn't start with this format's header. Reads the header only. */
export function readManifest(text: string): Manifest | undefined {
	const lines = text.split("\n");
	if (lines.at(0) !== FORMAT_LINE) return undefined;
	let day: string | undefined;
	let createdAt: string | undefined;
	let migrations: string[] | undefined;
	const tables: { name: string; rows: number }[] = [];
	for (const line of lines.slice(1)) {
		if (!line.startsWith("-- ")) break;
		const body = line.slice(3);
		const table = /^table ([A-Za-z_][A-Za-z0-9_]*) (\d+)$/.exec(body);
		if (table?.[1] !== undefined && table[2] !== undefined)
			tables.push({ name: table[1], rows: Number(table[2]) });
		else if (body.startsWith("day: ")) day = body.slice(5);
		else if (body.startsWith("created: ")) createdAt = body.slice(9);
		else if (body.startsWith("migrations: "))
			migrations = body.slice(12) === "" ? [] : body.slice(12).split(",");
	}
	if (day === undefined || createdAt === undefined || migrations === undefined) return undefined;
	return { day, createdAt, migrations, tables };
}
