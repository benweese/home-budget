// The scanner behind test/db/rule-table-writes.test.ts: finds code that writes a rule table when it should only propose.
//
// The rule: the rule tables (aliases, recurring, cards, tags) are written by people only, through the API
// (`src/api/`). Anything automatic (a job, the reconcile pull, Bob, the Discord bot, a cron tick) only proposes.
// The scanner reads source text, so it is a guard rail and not a proof; its blind spots are listed at the bottom.

/** The real SQL names of the rule tables: `aliases`, `recurring`, `cards`, `tags` in `src/db/schema.ts`. */
export const RULE_TABLES = ["aliases", "recurring", "cards", "tags"] as const;
export type RuleTable = (typeof RULE_TABLES)[number];

/** The `audit_log.actor_kind` values that mean "no person did this on purpose". `reconcile` is a question for the owner. */
export const AUTOMATIC_ACTORS = ["system"] as const;

/** Repo-relative folder of the one place allowed to write a rule table. */
export const API_DIR = "apps/worker/src/api/";

export interface Source {
	/** Repo-relative path with forward slashes, e.g. `apps/worker/src/jobs/overdue.ts`. */
	readonly path: string;
	readonly text: string;
}

export interface Finding {
	readonly path: string;
	readonly line: number;
	readonly table: RuleTable;
	/** What was seen, in plain words. */
	readonly how: string;
}

/** A writer that is known and allowed: one exact file, one table, and why. */
export interface Allowed {
	readonly path: string;
	readonly table: RuleTable;
	readonly reason: string;
}

