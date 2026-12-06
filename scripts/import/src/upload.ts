/**
 * The export-for-upload step (docs/import.md, "Loading it into the real app"): turns the checked local import into one
 * data-only SQL file that a person loads into the real app's database with their own command, and checks the real
 * database's answers afterwards. Local only: it reads the local database and writes files in the private report folder.
 * It never runs `wrangler`, never opens a network connection and never reads a Cloudflare credential (a shell that has
 * one set is refused, as for the rest of the import).
 *
 *   export         re-runs the one-time check on the rows as the database holds them now (it must PASS), refuses
 *                  anything that isn't the import's, writes the dump, a manifest and the counts file, and prints the
 *                  commands to run. Before it writes, it loads the dump into a fresh migrated copy in memory and
 *                  confirms that every row went in, in an order foreign keys accept, with the counts the manifest says.
 *   verify-upload  compares the real database's answers (wrangler's --json output of the counts file) with the manifest,
 *                  before the load (nothing there yet) or after it (the same counts as the checked copy).
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checkText, oneTimeCheck } from "@home-budget/core/import";
import { isLockedError, latestRun, readConsistent, readCounts, readExisting } from "./db.ts";
import { assertLocalOnly } from "./env.ts";
import {
	load,
	openLocal,
	planFrom,
	readDownload,
	SCREEN_LIMIT,
	stampOf,
	type Context,
	type Outcome,
} from "./run.ts";
import {
	answersFromRows,
	COUNT_STATEMENTS,
	compareAnswers,
	countsSql,
	IMPORT_ID_TABLES,
	manifestText,
	MANIFEST_FORMAT,
	NOT_UPLOADED,
	parseAnswers,
	readManifest,
	renderUpload,
	sha256,
	SYSTEM_TABLES,
	UPLOAD_TABLES,
	type Answers,
	type Manifest,
	type TableRows,
	type UploadTable,
} from "./upload-format.ts";

export const UPLOAD_COMMANDS = ["export", "verify-upload"] as const;
export type UploadCommand = (typeof UPLOAD_COMMANDS)[number];

type Row = Record<string, unknown>;

const fail = (lines: readonly string[]): Outcome => ({ exitCode: 2, lines, files: [] });
const refuse = (lines: readonly string[]): Outcome => ({ exitCode: 1, lines, files: [] });

const all = (db: DatabaseSync, sql: string): Row[] => db.prepare(sql).all();
const text = (row: Row | undefined, key: string): string => {
	const v = row === undefined ? undefined : Object.entries(row).find(([k]) => k === key)?.[1];
	if (typeof v !== "string") throw new Error(`The database gave no text for ${key}.`);
	return v;
};
const number = (db: DatabaseSync, sql: string): number => {
	const v = Object.values(all(db, sql).at(0) ?? {}).at(0);
	if (typeof v === "number") return v;
	if (typeof v === "bigint") return Number(v);
	throw new Error("The database gave no number.");
};

/** One argument for a shell: left bare when it is plain, otherwise in single quotes. */
const quoted = (arg: string): string =>
	/^[A-Za-z0-9_@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`;

// ------------------------------------------------------------------------------------------------- reading the rows

/** Every row of one upload table, as the dump will hold it (the blanked column written as NULL). */
function readTable(db: DatabaseSync, spec: UploadTable): TableRows {
	const info = all(db, `PRAGMA table_info("${spec.name}")`);
	const columns = info.map((r) => text(r, "name"));
	const keys = info
		.map((r) => ({
			name: text(r, "name"),
			pk: Number(Object.entries(r).find(([k]) => k === "pk")?.[1] ?? 0),
		}))
		.filter((c) => c.pk > 0)
		.sort((a, b) => a.pk - b.pk)
		.map((c) => `"${c.name}"`);
	const select = columns.map((c) => (c === spec.blank ? `NULL AS "${c}"` : `"${c}"`)).join(", ");
	const where = [spec.activeOnly === true ? "archived_at IS NULL" : "", spec.where ?? ""].filter(
		(w) => w !== "",
	);
	const rows = db
		.prepare(
			`SELECT ${select} FROM "${spec.name}"${where.length > 0 ? ` WHERE ${where.join(" AND ")}` : ""}${keys.length > 0 ? ` ORDER BY ${keys.join(", ")}` : ""}`,
		)
		.all()
		.map((r) => Object.values(r));
	return { name: spec.name, columns, rows };
}

interface LocalFacts {
	readonly tables: readonly TableRows[];
	/** Rows that aren't the import's (the demo seed, or made in the app), in words. */
	readonly notImports: readonly string[];
	/** Imported entries edited in the app since the import (told, not refused: the check covers what matters). */
	readonly edited: number;
	readonly loginLinks: number;
	readonly sealedValues: number;
	readonly migrations: readonly string[] | undefined;
	/** A table in the database that is neither uploaded nor on the left-out list. */
	readonly undecided: readonly string[];
}

function readLocal(db: DatabaseSync, run: number): LocalFacts {
	const known = new Set([...UPLOAD_TABLES.map((t) => t.name), ...NOT_UPLOADED, ...SYSTEM_TABLES]);
	const undecided = all(db, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
		.map((r) => text(r, "name"))
		.filter((n) => !known.has(n));
	const notImports: string[] = [];
	// Only the latest run's rows were checked: an older run's rows that are active again aren't this import's.
	const mine = `imp-${String(run)}-`;
	for (const t of IMPORT_ID_TABLES) {
		const n = number(db, `SELECT count(*) FROM ${t} WHERE archived_at IS NULL AND id NOT LIKE '${mine}%'`);
		if (n > 0)
			notImports.push(
				`${String(n)} active ${n === 1 ? "row" : "rows"} in ${t} ${n === 1 ? "isn't" : "aren't"} from the latest import run (the demo seed, an older run, or made in the app).`,
			);
	}
	const demoLogins = number(db, "SELECT count(*) FROM people WHERE access_subject LIKE 'dev-%'");
	if (demoLogins > 0)
		notImports.push(
			`${String(demoLogins)} ${demoLogins === 1 ? "person has" : "people have"} a demo login (dev-…): the demo seed is in this database.`,
		);
	const ledger =
		all(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'").length > 0;
	return {
		tables: UPLOAD_TABLES.map((t) => readTable(db, t)),
		notImports,
		edited: number(
			db,
			`SELECT count(*) FROM entries WHERE id LIKE '${mine}%' AND archived_at IS NULL AND updated_at <> created_at`,
		),
		loginLinks: number(db, "SELECT count(*) FROM people WHERE access_subject IS NOT NULL"),
		sealedValues: number(db, "SELECT count(*) FROM settings WHERE sealed_value IS NOT NULL"),
		migrations: ledger
			? all(db, "SELECT name FROM d1_migrations ORDER BY id").map((r) => text(r, "name"))
			: undefined,
		undecided,
	};
}

// -------------------------------------------------------------------------------------------- the dry load in memory

/** The Worker's migration files, oldest first: name and SQL. */
function repoMigrations(repoRoot: string): { name: string; sql: string }[] {
	const dir = join(repoRoot, "apps", "worker", "migrations");
	if (!existsSync(dir)) throw new Error(`The migrations folder ${dir} isn't there.`);
	return readdirSync(dir)
		.filter((n) => n.endsWith(".sql"))
		.sort()
		.map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") }));
}

