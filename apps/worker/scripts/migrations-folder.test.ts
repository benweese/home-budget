import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { z } from "zod";

// The other half of migrations-chain.test.ts: that test reads the journal and trusts it; this one checks the FOLDER agrees
// with it. Two pull requests that each add a migration touch different files (`0035_a.sql`, `0035_b.sql`), so Git merges
// them without a conflict and the number is taken twice, or a `.sql` ends up in the folder that the journal never runs.

const dir = path.join(import.meta.dirname, "..", "migrations");
const metaDir = path.join(dir, "meta");
const journalSchema = z.object({ entries: z.array(z.object({ tag: z.string() })) });
const journal = journalSchema.parse(
	JSON.parse(readFileSync(path.join(metaDir, "_journal.json"), "utf8")),
).entries;
const sqlFiles = readdirSync(dir).filter((name) => name.endsWith(".sql"));
const snapshotFiles = readdirSync(metaDir).filter((name) => name.endsWith("_snapshot.json"));
const numberOf = (name: string): string => name.slice(0, 4);

describe("the migrations folder agrees with its journal", () => {
	test("every .sql file is in the journal, and every journal entry has its .sql file", () => {
		const tags = journal.map((entry) => `${entry.tag}.sql`);
		expect(sqlFiles.filter((name) => !tags.includes(name))).toEqual([]);
		expect(tags.filter((name) => !sqlFiles.includes(name))).toEqual([]);
	});

	test("no two migration files share a number", () => {
		const seen = new Set<string>();
		const twice: string[] = [];
		for (const name of sqlFiles) {
			if (seen.has(numberOf(name))) twice.push(numberOf(name));
			seen.add(numberOf(name));
		}
		expect(twice).toEqual([]);
	});

	test("every journal entry has its snapshot, and no snapshot is left over", () => {
		const wanted = journal.map((entry) => `${numberOf(entry.tag)}_snapshot.json`);
		expect(wanted.filter((name) => !snapshotFiles.includes(name))).toEqual([]);
		expect(snapshotFiles.filter((name) => !wanted.includes(name))).toEqual([]);
	});

	test("the files' names are well formed: four digits, then a lower-case name", () => {
		expect(sqlFiles.filter((name) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(name))).toEqual([]);
	});
});
