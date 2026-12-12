/* eslint-disable security/detect-unsafe-regex -- these patterns run once per source file of this repo; no input from outside */
// The scanner behind test/db/rule-table-writes.test.ts: finds code that writes a rule table when it should only propose.
//
// The rule: the rule tables (aliases, recurring, cards, tags) are written by people only, through the API
// (`src/api/`). Anything automatic (a job, the reconcile pull, Bob, the Discord bot, a cron tick) only proposes.
// The scanner reads source text, so it is a guard rail and not a proof; its blind spots are listed at the bottom.
//
// What it scans (the test's `realSources`): the Worker's source (`apps/worker/src`), the Worker's own scripts and the repo's
// `scripts/` (the history import). Not scanned, on purpose:
// - `packages/core`: pure money rules; it takes plain values and has no database access to write with.
// - `apps/web`: the browser front end; it reaches the data only through the API.
// - `apps/worker/migrations`: the schema history, applied by a person with wrangler; a migration is the one place a table
//   is created or backfilled, and it is reviewed as a diff of its own.
// - test files: they write rule tables as fixtures.
// A new place that holds Worker code (a new package, a new scripts folder) has to be added to the test's source globs.

/** The real SQL names of the rule tables: `aliases`, `recurring`, `cards`, `tags` in `src/db/schema.ts`. */
export const RULE_TABLES = ["aliases", "recurring", "cards", "tags"] as const;
export type RuleTable = (typeof RULE_TABLES)[number];

/** The `audit_log.actor_kind` values that mean "no person did this on purpose": the schema's other value is `person`. */
export const AUTOMATIC_ACTORS = ["system", "reconcile"] as const;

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
	/** For a finding about an import: what is imported and from where (`api from api/app.ts`). */
	readonly via?: string;
}

/** A writer that is known and allowed: one exact file, one table (and for an import, what it imports), and why. */
export interface Allowed {
	readonly path: string;
	readonly table: RuleTable;
	readonly reason: string;
	/** Covers only the import with this `via` (a finding's `via`); without it, every finding of the file and table. */
	readonly via?: string;
}

// ---- Comments -------------------------------------------------------------------------------------------------------

interface Lexed {
	/** The text with every comment blanked (newlines kept, so line numbers stay true). */
	readonly text: string;
	/** False when the lexer reached the end inside a comment, string or template: it lost its place. */
	readonly clean: boolean;
}

/** After one of these words a `/` starts a regular expression; after any other word it divides. */
const REGEX_AFTER_WORD = new Set([
	"return",
	"typeof",
	"instanceof",
	"in",
	"of",
	"new",
	"delete",
	"void",
	"throw",
	"case",
	"do",
	"else",
	"yield",
	"await",
]);

const isWordChar = (c: string): boolean => /[\w$]/.test(c);

/** The end (exclusive) of the string that opens at `from`, and whether its closing quote was found on the line. */
function stringEnd(text: string, from: number): { end: number; closed: boolean } {
	const quote = text.charAt(from);
	let i = from + 1;
	while (i < text.length) {
		const c = text.charAt(i);
		if (c === "\\") i += 2;
		else if (c === quote) return { end: i + 1, closed: true };
		else if (c === "\n") return { end: i, closed: false };
		else i++;
	}
	return { end: text.length, closed: false };
}

/** The end (exclusive, flags included) of the regular expression that opens at `from`, or -1 when the line has none. */
function regexEnd(text: string, from: number): number {
	let inClass = false;
	let i = from + 1;
	while (i < text.length) {
		const c = text.charAt(i);
		if (c === "\n") return -1;
		if (c === "\\") i += 2;
		else if (c === "[") {
			inClass = true;
			i++;
		} else if (c === "]") {
			inClass = false;
			i++;
		} else if (c === "/" && !inClass) {
			i++;
			while (/[a-z]/i.test(text.charAt(i))) i++;
			return i;
		} else i++;
	}
	return -1;
}

/**
 * A small TypeScript lexer that blanks comments and nothing else. It knows strings, template literals (with their `${…}`
 * code, nested) and regular expression literals, so `'a // b'`, `"**\/*.ts"` and `/[/*]/` are not comments. A `/` is a
 * regular expression when the token before it cannot end an expression.
 */