/** What the counts file's questions answer in this database (the same statements the real database is asked). */
function answersOf(db: DatabaseSync): Answers {
	return answersFromRows(COUNT_STATEMENTS.flatMap((sql) => all(db, sql)));
}

const asRecord = (a: Answers): Record<string, number> => Object.fromEntries(a.values);

interface DryLoad {
	readonly before: Record<string, number>;
	readonly after: Record<string, number>;
	readonly problems: readonly string[];
}

/**
 * Loads the dump into a database that has only been migrated (in memory, foreign keys on (a row that points at nothing stops the load), the Worker's own guard
 * triggers and CHECKs in force), the state the real database is in when the person runs the load. Every row must go in, and
 * the counts must be the rows the dump holds.
 */
function dryLoad(repoRoot: string, dump: string, tables: readonly TableRows[]): DryLoad {
	const db = new DatabaseSync(":memory:");
	try {
		db.exec("PRAGMA foreign_keys = ON");
		const migrations = repoMigrations(repoRoot);
		for (const m of migrations)
			for (const statement of m.sql.split("--> statement-breakpoint"))
				if (statement.trim() !== "") db.exec(statement);
		db.exec(
			"CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
		);
		for (const m of migrations) db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(m.name);
		const before = asRecord(answersOf(db));
		try {
			db.exec(dump);
		} catch (e) {
			return {
				before,
				after: before,
				problems: [
					`The dump doesn't load into a freshly migrated database: ${e instanceof Error ? e.message : "unknown error"}. Nothing was written.`,
				],
			};
		}
		const after = asRecord(answersOf(db));
		const problems: string[] = [];
		for (const t of tables) {
			const loaded = Object.entries(after).find(([k]) => k === t.name)?.[1];
			if (loaded !== t.rows.length)
				problems.push(
					`${t.name}: the dump should hold ${String(t.rows.length)} rows, and the migrated copy ended with ${String(loaded)}.`,
				);
		}
		return { before, after, problems };
	} finally {
		db.close();
	}
}

