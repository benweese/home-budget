import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { z } from "zod";

// Drizzle's migration folder is a chain: each journal entry has a snapshot whose `prevId` is the previous snapshot's `id`,
// and a snapshot holds every column added so far. Two open PRs that each add a migration both start from the same
// snapshot, so whichever merges later must re-point its `prevId` AND fold the other's new column into its own snapshot.
// This test fails until that is done, and it is the cheap way to be sure (it needs no database).

const dir = path.join(import.meta.dirname, "..", "migrations");
const read = (...parts: string[]): string => readFileSync(path.join(dir, ...parts), "utf8");

const journalSchema = z.object({
	entries: z.array(z.object({ idx: z.number().int(), when: z.number(), tag: z.string() })),
});
const snapshotSchema = z.object({
	id: z.string(),
	prevId: z.string(),
	tables: z.record(z.string(), z.object({ columns: z.record(z.string(), z.unknown()) })),
});

const journal = journalSchema.parse(JSON.parse(read("meta", "_journal.json"))).entries;
const snapshots = journal.map((entry) => {
	const number = entry.tag.slice(0, 4);
	return {
		tag: entry.tag,
		number,
		snapshot: snapshotSchema.parse(JSON.parse(read("meta", `${number}_snapshot.json`))),
		sql: read(`${entry.tag}.sql`),
	};
});

/** The columns a migration adds in place (`ALTER TABLE x ADD y ...`), as `table.column`. */
function addedColumns(sql: string): string[] {
	return [...sql.matchAll(/^ALTER TABLE `([a-z_]+)` ADD `([a-z_]+)`/gim)].map(
		(m) => `${String(m[1])}.${String(m[2])}`,
	);
}

describe("the migration folder", () => {
	test("the journal is in order: idx and when only grow, and each tag starts with its own number's four digits", () => {
		for (const [i, entry] of journal.entries()) {
			expect(entry.tag).toMatch(/^\d{4}_[a-z0-9_]+$/);
			const before = journal.at(i - 1);
			if (i > 0 && before !== undefined) {
				expect(entry.idx, entry.tag).toBeGreaterThan(before.idx);
				expect(entry.when, entry.tag).toBeGreaterThan(before.when);
				expect(Number(entry.tag.slice(0, 4)), entry.tag).toBeGreaterThan(Number(before.tag.slice(0, 4)));
			}
		}
	});

	test("every snapshot's prevId is the id of the snapshot before it in the journal", () => {
		for (const [i, entry] of snapshots.entries()) {
			const before = snapshots.at(i - 1);
			if (i === 0 || before === undefined) continue;
			expect(entry.snapshot.prevId, `${entry.tag} chains to ${before.tag}`).toBe(before.snapshot.id);
		}
	});

	test("snapshot ids are all different", () => {
		const ids = snapshots.map((s) => s.snapshot.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	test("each column a migration adds is in its own snapshot and every later one", () => {
		const added = snapshots.flatMap((s, i) => addedColumns(s.sql).map((column) => ({ column, from: i })));
		expect(added.length).toBeGreaterThan(0);
		for (const { column, from } of added) {
			const [table, name] = column.split(".");
			for (const later of snapshots.slice(from)) {
				const columns = Object.keys(later.snapshot.tables[table ?? ""]?.columns ?? {});
				expect(columns, `${column} is in ${later.tag}'s snapshot`).toContain(name);
			}
		}
	});
});