/** Blanks `/* … *\/` and `// …` comments, keeping every newline so line numbers stay true. */
export function stripComments(text: string): string {
	const blank = (s: string): string => s.replace(/[^\n]/g, " ");
	return text
		.replace(/\/\*[\s\S]*?\*\//g, blank)
		.replace(/(^|\s)(\/\/.*)$/gm, (_all, before: string, comment: string) => before + blank(comment));
}

/** The one place a pattern is built from a table name; the names come from `RULE_TABLES`, never from input. */
// eslint-disable-next-line security/detect-non-literal-regexp -- built from the fixed RULE_TABLES list
const rx = (source: string, flags: string): RegExp => new RegExp(source, flags);

const lineAt = (text: string, index: number): number => text.slice(0, index).split("\n").length;

const first = (m: RegExpMatchArray | RegExpExecArray, i: number): string => m.at(i) ?? "";

interface Hit {
	readonly table: RuleTable;
	readonly index: number;
	readonly how: string;
}

/** Code that itself writes a rule table: a Drizzle write, SQL text, or a helper called with the table's name. */
function directWrites(clean: string): Hit[] {
	const hits: Hit[] = [];
	for (const table of RULE_TABLES) {
		const patterns: readonly [RegExp, (m: RegExpExecArray) => string][] = [
			// db.insert(t.aliases) · db.update(aliases) · db.delete(schema.cards)
			[
				rx(`\\.(insert|update|delete)\\(\\s*(?:[\\w$]+\\.)*${table}\\b`, "g"),
				(m) => `Drizzle .${first(m, 1)}(${table})`,
			],
			// INSERT INTO aliases (…) · INSERT OR IGNORE INTO "cards" VALUES · REPLACE INTO tags
			[
				rx(
					`\\b(?:INSERT(?:\\s+OR\\s+\\w+)?\\s+INTO|REPLACE\\s+INTO)\\s+["'\`\\[]?${table}\\b["'\`\\]]?`,
					"gi",
				),
				(m) => `SQL ${first(m, 0).replace(/\s+/g, " ")}`,
			],
			// UPDATE recurring SET … · DELETE FROM tags
			[
				rx(`\\bUPDATE(?:\\s+OR\\s+\\w+)?\\s+["'\`\\[]?${table}\\b["'\`\\]]?\\s+SET\\b`, "gi"),
				() => `SQL UPDATE ${table} SET`,
			],
			[rx(`\\bDELETE\\s+FROM\\s+["'\`\\[]?${table}\\b`, "gi"), () => `SQL DELETE FROM ${table}`],
			// A helper that takes the table's name: insert(db, "aliases", …) · upsertRow(db, 'cards', …)
			[
				rx(
					`\\b(?:insert|update|delete|upsert|remove|write)\\w*\\(\\s*[^,()]+,\\s*["'\`]${table}["'\`]`,
					"gi",
				),
				(m) => `helper call ${first(m, 0).replace(/\s+/g, " ")}…)`,
			],
		];
		for (const [pattern, how] of patterns) {
			for (const m of clean.matchAll(pattern)) hits.push({ table, index: m.index, how: how(m) });
		}
	}
	return hits;
}

/** An `audit_log` row written with an automatic actor, if the file has one: where the actor is set. */
function automaticAuditActor(clean: string): { index: number; actor: string } | undefined {
	if (!/\bauditLog\b|\baudit_log\b/.test(clean)) return undefined;
	for (const actor of AUTOMATIC_ACTORS) {
		const q = `["'\`]${actor}["'\`]`;
		// actorKind: "system" · actor_kind: 'system' · SELECT NULL, ${at}, 'system', NULL, …
		const m = rx(`\\bactor_?[kK]ind\\s*:\\s*${q}|,\\s*'${actor}'\\s*,`, "").exec(clean);
		if (m !== null) return { index: m.index, actor };
	}
	return undefined;
}

/** A file's mentions of a rule table as a name in code: `"aliases"`, `'recurring'`, `getTableName(t.cards)`. */
function tableMentions(clean: string): { table: RuleTable; index: number }[] {
	const out: { table: RuleTable; index: number }[] = [];
	for (const table of RULE_TABLES) {
		const named = rx(
			`["'\`]${table}["'\`]|getTableName\\(\\s*(?:[\\w$]+\\.)*${table}\\b|\\btable_name\\s*=\\s*'${table}'`,
			"g",
		);
		for (const m of clean.matchAll(named)) out.push({ table, index: m.index });
	}
	return out;
}

interface Import {
	readonly specifier: string;
	readonly index: number;
	readonly names: string;
}

/** The value imports of a file (`import type`, and names marked `type`, don't count: they load no code). */
function valueImports(clean: string): Import[] {
	const out: Import[] = [];
	// eslint-disable-next-line security/detect-unsafe-regex -- runs once per source file of this repo; no input from outside
	const fromRe = /\b(?:import|export)\s+(type\s+)?([^;'"]*?)\s*from\s*["']([^"']+)["']/g;
	for (const m of clean.matchAll(fromRe)) {
		if (first(m, 1) !== "") continue;
		const clause = first(m, 2);
		const braces = /\{([^}]*)\}/.exec(clause)?.at(1);
		const named = (braces ?? "")
			.split(",")
			.map((s) => s.trim())
			.filter((s) => s !== "" && !s.startsWith("type "));
		const hasOther =
			clause
				.replace(/\{[^}]*\}/, "")
				.replace(/,/g, "")
				.trim() !== "";
		if (braces !== undefined && named.length === 0 && !hasOther) continue;
		out.push({ specifier: first(m, 3), index: m.index, names: named.join(", ") || clause.trim() });
	}
	for (const m of clean.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) {
		out.push({ specifier: first(m, 1), index: m.index, names: "(dynamic import)" });
	}
	return out;
}

/** A relative specifier resolved against the importing file; `undefined` for a package. */
function resolveRelative(fromPath: string, specifier: string): string | undefined {
	if (!specifier.startsWith(".")) return undefined;
	const parts = fromPath.split("/").slice(0, -1);
	for (const part of specifier.split("/")) {
		if (part === "." || part === "") continue;
		if (part === "..") parts.pop();
		else parts.push(part);
	}
	return parts.join("/");
}

const isApi = (path: string): boolean => path.startsWith(API_DIR);

/**
 * Every place outside `apps/worker/src/api/` that writes a rule table, or writes an `audit_log` row for one with an
 * automatic actor, or imports (as code, not as a type) an API module that writes a rule table.
 * `sources` is everything to look at; the API's own files are only read to learn which modules write.
 */
export function findRuleTableWrites(sources: readonly Source[]): Finding[] {
	const cleaned = sources.map((s) => ({ path: s.path, clean: stripComments(s.text) }));

	// Which API modules write which tables (the helpers other code might reach for).
	const apiWriters = new Map<string, Set<RuleTable>>();
	for (const { path, clean } of cleaned) {
		if (!isApi(path)) continue;
		const tables = new Set(directWrites(clean).map((h) => h.table));
		if (tables.size > 0) apiWriters.set(path, tables);
	}

	const findings: Finding[] = [];
	for (const { path, clean } of cleaned) {
		if (isApi(path)) continue;

		for (const hit of directWrites(clean)) {
			findings.push({
				path,
				line: lineAt(clean, hit.index),
				table: hit.table,
				how: `writes the ${hit.table} table (${hit.how})`,
			});
		}

		const actor = automaticAuditActor(clean);
		if (actor !== undefined) {
			for (const mention of tableMentions(clean)) {
				findings.push({
					path,
					line: lineAt(clean, mention.index),
					table: mention.table,
					how: `names the ${mention.table} table in a file that writes audit_log rows with actor_kind "${actor.actor}" (set at line ${String(lineAt(clean, actor.index))})`,
				});
			}
		}

		for (const imp of valueImports(clean)) {
			const target = resolveRelative(path, imp.specifier);
			if (target === undefined) continue;
			const tables = apiWriters.get(target) ?? apiWriters.get(`${target}.ts`);
			if (tables === undefined) continue;
			for (const table of tables) {
				findings.push({
					path,
					line: lineAt(clean, imp.index),
					table,
					how: `imports ${imp.names} from ${target.replace(API_DIR, "api/")}, which writes the ${table} table`,
				});
			}
		}
	}
	return findings.sort(
		(a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.table.localeCompare(b.table),
	);
}

export interface Verdict {
	/** Findings no allowlist entry covers. */
	readonly violations: Finding[];
	/** Allowlist entries that cover nothing now (the writer was removed: delete the entry). */
	readonly stale: Allowed[];
}

/** Sets the findings against the allowlist: an entry covers one exact file and one table. */
export function judge(findings: readonly Finding[], allowed: readonly Allowed[]): Verdict {
	const covers = (a: Allowed, f: Finding): boolean => a.path === f.path && a.table === f.table;
	return {
		violations: findings.filter((f) => !allowed.some((a) => covers(a, f))),
		stale: allowed.filter((a) => !findings.some((f) => covers(a, f))),
	};
}

/** One line per finding: where, which table, what. */
export const describe = (f: Finding): string => `${f.path}:${String(f.line)} ${f.how} [table: ${f.table}]`;

// Blind spots (a person reading the diff still has to catch these):
// - A table reached through a variable (`db.insert(table)`, as `db/seed.ts` does for every table) isn't seen; the test
//   has a separate check that nothing but the seed files calls the seed writers.
// - A write built from pieces (`"INSERT INTO " + name`) or through an alias of the table (`const x = t.aliases`).
// - A job that calls a function which calls a function that writes: only a direct import of a writing API module counts.