// ------------------------------------------------------------------------------------------------------------ export

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** The generated configs a person may have made: the production one under its own name first, then the default. */
const CONFIG_FILES: readonly string[] = ["wrangler.prod.generated.jsonc", "wrangler.generated.jsonc"];

const workerName = (file: string): string | undefined =>
	/"name":\s*"([^"]+)"/.exec(readFileSync(file, "utf8"))?.[1];

/**
 * Which generated config the printed commands use, and a line about it when it isn't clearly the production one (a
 * heads-up, never a refusal). A config named "home-budget" wins (the production one is often kept apart from the
 * demo's, as wrangler.prod.generated.jsonc); otherwise the default file is named so the heads-up can point at it.
 */
function configChoice(repoRoot: string): { readonly file: string; readonly note: string | undefined } {
	const dir = join(repoRoot, "apps", "worker");
	const found = CONFIG_FILES.filter((f) => existsSync(join(dir, f)));
	const production = found.find((f) => workerName(join(dir, f)) === "home-budget");
	if (production !== undefined) return { file: production, note: undefined };
	const file = found.at(0) ?? "wrangler.generated.jsonc";
	if (found.length === 0)
		return {
			file,
			note: "There is no apps/worker/wrangler.generated.jsonc yet: make the PRODUCTION one first (npm run config:generate -w @home-budget/worker -- --mode production).",
		};
	const name = workerName(join(dir, file));
	return {
		file,
		note: `apps/worker/${file} is for the Worker "${name ?? "unknown"}", not the production one ("home-budget"): make the production config before running the commands below, or they point at the wrong database.`,
	};
}

/** The exit-1 refusal when the check didn't pass (or nothing was loaded): what the check said, no more. */
function checkRefusal(run: number, check: ReturnType<typeof oneTimeCheck>): Outcome {
	return refuse([
		run === 0
			? "Nothing to export: no import has been loaded into the local database yet (npm run import:run)."
			: `Not exporting: the one-time check of import run ${String(run)} does not PASS, so this data isn't what was checked.`,
		"",
		...checkText(check, { limit: SCREEN_LIMIT }),
		"",
		"Fix the cause, run npm run import:run again until it says PASS, then export. Nothing was written.",
	]);
}

