import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterAll } from "vitest";
import { buildImportPlan, type ImportPlan, type Workbook } from "@home-budget/core/import";
import { fakeHousehold, fakeSheetDownload } from "@home-budget/mocks";

const MIGRATIONS = fileURLToPath(new URL("../../../apps/worker/migrations", import.meta.url));

/** The Worker's own migrations, applied in order to a database (the same SQL the local D1 gets). */
export function migrate(db: DatabaseSync): DatabaseSync {
	db.exec("PRAGMA foreign_keys = ON");
	for (const f of readdirSync(MIGRATIONS)
		.filter((n) => n.endsWith(".sql"))
		.sort()) {
		for (const stmt of readFileSync(join(MIGRATIONS, f), "utf8").split("--> statement-breakpoint"))
			if (stmt.trim() !== "") db.exec(stmt);
	}
	return db;
}

export const migratedMemoryDb = (): DatabaseSync => migrate(new DatabaseSync(":memory:"));

const made: string[] = [];
afterAll(() => {
	for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** A fresh folder outside every repository. */
export function tempDir(): string {
	const d = mkdtempSync(join(tmpdir(), "import-test-"));
	made.push(d);
	return d;
}

/** A folder that looks like a git working tree (it has a `.git`). */
export function fakeRepo(): string {
	const d = tempDir();
	mkdirSync(join(d, ".git"));
	return d;
}

export function planOf(
	workbook: Workbook = fakeSheetDownload(),
	existing: Parameters<typeof buildImportPlan>[0]["existing"] = { people: [], envelopes: [] },
): ImportPlan {
	return buildImportPlan({ workbook, household: fakeHousehold(), existing });
}

export const count = (db: DatabaseSync, sql: string, ...params: (string | number)[]): number => {
	const row = db.prepare(sql).get(...params);
	const v = row === undefined ? undefined : Object.values(row)[0];
	if (typeof v !== "number" && typeof v !== "bigint") throw new Error(`no count from ${sql}`);
	return Number(v);
};

export const write = (file: string, text: string): void => {
	writeFileSync(file, text);
};

/** The ledger wrangler keeps in a database it migrated: one row per migration file, oldest first. */
export function markMigrated(db: DatabaseSync): DatabaseSync {
	db.exec(
		"CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
	);
	for (const f of readdirSync(MIGRATIONS)
		.filter((n) => n.endsWith(".sql"))
		.sort())
		db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(f);
	return db;
}
