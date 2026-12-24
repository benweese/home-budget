/**
 * The pure half of the export-for-upload step (docs/import.md, "Loading it into the real app"): which tables go,
 * how a row is written as SQL, the file of questions to ask the real database before and after the load, and the
 * comparison of its answers with what the local copy said. No files, no database, no clock: everything comes in as an
 * argument, so every refusal is tested without a disk.
 *
 * The dump is DATA ONLY: one `INSERT` per row, parents before children, no schema, no migrations ledger. The real
 * database is migrated first (`wrangler d1 migrations apply`), so the dump only ever fills tables that exist.
 */

import { createHash } from "node:crypto";
import { z } from "zod";

/** The first line of every dump this tool writes. */
export const FORMAT_LINE = "-- home-budget upload v1";
export const MANIFEST_FORMAT = "home-budget-upload-manifest v1";

export interface UploadTable {
	readonly name: string;
	/** Only rows that are not archived (an earlier import's rows are archived by a re-run; they are history, not data). */
	readonly activeOnly?: boolean;
	/** A condition that picks the rows (for a table whose rows belong to another table's). */
	readonly where?: string;
	/** A column that is written as NULL whatever it holds (a local login, a secret sealed with the local key). */
	readonly blank?: string;
	/** Written as INSERT OR REPLACE: a migration seeds one row of it, so the real database already has that key. */
	readonly replace?: boolean;
}

/** Every table that goes up, parents before children (the order the load needs with foreign keys on). */
export const UPLOAD_TABLES: readonly UploadTable[] = [
	{ name: "people", blank: "access_subject" },
	{ name: "settings", blank: "sealed_value", replace: true },
	{ name: "recurring", activeOnly: true },
	{ name: "envelopes" },
	{ name: "envelope_weekly_amounts" },
	{ name: "envelope_moves", activeOnly: true },
	{ name: "entries", activeOnly: true },
	{ name: "entry_parts", where: "entry_id IN (SELECT id FROM entries WHERE archived_at IS NULL)" },
	{ name: "aliases", activeOnly: true },
	{ name: "money_movements", activeOnly: true },
	{ name: "cards", activeOnly: true },
	// The defined tag list (MR-190): every row goes up, an archived one too (old notes still read it as defined).
	{ name: "tags" },
	{ name: "accounts", activeOnly: true },
];

/**
 * Tables that never go up, each for a reason: the logs and the job state are this computer's own history (the real app
 * writes its own), and the roll state, Bob's daily question counts, the Ledger's undo and retry notes, the weeks an envelope was closed
 * for, Bob's held proposals (`bob_proposals`), a fund's corrections, the warning flags a person dismissed or asked the admin about, the "look at this later" marks, the planned dates a person changed or skipped (`occurrence_changes`) a savings plan's set-asides (`plan_deposits`), the debts the household lists and its debt management plan (`debts`, `debt_plans`), the tax years and forms (`tax_years`, `tax_items`), the planned costs (`planned_costs`) the sale events (`sale_events`), the reminders (`reminders`), the receipts (`receipts`) and the Christmas lists, budgets and closed years (`christmas_gifts`, `christmas_budgets`, `christmas_buyers`, `christmas_seasons`, `christmas_people`, `christmas_cards`, `christmas_plans`), the retirement accounts, balances, birth months, Social Security estimates and assumptions (`retirement_profiles`, `retirement_accounts`, `retirement_balances`, `retirement_estimates`, `retirement_assumptions`), the College page's kids and assumptions (`college_kids`, `college_assumptions`) (choices made in the app,
 * never in the Sheet: the spreadsheet history has no plans) and what a reconcile run wrote and an undo of it (`reconcile_changes`, `reconcile_undos`) are working data the app makes. A test fails when a migration adds a table that is
 * in neither list, so a new table is always decided on purpose.
 */
