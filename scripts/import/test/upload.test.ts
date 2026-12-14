import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	statSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { runCommand, type Context, type Outcome } from "../src/run.ts";
import { exportUpload, verifyUpload } from "../src/upload.ts";
import {
	answersFromRows,
	compareAnswers,
	COUNT_STATEMENTS,
	NOT_UPLOADED,
	parseAnswers,
	readManifest,
	renderUpload,
	sqlLiteral,
	SYSTEM_TABLES,
	UPLOAD_TABLES,
	type Manifest,
} from "../src/upload-format.ts";
import { fakeRepo, markMigrated, migratedMemoryDb, migrate, tempDir, write } from "./helpers.ts";

/** Rows per table the dump really holds: its INSERT lines. */
function countInserts(text: string): Map<string, number> {
	const counts = new Map<string, number>();
	for (const line of text.split("\n")) {
		const table = /^INSERT (?:OR REPLACE )?INTO "([A-Za-z_][A-Za-z0-9_]*)" /.exec(line)?.[1];
		if (table !== undefined) counts.set(table, (counts.get(table) ?? 0) + 1);
	}
	return counts;
}

/** The tables an import re-run archives rows in (named here, not read from the code under test). */
const ARCHIVABLE = [
	"recurring",
	"envelope_moves",
	"entries",
	"aliases",
	"money_movements",
	"cards",
	"accounts",
];

const REPO = fileURLToPath(new URL("../../..", import.meta.url));
const NOW = new Date("2026-12-04T10:20:30.456Z");
const LATER = new Date("2026-12-05T01:02:03.000Z");

interface World {
	readonly dir: string;
	readonly env: string;
	readonly db: string;
	readonly reports: string;
}

/** The fake files, a migrated local database (with wrangler's ledger) and an env file naming them. */
function world(over: { mismatch?: boolean; ledger?: boolean } = {}): World {
	const dir = tempDir();
	const files = join(dir, "files");
	const fx = runCommand("fixture", {
		repoRoot: dir,
		argv: ["--out", files, ...(over.mismatch ? ["--mismatch"] : [])],
		shellEnv: {},
		now: NOW,
	});
	expect(fx.exitCode).toBe(0);
	// the export reads the Worker's migrations and the generated config from the repo root: give it a stand-in root
	mkdirSync(join(dir, "apps", "worker"), { recursive: true });
	symlinkSync(join(REPO, "apps", "worker", "migrations"), join(dir, "apps", "worker", "migrations"));
	const db = join(dir, "local.sqlite");
	const raw = new DatabaseSync(db);
	migrate(raw);
	if (over.ledger !== false) markMigrated(raw);
	raw.close();
	const reports = join(dir, "reports");
	const env = join(dir, "import.env");
	write(
		env,
		[
			`IMPORT_FILE=${join(files, over.mismatch ? "fake-download-mismatch.xlsx" : "fake-download.xlsx")}`,
			`HOUSEHOLD_FILE=${join(files, "fake-household.json")}`,
			`BANK_LINES_FILE=${join(files, "fake-bank-lines.csv")}`,
			`REPORT_DIR=${reports}`,
			`LOCAL_DB_FILE=${db}`,
			"IMPORT_START_MONTH=all",
		].join("\n"),
	);
	return { dir, env, db, reports };
}

const ctx = (w: World, argv: string[] = [], shellEnv: Record<string, string> = {}, now = NOW): Context => ({
	repoRoot: w.dir,
	envFile: w.env,
	argv,
	shellEnv,
	now,
});
const imported = (w: World, argv: string[] = [], now = NOW): Outcome =>
	runCommand("run", ctx(w, argv, {}, now));
const exported = (w: World, argv: string[] = [], shellEnv: Record<string, string> = {}, now = NOW): Outcome =>
	exportUpload(ctx(w, argv, shellEnv, now));
const words = (o: Outcome): string => o.lines.join("\n");

/** A world whose import has run and passed. */
function loadedWorld(): World {
	const w = world();
	expect(imported(w).exitCode).toBe(0);
	return w;
}

const withDb = <T>(w: World, f: (db: DatabaseSync) => T): T => {
	const db = new DatabaseSync(w.db);
	try {
		return f(db);
	} finally {
		db.close();
	}
};

/** What the real database would answer to the counts file after `sql` ran on a freshly migrated one. */
function remoteResults(sql: string | undefined): { results: Record<string, unknown>[] }[] {
	const db = markMigrated(migratedMemoryDb());
	if (sql !== undefined) db.exec(sql);
	const results = COUNT_STATEMENTS.map((s) => ({ results: db.prepare(s).all() }));
	db.close();
	return results;
}
const remoteAnswers = (sql: string | undefined): string =>
	JSON.stringify(remoteResults(sql).map((r) => ({ ...r, success: true, meta: {} })));

const folderOf = (o: Outcome): string => {
	const file = o.files[0];
	expect(file).toBeDefined();
	return (file ?? "").replace(/\/[^/]+$/, "");
};
const manifestOf = (o: Outcome): Manifest => {
	const m = readManifest(readFileSync(join(folderOf(o), "manifest.json"), "utf8"));
	if (m.manifest === undefined) throw new Error(m.problem ?? "no manifest");
	return m.manifest;
};

