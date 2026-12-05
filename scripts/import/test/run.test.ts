import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { runCommand, type Command, type Outcome } from "../src/run.ts";
import { cellKey, type Cell } from "@home-budget/core/import";
import { fakeSheetDownload } from "@home-budget/mocks";
import { writeWorkbook } from "../src/xlsx-write.ts";
import { count, fakeRepo, migrate, tempDir, write } from "./helpers.ts";

const NOW = new Date("2026-12-04T10:20:30.456Z");

interface World {
	readonly dir: string;
	readonly env: string;
	readonly db: string;
	readonly reports: string;
	readonly files: string;
}

/** A folder with the fake files, a migrated local database and an env file naming them. */
function world(
	over: {
		mismatch?: boolean;
		extraEnv?: string;
		skipBank?: boolean;
		skipDb?: boolean;
		/** IMPORT_START_MONTH; most tests load every month (`all`), the trimming tests say otherwise. */
		start?: string;
	} = {},
): World {
	const dir = tempDir();
	const files = join(dir, "files");
	const fx = runCommand("fixture", {
		repoRoot: dir,
		argv: ["--out", files, ...(over.mismatch ? ["--mismatch"] : [])],
		shellEnv: {},
		now: NOW,
	});
	expect(fx.exitCode).toBe(0);
	const db = join(dir, "local.sqlite");
	if (over.skipDb !== true) {
		const raw = new DatabaseSync(db);
		migrate(raw);
		raw.close();
	}
	const reports = join(dir, "reports");
	const env = join(dir, "import.env");
	write(
		env,
		[
			`IMPORT_FILE=${join(files, over.mismatch ? "fake-download-mismatch.xlsx" : "fake-download.xlsx")}`,
			`HOUSEHOLD_FILE=${join(files, "fake-household.json")}`,
			...(over.skipBank ? [] : [`BANK_LINES_FILE=${join(files, "fake-bank-lines.csv")}`]),
			`REPORT_DIR=${reports}`,
			`LOCAL_DB_FILE=${db}`,
			...(over.start === "" ? [] : [`IMPORT_START_MONTH=${over.start ?? "all"}`]),
			over.extraEnv ?? "",
		].join("\n"),
	);
	return { dir, env, db, reports, files };
}

const run = (
	cmd: Command,
	w: World,
	argv: string[] = [],
	shellEnv: Record<string, string> = {},
	busyTimeoutMs?: number,
): Outcome =>
	runCommand(cmd, {
		repoRoot: w.dir,
		envFile: w.env,
		argv,
		shellEnv,
		now: NOW,
		...(busyTimeoutMs === undefined ? {} : { busyTimeoutMs }),
	});
const text = (o: Outcome): string => o.lines.join("\n");
const rows = (w: World, sql: string): number => {
	const db = new DatabaseSync(w.db);
	try {
		return count(db, sql);
	} finally {
		db.close();
	}
};

describe("the fixture command", () => {
	it("writes the fake download, household file and bank lines file, and a mismatch variant", () => {
		const dir = tempDir();
		const out = runCommand("fixture", {
			repoRoot: dir,
			argv: ["--out", join(dir, "f")],
			shellEnv: {},
			now: NOW,
		});
		expect(out.exitCode).toBe(0);
		expect(readdirSync(join(dir, "f")).sort()).toEqual([
			"fake-bank-lines.csv",
			"fake-download.xlsx",
			"fake-household.json",
		]);
		runCommand("fixture", {
			repoRoot: dir,
			argv: ["--out", join(dir, "f"), "--mismatch"],
			shellEnv: {},
			now: NOW,
		});
		expect(existsSync(join(dir, "f", "fake-download-mismatch.xlsx"))).toBe(true);
		// Same bytes every time: the fixture is built by a script, not by hand.
		const again = runCommand("fixture", {
			repoRoot: dir,
			argv: ["--out", join(dir, "g")],
			shellEnv: {},
			now: NOW,
		});
		expect(
			readFileSync(join(dir, "g", "fake-download.xlsx")).equals(
				readFileSync(join(dir, "f", "fake-download.xlsx")),
			),
		).toBe(true);
		expect(again.files).toHaveLength(3);
	});
	it("needs a folder, and refuses one inside a repo", () => {
		expect(runCommand("fixture", { repoRoot: "/", argv: [], shellEnv: {}, now: NOW })).toMatchObject({
			exitCode: 2,
		});
		const repo = fakeRepo();
		const out = runCommand("fixture", {
			repoRoot: repo,
			argv: ["--out", join(repo, "f")],
			shellEnv: {},
			now: NOW,
		});
		expect(out.exitCode).toBe(2);
		expect(text(out)).toContain("inside a git repository");
		expect(existsSync(join(repo, "f"))).toBe(false);
	});
});