export const NOT_UPLOADED: readonly string[] = [
	"audit_log",
	"bank_links",
	"bob_asks",
	"bob_proposals",
	"christmas_budgets",
	"christmas_buyers",
	"christmas_cards",
	"christmas_gifts",
	"christmas_people",
	"christmas_plans",
	"christmas_seasons",
	"college_assumptions",
	"college_kids",
	"debts",
	"debt_plans",
	"entry_flag_marks",
	"envelope_closures",
	"flag_asks",
	"flag_dismissals",
	"fund_corrections",
	"job_health",
	"ledger_work",
	"occurrence_changes",
	"plan_deposits",
	"planned_costs",
	"pull_log",
	"receipts",
	"reconcile_changes",
	"reconcile_runs",
	"reconcile_undos",
	"reminders",
	"retirement_accounts",
	"retirement_assumptions",
	"retirement_balances",
	"retirement_estimates",
	"retirement_profiles",
	"roll_state",
	"sale_events",
	"tax_items",
	"tax_years",
];

/** What a database keeps for itself (SQLite's own, and the migrations ledger, which the migrations command makes). */
export const SYSTEM_TABLES: readonly string[] = ["sqlite_sequence", "d1_migrations"];

/** The tables whose ids an import writes as `imp-<run>-…`: any other active row in them is not the import's. */
export const IMPORT_ID_TABLES: readonly string[] = [
	"entries",
	"recurring",
	"aliases",
	"cards",
	"accounts",
	"envelope_moves",
	"money_movements",
];

/** The money totals the real database is asked for besides row counts (a count alone can't tell a changed amount). */
export const SUMS: readonly { readonly label: string; readonly table: string; readonly column: string }[] = [
	{ label: "sum entries.amount_cents", table: "entries", column: "amount_cents" },
	{ label: "sum entry_parts.cents", table: "entry_parts", column: "cents" },
];

// ---------------------------------------------------------------------------------------------------------------- SQL

// Text that stays as plain quoted SQL is printable and holds nothing a file reader could split a statement on.
// eslint-disable-next-line no-control-regex -- the control characters are the point
const NEEDS_HEX = /[\u0000-\u001f\u007f;]|--|\/\*/;
const hex = (bytes: Uint8Array): string =>
	Array.from(bytes, (b) => b.toString(16).padStart(2, "0").toUpperCase()).join("");

/**
 * A value as one SQL literal. Text with a line break, any control character, a semicolon, `--` or `/*` is written as
 * hex (`CAST(X'..' AS TEXT)`): a file reader that splits on `;` or strips comments can't misread it, and one statement
 * is always one line. Anything but null, text, a finite number, a bigint or bytes throws.
 */
