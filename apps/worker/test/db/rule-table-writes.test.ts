import { getTableName } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import * as t from "../../src/db/schema.ts";
import {
	API_DIR,
	RULE_TABLES,
	describe as describeFinding,
	findRuleTableWrites,
	judge,
	stripComments,
	type Allowed,
	type RuleTable,
	type Source,
} from "./rule-table-scan.ts";

// Rule tables are written by people only, through the API (`src/api/`). Anything automatic (a job, the reconcile pull,
// Bob, the Discord bot, a cron tick) only proposes. This test fails when code outside `src/api/`
//   (a) writes `aliases`, `recurring`, `cards` or `tags` (a Drizzle write, SQL text, a helper called with the table's
//       name, or an import of an API module that does the writing), or
//   (b) writes an `audit_log` row with actor_kind "system" for one of them.
// The scanner is `rule-table-scan.ts`; its own cases are the first block below, on made-up files.

// What the scan reads: the Worker's source, the Worker's own scripts and the repo's scripts (the history import). Tests
// are left out on purpose: they write rule tables as fixtures.
const worker = import.meta.glob(["../../src/**/*.ts", "!**/*.test.ts"], {
	query: "?raw",
	import: "default",
	eager: true,
});
const workerScripts = import.meta.glob(
	["../../scripts/**/*.{ts,mjs}", "!**/*.test.ts", "!**/node_modules/**"],
	{
		query: "?raw",
		import: "default",
		eager: true,
	},
);
const repoScripts = import.meta.glob(
	["../../../../scripts/**/*.{ts,mjs}", "!**/*.test.ts", "!**/node_modules/**"],
	{
		query: "?raw",
		import: "default",
		eager: true,
	},
);

const sourcesFrom = (found: Record<string, unknown>, from: string, to: string): Source[] =>
	Object.entries(found).flatMap(([file, text]) =>
		typeof text === "string" && file.startsWith(from) ? [{ path: to + file.slice(from.length), text }] : [],
	);

const realSources: Source[] = [
	...sourcesFrom(worker, "../../src/", "apps/worker/src/"),
	...sourcesFrom(workerScripts, "../../scripts/", "apps/worker/scripts/"),
	...sourcesFrom(repoScripts, "../../../../scripts/", "scripts/"),
];

/**
 * The writers that exist today, one exact file and one table each. Adding to this list is a decision for the owner,
 * not a way to make the test pass: say why, and what the automatic code does instead of proposing.
 */
const IMPORT_TABLES: readonly RuleTable[] = ["recurring", "aliases", "cards"];
const ALLOWED: readonly Allowed[] = [
	{
		path: "apps/worker/src/jobs/mortgage-changeover.ts",
		table: "recurring",
		reason:
			"The hourly tick ends the old mortgage set-aside items by calling persistAutoEnd, which writes one system audit line (auto: true). Not a proposal: an open question for the owner.",
	},
	...IMPORT_TABLES.map((table): Allowed => ({
		path: "scripts/import/src/db.ts",
		table,
		reason:
			"The one-time history import (docs/import.md): a person runs it by hand on their own computer against a local database; it writes the rows the import makes, with system audit lines. Never part of the Worker.",
	})),
];

const file = (path: string, text: string): Source => ({ path, text });
const job = (name: string, text: string): Source => file(`apps/worker/src/jobs/${name}.ts`, text);
const tablesOf = (sources: readonly Source[]): string[] => findRuleTableWrites(sources).map((f) => f.table);