describe("run: the fake download passes", () => {
	const w = world();
	const out = run("run", w);

	it("loads the local database and ends with PASS and exit code 0", () => {
		expect(out.exitCode).toBe(0);
		expect(text(out)).toContain("Import run 1 written to the local database.");
		expect(text(out)).toContain("PASS: 97 rows on 10 tabs are all accounted for;");
		expect(text(out)).toContain("the database holds what the plan loaded");
		expect(text(out)).not.toContain("database not checked");
		expect(text(out)).toContain("ok   entries: expected 33, found 33");
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(33);
	});

	it("prints the review list and the compare after every run", () => {
		expect(text(out)).toContain("Review list (10 items to look at");
		expect(text(out)).toContain("Reconcile compare (a dry run");
		expect(text(out)).toContain("DIFFERENT: 1 line differs from the Sheet's marks.");
	});

	it("writes the three reports to the outside folder, readable only by its owner", () => {
		expect(out.files.map((f) => f.replace(/-\d{4}-.*$/, ""))).toEqual([
			join(w.reports, "import-report"),
			join(w.reports, "review-list"),
			join(w.reports, "compare-report"),
		]);
		expect(statSync(w.reports).mode & 0o777).toBe(0o700);
		for (const f of out.files) {
			expect(statSync(f).mode & 0o777).toBe(0o600);
			expect(f).toContain("2026-12-04T10-20-30Z");
		}
		expect(readFileSync(out.files[0] ?? "", "utf8")).toContain("PASS: 97 rows");
		expect(readFileSync(out.files[1] ?? "", "utf8")).toContain("Review list");
	});

	it("keeps the screen short and the files whole", () => {
		const screen = text(out).split("\n").length;
		const file = readFileSync(out.files[2] ?? "", "utf8");
		expect(file).toContain("Matched: -$725.00");
		expect(text(out)).toContain("… and 3 more (the full list is in the report file)");
		expect(screen).toBeLessThan(260);
	});

	it("says the run can be repeated: a second run archives the first and doubles nothing", () => {
		const second = run("run", w);
		expect(second.exitCode).toBe(0);
		expect(text(second)).toContain("Import run 2 written");
		expect(text(second)).toContain("33 in entries");
		expect(rows(w, "SELECT count(*) FROM entries WHERE archived_at IS NULL")).toBe(33);
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(66);
	});

	it("check: the same file against the last run passes, and writes a report", () => {
		const c = run("check", w);
		expect(c.exitCode).toBe(0);
		expect(text(c)).toContain("Checking the file against import run 2.");
		expect(text(c)).toContain("PASS");
		expect(c.files[0]).toContain("check-report-");
	});
});