export function sqlLiteral(value: unknown): string {
	if (value === null) return "NULL";
	if (typeof value === "number") {
		if (!Number.isFinite(value)) throw new TypeError("A row holds a number that isn't finite.");
		return String(value);
	}
	if (typeof value === "bigint") return value.toString();
	if (typeof value === "string") {
		if (NEEDS_HEX.test(value)) return `CAST(X'${hex(new TextEncoder().encode(value))}' AS TEXT)`;
		return `'${value.replaceAll("'", "''")}'`;
	}
	if (value instanceof Uint8Array) return `X'${hex(value)}'`;
	throw new TypeError(`A row holds a ${typeof value}, which can't be written as SQL.`);
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
function identifier(name: string): string {
	if (!IDENTIFIER.test(name))
		throw new TypeError("A table or column has a name that isn't a plain identifier.");
	return `"${name}"`;
}

export interface TableRows {
	readonly name: string;
	readonly columns: readonly string[];
	readonly rows: readonly (readonly unknown[])[];
}

export interface DumpMeta {
	/** ISO moment the dump was made. */
	readonly createdAt: string;
	/** The import run it comes from. */
	readonly run: number;
	/** The migrations the local database has applied (the real one must have exactly these). */
	readonly migrations: readonly string[];
}

/** The whole dump: a header of `--` lines, then every table's rows in the order given. */
export function renderUpload(meta: DumpMeta, tables: readonly TableRows[]): string {
	const replace = new Set(UPLOAD_TABLES.filter((t) => t.replace === true).map((t) => t.name));
	const lines = [
		FORMAT_LINE,
		`-- created: ${meta.createdAt}`,
		`-- import run: ${String(meta.run)}`,
		`-- migrations: ${meta.migrations.join(",")}`,
		...tables.map((t) => `-- table ${t.name} ${String(t.rows.length)}`),
	];
	for (const table of tables) {
		const verb = replace.has(table.name) ? "INSERT OR REPLACE INTO" : "INSERT INTO";
		const head = `${verb} ${identifier(table.name)} (${table.columns.map(identifier).join(", ")}) VALUES (`;
		for (const row of table.rows) {
			if (row.length !== table.columns.length)
				throw new TypeError(`A row of ${table.name} has the wrong width.`);
			lines.push(`${head}${row.map(sqlLiteral).join(", ")});`);
		}
	}
	return `${lines.join("\n")}\n`;
}

export const sha256 = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

// ------------------------------------------------------------------------------------------------ the counts file

/** The questions for the real database, one statement each (D1 limits a compound SELECT to a few terms). */
export const COUNT_STATEMENTS: readonly string[] = [
	...UPLOAD_TABLES.map((t) => `SELECT '${t.name}' AS label, count(*) AS value FROM ${t.name};`),
	...SUMS.map((s) => `SELECT '${s.label}' AS label, ifnull(sum(${s.column}), 0) AS value FROM ${s.table};`),
	"SELECT name FROM d1_migrations ORDER BY id;",
];

/**
 * The counts file a person runs against the real database, before the load (nothing there yet) and after it. It is
 * handed to wrangler as `--command "$(cat counts.sql)"` (a remote `--file` run answers with an import summary, not the
 * rows), so it holds statements only: a leading `--` comment would be read as a wrangler option.
 */
export const countsSql = (): string => `${COUNT_STATEMENTS.join("\n")}\n`;

/** What the questions answer: a number per label, and the migrations in the order the database applied them. */
export interface Answers {
	readonly values: ReadonlyMap<string, number>;
	readonly migrations: readonly string[];
}

export const LABELS: readonly string[] = [...UPLOAD_TABLES.map((t) => t.name), ...SUMS.map((s) => s.label)];

/** What `wrangler d1 execute --json` printed, read by the shape of each row, not by its position. */
export function parseAnswers(text: string): { answers?: Answers; problem?: string } {
	// Wrangler may print lines before the JSON (some start with `[`): try each line that opens one, first to last.
	const lines = text.split("\n");
	const starts = lines.flatMap((l, i) => (l.startsWith("[") || l.startsWith("{") ? [i] : []));
	if (starts.length === 0) return { problem: "There is no JSON in that file." };
	let json: unknown;
	let parsed = false;
	for (const start of starts) {
		try {
			json = JSON.parse(lines.slice(start).join("\n"));
			parsed = true;
			break;
		} catch {
			// not the start of the JSON: try the next line that opens one
		}
	}
	if (!parsed) return { problem: "That file isn't valid JSON (wrangler's --json output was expected)." };
	const collected: Record<string, unknown>[] = [];
	const isList = (v: unknown): v is unknown[] => Array.isArray(v);
	const walk = (node: unknown): void => {
		if (isList(node)) for (const child of node) walk(child);
		else if (typeof node === "object" && node !== null) {
			const results: unknown = Object.entries(node).find(([k]) => k === "results")?.[1];
			if (isList(results))
				for (const row of results)
					if (typeof row === "object" && row !== null && !Array.isArray(row))
						collected.push(Object.fromEntries(Object.entries(row)));
		}
	};
	walk(json);
	const answers = answersFromRows(collected);
	if (answers.values.size === 0 && answers.migrations.length === 0)
		return {
			problem: text.includes("Total queries executed")
				? 'That file holds wrangler\'s summary of a file import, not the answers: ask with --command "$(cat counts.sql)" instead of --file.'
				: "That file holds no answers to the counts file's questions.",
		};
	return { answers };
}

/** Answers from rows of the counts file's questions: `{label, value}` rows, and `{name}` rows for the migrations. */
export function answersFromRows(rows: readonly Record<string, unknown>[]): Answers {
	const values = new Map<string, number>();
	const migrations: string[] = [];
	for (const row of rows) {
		const label = row["label"];
		const value = row["value"];
		const name = row["name"];
		if (typeof label === "string" && typeof value === "number") values.set(label, value);
		else if (typeof name === "string" && label === undefined) migrations.push(name);
	}
	return { values, migrations };
}

// ----------------------------------------------------------------------------------------------------- the manifest

const countMap = z.record(z.string(), z.number().int());

export const manifestSchema = z.object({
	format: z.literal(MANIFEST_FORMAT),
	createdAt: z.string(),
	importRun: z.number().int(),
	migrations: z.array(z.string()),
	dump: z.object({
		file: z.string().regex(/^[A-Za-z0-9._-]+$/),
		bytes: z.number().int().nonnegative(),
		sha256: z.string().regex(/^[0-9a-f]{64}$/),
	}),
	/** Rows (and money totals) in a freshly migrated database, before the load. */
	before: countMap,
	/** Rows (and money totals) the real database must hold after the load. */
	after: countMap,
	/** Things left out on purpose, as counts (never values). */
	left_out: z.object({ login_links: z.number().int(), sealed_values: z.number().int() }),
});

export type Manifest = z.infer<typeof manifestSchema>;

export const manifestText = (m: Manifest): string => `${JSON.stringify(m, null, 2)}\n`;

export function readManifest(text: string): { manifest?: Manifest; problem?: string } {
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		return { problem: "The manifest isn't valid JSON." };
	}
	const parsed = manifestSchema.safeParse(json);
	return parsed.success
		? { manifest: parsed.data }
		: { problem: "The manifest isn't one this tool wrote (wrong shape or version)." };
}