describe("the rule-table scanner", () => {
	test("the table list is the schema's real table names", () => {
		expect([...RULE_TABLES]).toEqual([
			getTableName(t.aliases),
			getTableName(t.recurring),
			getTableName(t.cards),
			getTableName(t.tags),
		]);
	});

	test("the API folder is where the API's files live", () => {
		expect(API_DIR).toBe("apps/worker/src/api/");
		expect(realSources.some((s) => s.path.startsWith(API_DIR))).toBe(true);
	});

	test.each(RULE_TABLES)("sees a Drizzle insert, update and delete of %s outside the API", (table) => {
		for (const verb of ["insert", "update", "delete"]) {
			const found = findRuleTableWrites([job("x", `await db.${verb}(t.${table}).values({});`)]);
			expect(found.map((f) => f.table)).toEqual([table]);
		}
	});

	test.each(RULE_TABLES)("sees SQL that writes %s outside the API", (table) => {
		const statements = [
			`INSERT INTO ${table} (id) VALUES ('x')`,
			`insert or ignore into "${table}" (id) select 1`,
			`REPLACE INTO ${table} (id) VALUES ('x')`,
			`UPDATE ${table} SET archived_at = '2026-01-01'`,
			`DELETE FROM ${table} WHERE id = 'x'`,
		];
		for (const sql of statements) {
			expect(tablesOf([job("x", `await db.run(sql\`${sql}\`);`)])).toEqual([table]);
		}
	});

	test.each(RULE_TABLES)("sees a helper called with the table's name: %s", (table) => {
		expect(tablesOf([job("x", `insertRow(db, "${table}", { id: "x" });`)])).toEqual([table]);
	});

	test("sees an audit_log row with actor_kind system that names a rule table", () => {
		for (const table of RULE_TABLES) {
			const drizzle = `db.insert(t.auditLog).values({ actorKind: "system", tableName: "${table}", recordId: "x" });`;
			expect(tablesOf([job("x", drizzle)])).toEqual([table]);
			const sql = `sql\`INSERT INTO audit_log SELECT NULL, \${at}, 'system', NULL, 'update', '${table}', \${id}\``;
			expect(tablesOf([job("y", sql)])).toEqual([table]);
		}
	});

	test("tells where: file, line and table, in the message", () => {
		const text = "const a = 1;\n\nawait db.insert(t.aliases).values({});\n";
		const [only, ...rest] = findRuleTableWrites([job("late", text)]);
		expect(rest).toEqual([]);
		expect(only === undefined ? "" : describeFinding(only)).toBe(
			"apps/worker/src/jobs/late.ts:3 writes the aliases table (Drizzle .insert(aliases)) [table: aliases]",
		);
	});

	test("an audit row from a person, or one for another table, is fine", () => {
		expect(
			tablesOf([job("a", `db.insert(t.auditLog).values({ actorKind: "person", tableName: "aliases" });`)]),
		).toEqual([]);
		expect(
			tablesOf([job("b", `db.insert(t.auditLog).values({ actorKind: "system", tableName: "entries" });`)]),
		).toEqual([]);
		// Naming a rule table with a system actor but writing no audit_log row is not a write.
		expect(tablesOf([job("c", `const who = { actorKind: "system", table: "tags" };`)])).toEqual([]);
	});

	test("sees an import of an API module that writes a rule table, but not a type import or a reader", () => {
		const api = file(
			`${API_DIR}card-writes.ts`,
			"export async function persistCard(db: Db) { await db.insert(t.cards).values({}); }",
		);
		const reader = file(
			`${API_DIR}cards-data.ts`,
			"export const loadCards = (db: Db) => db.select().from(t.cards);",
		);
		const value = job("v", `import { persistCard } from "../api/card-writes.ts";`);
		const typeOnly = job("t", `import type { Thing } from "../api/card-writes.ts";`);
		const typeMarked = job("m", `import { type Thing } from "../api/card-writes.ts";`);
		const reads = job("r", `import { loadCards } from "../api/cards-data.ts";`);
		const dynamic = job("d", `const m = await import("../api/card-writes.ts");`);
		const found = findRuleTableWrites([api, reader, value, typeOnly, typeMarked, reads, dynamic]);
		expect(found.map((f) => `${f.path}:${f.table}`)).toEqual([
			"apps/worker/src/jobs/d.ts:cards",
			"apps/worker/src/jobs/v.ts:cards",
		]);
	});

	test("the API's own files are never findings", () => {
		const api = file(`${API_DIR}tag-writes.ts`, "await db.insert(t.tags).values({}); // actorKind: 'system'");
		expect(findRuleTableWrites([api])).toEqual([]);
	});

	test("a word in a comment is not code", () => {
		const text =
			"// await db.insert(t.aliases).values({});\n/* INSERT INTO cards (id) VALUES ('x') */\nconst a = 1;";
		expect(tablesOf([job("c", text)])).toEqual([]);
		expect(stripComments("a\n/* b\nc */\nd // e\nf")).toBe("a\n    \n    \nd     \nf");
	});

	test("reading a rule table is fine", () => {
		expect(
			tablesOf([
				job("r", "const rows = await db.select().from(t.aliases).where(isNull(t.aliases.archivedAt));"),
			]),
		).toEqual([]);
	});

	test("the allowlist covers one exact file and one table, and an unused entry is stale", () => {
		const src = [
			job("one", "await db.update(t.recurring).set({});"),
			job("two", "await db.update(t.recurring).set({});"),
		];
		const entry: Allowed = { path: "apps/worker/src/jobs/one.ts", table: "recurring", reason: "test" };
		const verdict = judge(findRuleTableWrites(src), [entry]);
		expect(verdict.violations.map((f) => f.path)).toEqual(["apps/worker/src/jobs/two.ts"]);
		expect(verdict.stale).toEqual([]);
		const wrongTable: Allowed = { ...entry, table: "tags" };
		const other = judge(findRuleTableWrites(src), [wrongTable]);
		expect(other.violations).toHaveLength(2);
		expect(other.stale).toEqual([wrongTable]);
	});
});

describe("the Worker's source", () => {
	test("reads the files this check covers", () => {
		const paths = realSources.map((s) => s.path);
		expect(paths).toContain("apps/worker/src/jobs/scheduled.ts");
		expect(paths).toContain("apps/worker/src/api/recurring-writes.ts");
		expect(paths).toContain("apps/worker/scripts/write-seed-sql.mjs");
		expect(paths).toContain("scripts/import/src/db.ts");
		expect(paths.some((p) => p.endsWith(".test.ts"))).toBe(false);
	});

	test("only people, through the API, write aliases, recurring, cards or tags (nothing automatic writes them, nothing writes them as 'system')", () => {
		const { violations } = judge(findRuleTableWrites(realSources), ALLOWED);
		expect(
			violations.map(describeFinding),
			"A rule table is written outside apps/worker/src/api. Rule tables are written by people only; a job, the pull, Bob or the Discord bot should propose, and a person confirms through the API. " +
				"Do not add the file to ALLOWED to make this pass: that is the owner's decision.",
		).toEqual([]);
	});

	test("every allowlist entry still covers a real writer (delete the entry when the writer goes)", () => {
		expect(judge(findRuleTableWrites(realSources), ALLOWED).stale).toEqual([]);
	});

	test("only the seed files call the seed writers (they take every table as a variable, so the scan can't see them)", () => {
		const callers = realSources
			.filter((s) => !s.path.startsWith(API_DIR))
			.filter((s) => /\bseedAddams\(|\bseedTables\(|\bseedTable\(/.test(stripComments(s.text)))
			.map((s) => s.path)
			.sort();
		expect(callers).toEqual(["apps/worker/src/db/seed-sql.ts", "apps/worker/src/db/seed.ts"]);
		const apiCallers = realSources
			.filter((s) => s.path.startsWith(API_DIR))
			.filter((s) => /\bseedAddams\(|\bseedTables\(/.test(stripComments(s.text)))
			.map((s) => s.path);
		expect(apiCallers).toEqual([]);
	});
});