describe("export: what a checked import writes", () => {
	const w = loadedWorld();
	const out = exported(w);
	const dir = folderOf(out);
	const dump = readFileSync(join(dir, "household-data.sql"), "utf8");

	it("passes, in a private folder inside the report folder, every file readable only by its owner", () => {
		expect(out.exitCode).toBe(0);
		expect(dir).toBe(join(w.reports, "upload-2026-12-04T10-20-30Z"));
		expect(readdirSync(dir).sort()).toEqual(["counts.sql", "household-data.sql", "manifest.json"]);
		expect(statSync(dir).mode & 0o777).toBe(0o700);
		for (const f of out.files) expect(statSync(f).mode & 0o777).toBe(0o600);
	});

	it("holds the data tables only: no schema, no ledger, no logs, no transaction statements", () => {
		const statements = dump.split("\n").filter((l) => !l.startsWith("--") && l !== "");
		expect(statements.length).toBeGreaterThan(50);
		expect(statements.every((l) => /^INSERT (OR REPLACE )?INTO "/.test(l) && l.endsWith(");"))).toBe(true);
		expect(dump).not.toMatch(/CREATE|DROP|DELETE|BEGIN|COMMIT|PRAGMA|d1_migrations/);
		for (const t of NOT_UPLOADED) expect(dump).not.toContain(`INTO "${t}"`);
		expect(dump.startsWith("-- home-budget upload v1\n")).toBe(true);
	});

	it("writes the tables parents first, every one named in the header with its row count", () => {
		const header = dump.split("\n").filter((l) => l.startsWith("-- table "));
		expect(header.map((l) => l.split(" ")[2])).toEqual(UPLOAD_TABLES.map((t) => t.name));
		const inFile = countInserts(dump);
		// A table with no rows (the defined tag list: nothing imports it) has a header line and no INSERT.
		for (const l of header) expect(inFile.get(l.split(" ")[2] ?? "") ?? 0).toBe(Number(l.split(" ")[3]));
		expect(inFile.get("entries")).toBe(33);
	});

	it("loads into a freshly migrated database, foreign keys on, with the counts the manifest promises", () => {
		const db = markMigrated(migratedMemoryDb());
		db.exec(dump);
		expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
		const m = manifestOf(out);
		const after = answersFromRows(COUNT_STATEMENTS.flatMap((s) => db.prepare(s).all()));
		expect(Object.fromEntries(after.values)).toEqual(m.after);
		expect(m.after["entries"]).toBe(33);
		db.close();
	});

	it("has a manifest whose checksum and size are the dump's, and the migrations the repository has", () => {
		const m = manifestOf(out);
		expect(m.dump).toEqual({
			file: "household-data.sql",
			bytes: Buffer.byteLength(dump),
			sha256: createHash("sha256").update(dump).digest("hex"),
		});
		expect(m.migrations.at(0)).toBe("0000_schema.sql");
		expect(m.migrations.at(-1)).toMatch(/^\d{4}_.*\.sql$/);
		expect(m.importRun).toBe(1);
		expect(m.before["entries"]).toBe(0);
		expect(m.before["settings"]).toBe(1); // the row migration 0004 seeds
	});

	it("writes rows in primary key order (settings by key and day, parts by entry and position)", () => {
		const keys = (table: string, take: (m: readonly string[]) => string): string[] =>
			dump
				.split("\n")
				.filter((l) => l.includes(`INTO "${table}" `))
				.map((l) => take(/VALUES \('([^']*)', '?([^',]*)/.exec(l) ?? []));
		const parts = keys("entry_parts", (m) => `${m[1] ?? ""}\u0000${(m[2] ?? "").padStart(6, "0")}`);
		expect(parts.length).toBeGreaterThan(5);
		expect(parts).toEqual([...parts].sort());
		const entries = keys("entries", (m) => m[1] ?? "");
		expect(entries).toEqual([...entries].sort());
	});

	it("keeps only active rows of every table that can be archived, and says the row total", () => {
		const m = manifestOf(out);
		withDb(w, (db) => {
			for (const t of ARCHIVABLE) {
				const active = Object.values(
					db.prepare(`SELECT count(*) AS c FROM ${t} WHERE archived_at IS NULL`).get() ?? {},
				).at(0);
				expect(m.after[t], t).toBe(active);
			}
		});
		const total = [...countInserts(dump).values()].reduce((a, b) => a + b, 0);
		expect(words(out)).toContain(`${String(total)} rows in ${String(UPLOAD_TABLES.length)} tables`);
	});

	it("is the same bytes when run again for the same moment (deterministic order)", () => {
		const again = exported(w, [], {}, LATER);
		expect(again.exitCode).toBe(0);
		const second = readFileSync(join(folderOf(again), "household-data.sql"), "utf8");
		expect(second.split("\n").slice(2).join("\n")).toBe(dump.split("\n").slice(2).join("\n"));
	});

	it("prints the exact commands: migrate, ask, load, ask, compare; and says it never runs them", () => {
		const t = words(out);
		expect(t).toContain("This tool never touches Cloudflare");
		expect(t).toContain("npx wrangler d1 migrations apply DB --remote -c wrangler.generated.jsonc");
		expect(t).toContain(
			`npx wrangler d1 execute DB --remote -c wrangler.generated.jsonc --file ${join(dir, "household-data.sql")}`,
		);
		expect(t).toContain(
			`--yes --json --command "$(cat ${join(dir, "counts.sql")})" > ${join(dir, "remote-before.json")}`,
		);
		expect(t).toContain(
			`--yes --json --command "$(cat ${join(dir, "counts.sql")})" > ${join(dir, "remote-after.json")}`,
		);
		expect(t).not.toContain("--json --file");
		expect(readFileSync(join(dir, "counts.sql"), "utf8")).toMatch(/^SELECT /);
		expect(t).toContain("npm run import:verify-upload --");
		expect(t).toContain("--before");
		expect(t).toContain("time-travel info DB");
		expect(t).toContain("--mode production");
		expect(t).toContain(manifestOf(out).dump.sha256);
	});

	it("never prints a row: no merchant, amount or note appears on the screen", () => {
		const sample = withDb(w, (db) =>
			db
				.prepare(
					"SELECT merchant, note FROM entries WHERE merchant IS NOT NULL AND length(merchant) > 4 LIMIT 5",
				)
				.all()
				.map((r) => String(r["merchant"])),
		);
		expect(sample.length).toBeGreaterThan(0);
		for (const merchant of sample) expect(words(out)).not.toContain(merchant);
	});
});

describe("export: what stays out", () => {
	it("writes every person's access_subject as NULL and no sealed secret, and says how many it left out", () => {
		const w = loadedWorld();
		withDb(w, (db) => {
			db.exec(
				"UPDATE people SET access_subject = 'real-login-subject-1' WHERE id IN (SELECT id FROM people LIMIT 1)",
			);
			db.exec(
				"UPDATE settings SET sealed_value = 'v1.sealednonce.sealedcipher' WHERE key = 'simplefin_access'",
			);
		});
		const out = exported(w);
		expect(out.exitCode).toBe(0);
		const dump = readFileSync(join(folderOf(out), "household-data.sql"), "utf8");
		expect(dump).not.toContain("real-login-subject-1");
		expect(dump).not.toContain("sealednonce");
		const m = manifestOf(out);
		expect(m.left_out).toEqual({ login_links: 1, sealed_values: 1 });
		expect(words(out)).toContain("1 login link");
		expect(words(out)).toContain("1 sealed secret");
		// and the people it wrote have the column, empty
		const db = markMigrated(migratedMemoryDb());
		db.exec(dump);
		expect(db.prepare("SELECT count(*) AS c FROM people WHERE access_subject IS NOT NULL").get()).toEqual({
			c: 0,
		});
		expect(db.prepare("SELECT count(*) AS c FROM settings WHERE sealed_value IS NOT NULL").get()).toEqual({
			c: 0,
		});
		db.close();
	});

	it("leaves out the logs, the job state and the roll state, even when the local app filled them", () => {
		const w = loadedWorld();
		withDb(w, (db) => {
			db.exec(
				"INSERT INTO audit_log (at, actor_kind, action, table_name, record_id) VALUES ('2026-12-04T00:00:00.000Z', 'system', 'edit', 'entries', 'x')",
			);
		});
		const out = exported(w);
		expect(out.exitCode).toBe(0);
		expect(readFileSync(join(folderOf(out), "household-data.sql"), "utf8")).not.toContain("audit_log");
	});

	it("carries only the latest run: an earlier run's archived rows are history, not data", () => {
		const w = loadedWorld();
		expect(imported(w).exitCode).toBe(0); // run 2 archives run 1
		const out = exported(w);
		expect(out.exitCode).toBe(0);
		const m = manifestOf(out);
		expect(m.importRun).toBe(2);
		expect(m.after["entries"]).toBe(33);
		const dump = readFileSync(join(folderOf(out), "household-data.sql"), "utf8");
		expect(dump).not.toContain("'imp-1-entry-");
		expect(dump).toContain("'imp-2-entry-1'");
		for (const t of ARCHIVABLE)
			expect(
				dump.split("\n").filter((l) => l.startsWith(`INSERT INTO "${t}" `) && l.includes("VALUES ('imp-1-")),
				t,
			).toEqual([]);
		expect(m.after["recurring"]).toBeGreaterThan(0);
	});

	it("warns, without refusing, when the generated config on disk is not the production one", () => {
		const w = loadedWorld();
		const config = join(w.dir, "apps", "worker", "wrangler.generated.jsonc");
		writeFileSync(config, '// x\n{\n\t"name": "home-budget-demo"\n}\n');
		const demo = exported(w);
		expect(demo.exitCode).toBe(0);
		expect(words(demo)).toContain('is for the Worker "home-budget-demo", not the production one');
		writeFileSync(config, '// x\n{\n\t"name": "home-budget"\n}\n');
		const prod = exported(w, [], {}, LATER);
		expect(words(prod)).not.toContain("Heads up:");
		unlinkSync(config);
		const none = exported(w, [], {}, new Date("2026-12-06T01:02:03.000Z"));
		expect(words(none)).toContain("There is no apps/worker/wrangler.generated.jsonc yet");
	});

	it("uses the production config kept apart from the demo's (wrangler.prod.generated.jsonc) in every command", () => {
		const w = loadedWorld();
		const worker = join(w.dir, "apps", "worker");
		writeFileSync(join(worker, "wrangler.generated.jsonc"), '// x\n{\n\t"name": "home-budget-demo"\n}\n');
		writeFileSync(join(worker, "wrangler.prod.generated.jsonc"), '// x\n{\n\t"name": "home-budget"\n}\n');
		const t = words(exported(w));
		expect(t).not.toContain("Heads up: apps/worker");
		expect(t).toContain("migrations apply DB --remote -c wrangler.prod.generated.jsonc");
		expect(t).toContain("time-travel info DB -c wrangler.prod.generated.jsonc");
		expect(t).toContain("d1 execute DB --remote -c wrangler.prod.generated.jsonc --file");
		expect(t).not.toContain("-c wrangler.generated.jsonc");
	});

	it("prefers wrangler.prod.generated.jsonc when both configs are the production Worker", () => {
		const w = loadedWorld();
		const worker = join(w.dir, "apps", "worker");
		for (const f of ["wrangler.generated.jsonc", "wrangler.prod.generated.jsonc"])
			writeFileSync(join(worker, f), '// x\n{\n\t"name": "home-budget"\n}\n');
		expect(words(exported(w))).toContain("migrations apply DB --remote -c wrangler.prod.generated.jsonc");
	});

	it("warns about a prod-named config that is not the production Worker", () => {
		const w = loadedWorld();
		writeFileSync(
			join(w.dir, "apps", "worker", "wrangler.prod.generated.jsonc"),
			'// x\n{\n\t"name": "home-budget-demo"\n}\n',
		);
		expect(words(exported(w))).toContain(
			'apps/worker/wrangler.prod.generated.jsonc is for the Worker "home-budget-demo"',
		);
	});

	it("tells, without refusing, when imported entries were changed in the local app", () => {
		const w = loadedWorld();
		withDb(w, (db) => {
			db.exec(
				"UPDATE entries SET note = 'edited here', updated_at = '2026-12-04T12:00:00.000Z' WHERE id = 'imp-1-entry-1'",
			);
		});
		const out = exported(w);
		expect(out.exitCode).toBe(0);
		expect(words(out)).toContain("1 imported entry was changed in the local app");
	});
});

describe("export: refusals (nothing is written)", () => {
	const nothingWritten = (w: World): void => {
		expect(
			existsSync(w.reports) ? readdirSync(w.reports).filter((n) => n.startsWith("upload-")) : [],
		).toEqual([]);
	};

	it("refuses when the one-time check fails", () => {
		const w = world({ mismatch: true });
		expect(imported(w).exitCode).toBe(1);
		const out = exported(w);
		expect(out.exitCode).toBe(1);
		expect(words(out)).toContain("does not PASS");
		expect(words(out)).toContain("FAIL");
		nothingWritten(w);
	});

	it("refuses when the database was changed after the import so that it no longer matches", () => {
		const w = loadedWorld();
		withDb(w, (db) => {
			db.exec("UPDATE entries SET amount_cents = amount_cents + 1 WHERE id = 'imp-1-entry-1'");
		});
		const out = exported(w);
		expect(out.exitCode).toBe(1);
		expect(words(out)).toContain("does not PASS");
		nothingWritten(w);
	});

	it("refuses when nothing was imported yet", () => {
		const w = world();
		const out = exported(w);
		expect(out.exitCode).toBe(1);
		expect(words(out)).toContain("no import has been loaded");
		nothingWritten(w);
	});

	it("refuses a database that holds the demo seed (a row that isn't the import's)", () => {
		const w = loadedWorld();
		withDb(w, (db) => {
			db.exec(
				"INSERT INTO aliases (id, match, merchant, created_at) VALUES ('seed-alias', 'SEED', 'Seed', '2026-12-04T00:00:00.000Z')",
			);
		});
		const out = exported(w);
		expect(out.exitCode).toBe(1);
		expect(words(out)).toContain("1 active row in aliases isn't from the latest import run");
		nothingWritten(w);
	});

	it("refuses an older run's row that is active again (only the latest run was checked)", () => {
		const w = loadedWorld();
		expect(imported(w).exitCode).toBe(0); // run 2 archives run 1
		withDb(w, (db) => {
			db.exec("UPDATE aliases SET archived_at = NULL WHERE id = 'imp-1-alias-1'");
		});
		const out = exported(w);
		expect(out.exitCode).toBe(1);
		expect(words(out)).toContain("1 active row in aliases isn't from the latest import run");
		nothingWritten(w);
	});

	it("refuses a database with demo logins (dev-…) on people", () => {
		const w = loadedWorld();
		withDb(w, (db) => {
			db.exec("UPDATE people SET access_subject = 'dev-gomez' WHERE id IN (SELECT id FROM people LIMIT 1)");
		});
		const out = exported(w);
		expect(out.exitCode).toBe(1);
		expect(words(out)).toContain("demo login (dev-…)");
		nothingWritten(w);
	});

	it("refuses a local database that is behind the repository's migrations, or has no ledger", () => {
		const w = loadedWorld();
		withDb(w, (db) => {
			db.exec("DELETE FROM d1_migrations WHERE name LIKE '0005%'");
		});
		const behind = exported(w);
		expect(behind.exitCode).toBe(1);
		expect(words(behind)).toContain("aren't the repository's");
		expect(words(behind)).toContain("db:migrate:local");
		const w2 = world({ ledger: false });
		expect(imported(w2).exitCode).toBe(0);
		const none = exported(w2);
		expect(none.exitCode).toBe(1);
		expect(words(none)).toContain("no migrations ledger");
		nothingWritten(w);
		nothingWritten(w2);
	});

	it("refuses a table the export hasn't decided about", () => {
		const w = loadedWorld();
		withDb(w, (db) => {
			db.exec("CREATE TABLE brand_new (id TEXT PRIMARY KEY)");
		});
		const out = exported(w);
		expect(out.exitCode).toBe(1);
		expect(words(out)).toContain("brand_new");
		nothingWritten(w);
	});

	it("refuses, writing nothing, when the dump would not load into a freshly migrated database", () => {
		const w = loadedWorld();
		// a local database that has a column the repository's migrations don't
		withDb(w, (db) => {
			db.exec("ALTER TABLE entries ADD COLUMN stray TEXT");
		});
		const extra = exported(w);
		expect(extra.exitCode).toBe(1);
		expect(words(extra)).toContain("doesn't load into a freshly migrated database");
		expect(words(extra)).toContain("stray");
		nothingWritten(w);
		// a kept row that points at a person who isn't there
		const w2 = loadedWorld();
		withDb(w2, (db) => {
			db.exec("PRAGMA foreign_keys = OFF");
			db.exec("UPDATE entries SET created_by = 'ghost' WHERE id = 'imp-1-entry-1'");
		});
		const ghost = exported(w2);
		expect(ghost.exitCode).toBe(1);
		expect(words(ghost)).toContain("FOREIGN KEY constraint failed");
		nothingWritten(w2);
		// two full loads of every migration: slower with each migration, so it gets more than the 5 s default
	}, 30_000);

	it("refuses when the migrated copy ends with rows the dump doesn't account for", () => {
		const w = loadedWorld();
		// a local database that lacks the row migration 0004 seeds: a fresh one would have it, the dump wouldn't carry it
		withDb(w, (db) => {
			db.exec("DROP TRIGGER settings_no_delete");
			db.exec("DELETE FROM settings WHERE key = 'simplefin_access'");
		});
		const out = exported(w);
		expect(out.exitCode).toBe(1);
		expect(words(out)).toMatch(
			/settings: the dump should hold \d+ rows, and the migrated copy ended with \d+/,
		);
		nothingWritten(w);
	});

	it("refuses --remote and friends, any other argument, and a shell with Cloudflare credentials", () => {
		const w = loadedWorld();
		for (const arg of ["--remote", "--preview", "--database=x", "--env=prod"]) {
			const o = exported(w, [arg]);
			expect(o.exitCode).toBe(2);
			expect(words(o)).toContain("isn't allowed");
		}
		const odd = exported(w, ["--please"]);
		expect(odd.exitCode).toBe(2);
		expect(words(odd)).toContain(`isn't an option of "export"`);
		const creds = exported(w, [], { CLOUDFLARE_API_TOKEN: "x", WRANGLER_LOG: "debug" });
		expect(creds.exitCode).toBe(2);
		expect(words(creds)).toContain("CLOUDFLARE_API_TOKEN, WRANGLER_LOG");
		expect(words(creds)).not.toContain("=x");
		nothingWritten(w);
	});

	it("refuses an output folder inside a git repository", () => {
		const w = loadedWorld();
		const repo = fakeRepo();
		write(w.env, `${readFileSync(w.env, "utf8")}\nREPORT_DIR=${join(repo, "reports")}`);
		const out = exported(w);
		expect(out.exitCode).toBe(2);
		expect(words(out)).toContain("inside a git repository");
		expect(existsSync(join(repo, "reports"))).toBe(false);
	});

	it("never writes over an earlier export of the same second", () => {
		const w = loadedWorld();
		expect(exported(w).exitCode).toBe(0);
		const again = exported(w);
		expect(again.exitCode).toBe(2);
		expect(words(again)).toMatch(/EEXIST|file already exists/);
	});
});

describe("verify-upload", () => {
	const w = loadedWorld();
	const out = exported(w);
	const dir = folderOf(out);
	const manifestFile = join(dir, "manifest.json");
	const dumpSql = readFileSync(join(dir, "household-data.sql"), "utf8");
	const verify = (answers: string, extra: string[] = [], file = manifestFile): Outcome => {
		const answersFile = join(dir, `answers-${String(Math.random()).slice(2)}.json`);
		writeFileSync(answersFile, answers);
		return verifyUpload(ctx(w, [file, answersFile, ...extra]));
	};

	it("passes before the load when the real database is migrated and empty", () => {
		const r = verify(remoteAnswers(undefined), ["--before"]);
		expect(r.exitCode).toBe(0);
		expect(words(r)).toContain("PASS: the real database is migrated and empty");
		expect(words(r)).toContain("is the one the export wrote");
	});

	it("passes after the load when every count, total and migration is the checked copy's", () => {
		const r = verify(remoteAnswers(dumpSql));
		expect(r.exitCode).toBe(0);
		expect(words(r)).toContain("PASS: the real database holds exactly what the checked copy holds");
		expect(words(r)).toContain("entries");
	});

	it("fails before the load when the real database already holds rows (a repeat load), and says what to do", () => {
		const r = verify(remoteAnswers(dumpSql), ["--before"]);
		expect(r.exitCode).toBe(1);
		expect(words(r)).toContain("DIFFERENT: expected 0");
		expect(words(r)).toContain("Time Travel");
		expect(words(r)).toContain("FAIL");
	});

	it("fails after the load when one row is missing, and names the table", () => {
		const db = markMigrated(migratedMemoryDb());
		db.exec(dumpSql);
		db.exec("PRAGMA foreign_keys = OFF");
		db.exec("DROP TRIGGER IF EXISTS entries_no_delete");
		db.exec("DELETE FROM entry_parts WHERE rowid = (SELECT min(rowid) FROM entry_parts)");
		db.exec(
			"DELETE FROM entries WHERE id = (SELECT max(id) FROM entries WHERE id NOT IN (SELECT entry_id FROM entry_parts))",
		);
		const results = COUNT_STATEMENTS.map((s) => ({ results: db.prepare(s).all() }));
		db.close();
		const r = verify(JSON.stringify(results));
		expect(r.exitCode).toBe(1);
		expect(words(r)).toMatch(/entries\s+DIFFERENT: expected 33, the real database has 32/);
	});

	it("fails when only an amount differs (the totals catch what a count can't)", () => {
		const db = markMigrated(migratedMemoryDb());
		db.exec(dumpSql);
		db.exec("UPDATE entries SET amount_cents = amount_cents + 1 WHERE id = 'imp-1-entry-1'");
		const answers = JSON.stringify(COUNT_STATEMENTS.map((s) => ({ results: db.prepare(s).all() })));
		db.close();
		const r = verify(answers);
		expect(r.exitCode).toBe(1);
		expect(words(r)).toContain("sum entries.amount_cents  DIFFERENT");
	});

	it("fails when the real database lacks a migration, or has one the local copy doesn't", () => {
		const db = migratedMemoryDb();
		db.exec("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE)");
		const names = readdirSync(join(REPO, "apps/worker/migrations"))
			.filter((n) => n.endsWith(".sql"))
			.sort();
		for (const n of names.slice(0, -1)) db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(n);
		const stmts = COUNT_STATEMENTS.slice(0, -1).map((s) => ({ results: db.prepare(s).all() }));
		const older = JSON.stringify([
			...stmts,
			{ results: db.prepare("SELECT name FROM d1_migrations ORDER BY id").all() },
		]);
		const lacking = verify(older, ["--before"]);
		expect(lacking.exitCode).toBe(1);
		expect(words(lacking)).toContain(`missing ${names.at(-1) ?? ""}: apply the migrations first`);
		db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(names.at(-1) ?? "");
		db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run("9999_future.sql");
		const newer = JSON.stringify([
			...stmts,
			{ results: db.prepare("SELECT name FROM d1_migrations ORDER BY id").all() },
		]);
		const extra = verify(newer, ["--before"]);
		expect(extra.exitCode).toBe(1);
		expect(words(extra)).toContain("9999_future.sql, which the local copy doesn't");
		db.close();
	});

	it("fails (and says don't load it) when the dump file was changed after the export", () => {
		const w2 = loadedWorld();
		const o = exported(w2);
		const d = folderOf(o);
		writeFileSync(
			join(d, "household-data.sql"),
			`${readFileSync(join(d, "household-data.sql"), "utf8")}-- tampered\n`,
		);
		const answersFile = join(d, "a.json");
		writeFileSync(answersFile, remoteAnswers(undefined));
		const r = verifyUpload(ctx(w2, [join(d, "manifest.json"), answersFile, "--before"]));
		expect(r.exitCode).toBe(1);
		expect(words(r)).toContain("is not the one the export wrote");
	});

	it("fails when the dump file was changed without changing its size", () => {
		const w2 = loadedWorld();
		const d = folderOf(exported(w2));
		const file = join(d, "household-data.sql");
		const body = readFileSync(file, "utf8");
		const at = body.indexOf("INSERT INTO");
		writeFileSync(file, `${body.slice(0, at)}insert${body.slice(at + 6)}`);
		const answersFile = join(d, "a.json");
		writeFileSync(answersFile, remoteAnswers(undefined));
		const r = verifyUpload(ctx(w2, [join(d, "manifest.json"), answersFile, "--before"]));
		expect(r.exitCode).toBe(1);
		expect(words(r)).toContain("is not the one the export wrote");
	});

	it("needs the dump beside the manifest before the load, but only notes its absence after", () => {
		const w2 = loadedWorld();
		const o = exported(w2);
		const d = folderOf(o);
		const moved = join(d, "household-data.sql");
		const body = readFileSync(moved);
		const answersAfter = join(d, "after.json");
		writeFileSync(answersAfter, remoteAnswers(body.toString("utf8")));
		const answersBefore = join(d, "before.json");
		writeFileSync(answersBefore, remoteAnswers(undefined));
		// delete the dump the way the docs say to, once it is loaded
		unlinkSync(moved);
		const after = verifyUpload(ctx(w2, [join(d, "manifest.json"), answersAfter]));
		expect(after.exitCode).toBe(0);
		expect(words(after)).toContain("its checksum wasn't checked");
		const before = verifyUpload(ctx(w2, [join(d, "manifest.json"), answersBefore, "--before"]));
		expect(before.exitCode).toBe(1);
		expect(words(before)).toContain("export again before loading");
	});

	it("reads wrangler's output in the shapes it comes in: a list of results, one object, text before the JSON", () => {
		const list = remoteResults(dumpSql);
		const flat = { results: list.flatMap((r) => r.results) };
		expect(verify(JSON.stringify(flat)).exitCode).toBe(0);
		expect(verify(`[wrangler:info] using config\n${remoteAnswers(dumpSql)}`).exitCode).toBe(0);
		expect(
			verify(`⛅️ wrangler 4.0\n🌀 Executing on remote database DB:\n${remoteAnswers(dumpSql)}`).exitCode,
		).toBe(0);
	});

	it("could not run: an unreadable or foreign file, a wrong manifest, missing arguments, unknown options", () => {
		expect(verify("not json at all").exitCode).toBe(2);
		expect(verify("{}").exitCode).toBe(2);
		expect(verify("[1,2]").exitCode).toBe(2);
		expect(words(verify("{}"))).toContain("no answers");
		const bad = join(dir, "bad-manifest.json");
		writeFileSync(bad, '{"format":"other"}');
		expect(words(verify(remoteAnswers(undefined), [], bad))).toContain("isn't one this tool wrote");
		writeFileSync(bad, "nope");
		expect(words(verify(remoteAnswers(undefined), [], bad))).toContain("isn't valid JSON");
		expect(verifyUpload(ctx(w, [manifestFile])).exitCode).toBe(2);
		expect(words(verifyUpload(ctx(w, [manifestFile])))).toContain("Usage:");
		const real = join(dir, "real-answers.json");
		writeFileSync(real, remoteAnswers(undefined));
		expect(words(verifyUpload(ctx(w, [manifestFile, real, real])))).toContain("Usage:");
		expect(words(verifyUpload(ctx(w, [manifestFile, join(dir, "gone.json")])))).toContain("isn't there");
		expect(words(verifyUpload(ctx(w, [manifestFile, "a", "--remote"])))).toContain("isn't allowed");
		expect(words(verifyUpload(ctx(w, [manifestFile, "a", "--x"])))).toContain(
			`isn't an option of "verify-upload"`,
		);
		expect(verifyUpload(ctx(w, [manifestFile, "a"], { CF_API_TOKEN: "x" })).exitCode).toBe(2);
	});

	it("fails, not 'could not run', when the answers hold counts but no migrations ledger", () => {
		const list = remoteResults(undefined);
		const noLedger = list.map((r) => ({ results: r.results.filter((x) => x["name"] === undefined) }));
		const r = verify(JSON.stringify(noLedger), ["--before"]);
		expect(r.exitCode).toBe(1);
		expect(words(r)).toContain("no migrations ledger");
	});

	it("says a count is missing from the answers rather than passing without it", () => {
		const list = remoteResults(dumpSql);
		const without = list.map((r) => ({ results: r.results.filter((x) => x["label"] !== "cards") }));
		const r = verify(JSON.stringify(without));
		expect(r.exitCode).toBe(1);
		expect(words(r)).toMatch(/cards\s+no answer in that file/);
	});
});

describe("the dump's text", () => {
	it("round-trips every awkward value through SQLite unchanged", () => {
		const db = new DatabaseSync(":memory:");
		db.exec("CREATE TABLE t (v)");
		const values: unknown[] = [
			null,
			0,
			-12345,
			1.5,
			"plain",
			"it's",
			"semi;colon",
			"two -- dashes",
			"slash /* star",
			"line\nbreak",
			"tab\there",
			"é ü 日本",
			"",
			new Uint8Array([0, 1, 255]),
		];
		for (const v of values) db.exec(`INSERT INTO t VALUES (${sqlLiteral(v)})`);
		const back = db
			.prepare("SELECT v FROM t")
			.all()
			.map((r) => r["v"]);
		expect(back).toEqual(values);
		db.close();
	});

	it("writes text that a statement splitter could misread as hex, and keeps one statement to a line", () => {
		for (const v of ["a;b", "a--b", "a/*b", "a\nb", "a\u0000b", "a\u007fb"]) {
			const lit = sqlLiteral(v);
			expect(lit).toMatch(/^CAST\(X'[0-9A-F]+' AS TEXT\)$/);
			expect(lit).not.toMatch(/[;\n]|--/);
		}
		expect(sqlLiteral(2n ** 53n + 1n)).toBe(String(2n ** 53n + 1n));
		for (const v of ["a'b", "plain text", "é"]) expect(sqlLiteral(v)).toMatch(/^'.*'$/);
		expect(sqlLiteral("a'b")).toBe("'a''b'");
	});

	it("refuses a value it can't write", () => {
		expect(() => sqlLiteral(Number.NaN)).toThrow("isn't finite");
		expect(() => sqlLiteral(Infinity)).toThrow("isn't finite");
		expect(() => sqlLiteral({})).toThrow("object");
		expect(() => sqlLiteral(true)).toThrow("boolean");
		expect(() => sqlLiteral(undefined)).toThrow("undefined");
	});

	it("refuses a row of the wrong width and a name that isn't a plain identifier", () => {
		const meta = { createdAt: "x", run: 1, migrations: [] };
		expect(() => renderUpload(meta, [{ name: "people", columns: ["a", "b"], rows: [[1]] }])).toThrow(
			"wrong width",
		);
		expect(() => renderUpload(meta, [{ name: 'p"; DROP', columns: [], rows: [] }])).toThrow(
			"plain identifier",
		);
		expect(() => renderUpload(meta, [{ name: "people", columns: ['a"b'], rows: [] }])).toThrow(
			"plain identifier",
		);
	});

	it("writes INSERT OR REPLACE for settings only (the one table a migration seeds)", () => {
		const t = renderUpload({ createdAt: "x", run: 1, migrations: ["m"] }, [
			{ name: "settings", columns: ["key"], rows: [["k"]] },
			{ name: "people", columns: ["id"], rows: [["p"]] },
		]);
		expect(t).toContain('INSERT OR REPLACE INTO "settings"');
		expect(t).toContain('INSERT INTO "people"');
		expect(t).toContain("-- migrations: m\n");
		expect([...countInserts(t)]).toEqual([
			["settings", 1],
			["people", 1],
		]);
	});
});

describe("the table lists", () => {
	it("decide every table in the schema: uploaded, left out on purpose, or the database's own", () => {
		const db = migratedMemoryDb();
		const names = db
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
			.all()
			.map((r) => String(r["name"]));
		const decided = new Set([...UPLOAD_TABLES.map((t) => t.name), ...NOT_UPLOADED, ...SYSTEM_TABLES]);
		expect(names.filter((n) => !decided.has(n))).toEqual([]);
		expect(UPLOAD_TABLES.map((t) => t.name).filter((n) => NOT_UPLOADED.includes(n))).toEqual([]);
		// every blanked column and every filter names something that exists
		for (const t of UPLOAD_TABLES) {
			const cols = db
				.prepare(`PRAGMA table_info("${t.name}")`)
				.all()
				.map((r) => String(r["name"]));
			if (t.blank !== undefined) expect(cols).toContain(t.blank);
			if (t.activeOnly === true) expect(cols).toContain("archived_at");
		}
		db.close();
	});

	it("order every table after the tables it points at", () => {
		const db = migratedMemoryDb();
		const order = UPLOAD_TABLES.map((t) => t.name);
		for (const t of order)
			for (const fk of db.prepare(`PRAGMA foreign_key_list("${t}")`).all()) {
				const parent = String(fk["table"]);
				if (parent !== t) expect(order.indexOf(parent)).toBeGreaterThanOrEqual(0);
				if (parent !== t) expect(order.indexOf(parent)).toBeLessThan(order.indexOf(t));
			}
		db.close();
	});
});

describe("answers and the comparison", () => {
	const counts = (n: number, sum: number): Record<string, number> =>
		Object.fromEntries<number>([
			...UPLOAD_TABLES.map((t): [string, number] => [t.name, n]),
			["sum entries.amount_cents", sum],
			["sum entry_parts.cents", sum],
		]);
	const manifest = (over: Partial<Manifest> = {}): Manifest => ({
		format: "home-budget-upload-manifest v1",
		createdAt: "x",
		importRun: 1,
		migrations: ["a.sql", "b.sql"],
		dump: { file: "d.sql", bytes: 1, sha256: "0".repeat(64) },
		before: counts(0, 0),
		after: counts(2, -5),
		left_out: { login_links: 0, sealed_values: 0 },
		...over,
	});
	const answers = (n: number, sum: number, migrations = ["a.sql", "b.sql"]) => ({
		values: new Map([
			...UPLOAD_TABLES.map((t) => [t.name, n] as const),
			["sum entries.amount_cents", sum] as const,
			["sum entry_parts.cents", sum] as const,
		]),
		migrations,
	});

	it("passes on equal answers, in both modes", () => {
		expect(compareAnswers(manifest(), answers(2, -5), "after")).toMatchObject({ pass: true });
		expect(compareAnswers(manifest(), answers(0, 0), "before")).toMatchObject({ pass: true });
	});
	it("fails on the wrong mode's counts", () => {
		expect(compareAnswers(manifest(), answers(0, 0), "after").pass).toBe(false);
		expect(compareAnswers(manifest(), answers(2, -5), "before").pass).toBe(false);
	});
	it("fails on a different total with equal counts", () => {
		const r = compareAnswers(manifest(), answers(2, -4), "after");
		expect(r.pass).toBe(false);
		expect(r.lines.join("\n")).toContain("expected -5, the real database has -4");
	});
	it("fails when the manifest has no count for a label, or the answers have no migrations", () => {
		const m = manifest({ after: { people: 2 } });
		expect(compareAnswers(m, answers(2, -5), "after").lines.join("\n")).toContain(
			"the manifest has no count for this",
		);
		expect(compareAnswers(manifest(), answers(2, -5, []), "after").lines.join("\n")).toContain(
			"no migrations ledger",
		);
	});
	it("reads rows by their shape: counts by label, migrations by name", () => {
		const text = JSON.stringify([
			{ results: [{ label: "people", value: 3 }] },
			{ results: [{ name: "0000_schema.sql" }, { name: "0001_guards.sql" }] },
		]);
		const parsed = parseAnswers(text);
		expect(parsed.answers?.values.get("people")).toBe(3);
		expect(parsed.answers?.migrations).toEqual(["0000_schema.sql", "0001_guards.sql"]);
		expect(parseAnswers("").problem).toContain("no JSON");
		expect(parseAnswers("[").problem).toContain("isn't valid JSON");
		expect(parseAnswers("[]").problem).toContain("no answers");
	});

	it("skips wrangler's progress lines before the JSON, even ones that start with a bracket", () => {
		const json = JSON.stringify([{ results: [{ label: "people", value: 3 }] }]);
		const text = `[ERROR] not json\n├ Checking if file needs uploading\n│\n${json}\n`;
		expect(parseAnswers(text).answers?.values.get("people")).toBe(3);
	});

	it("says plainly when the file holds only wrangler's file-import summary", () => {
		const summary = `├ Checking if file needs uploading\n[\n  {\n    "results": [\n      { "Total queries executed": 15, "Rows read": 16 }\n    ],\n    "success": true\n  }\n]\n`;
		const parsed = parseAnswers(summary);
		expect(parsed.answers).toBeUndefined();
		expect(parsed.problem).toContain("--command");
		expect(parsed.problem).toContain("not the answers");
	});
});

describe("the module is local only", () => {
	it("never starts a process or opens a connection", () => {
		for (const f of ["upload.ts", "upload-format.ts"]) {
			const src = readFileSync(fileURLToPath(new URL(`../src/${f}`, import.meta.url)), "utf8");
			expect(src).not.toMatch(
				/child_process|node:http|node:https|node:net|fetch\(|spawn|execSync|process\.env/,
			);
		}
	});
});
