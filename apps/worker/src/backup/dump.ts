/**
 * Reads every data table out of D1, from inside the Worker.
 *
 * Why this way: a Worker can't shell out, `wrangler d1 export` and D1's REST export need an API token (a second, much
 * more powerful secret) and hand back a plaintext file, and `D1Database.dump()` is deprecated and only works on the old
 * alpha databases (see its note in `worker-configuration.d.ts`). So the job reads the tables through the binding.
 *
 * The listing of tables and one `SELECT *` per table go in a single `batch()`. D1 documents a batch as one SQL
 * transaction, so the reads see one consistent snapshot (a household can't be half-written in the file). The tables
 * come from the schema's `TABLES` list in dependency order. A table in the database that the list doesn't name stops the
 * backup (`table_list_changed`) rather than silently leaving it out; `test/backup/dump.test.ts` fails first when a
 * migration adds one.
 */

import { BackupError } from "./crypto.ts";
import type { TableRows } from "./format.ts";
import type { BackupDb } from "./types.ts";
import { DUMP_TABLES } from "./tables.ts";

export { DUMP_TABLES };

// SQLite's own tables, Cloudflare's internal ones and the migrations ledger (the migrations rebuild it) aren't data.
const LIST_TABLES = `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name <> 'd1_migrations' ORDER BY name`;

/** Every row of every table in `tables`, in one consistent read. Values are as D1 returns them; nothing is logged. */
export async function readTables(
	d1: BackupDb,
	tables: readonly string[] = DUMP_TABLES,
): Promise<TableRows[]> {
	const results = await d1.batch([
		d1.prepare(LIST_TABLES),
		// Names come from the schema, never from a request; format.ts re-checks them as plain identifiers when it writes.
		...tables.map((name) => d1.prepare(`SELECT * FROM "${name}"`)),
	]);
	const listed = (results.at(0)?.results ?? []).map((row) => row["name"]);
	if (listed.some((name) => typeof name !== "string" || !tables.includes(name)))
		throw new BackupError("table_list_changed");
	return tables.map((name, i) => {
		const rows = results.at(i + 1)?.results ?? [];
		const columns = Object.keys(rows.at(0) ?? {});
		return { name, columns, rows: rows.map((row) => Object.values(row)) };
	});
}

/** The migrations the database has applied, oldest first, for the backup's header. Best effort: `[]` when unreadable. */
export async function readMigrations(d1: BackupDb): Promise<string[]> {
	try {
		const [result] = await d1.batch([d1.prepare("SELECT name FROM d1_migrations ORDER BY id")]);
		return (result?.results ?? []).flatMap((row) => (typeof row["name"] === "string" ? [row["name"]] : []));
	} catch {
		return [];
	}
}