describe("run: the mismatch case fails", () => {
	const w = world({ mismatch: true });
	const out = run("run", w);

	it("ends with FAIL, the day, the cents and the entries behind it, and exits 1", () => {
		expect(out.exitCode).toBe(1);
		const t = text(out);
		expect(t).toContain(
			"FAIL: November 2026: 1 day where the balance in the file isn't the balance of the loaded entries.",
		);
		expect(t).toContain("2026-11-20: the file says");
		expect(t).toContain("1234 cents");
		expect(t).toContain("T2 -$221.35");
		expect(t).not.toContain("PASS");
	});

	it("still loads the rows (the check reports; it doesn't decide what to keep) and writes the reports", () => {
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(33);
		expect(readFileSync(out.files[0] ?? "", "utf8")).toContain("FAIL: November 2026");
	});

	it("check exits 1 too", () => {
		expect(run("check", w).exitCode).toBe(1);
	});
});

describe("run: when the check fails", () => {
	it("says plainly that the rows are loaded and what to do, and exits 1", () => {
		const w = world({ mismatch: true });
		const t = text(run("run", w));
		expect(t).toContain("FAIL: the rows ARE loaded in the local database.");
		expect(t).toContain("before you use the app with this data");
		expect(t).toContain("--rollback-on-fail");
	});

	it("with --rollback-on-fail loads nothing, says so, and still reports the check and exits 1", () => {
		const w = world({ mismatch: true });
		const out = run("run", w, ["--rollback-on-fail"]);
		const t = text(out);
		expect(out.exitCode).toBe(1);
		expect(t).toContain("NOTHING was saved to the local database");
		expect(t).toContain("FAIL: November 2026");
		expect(t).not.toContain("the rows ARE loaded");
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(0);
		expect(rows(w, "SELECT count(*) FROM audit_log WHERE table_name = 'import_run'")).toBe(0);
		expect(out.files).toHaveLength(3);
	});

	it("with --rollback-on-fail keeps a run that passes", () => {
		const w = world();
		const out = run("run", w, ["--rollback-on-fail"]);
		expect(out.exitCode).toBe(0);
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(33);
	});
});