function lex(source: string): Lexed {
	const out = source.split("");
	const blank = (from: number, to: number): void => {
		for (let k = from; k < to; k++) if (out[k] !== "\n" && out[k] !== "\r") out[k] = " ";
	};
	const openTemplates: number[] = [];
	let depth = 0;
	let inTemplate = false;
	let regexOk = true;
	let clean = true;
	let i = 0;
	while (i < source.length) {
		const c = source.charAt(i);
		if (inTemplate) {
			if (c === "\\") i += 2;
			else if (c === "`") {
				inTemplate = false;
				regexOk = false;
				i++;
			} else if (c === "$" && source.charAt(i + 1) === "{") {
				openTemplates.push(depth);
				depth++;
				inTemplate = false;
				regexOk = true;
				i += 2;
			} else i++;
			continue;
		}
		const two = source.slice(i, i + 2);
		if (two === "//") {
			const eol = source.indexOf("\n", i);
			const end = eol < 0 ? source.length : eol;
			blank(i, end);
			i = end;
		} else if (two === "/*") {
			const close = source.indexOf("*/", i + 2);
			const end = close < 0 ? source.length : close + 2;
			if (close < 0) clean = false;
			blank(i, end);
			i = end;
		} else if (c === '"' || c === "'") {
			const s = stringEnd(source, i);
			if (!s.closed) clean = false;
			i = s.end;
			regexOk = false;
		} else if (c === "`") {
			inTemplate = true;
			i++;
		} else if (c === "/") {
			const end: number = regexOk ? regexEnd(source, i) : -1;
			regexOk = end < 0;
			i = end < 0 ? i + 1 : end;
		} else if (c === "{") {
			depth++;
			regexOk = true;
			i++;
		} else if (c === "}") {
			depth--;
			if (openTemplates.at(-1) === depth) {
				openTemplates.pop();
				inTemplate = true;
			} else regexOk = true;
			i++;
		} else if (isWordChar(c)) {
			let j = i + 1;
			while (isWordChar(source.charAt(j))) j++;
			regexOk = REGEX_AFTER_WORD.has(source.slice(i, j));
			i = j;
		} else {
			if (c === ")" || c === "]") regexOk = false;
			else if (!/\s/.test(c)) regexOk = true;
			i++;
		}
	}
	if (inTemplate || openTemplates.length > 0) clean = false;
	return { text: out.join(""), clean };
}

/** Blanks `/* … *\/` and `// …` comments, keeping every newline so line numbers stay true. Strings and regexes are code. */
export const stripComments = (text: string): string => lex(text).text;

/** True when the lexer read the whole text without losing its place (an unclosed comment, string or template). */
export const isLexClean = (text: string): boolean => lex(text).clean;

// ---- Patterns -------------------------------------------------------------------------------------------------------

/** The one place a pattern is built from a table name; the names come from `RULE_TABLES`, never from input. */
// eslint-disable-next-line security/detect-non-literal-regexp -- built from the fixed RULE_TABLES list
const rx = (source: string, flags: string): RegExp => new RegExp(source, flags);

const lineAt = (text: string, index: number): number => text.slice(0, index).split("\n").length;

const first = (m: RegExpMatchArray | RegExpExecArray, i: number): string => m.at(i) ?? "";

const isRuleTable = (name: string): name is RuleTable => (RULE_TABLES as readonly string[]).includes(name);

const escapeName = (name: string): string => name.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/** `import { aliases as a } from "…/schema.ts"` is a rename of a table; so is a name imported from any other module not. */
const SCHEMA_SPECIFIER = /(?:^|\/)schema(?:\.[cm]?[jt]s)?$/;