// ---------------------------------------------------------------------------------------------------- the comparison

export interface Comparison {
	readonly pass: boolean;
	readonly lines: readonly string[];
}

/**
 * The real database's answers against the manifest. `before`: a database that was just migrated and holds nothing yet
 * (the same counts a freshly migrated local one has). `after`: the counts the checked local copy loads to.
 */
export function compareAnswers(manifest: Manifest, answers: Answers, when: "before" | "after"): Comparison {
	const expected = when === "before" ? manifest.before : manifest.after;
	const lines: string[] = [];
	let pass = true;
	const width = Math.max(...LABELS.map((l) => l.length));
	for (const label of LABELS) {
		const want = Object.entries(expected).find(([k]) => k === label)?.[1];
		const got = answers.values.get(label);
		if (want === undefined) {
			pass = false;
			lines.push(`  ${label.padEnd(width)}  the manifest has no count for this: re-run the export`);
		} else if (got === undefined) {
			pass = false;
			lines.push(`  ${label.padEnd(width)}  no answer in that file (expected ${String(want)})`);
		} else if (got !== want) {
			pass = false;
			lines.push(
				`  ${label.padEnd(width)}  DIFFERENT: expected ${String(want)}, the real database has ${String(got)}`,
			);
		} else lines.push(`  ${label.padEnd(width)}  ${String(got)} ok`);
	}
	const missing = manifest.migrations.filter((m) => !answers.migrations.includes(m));
	const extra = answers.migrations.filter((m) => !manifest.migrations.includes(m));
	if (answers.migrations.length === 0) {
		pass = false;
		lines.push(
			"  migrations  no answer in that file (the real database has no migrations ledger, or it wasn't asked)",
		);
	} else if (missing.length > 0 || extra.length > 0) {
		pass = false;
		if (missing.length > 0)
			lines.push(
				`  migrations  the real database is missing ${missing.join(", ")}: apply the migrations first`,
			);
		if (extra.length > 0)
			lines.push(
				`  migrations  the real database has ${extra.join(", ")}, which the local copy doesn't: migrate the local one and export again`,
			);
	} else
		lines.push(`  migrations  ${String(answers.migrations.length)} applied, the same as the local copy ok`);
	return { pass, lines };
}