describe("options", () => {
	it("refuses an option the command doesn't take, and a stray word, before doing anything", () => {
		const w = world();
		for (const [cmd, argv] of [
			["run", ["--no-wite"]],
			["run", ["extra"]],
			["check", ["--no-write"]],
			["compare", ["--rollback-on-fail"]],
			["fixture", ["--out", "x", "--oops"]],
		] as const) {
			const o = run(cmd, w, [...argv]);
			expect(o.exitCode).toBe(2);
			expect(text(o)).toMatch(/isn't an option of/);
		}
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(0);
	});
	it("takes the folder after --out whatever it is called", () => {
		const dir = tempDir();
		const o = runCommand("fixture", {
			repoRoot: dir,
			argv: ["--mismatch", "--out", join(dir, "--mismatch-folder")],
			shellEnv: {},
			now: NOW,
		});
		expect(o.exitCode).toBe(0);
	});
});

describe("run: preview and the check on an empty database", () => {
	it("--no-write loads nothing, even with no database at all", () => {
		const w = world({ skipDb: true });
		const out = run("run", w, ["--no-write"]);
		expect(out.exitCode).toBe(0);
		expect(text(out)).toContain("Preview only (--no-write): nothing was written to the database.");
		expect(text(out)).toContain("not checked (no database read-back in this report)");
		expect(existsSync(w.db)).toBe(false);
	});
	it("check before any import skips the database part, in words", () => {
		const w = world();
		const out = run("check", w);
		expect(text(out)).toContain("No import has been loaded yet: the database part of the check is skipped.");
		expect(out.exitCode).toBe(0);
	});
});

describe("compare", () => {
	it("writes nothing to the database, reports to the folder, and exits 1 on the deliberate difference", () => {
		const w = world();
		const out = run("compare", w);
		expect(out.exitCode).toBe(1);
		expect(text(out)).toContain("Reconcile compare (a dry run of the app's reconcile; nothing was written)");
		expect(text(out)).toContain("the bank has -$36.00");
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(0);
		expect(rows(w, "SELECT count(*) FROM audit_log")).toBe(0);
		expect(out.files).toHaveLength(1);
		expect(readFileSync(out.files[0] ?? "", "utf8")).toContain("Matched: -$725.00");
	});
	it("needs the bank lines file, because the Sheet keeps no bank lines", () => {
		const out = run("compare", world({ skipBank: true }));
		expect(out.exitCode).toBe(2);
		expect(text(out)).toContain("the Sheet keeps no bank lines");
	});
	it("run without bank lines still loads, and says the compare was not run", () => {
		const out = run("run", world({ skipBank: true }));
		expect(out.exitCode).toBe(0);
		expect(text(out)).toContain("No BANK_LINES_FILE: the reconcile compare was not run");
		expect(text(out)).not.toContain("Reconcile compare (a dry run");
	});
	it("reports bank lines it couldn't read, by line number, and goes on", () => {
		const w = world();
		write(
			join(w.files, "fake-bank-lines.csv"),
			`${readFileSync(join(w.files, "fake-bank-lines.csv"), "utf8")}not a date,thing,-5,posted\n`,
		);
		const out = run("compare", w);
		expect(text(out)).toContain("Note: Bank lines row 29: the date");
		expect(out.exitCode).toBe(1);
	});
});

describe("the guards", () => {
	it.each(["--remote", "--preview", "--database=x", "--env=prod"])(
		"refuses %s before reading anything",
		(flag) => {
			const w = world();
			const out = run("run", w, [flag]);
			expect(out.exitCode).toBe(2);
			expect(text(out)).toContain("only writes to the local database");
			expect(rows(w, "SELECT count(*) FROM entries")).toBe(0);
			expect(existsSync(w.reports)).toBe(false);
		},
	);
	it("refuses while Cloudflare credentials are set in the shell, for every command", () => {
		const w = world();
		for (const cmd of ["run", "check", "compare"] as const) {
			const out = run(cmd, w, [], { CLOUDFLARE_API_TOKEN: "t0ken-value" });
			expect(out.exitCode).toBe(2);
			expect(text(out)).toContain("CLOUDFLARE_API_TOKEN");
			expect(text(out)).not.toContain("t0ken-value");
		}
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(0);
		const fx = runCommand("fixture", {
			repoRoot: w.dir,
			argv: ["--out", join(w.dir, "z")],
			shellEnv: { CF_API_TOKEN: "x" },
			now: NOW,
		});
		expect(fx.exitCode).toBe(2);
	});
	it("refuses a report folder inside a repo", () => {
		const repo = fakeRepo();
		const w = world({ extraEnv: `REPORT_DIR=${join(repo, "reports")}` });
		const out = run("run", w);
		expect(out.exitCode).toBe(2);
		expect(text(out)).toContain("The report folder");
		expect(text(out)).toContain("is inside a git repository");
		expect(existsSync(join(repo, "reports"))).toBe(false);
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(0);
	});
	it.each([
		["IMPORT_FILE", "The import file", "x.xlsx"],
		["HOUSEHOLD_FILE", "The household file", "h.json"],
		["BANK_LINES_FILE", "The bank lines file", "b.csv"],
	])("refuses %s inside a repo", (key, what, name) => {
		const repo = fakeRepo();
		write(join(repo, name), "x");
		const w = world({ extraEnv: `${key}=${join(repo, name)}` });
		const out = run("run", w);
		expect(out.exitCode).toBe(2);
		expect(text(out)).toContain(`${what} (`);
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(0);
	});
	it("never opens anything but a local database file", () => {
		const w = world({ extraEnv: "LOCAL_DB_FILE=postgres://somewhere/db" });
		const out = run("run", w);
		expect(out.exitCode).toBe(2);
		expect(text(out)).toContain("doesn't exist");
	});
});

describe("problems come back in words, with exit code 2", () => {
	it("no env file", () => {
		const out = runCommand("run", {
			repoRoot: "/",
			envFile: join(tempDir(), "missing.env"),
			argv: [],
			shellEnv: {},
			now: NOW,
		});
		expect(out.exitCode).toBe(2);
		expect(text(out)).toContain("There is no env file at");
		expect(text(out)).toContain("import.env.example");
	});
	it("no IMPORT_FILE, or one that doesn't exist", () => {
		const dir = tempDir();
		write(join(dir, "a.env"), "REPORT_DIR=" + join(dir, "r"));
		expect(
			runCommand("run", {
				repoRoot: dir,
				envFile: join(dir, "a.env"),
				argv: [],
				shellEnv: {},
				now: NOW,
			}).lines.join(" "),
		).toContain("IMPORT_FILE isn't set");
		write(join(dir, "b.env"), `IMPORT_FILE=${join(dir, "nope.xlsx")}\nREPORT_DIR=${join(dir, "r")}`);
		expect(
			runCommand("run", {
				repoRoot: dir,
				envFile: join(dir, "b.env"),
				argv: [],
				shellEnv: {},
				now: NOW,
			}).lines.join(" "),
		).toContain("doesn't exist");
	});
	it("a file that isn't a spreadsheet", () => {
		const w = world();
		write(join(w.files, "fake-download.xlsx"), "not a zip");
		const out = run("run", w);
		expect(out.exitCode).toBe(2);
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(0);
	});
	it("a bad household file", () => {
		const w = world();
		write(join(w.files, "fake-household.json"), "{oops");
		expect(text(run("run", w))).toContain("The household file isn't valid JSON.");
	});
	it("a bad IMPORT_AS_OF", () => {
		expect(text(run("run", world({ extraEnv: "IMPORT_AS_OF=yesterday" })))).toContain(
			"IMPORT_AS_OF in the env file must be a day written YYYY-MM-DD.",
		);
	});
	it("an IMPORT_AS_OF changes the day the statuses are read on", () => {
		const w = world({ extraEnv: "IMPORT_AS_OF=2026-12-01" });
		expect(text(run("run", w, ["--no-write"]))).toContain("Download taken on 2026-12-01 (from given)");
	});
	it("a database that isn't migrated", () => {
		const w = world({ skipDb: true });
		write(w.db, "");
		new DatabaseSync(w.db).close();
		const out = run("run", w);
		expect(out.exitCode).toBe(2);
		expect(text(out)).toContain("isn't migrated");
	});
	it("no household file: it still runs, and says what can't be read", () => {
		const w = world();
		write(w.env, readFileSync(w.env, "utf8").replace(/HOUSEHOLD_FILE=.*\n/, ""));
		const out = run("run", w, ["--no-write"]);
		expect(text(out)).toContain("No HOUSEHOLD_FILE in the env file");
	});
});

describe("nothing real in what it prints", () => {
	it("keeps account digits out of the reports (the fake last 4s are only on the accounts rows)", () => {
		const w = world();
		const out = run("run", w);
		const everything = [text(out), ...out.files.map((f) => readFileSync(f, "utf8"))].join("\n");
		expect(everything).not.toMatch(/\b(4401|7702|9903)\b/);
	});
});

describe("a PASS never hides that the database was not checked", () => {
	it("--no-write says PASS (database not checked), never a plain PASS, and still exits 0", () => {
		const w = world({ skipDb: true });
		const out = run("run", w, ["--no-write"]);
		expect(out.exitCode).toBe(0);
		const last = text(out)
			.split("\n")
			.filter((l) => l.startsWith("PASS"));
		expect(last).toHaveLength(1);
		expect(last[0]).toMatch(/^PASS \(database not checked\): /);
		expect(readFileSync(out.files[0] ?? "", "utf8")).toContain("PASS (database not checked)");
	});

	it("check before any import says the same", () => {
		const out = run("check", world());
		expect(out.exitCode).toBe(0);
		expect(text(out)).toContain("PASS (database not checked): ");
		expect(text(out)).not.toMatch(/^PASS: /m);
	});

	it("check after an import is a plain PASS that names what the database held", () => {
		const w = world();
		run("run", w);
		const out = run("check", w);
		expect(text(out)).toMatch(/^PASS: 97 rows/m);
	});
});

describe("a rollback caused by the database's rows, not the file", () => {
	/** A database whose insert has a bug: one imported entry lands on the wrong day. */
	const buggy = (w: World): void => {
		const db = new DatabaseSync(w.db);
		db.exec(
			"CREATE TRIGGER wrong_day AFTER INSERT ON entries WHEN NEW.id LIKE 'imp-%-entry-3' BEGIN UPDATE entries SET date = '2026-10-01' WHERE id = NEW.id; END",
		);
		db.close();
	};

	it("fails with exit 1 and nothing saved, though the file's own check is fine", () => {
		const w = world();
		buggy(w);
		const out = run("run", w, ["--rollback-on-fail"]);
		const t = text(out);
		expect(out.exitCode).toBe(1);
		expect(t).toContain("NOTHING was saved to the local database");
		expect(t).toContain("the database has the day 2026-10-01");
		expect(t).toContain("FAIL: ");
		expect(t).not.toContain("PASS");
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(0);
		expect(readFileSync(out.files[0] ?? "", "utf8")).toContain("FAIL: ");
	});

	it("also fails, with the rows loaded, when the run is not told to roll back", () => {
		const w = world();
		buggy(w);
		const out = run("run", w);
		expect(out.exitCode).toBe(1);
		expect(text(out)).toContain("FAIL: the rows ARE loaded");
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(33);
	});

	it("a failing re-run with --rollback-on-fail leaves the earlier run's rows active, as they were", () => {
		const w = world();
		expect(run("run", w).exitCode).toBe(0);
		buggy(w);
		const out = run("run", w, ["--rollback-on-fail"]);
		expect(out.exitCode).toBe(1);
		expect(text(out)).toContain("NOTHING was saved");
		expect(rows(w, "SELECT count(*) FROM entries WHERE archived_at IS NULL AND id LIKE 'imp-1-%'")).toBe(33);
		expect(rows(w, "SELECT count(*) FROM entries WHERE id LIKE 'imp-2-%'")).toBe(0);
		expect(rows(w, "SELECT count(*) FROM entries WHERE archived_at IS NOT NULL")).toBe(0);
		expect(rows(w, "SELECT count(*) FROM audit_log WHERE table_name = 'import_run'")).toBe(1);
		expect(rows(w, "SELECT count(*) FROM settings WHERE notes LIKE '%[import imp-2]%'")).toBe(0);
	});
});

describe("a re-run that would discard work done in the app", () => {
	it("is refused with exit 1 and a plain message, and changes nothing", () => {
		const w = world();
		expect(run("run", w).exitCode).toBe(0);
		const db = new DatabaseSync(w.db);
		db.exec("UPDATE entries SET updated_at = '2026-12-05T00:00:00.000Z' WHERE id = 'imp-1-entry-2'");
		db.close();
		const out = run("run", w);
		expect(out.exitCode).toBe(1);
		const t = text(out);
		expect(t).toContain("Not re-running");
		expect(t).toContain("1 imported entry was changed in the app after the import.");
		expect(t).toContain("--force-rerun");
		expect(t).toContain("Nothing was changed.");
		expect(out.files).toEqual([]);
		expect(rows(w, "SELECT count(*) FROM entries WHERE archived_at IS NOT NULL")).toBe(0);
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(33);
	});

	it("goes ahead with --force-rerun, and says what it set aside", () => {
		const w = world();
		run("run", w);
		const db = new DatabaseSync(w.db);
		db.exec("UPDATE entries SET updated_at = '2026-12-05T00:00:00.000Z' WHERE id = 'imp-1-entry-2'");
		db.close();
		const out = run("run", w, ["--force-rerun"]);
		expect(out.exitCode).toBe(0);
		expect(text(out)).toContain("Forced re-run (--force-rerun): these were set aside, not deleted");
		expect(text(out)).toContain("1 imported entry was changed in the app after the import.");
		expect(rows(w, "SELECT count(*) FROM entries WHERE archived_at IS NULL")).toBe(33);
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(66);
	});

	it("--force-rerun is an option of run only", () => {
		const w = world();
		for (const cmd of ["check", "compare"] as const) expect(run(cmd, w, ["--force-rerun"]).exitCode).toBe(2);
	});
});

describe("the database is held by another program", () => {
	it("says to stop wrangler dev, changes nothing, and exits 2", () => {
		const w = world();
		const other = new DatabaseSync(w.db);
		other.exec("BEGIN EXCLUSIVE");
		try {
			for (const [cmd, argv] of [
				["run", []],
				["check", []],
			] as const) {
				const out = run(cmd, w, [...argv], {}, 30);
				expect(out.exitCode).toBe(2);
				expect(text(out)).toContain("Stop wrangler dev and try again. Nothing was changed.");
				expect(text(out)).not.toContain("database is locked");
			}
		} finally {
			other.exec("ROLLBACK");
			other.close();
		}
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(0);
		expect(run("run", w).exitCode).toBe(0);
	});
});

describe("the compare cannot pass with nothing compared", () => {
	it("exits 3 when the file keeps no marks, and says so", () => {
		const w = world();
		const plain = fakeSheetDownload();
		const bare = {
			...plain,
			sheets: plain.sheets.map((sheet) => ({
				...sheet,
				cells: new Map(
					[...sheet.cells].map(([k, c]) => {
						const plainCell: Cell = {
							kind: c.kind,
							value: c.value,
							...(c.formula === undefined ? {} : { formula: c.formula }),
							...(c.note === undefined ? {} : { note: c.note }),
						};
						return [k, plainCell];
					}),
				),
			})),
		};
		writeFileSync(join(w.files, "fake-download.xlsx"), writeWorkbook(bare));
		const out = run("compare", w);
		expect(out.exitCode).toBe(3);
		expect(text(out)).toContain("Nothing was compared automatically");
		expect(text(out)).toContain("exit code 3");
	});

	it("says how many bank lines are in the file and how many are accounted for", () => {
		const out = run("compare", world());
		expect(text(out)).toMatch(/Bank lines: \d+ in the file, \d+ accounted for\./);
		const m = /Bank lines: (\d+) in the file, (\d+) accounted for\./.exec(text(out));
		expect(m?.[1]).toBe(m?.[2]);
	});
});

describe("the months the download should hold", () => {
	it("fails the check when a month in the expected range has no tab, and passes when they are all there", () => {
		const gone = run("run", world({ extraEnv: "IMPORT_FIRST_MONTH=2026-09\nIMPORT_LAST_MONTH=2026-12" }), [
			"--no-write",
		]);
		expect(gone.exitCode).toBe(1);
		expect(text(gone)).toContain(
			"No tab for September 2026, in the expected months (September 2026 to December 2026).",
		);
		const fine = run("run", world({ extraEnv: "IMPORT_FIRST_MONTH=2026-10\nIMPORT_LAST_MONTH=2026-12" }), [
			"--no-write",
		]);
		expect(fine.exitCode).toBe(0);
	});

	it("refuses a half-set or malformed range before reading anything", () => {
		const out = run("run", world({ extraEnv: "IMPORT_FIRST_MONTH=2026-09" }), ["--no-write"]);
		expect(out.exitCode).toBe(2);
		expect(text(out)).toContain("go together");
	});
});

describe("run: trimmed to recent months, with the bank file", () => {
	it("loads the month before the download's day and on by default, and adds the older lines as history", () => {
		const w = world({ start: "" });
		const out = run("run", w);
		expect(out.exitCode).toBe(0);
		const t = text(out);
		expect(t).toContain("Loaded from 2026-11 on: 1 older month tab left out (October 2026).");
		expect(t).toContain("Bank file: 27 lines");
		expect(t).toContain("ok   Bank file: 27 in the file, 27 accounted for");
		expect(t).toContain("the database holds what the plan loaded");
		// 19 entries from November and December's tabs, and 14 from the bank file's October lines.
		expect(rows(w, "SELECT count(*) FROM entries WHERE archived_at IS NULL")).toBe(33);
		expect(rows(w, "SELECT count(*) FROM entries WHERE date < '2026-11-01'")).toBe(14);
		expect(
			rows(w, "SELECT count(*) FROM entries WHERE date < '2026-11-01' AND source = 'bank' AND confirmed = 1"),
		).toBe(14);
		expect(rows(w, "SELECT count(*) FROM entries WHERE date < '2026-11-01' AND status = 'posted'")).toBe(14);
	});
	it("takes a start month from the env file", () => {
		const w = world({ start: "2026-12" });
		const t = text(run("run", w));
		expect(t).toContain("Loaded from 2026-12 on: 2 older month tabs left out (October 2026, November 2026).");
		expect(rows(w, "SELECT count(*) FROM entries WHERE date < '2026-12-01'")).toBe(24);
	});
	it("loads every tab with IMPORT_START_MONTH=all, adding nothing the Sheet already has", () => {
		const w = world({ start: "all" });
		const t = text(run("run", w));
		expect(t).not.toContain("older month tab");
		expect(t).not.toContain("isn't written YYYY-MM");
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(33);
	});
	it("trims without a bank file too: the older tabs are just left out", () => {
		const w = world({ start: "", skipBank: true });
		const out = run("run", w);
		expect(out.exitCode).toBe(0);
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(19);
	});
	it("check reads the same run back, and a re-run archives it", () => {
		const w = world({ start: "" });
		run("run", w);
		expect(run("check", w).exitCode).toBe(0);
		const again = run("run", w);
		expect(again.exitCode).toBe(0);
		expect(rows(w, "SELECT count(*) FROM entries WHERE archived_at IS NULL")).toBe(33);
		expect(rows(w, "SELECT count(*) FROM entries")).toBe(66);
	});
	it("compare sets only the start month on against the bank, so the older lines are no differences", () => {
		const w = world({ start: "" });
		const out = run("compare", w);
		expect(text(out)).toContain("Bank lines: 13 in the file, 13 accounted for");
	});
});

describe("a comment thread on a cell", () => {
	it("never reaches the database as a note, and the review list names the cell", () => {
		const w = world({ start: "all" });
		const wb = fakeSheetDownload();
		const thread =
			"[Threaded comment]\n\nYour version of Excel allows you to read this threaded comment.\n\nComment:\n    @pat@example.com please look";
		const edited = {
			...wb,
			sheets: wb.sheets.map((s) => {
				if (s.name !== "November 2026") return s;
				const cells = new Map(s.cells);
				const key = cellKey(2, 6);
				const cell = cells.get(key);
				if (cell !== undefined) cells.set(key, { ...cell, note: thread });
				return { ...s, cells };
			}),
		};
		writeFileSync(join(w.files, "fake-download.xlsx"), writeWorkbook(edited));
		const out = run("run", w);
		expect(text(out)).toContain("November 2026: 1 cell holds a comment thread (F2)");
		const db = new DatabaseSync(w.db);
		try {
			const notes = db
				.prepare("SELECT note FROM entries")
				.all()
				.map((r) => String(Object.values(r)[0]));
			expect(notes.some((n) => n.includes("example.com") || n.includes("Threaded"))).toBe(false);
		} finally {
			db.close();
		}
	});
});