export function exportUpload(ctx: Context): Outcome {
	let db: DatabaseSync | undefined;
	try {
		assertLocalOnly(ctx.argv, ctx.shellEnv);
		if (ctx.argv.length > 0)
			throw new Error(`${ctx.argv.join(" ")} isn't an option of "export" (it takes none).`);
		const loaded = load(ctx, false);
		const workbook = readDownload(loaded);
		db = openLocal(ctx, loaded.config);
		const open = db;
		// One read transaction: the check and the rows it lets through are from the same moment.
		const seen = readConsistent(open, () => {
			const plan = planFrom(loaded, workbook, readExisting(open));
			const run = latestRun(open);
			const check = oneTimeCheck(plan, run === 0 ? undefined : readCounts(open, run));
			return { run, check, facts: run > 0 && check.pass ? readLocal(open, run) : undefined };
		});
		if (seen.facts === undefined) return checkRefusal(seen.run, seen.check);
		const facts = seen.facts;
		const migrations = repoMigrations(ctx.repoRoot).map((m) => m.name);

		const problems: string[] = [...facts.notImports];
		if (facts.undecided.length > 0)
			problems.push(
				`The local database has a table the export doesn't know about (${facts.undecided.join(", ")}): add it to UPLOAD_TABLES or NOT_UPLOADED.`,
			);
		if (facts.migrations === undefined)
			problems.push(
				"The local database has no migrations ledger (d1_migrations): it wasn't migrated with wrangler.",
			);
		else if (facts.migrations.join(",") !== migrations.join(","))
			problems.push(
				`The local database's migrations (${facts.migrations.length === 0 ? "none" : facts.migrations.join(", ")}) aren't the repository's (${migrations.join(", ")}): run npm run db:migrate:local -w @home-budget/worker, then npm run import:run again.`,
			);
		if (problems.length > 0)
			return refuse([
				"Not exporting:",
				...problems.map((p) => `  ${p}`),
				"The dump is for a checked import only. Nothing was written.",
			]);

		const createdAt = ctx.now.toISOString();
		const dump = renderUpload({ createdAt, run: seen.run, migrations }, facts.tables);
		const dry = dryLoad(ctx.repoRoot, dump, facts.tables);
		if (dry.problems.length > 0)
			return refuse(["Not exporting:", ...dry.problems.map((p) => `  ${p}`), "Nothing was written."]);

		const dir = join(loaded.reportDir, `upload-${stampOf(ctx.now)}`);
		const dumpFile = "household-data.sql";
		const manifest: Manifest = {
			format: MANIFEST_FORMAT,
			createdAt,
			importRun: seen.run,
			migrations,
			dump: { file: dumpFile, bytes: Buffer.byteLength(dump), sha256: sha256(dump) },
			before: dry.before,
			after: dry.after,
			left_out: { login_links: facts.loginLinks, sealed_values: facts.sealedValues },
		};
		mkdirSync(dir, { mode: 0o700 }); // fails (EEXIST) rather than reuse a folder
		const files = [
			[join(dir, dumpFile), dump],
			[join(dir, "manifest.json"), manifestText(manifest)],
			[join(dir, "counts.sql"), countsSql()],
		] as const;
		for (const [file, body] of files) writeFileSync(file, body, { mode: 0o600, flag: "wx" });
		return {
			exitCode: 0,
			lines: exportWords(ctx.repoRoot, dir, dumpFile, manifest, facts, seen.run, configChoice(ctx.repoRoot)),
			files: files.map(([f]) => f),
		};
	} catch (e) {
		if (isLockedError(e))
			return fail([
				"The local database is in use by another program (is wrangler dev running?). Stop wrangler dev and try again. Nothing was written.",
			]);
		if (e instanceof Error) return fail([e.message]);
		return fail(["The export stopped for a reason it couldn't name."]);
	} finally {
		db?.close();
	}
}

function exportWords(
	repoRoot: string,
	dir: string,
	dumpFile: string,
	m: Manifest,
	facts: LocalFacts,
	run: number,
	config: { readonly file: string; readonly note: string | undefined },
): string[] {
	const rows = facts.tables.map((t) => t.rows.length).reduce((a, b) => a + b, 0);
	const worker = quoted(join(repoRoot, "apps", "worker"));
	const root = quoted(repoRoot);
	const file = (name: string): string => quoted(join(dir, name));
	const manifest = file("manifest.json");
	const cf = config.file;
	const wrangler = `npx wrangler d1 execute DB --remote -c ${cf}`;
	// The counts go in as one --command (a remote --file run answers with a summary, not the rows). Its stdout is
	// wrangler's JSON; --yes skips the prompt and the progress lines go to the same file, which the check skips.
	const ask = (out: string): string =>
		`(cd ${worker} && ${wrangler} --yes --json --command "$(cat ${file("counts.sql")})" > ${file(out)})`;
	const width = Math.max(...facts.tables.map((t) => t.name.length));
	return [
		`The check passes (import run ${String(run)}) and the dump loads into a freshly migrated copy: ${plural(rows, "row", "rows")} in ${plural(facts.tables.length, "table", "tables")}.`,
		...facts.tables.map((t) => `  ${t.name.padEnd(width)}  ${String(t.rows.length)}`),
		"",
		`Left out on purpose: the logs and job state (audit_log, pull_log, reconcile_runs, job_health) and the roll state; archived rows of earlier imports; ${plural(m.left_out.login_links, "login link", "login links")} (every person's access_subject goes up empty: you set them in the real app); ${plural(m.left_out.sealed_values, "sealed secret", "sealed secrets")}.`,
		...(facts.edited > 0
			? [
					`Heads up: ${plural(facts.edited, "imported entry was", "imported entries were")} changed in the local app after the import. They go up as they are now.`,
				]
			: []),
		"",
		`Folder (only you can read it, it holds your household's data): ${dir}`,
		`  ${dumpFile}   the rows (${String(m.dump.bytes)} bytes, sha256 ${m.dump.sha256})`,
		"  manifest.json     the counts and the checksum",
		"  counts.sql        read-only questions for the real database",
		"",
		...(config.note === undefined ? [] : [`Heads up: ${config.note}`, ""]),
		"Next, run these yourself. This tool never touches Cloudflare. Use the PRODUCTION config (npm run config:generate -- --mode production), not the demo's.",
		`  1. Migrate the real database first (the dump writes every column the latest migrations add):  (cd ${worker} && npx wrangler d1 migrations apply DB --remote -c ${cf})`,
		`  2. Ask it what it holds:  ${ask("remote-before.json")}`,
		`  3. Check that it is empty and migrated:  (cd ${root} && npm run import:verify-upload -- ${manifest} ${file("remote-before.json")} --before)   ✅ PASS`,
		`  4. Note the Time Travel bookmark (your way back if the load stops halfway):  (cd ${worker} && npx wrangler d1 time-travel info DB -c ${cf})`,
		`  5. Load it:  (cd ${worker} && ${wrangler} --file ${file(dumpFile)})`,
		`  6. Ask it again:  ${ask("remote-after.json")}`,
		`  7. Compare:  (cd ${root} && npm run import:verify-upload -- ${manifest} ${file("remote-after.json")})   ✅ PASS`,
		`  8. Set each person's access_subject in the real app, then delete the folder ${dir} (docs/import.md has the steps).`,
	];
}

