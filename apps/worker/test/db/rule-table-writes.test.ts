import { getTableName } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import * as t from "../../src/db/schema.ts";
import {
	API_DIR,
	RULE_TABLES,
	describe as describeFinding,
	findRuleTableWrites,
	isLexClean,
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
//   (b) writes an `audit_log` row with actor_kind "system" or "reconcile" for one of them.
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
			"The hourly tick ends the old mortgage set-aside items by calling persistAutoEnd, which writes one system audit line (auto: true). Allowed on purpose (the owner's decision): ending a set-aside is not a new rule, so this stays automatic.",
	},
	...(["aliases", "recurring", "cards", "tags"] as const).map((table): Allowed => ({
		path: "apps/worker/src/index.ts",
		table,
		via: "api from api/app.ts",
		reason:
			"The Worker's entry point mounts the API router (`api`). The writers it reaches run only inside the API's routes, behind its sign-in; the entry point itself writes nothing.",
	})),
	...IMPORT_TABLES.map((table): Allowed => ({
		path: "scripts/import/src/db.ts",
		table,
		reason:
			"The one-time history import (docs/import.md): a person runs it by hand on their own computer against a local database; it writes the rows the import makes, with system audit lines. Allowed on purpose (the owner's decision); never part of the Worker.",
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

	test.each(RULE_TABLES)(
		"sees SQL that names %s through a Drizzle table interpolation or a schema",
		(table) => {
			const statements = [
				`INSERT INTO \${t.${table}} (id) VALUES ('x')`,
				`INSERT OR REPLACE INTO \${ schema.t.${table} } (id) VALUES ('x')`,
				`UPDATE \${t.${table}} SET archived_at = '2026-01-01'`,
				`DELETE FROM \${t.${table}} WHERE id = 'x'`,
				`INSERT INTO main.${table} (id) VALUES ('x')`,
				`UPDATE "main"."${table}" SET x = 1`,
				`INSERT\n\tINTO\n\t${table} (id) VALUES ('x')`,
			];
			for (const sql of statements) {
				expect(tablesOf([job("x", `await db.run(sql\`${sql}\`);`)]), sql).toEqual([table]);
			}
		},
	);

	test("sees a table that has been renamed on import or assigned to a name", () => {
		const schema = `import { aliases as a, type Alias, cards as c } from "../db/schema.ts";\n`;
		const cases: [string, string][] = [
			[`${schema}await db.insert(a).values({});`, "aliases"],
			[`${schema}await db.update(c).set({});`, "cards"],
			[`${schema}await db.run(sql\`DELETE FROM \${a}\`);`, "aliases"],
			[`import * as t from "../db/schema.ts";\nconst x = t.recurring;\nawait db.delete(x);`, "recurring"],
			[`const { tags: tg } = t;\nawait db.insert(tg).values({});`, "tags"],
			[`const { tags } = t;\nawait db.insert(tags).values({});`, "tags"],
		];
		for (const [text, table] of cases) expect(tablesOf([job("x", text)]), text).toEqual([table]);
		// A name from another module is not the schema's table.
		expect(tablesOf([job("y", `import { aliases as a } from "./other.ts";\ndb.insert(a);`)])).toEqual([]);
	});

	test.each(RULE_TABLES)("sees a Drizzle write of %s split over lines", (table) => {
		expect(tablesOf([job("x", `await db\n\t.insert(\n\t\tt\n\t\t.${table},\n\t)\n\t.values({});`)])).toEqual([
			table,
		]);
		expect(tablesOf([job("y", `await db.delete( schema . t . ${table} );`)])).toEqual([table]);
	});

	test("a string that holds // or /* does not hide the code after it", () => {
		const hidden = [
			"const u = 'a // b'; db.insert(t.cards).values({});",
			'const u = "http://example.com"; db.insert(t.cards).values({});',
			"const u = `a // ${b}`; db.insert(t.cards).values({});",
			"const g = '**/*.ts'; db.insert(t.cards).values({});",
			"const g = ['src/**/*.ts', 'x']; db.insert(t.cards).values({});",
			"const re = /a\\/\\/b/; db.insert(t.cards).values({});",
			"const re = /[/*]/g; db.insert(t.cards).values({});",
			"const s = `x ${'/*'} y`; db.insert(t.cards).values({});",
			"const s = `x ${`/*`} y`; db.insert(t.cards).values({});",
			"const half = a / b; /* c */ db.insert(t.cards).values({});",
		];
		for (const text of hidden) expect(tablesOf([job("x", text)]), text).toEqual(["cards"]);
		// ...and real comments next to such strings are still comments.
		const quiet = "const g = '**/*.ts'; // db.insert(t.cards).values({})\n/* db.insert(t.tags) */";
		expect(tablesOf([job("y", quiet)])).toEqual([]);
		expect(stripComments("const u = 'a // b'; x // c")).toBe("const u = 'a // b'; x     ");
		expect(stripComments("a /* b ${ */ c")).toBe(`a${" ".repeat(12)}c`);
	});

	test("the comment lexer can tell when it lost its place", () => {
		expect(isLexClean("const a = `x ${ y + `z` }`; // ok\n/* ok */")).toBe(true);
		expect(isLexClean("const a = `unterminated")).toBe(false);
		expect(isLexClean("/* never closed")).toBe(false);
	});

	test("tells where: file, line and table, in the message", () => {
		const text = "const a = 1;\n\nawait db.insert(t.aliases).values({});\n";
		const [only, ...rest] = findRuleTableWrites([job("late", text)]);
		expect(rest).toEqual([]);
		expect(only === undefined ? "" : describeFinding(only)).toBe(
			"apps/worker/src/jobs/late.ts:3 writes the aliases table (Drizzle .insert(aliases)) [table: aliases]",
		);
	});

	test("sees an audit_log row whose actor comes from a variable or is written in SQL values", () => {
		const viaVariable = `const actor = "system";\ndb.insert(t.auditLog).values({ actorKind: actor, tableName: "tags", recordId: "x" });`;
		expect(tablesOf([job("v", viaVariable)])).toEqual(["tags"]);
		const sqlValues = `sql\`INSERT INTO audit_log (actor_kind, table_name) VALUES ('system', 'aliases')\``;
		expect(tablesOf([job("s", sqlValues)])).toEqual(["aliases"]);
		const person = `const actor = "person";\ndb.insert(t.auditLog).values({ actorKind: actor, tableName: "tags" });`;
		expect(tablesOf([job("p", person)])).toEqual([]);
	});

	test("sees an audit_log row with actor_kind reconcile that names a rule table: a literal, a const and SQL VALUES", () => {
		for (const table of RULE_TABLES) {
			const literal = `db.insert(t.auditLog).values({ actorKind: "reconcile", tableName: "${table}", recordId: "x" });`;
			expect(tablesOf([job("l", literal)]), literal).toEqual([table]);
			const viaConst = `const who = 'reconcile';\ndb.insert(t.auditLog).values({ actorKind: who, tableName: "${table}" });`;
			expect(tablesOf([job("c", viaConst)]), viaConst).toEqual([table]);
			const values = `sql\`INSERT INTO audit_log (actor_kind, table_name) VALUES ('reconcile', '${table}')\``;
			expect(tablesOf([job("v", values)]), values).toEqual([table]);
			const select = `sql\`INSERT INTO audit_log SELECT NULL, \${at}, 'reconcile', NULL, 'update', '${table}', \${id}\``;
			expect(tablesOf([job("s", select)]), select).toEqual([table]);
		}
	});

	test("the message names which automatic actor wrote the audit row", () => {
		const text = (actor: string): string =>
			`db.insert(t.auditLog).values({ actorKind: "${actor}", tableName: "tags", recordId: "x" });`;
		const how = (actor: string): string => findRuleTableWrites([job("m", text(actor))]).at(0)?.how ?? "";
		expect(how("system")).toContain('actor_kind "system"');
		expect(how("reconcile")).toContain('actor_kind "reconcile"');
	});

	test("an audit row from a person, or one for another table, is fine", () => {
		expect(
			tablesOf([job("a", `db.insert(t.auditLog).values({ actorKind: "person", tableName: "aliases" });`)]),
		).toEqual([]);
		expect(
			tablesOf([job("b", `db.insert(t.auditLog).values({ actorKind: "system", tableName: "entries" });`)]),
		).toEqual([]);
		expect(
			tablesOf([job("d", `db.insert(t.auditLog).values({ actorKind: "reconcile", tableName: "entries" });`)]),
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

	test("sees a job that reaches a writer through other API modules, by the name it imports", () => {
		const writer = file(
			`${API_DIR}card-writes.ts`,
			"export async function persistCard(db: Db) { await db.insert(t.cards).values({}); }\nexport const label = 'cards';",
		);
		const middle = file(
			`${API_DIR}middle.ts`,
			[
				'import { persistCard as save } from "./card-writes.ts";',
				"export const pure = (a: number): number => a + 1;",
				"export async function addIt(db: Db) {",
				"\tawait save(db);",
				"}",
				"export const viaConst = async (db: Db) => addIt(db);",
			].join("\n"),
		);
		const barrel = file(
			`${API_DIR}barrel.ts`,
			'export { addIt as add, pure } from "./middle.ts";\nexport * from "./card-writes.ts";',
		);
		const pure = job("pure", 'import { pure } from "../api/middle.ts";\nexport const x = pure(1);');
		const reaches = job(
			"reaches",
			'import { viaConst } from "../api/middle.ts";\nexport const x = viaConst;',
		);
		const aliased = job("aliased", 'import { addIt as go } from "../api/middle.ts";\nexport const x = go;');
		const viaBarrel = job("barrel", 'import { add } from "../api/barrel.ts";\nexport const x = add;');
		const barrelPure = job("barrelpure", 'import { pure } from "../api/barrel";\nexport const x = pure;');
		const namespace = job("ns", 'import * as m from "../api/middle.ts";\nexport const x = m.addIt;');
		const namespacePure = job(
			"nspure",
			'import * as m from "../api/middle.ts";\nexport const x = m.pure(1);',
		);
		const bareNamespace = job("bare", 'import * as w from "../api/barrel.ts";\nexport const x = [w];');
		const defaultImport = job("dflt", 'import w from "../api/barrel.ts";\nexport const x = w;');
		const typesOnly = job("types", 'import type { addIt } from "../api/middle.ts";');
		const found = findRuleTableWrites([
			writer,
			middle,
			barrel,
			pure,
			reaches,
			aliased,
			viaBarrel,
			barrelPure,
			namespace,
			namespacePure,
			bareNamespace,
			defaultImport,
			typesOnly,
		]);
		expect(found.map((f) => `${f.path.replace("apps/worker/src/jobs/", "")}:${f.table}`)).toEqual([
			"aliased.ts:cards",
			"bare.ts:cards",
			"barrel.ts:cards",
			"dflt.ts:cards",
			"ns.ts:cards",
			"reaches.ts:cards",
		]);
		const how = found.find((f) => f.path.endsWith("/reaches.ts"))?.how ?? "";
		expect(how).toContain("viaConst");
		expect(how).toContain("addIt");
		expect(how).toContain("persistCard");
	});

	test("a name the scan can't place counts as everything the module exports; a type has no code to reach", () => {
		const writer = file(
			`${API_DIR}x.ts`,
			[
				"export function make(db: Db) { return db.insert(t.tags).values({}); }",
				"export const { run } = make(db);",
				"export interface Shape { go: typeof make }",
				"export type Maker = typeof make;",
			].join("\n"),
		);
		const unplaced = job("unplaced", 'import { run } from "../api/x.ts";\nexport const x = run;');
		const typeNames = job("typenames", 'import { Shape, Maker } from "../api/x.ts";\nexport const x = 1;');
		expect(findRuleTableWrites([writer, unplaced, typeNames]).map((f) => f.path)).toEqual([
			"apps/worker/src/jobs/unplaced.ts",
		]);
	});

	test("a name that is only a property (`x.insert`) is not a call to the function of that name", () => {
		const writer = file(
			`${API_DIR}w.ts`,
			"export async function insert(db: Db) { await db.insert(t.tags).values({}); }\nexport function read(db: Db) { return db.select().from(t.tags).where(x.insert); }",
		);
		const reader = job("r", 'import { read } from "../api/w.ts";\nexport const x = read;');
		expect(findRuleTableWrites([writer, reader])).toEqual([]);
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

	test("an allowlist entry with `via` covers only that import", () => {
		const api = [
			file(`${API_DIR}w.ts`, "export const write = (db: Db) => db.insert(t.tags).values({});"),
			file(
				`${API_DIR}app.ts`,
				'import { write } from "./w.ts";\nexport const api = () => write;\nexport const other = () => write;',
			),
		];
		const entry: Allowed = {
			path: "apps/worker/src/index.ts",
			table: "tags",
			reason: "test",
			via: "api from api/app.ts",
		};
		const index = file(
			"apps/worker/src/index.ts",
			'import { api } from "./api/app.ts";\nimport { other } from "./api/app.ts";',
		);
		const verdict = judge(findRuleTableWrites([...api, index]), [entry]);
		expect(verdict.violations.map((f) => f.via)).toEqual(["other from api/app.ts"]);
		expect(verdict.stale).toEqual([]);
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

	test("only people, through the API, write aliases, recurring, cards or tags (nothing automatic writes them, nothing writes them as 'system' or 'reconcile')", () => {
		const { violations } = judge(findRuleTableWrites(realSources), ALLOWED);
		expect(
			violations.map(describeFinding),
			"A rule table is written outside apps/worker/src/api. Rule tables are written by people only; a job, the pull, Bob or the Discord bot should propose, and a person confirms through the API. " +
				"Do not add the file to ALLOWED to make this pass: that is the owner's decision.",
		).toEqual([]);
	});

	test("the comment lexer reads every scanned file to its end (a file it loses its place in could hide a write)", () => {
		expect(realSources.filter((s) => !isLexClean(s.text)).map((s) => s.path)).toEqual([]);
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