/** The other names a file gives each rule table: a renamed schema import, `const x = t.cards`, `const { tags: tg } = t`. */
function aliasesOf(clean: string): Map<RuleTable, string[]> {
	const found = new Map<RuleTable, Set<string>>();
	const add = (table: string, local: string): void => {
		if (!isRuleTable(table) || local === table) return;
		const set = found.get(table) ?? new Set<string>();
		set.add(local);
		found.set(table, set);
	};
	for (const m of clean.matchAll(/\bimport\s+(?!type\b)\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
		if (!SCHEMA_SPECIFIER.test(first(m, 2))) continue;
		for (const part of first(m, 1).split(",")) {
			const renamed = /^\s*([\w$]+)\s+as\s+([\w$]+)\s*$/.exec(part);
			if (renamed !== null) add(first(renamed, 1), first(renamed, 2));
		}
	}
	for (const m of clean.matchAll(
		/\b(?:const|let|var)\s+([\w$]+)\s*(?::[^=;]+)?=\s*(?:[\w$]+\s*\.\s*)*([\w$]+)[ \t]*(?:;|\r?\n|$)/g,
	)) {
		add(first(m, 2), first(m, 1));
	}
	for (const m of clean.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) {
		for (const part of first(m, 1).split(",")) {
			const renamed = /^\s*([\w$]+)\s*:\s*([\w$]+)/.exec(part);
			if (renamed !== null) add(first(renamed, 1), first(renamed, 2));
		}
	}
	return new Map([...found].map(([table, names]) => [table, [...names]]));
}

/** How code names a table: `cards`, `t.cards`, `schema . t . cards`, or a local name it was given. */
const tableRef = (table: RuleTable, aliases: readonly string[]): string =>
	`(?:(?:[\\w$]+\\s*\\.\\s*)*${table}${aliases.map((a) => `|${escapeName(a)}`).join("")})(?![\\w$])`;

/** How SQL text names a table: `cards`, `"cards"`, `main.cards`, or `${t.cards}` (a Drizzle table put into the text). */
const sqlName = (table: RuleTable, aliases: readonly string[]): string =>
	`(?:(?:["'\`\\[]?\\w+["'\`\\]]?\\.)?["'\`\\[]?${table}(?![\\w$])["'\`\\]]?|\\$\\{\\s*${tableRef(table, aliases)}\\s*\\})`;

interface Hit {
	readonly table: RuleTable;
	readonly index: number;
	readonly how: string;
}

/** Code that itself writes a rule table: a Drizzle write, SQL text, or a helper called with the table's name. */
function directWrites(clean: string): Hit[] {
	const hits: Hit[] = [];
	const aliases = aliasesOf(clean);
	for (const table of RULE_TABLES) {
		const names = aliases.get(table) ?? [];
		const ref = tableRef(table, names);
		const sqlTable = sqlName(table, names);
		const patterns: readonly [RegExp, (m: RegExpExecArray) => string][] = [
			// db.insert(t.aliases) · db.update(aliases) · db.delete(schema.cards) · .insert(\n t\n .cards) · db.insert(a) for a renamed import
			[rx(`\\.\\s*(insert|update|delete)\\s*\\(\\s*${ref}`, "g"), (m) => `Drizzle .${first(m, 1)}(${table})`],
			// INSERT INTO aliases (…) · INSERT OR IGNORE INTO "cards" VALUES · REPLACE INTO tags · INSERT INTO ${t.cards} · main.cards
			[
				rx(`\\b(?:INSERT(?:\\s+OR\\s+\\w+)?\\s+INTO|REPLACE\\s+INTO)\\s+${sqlTable}`, "gi"),
				(m) => `SQL ${first(m, 0).replace(/\s+/g, " ")}`,
			],
			// UPDATE recurring SET … · UPDATE ${t.recurring} SET … · DELETE FROM tags · DELETE FROM ${t.tags}
			[rx(`\\bUPDATE(?:\\s+OR\\s+\\w+)?\\s+${sqlTable}\\s+SET\\b`, "gi"), () => `SQL UPDATE ${table} SET`],
			[rx(`\\bDELETE\\s+FROM\\s+${sqlTable}`, "gi"), () => `SQL DELETE FROM ${table}`],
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
		// A constant that holds the actor: const who = "system" or "reconcile"; … actorKind: who
		const holders = [
			...clean.matchAll(rx(`\\b(?:const|let|var)\\s+([\\w$]+)\\s*(?::[^=;]+)?=\\s*${q}`, "g")),
		].map((m) => escapeName(first(m, 1)));
		const viaVariable =
			holders.length === 0 ? "" : `|\\bactor_?[kK]ind\\s*:\\s*(?:${holders.join("|")})(?![\\w$])`;
		// actorKind: "system" · actor_kind: 'system' · SELECT NULL, ${at}, 'system', NULL, … · VALUES ('system', …) (and the same with reconcile)
		const m = rx(`\\bactor_?[kK]ind\\s*:\\s*${q}|[,(]\\s*'${actor}'\\s*[,)]${viaVariable}`, "").exec(clean);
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

// ---- Imports ----------------------------------------------------------------------------------------------------------

interface Binding {
	/** The name the other module exports: `*` for a namespace import, `default` for a default import. */
	readonly imported: string;
	readonly local: string;
}

interface Import {
	readonly specifier: string;
	readonly index: number;
	readonly bindings: readonly Binding[];
	/** The whole module is meant (`import "x"`, `import("x")`, `export * from "x"`): every export counts. */
	readonly whole: boolean;
}

/** `{ a, b as c, type D }` as bindings; names marked `type` load no code and are left out. */
function namedBindings(braces: string): Binding[] {
	const out: Binding[] = [];
	for (const part of braces.split(",")) {
		const item = part.trim();
		if (item === "" || item.startsWith("type ")) continue;
		const renamed = /^([\w$]+)\s+as\s+([\w$]+)$/.exec(item);
		out.push(
			renamed === null
				? { imported: item, local: item }
				: { imported: first(renamed, 1), local: first(renamed, 2) },
		);
	}
	return out;
}

/** The value imports and re-exports of a file (`import type`, and names marked `type`, don't count: they load no code). */
function valueImports(clean: string): Import[] {
	const out: Import[] = [];
	const fromRe = /\b(import|export)\s+(type\s+)?([^;'"]*?)\s*from\s*["']([^"']+)["']/g;
	for (const m of clean.matchAll(fromRe)) {
		if (first(m, 2) !== "") continue;
		const clause = first(m, 3);
		const specifier = first(m, 4);
		const braces = /\{([^}]*)\}/.exec(clause)?.at(1);
		const rest = clause
			.replace(/\{[^}]*\}/, "")
			.replace(/,/g, " ")
			.trim();
		const bindings = braces === undefined ? [] : namedBindings(braces);
		const namespace = /^\*\s*(?:as\s+([\w$]+))?$/.exec(rest);
		const whole = namespace !== null && first(m, 1) === "export";
		if (namespace !== null && first(m, 1) === "import" && namespace.at(1) !== undefined) {
			bindings.push({ imported: "*", local: first(namespace, 1) });
		} else if (rest !== "" && namespace === null) {
			bindings.push({ imported: "default", local: rest });
		}
		if (bindings.length === 0 && !whole) continue;
		out.push({ specifier, index: m.index, bindings, whole });
	}
	for (const m of clean.matchAll(/\bimport\s*["']([^"']+)["']/g)) {
		out.push({ specifier: first(m, 1), index: m.index, bindings: [], whole: true });
	}
	for (const m of clean.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) {
		out.push({ specifier: first(m, 1), index: m.index, bindings: [], whole: true });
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

// ---- The API's own modules: which function reaches which write -------------------------------------------------------

/** One top-level declaration of an API module, with the tables it writes itself and the names it refers to. */
interface Node {
	readonly id: string;
	readonly module: string;
	readonly name: string;
	readonly text: string;
	readonly writes: ReadonlySet<RuleTable>;
}

interface ApiModule {
	readonly path: string;
	readonly nodes: Map<string, Node>;
	/** What this module imports as code: local name → where it comes from. */
	readonly imports: Map<string, { readonly module: string; readonly imported: string }>;
	/** `export { a as b } from "./x"`: b → (x, a). */
	readonly reexports: Map<string, { readonly module: string; readonly imported: string }>;
	/** `export * from "./x"`. */
	readonly stars: string[];
	/** `export { local as pub }`: pub → local. */
	readonly renamed: Map<string, string>;
}

/** The name at the start of the top-level declaration that begins `segment`, or `type` for a type that has no code. */
function declarationOf(segment: string): { name: string; kind: "code" | "type" } | undefined {
	const m =
		/^(?:export\s+)?(default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function\s*\*?|const|let|var|class|enum|type|interface)\s*([\w$]*)/.exec(
			segment,
		);
	if (m === null) return undefined;
	const word = first(m, 2);
	const name = first(m, 3);
	if (word === "type" || word === "interface") return name === "" ? undefined : { name, kind: "type" };
	if (name === "") return first(m, 1) === "" ? undefined : { name: "default", kind: "code" };
	return { name, kind: "code" };
}

/** Cuts a module into its top-level declarations (they start in column 0, as the formatter writes them). */
function declarations(path: string, clean: string): Map<string, Node> {
	const starts = [
		...clean.matchAll(
			/^(?:import|export|const|let|var|function|async|class|enum|type|interface|declare|abstract)\b/gm,
		),
	].map((m) => m.index);
	const parts: { name: string; kind: "code" | "type"; text: string }[] = [
		{ name: "#top", kind: "code", text: "" },
	];
	if (starts.length > 0) parts[0] = { name: "#top", kind: "code", text: clean.slice(0, starts[0]) };
	starts.forEach((start, k) => {
		const segment = clean.slice(start, starts[k + 1] ?? clean.length);
		// Imports and export lists hold names, not code.
		if (/^import\b/.test(segment) || /^export\s+(?:type\s+)?[{*]/.test(segment)) return;
		const decl = declarationOf(segment);
		const last = parts.at(-1);
		if (decl === undefined) {
			// A statement that is not a named declaration belongs with the declaration before it (or the top of the file).
			if (last !== undefined) last.text += `\n${segment}`;
			return;
		}
		parts.push({ name: decl.name, kind: decl.kind, text: decl.kind === "type" ? "" : segment });
	});
	const nodes = new Map<string, Node>();
	for (const part of parts) {
		const previous = nodes.get(part.name);
		const text = previous === undefined ? part.text : `${previous.text}\n${part.text}`;
		const writes = new Set(directWrites(text).map((h) => h.table));
		nodes.set(part.name, { id: `${path}#${part.name}`, module: path, name: part.name, text, writes });
	}
	return nodes;
}

/** Finds the module a specifier names among the known API modules (`./x`, `./x.ts`, `./x/index.ts`). */
function findModule(modules: ReadonlyMap<string, ApiModule>, target: string): ApiModule | undefined {
	const bare = target.replace(/\.[cm]?[jt]s$/, "");
	for (const candidate of [target, `${bare}.ts`, `${bare}/index.ts`]) {
		const found = modules.get(candidate);
		if (found !== undefined) return found;
	}
	return undefined;
}

function parseApiModule(path: string, clean: string): ApiModule {
	const mod: ApiModule = {
		path,
		nodes: declarations(path, clean),
		imports: new Map(),
		reexports: new Map(),
		stars: [],
		renamed: new Map(),
	};
	for (const imp of valueImports(clean)) {
		const target = resolveRelative(path, imp.specifier);
		if (target === undefined) continue;
		for (const b of imp.bindings) mod.imports.set(b.local, { module: target, imported: b.imported });
	}
	for (const m of clean.matchAll(/\bexport\s+(?!type\b)\{([^}]*)\}\s*(?:from\s*["']([^"']+)["'])?/g)) {
		const from = m.at(2) === undefined ? undefined : resolveRelative(path, first(m, 2));
		for (const b of namedBindings(first(m, 1))) {
			if (from === undefined) mod.renamed.set(b.local, b.imported);
			else mod.reexports.set(b.local, { module: from, imported: b.imported });
		}
	}
	for (const m of clean.matchAll(/\bexport\s+\*\s*(?:as\s+[\w$]+\s+)?from\s*["']([^"']+)["']/g)) {
		const from = resolveRelative(path, first(m, 1));
		if (from !== undefined) mod.stars.push(from);
	}
	return mod;
}

/**
 * The declarations a name exported by `mod` stands for, following re-exports. `undefined` when the name isn't found (a
 * default export, a namespace, anything this reading can't place); the caller then takes every declaration, to be safe.
 */
function resolveExport(
	modules: ReadonlyMap<string, ApiModule>,
	mod: ApiModule,
	name: string,
	seen: Set<string> = new Set(),
): Node[] | undefined {
	const key = `${mod.path}#${name}`;
	if (seen.has(key)) return [];
	seen.add(key);
	const own = mod.nodes.get(mod.renamed.get(name) ?? name);
	if (own !== undefined && name !== "#top") return [own];
	const re = mod.reexports.get(name);
	if (re !== undefined) {
		const target = findModule(modules, re.module);
		return target === undefined ? [] : resolveExport(modules, target, re.imported, seen);
	}
	const viaStars: Node[] = [];
	let any = false;
	for (const star of mod.stars) {
		const target = findModule(modules, star);
		const got = target === undefined ? undefined : resolveExport(modules, target, name, seen);
		if (got !== undefined) {
			any = true;
			viaStars.push(...got);
		}
	}
	return any ? viaStars : undefined;
}

/** Every declaration a module has or re-exports: what an import the scan can't place may mean. */
function everythingIn(
	modules: ReadonlyMap<string, ApiModule>,
	mod: ApiModule,
	seen: Set<string> = new Set(),
): Node[] {
	if (seen.has(mod.path)) return [];
	seen.add(mod.path);
	const further = [...mod.stars, ...[...mod.reexports.values()].map((r) => r.module)]
		.map((path) => findModule(modules, path))
		.flatMap((m) => (m === undefined ? [] : everythingIn(modules, m, seen)));
	return [...mod.nodes.values(), ...further];
}

/** An identifier in a declaration's text that is not a property access (`x.insert` is not a call to `insert`). */
function names(text: string): Set<string> {
	const out = new Set<string>();
	for (const m of text.matchAll(/[\w$]+/g)) {
		let before = m.index - 1;
		while (before >= 0 && /\s/.test(text.charAt(before))) before--;
		const dotted = text.charAt(before) === "." && text.charAt(before - 1) !== ".";
		if (!dotted) out.add(m[0]);
	}
	return out;
}

/** The declarations an import binding stands for in the text that uses it (a namespace import: the members it uses). */
function bindingNodes(
	modules: ReadonlyMap<string, ApiModule>,
	target: ApiModule,
	b: Binding,
	text: string,
): Node[] {
	if (b.imported === "default") return everythingIn(modules, target);
	if (b.imported !== "*") return resolveExport(modules, target, b.imported) ?? everythingIn(modules, target);
	const local = escapeName(b.local);
	const bare = rx(`(?<![\\w$.])${local}(?![\\w$])(?!\\s*\\.)(?!\\s+from\\b)`, "").test(text);
	const used = [...text.matchAll(rx(`(?<![\\w$.])${local}\\s*\\.\\s*([\\w$]+)`, "g"))].map((m) =>
		first(m, 1),
	);
	if (bare || used.length === 0) return everythingIn(modules, target);
	return used.flatMap((u) => resolveExport(modules, target, u) ?? everythingIn(modules, target));
}

/** The declarations a declaration refers to: its own module's, and what it imports from other API modules. */
function referencedBy(modules: ReadonlyMap<string, ApiModule>, node: Node): Node[] {
	const mod = modules.get(node.module);
	if (mod === undefined) return [];
	const out: Node[] = [];
	for (const name of names(node.text)) {
		const local = mod.nodes.get(name);
		if (local !== undefined && name !== "#top") {
			out.push(local);
			continue;
		}
		const imp = mod.imports.get(name);
		const target = imp === undefined ? undefined : findModule(modules, imp.module);
		if (imp !== undefined && target !== undefined) {
			out.push(...bindingNodes(modules, target, { imported: imp.imported, local: name }, node.text));
		}
	}
	return out;
}

/** For each rule table a start declaration can reach: the shortest chain of declarations ending at one that writes it. */
function reach(modules: ReadonlyMap<string, ApiModule>, starts: readonly Node[]): Map<RuleTable, Node[]> {
	const found = new Map<RuleTable, Node[]>();
	const parent = new Map<string, Node | undefined>();
	const queue: Node[] = [];
	for (const s of starts) {
		if (parent.has(s.id)) continue;
		parent.set(s.id, undefined);
		queue.push(s);
	}
	for (let k = 0; k < queue.length; k++) {
		const node = queue[k];
		if (node === undefined) continue;
		for (const table of node.writes) {
			if (found.has(table)) continue;
			const chain: Node[] = [];
			for (let at: Node | undefined = node; at !== undefined; at = parent.get(at.id)) chain.unshift(at);
			found.set(table, chain);
		}
		for (const next of referencedBy(modules, node)) {
			if (parent.has(next.id)) continue;
			parent.set(next.id, node);
			queue.push(next);
		}
	}
	return found;
}

const short = (path: string): string => path.replace(API_DIR, "api/");

/** `persistCard (api/card-writes.ts)`, or `#top` (code outside any function) as `the top of api/x.ts`. */
const nodeLabel = (n: Node): string =>
	n.name === "#top" ? `the top of ${short(n.module)}` : `${n.name} (${short(n.module)})`;

/**
 * Every place outside `apps/worker/src/api/` that writes a rule table, or writes an `audit_log` row for one with an
 * automatic actor, or imports (as code, not as a type) something from the API that can reach a write of a rule table.
 * `sources` is everything to look at; the API's own files are only read to learn which functions write.
 */
export function findRuleTableWrites(sources: readonly Source[]): Finding[] {
	const cleaned = sources.map((s) => ({ path: s.path, clean: stripComments(s.text) }));

	const modules = new Map<string, ApiModule>();
	for (const { path, clean } of cleaned) if (isApi(path)) modules.set(path, parseApiModule(path, clean));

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
			const mod = target === undefined ? undefined : findModule(modules, target);
			if (mod === undefined) continue;
			const starts: Node[] = [];
			const top = mod.nodes.get("#top");
			if (top !== undefined) starts.push(top);
			if (imp.whole) starts.push(...everythingIn(modules, mod));
			for (const b of imp.bindings) starts.push(...bindingNodes(modules, mod, b, clean));
			const said =
				imp.bindings.length > 0 ? imp.bindings.map((b) => b.imported).join(", ") : "(the whole module)";
			for (const [table, chain] of reach(modules, starts)) {
				const head = chain.at(0);
				const direct = chain.length === 1 && head !== undefined && head.name !== "#top";
				findings.push({
					path,
					line: lineAt(clean, imp.index),
					table,
					via: `${said} from ${short(mod.path)}`,
					how: direct
						? `imports ${said} from ${short(mod.path)}, which writes the ${table} table`
						: `imports ${said} from ${short(mod.path)}, which reaches a write of the ${table} table: ${chain.map(nodeLabel).join(" -> ")}`,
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
	const covers = (a: Allowed, f: Finding): boolean =>
		a.path === f.path && a.table === f.table && (a.via === undefined || a.via === f.via);
	return {
		violations: findings.filter((f) => !allowed.some((a) => covers(a, f))),
		stale: allowed.filter((a) => !findings.some((f) => covers(a, f))),
	};
}

/** One line per finding: where, which table, what. */
export const describe = (f: Finding): string => `${f.path}:${String(f.line)} ${f.how} [table: ${f.table}]`;

// Blind spots (a person reading the diff still has to catch these):
// - A table reached through a variable the scan can't follow (`db.insert(table)`, as `db/seed.ts` does for every table):
//   only a rename in an import from the schema, `const x = t.cards` and `const { cards: x } = t` are followed. The test has
//   a separate check that nothing but the seed files calls the seed writers.
// - A helper under another name than insert/update/delete/upsert/remove/write…, or one given the table in an object.
// - A write built from pieces (`"INSERT INTO " + name`, `INSERT INTO ${name}` for a name that isn't the schema's table).
// - Names that are only names: a Set, Map or variable called `tags` or `cards` and written with `.delete(tags)` reads like
//   a table write (a false positive: rename the variable, don't allowlist the file).
// - The actor of an audit row from anything but a literal or a `const` in the same file (a parameter, an import).
// - Reach through the API is followed by function name: a declaration is whatever starts in column 0, and a name that
//   appears anywhere in a function counts as a call (so a parameter named like a function can add a false path). A
//   function passed around by value (`handlers[name]`) or called through an object is followed only by the names written
//   in the text. A default import or an import the scan can't place counts as everything the module exports.