// ---------------------------------------------------------------------------------------------------- verify-upload

export function verifyUpload(ctx: Context): Outcome {
	try {
		assertLocalOnly(ctx.argv, ctx.shellEnv);
		const before = ctx.argv.includes("--before");
		const rest = ctx.argv.filter((a) => a !== "--before");
		const odd = rest.find((a) => a.startsWith("-"));
		if (odd !== undefined) throw new Error(`${odd} isn't an option of "verify-upload" (it takes --before).`);
		const [manifestFile, answersFile, ...extra] = rest;
		if (manifestFile === undefined || answersFile === undefined || extra.length > 0)
			throw new Error(
				"Usage: npm run import:verify-upload -- <manifest.json> <the real database's answers, wrangler's --json output> [--before]",
			);
		const read = readManifest(readFileSync(resolve(manifestFile), "utf8"));
		if (read.manifest === undefined) throw new Error(read.problem ?? "The manifest couldn't be read.");
		const manifest = read.manifest;

		const lines: string[] = [];
		let pass = true;
		const dumpPath = join(dirname(resolve(manifestFile)), manifest.dump.file);
		if (existsSync(dumpPath)) {
			const body = readFileSync(dumpPath);
			if (body.length !== manifest.dump.bytes || sha256(body) !== manifest.dump.sha256) {
				pass = false;
				lines.push(
					`The dump file ${basename(dumpPath)} is not the one the export wrote (its size or checksum differs): don't load it.`,
				);
			} else
				lines.push(
					`The dump file ${basename(dumpPath)} is the one the export wrote (sha256 ${manifest.dump.sha256}).`,
				);
		} else if (before) {
			pass = false;
			lines.push(
				`The dump file ${basename(dumpPath)} isn't next to the manifest: export again before loading.`,
			);
		} else
			lines.push(
				`The dump file ${basename(dumpPath)} isn't next to the manifest (deleted?): its checksum wasn't checked.`,
			);

		const parsed = parseAnswers(readFileSync(resolve(answersFile), "utf8"));
		if (parsed.answers === undefined) throw new Error(parsed.problem ?? "The answers couldn't be read.");
		const compared = compareAnswers(manifest, parsed.answers, before ? "before" : "after");
		pass = pass && compared.pass;
		lines.push(
			before
				? "The real database, before the load (it must be migrated and hold nothing yet):"
				: "The real database, after the load (it must hold what the checked copy holds):",
			...compared.lines,
			"",
		);
		if (before && !compared.pass)
			lines.push(
				"If it holds rows: this is a repeat load. Restore the Time Travel bookmark noted before the first load (docs/import.md), then ask again. Never delete by hand: the tables refuse deletes on purpose.",
			);
		lines.push(
			pass
				? before
					? "PASS: the real database is migrated and empty. Load the dump."
					: `PASS: the real database holds exactly what the checked copy holds (${String(Object.keys(manifest.after).length)} counts and totals, and the migrations).`
				: "FAIL: do not use the real app with this data until it is explained.",
		);
		return { exitCode: pass ? 0 : 1, lines, files: [] };
	} catch (e) {
		if (e instanceof Error) {
			const code = "code" in e ? e.code : undefined;
			return fail([code === "ENOENT" ? "A file named in the command isn't there." : e.message]);
		}
		return fail(["The verify stopped for a reason it couldn't name."]);
	}
}
