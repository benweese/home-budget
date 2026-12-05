/**
 * The commands, written so a test can call them: every input (env file, arguments, shell variables, the clock, the
 * repo folder) is passed in, and nothing is printed here: the lines come back. `cli.ts` is the thin wrapper that
 * reads the real shell and prints.
 *
 *   run      read the download, load the local database, then check, review and (with bank lines) compare
 *   check    read the download and say PASS or FAIL against the rows the last run loaded (writes nothing)
 *   compare  the dry-run reconcile compare against the bank lines file (writes nothing to the database)
 *   fixture  write the fake download, household file and bank lines file (fictional) to a folder
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
	buildImportPlan,
	checkText,
	compareText,
	importSummary,
	oneTimeCheck,
	parseBankLines,
	reconcileCompare,
	reviewList,
	reviewText,
	type CheckResult,
	type ExistingFacts,
	type HouseholdFacts,
	type ImportPlan,
	type Workbook,
} from "@home-budget/core/import";
import { isIsoDate, type BankItem } from "@home-budget/core";
import { fakeBankLinesCsv, fakeHousehold, fakeSheetDownload } from "@home-budget/mocks";
import type { DatabaseSync } from "node:sqlite";
import {
	applyPlan,
	findLocalDb,
	ImportRolledBack,
	isLockedError,
	latestRun,
	missingTables,
	openDb,
	readConsistent,
	readCounts,
	readExisting,
	RerunRefused,
	type ApplyResult,
} from "./db.ts";
import {
	assertLocalOnly,
	assertOutsideRepos,
	configFrom,
	DEFAULT_ENV_FILE,
	ensureReportDir,
	parseEnvText,
	type ImportConfig,
} from "./env.ts";
import { parseHousehold } from "./household.ts";
import { writeWorkbook } from "./xlsx-write.ts";
import { readWorkbook } from "./xlsx-read.ts";

export type Command = "run" | "check" | "compare" | "fixture";
export const COMMANDS: readonly Command[] = ["run", "check", "compare", "fixture"];

export interface Context {
	/** The repository folder (where the local database state lives). */
	readonly repoRoot: string;
	/** The env file to read (default: ~/.config/budget-bob/import.env). */
	readonly envFile?: string;
	readonly argv: readonly string[];
	/** The shell's variables (only checked for Cloudflare credentials). */
	readonly shellEnv: Readonly<Record<string, string | undefined>>;
	readonly now: Date;
	/** How long to wait for another program that holds the database (default 5 seconds; a test passes a short one). */
	readonly busyTimeoutMs?: number;
}

export interface Outcome {
	/** 0 = fine, 1 = the check failed (or the compare found a difference), 2 = it couldn't run, 3 = nothing could be compared. */
	readonly exitCode: 0 | 1 | 2 | 3;
	readonly lines: readonly string[];
	/** Report files written (absolute paths). */
	readonly files: readonly string[];
}

/** Without IMPORT_START_MONTH, the import loads the download's month and the one before it. */
export const RECENT_MONTHS = 2;

/** How many items to show per list on the screen; the report file has them all. */
export const SCREEN_LIMIT = 25;

export const stampOf = (now: Date): string =>
	now
		.toISOString()
		.replace(/[:.]/g, "-")
		.replace(/-\d{3}Z$/, "Z");

export function writePrivate(file: string, lines: readonly string[]): void {
	writeFileSync(file, `${lines.join("\n")}\n`, { mode: 0o600 });
	chmodSync(file, 0o600);
}

export interface Loaded {
	readonly config: ImportConfig;
	readonly reportDir: string;
	readonly household: HouseholdFacts;
	readonly bankLines: readonly BankItem[];
	readonly notes: string[];
}

function fail(lines: readonly string[]): Outcome {
	return { exitCode: 2, lines, files: [] };
}

/** Reads the env file and the files it names, after the guards. Throws a plain sentence when something is wrong. */
export function load(ctx: Context, needBankLines: boolean): Loaded {
	assertLocalOnly(ctx.argv, ctx.shellEnv);
	const envFile = ctx.envFile ?? DEFAULT_ENV_FILE;
	if (!existsSync(envFile)) {
		throw new Error(
			`There is no env file at ${envFile}. Copy scripts/import/import.env.example there and fill it in (see docs/import.md).`,
		);
	}
	const parsed = configFrom(parseEnvText(readFileSync(envFile, "utf8")));
	if (parsed.config === undefined) throw new Error(parsed.problems.join(" "));
	const config = parsed.config;
	assertOutsideRepos(config.importFile, "The import file");
	if (!existsSync(config.importFile)) throw new Error(`The import file ${config.importFile} doesn't exist.`);
	const reportDir = ensureReportDir(config.reportDir);
	const notes: string[] = [];

	let household: HouseholdFacts = { people: [] };
	if (config.householdFile === undefined) {
		notes.push(
			"No HOUSEHOLD_FILE in the env file: no people, bank-line words or money movement words, so owners, card lines and transfers can't be read (see docs/import.md).",
		);
	} else {
		assertOutsideRepos(config.householdFile, "The household file");
		if (!existsSync(config.householdFile))
			throw new Error(`The household file ${config.householdFile} doesn't exist.`);
		const h = parseHousehold(readFileSync(config.householdFile, "utf8"));
		if (h.household === undefined) throw new Error(h.problems.join(" "));
		household = h.household;
	}

	let bankLines: BankItem[] = [];
	if (config.bankLinesFile === undefined) {
		if (needBankLines)
			throw new Error(
				"BANK_LINES_FILE isn't set in the env file: the Sheet keeps no bank lines, so the compare needs the CSV file (see docs/import.md).",
			);
		notes.push("No BANK_LINES_FILE: the reconcile compare was not run (the Sheet keeps no bank lines).");
	} else {
		assertOutsideRepos(config.bankLinesFile, "The bank lines file");
		if (!existsSync(config.bankLinesFile))
			throw new Error(`The bank lines file ${config.bankLinesFile} doesn't exist.`);
		const b = parseBankLines(readFileSync(config.bankLinesFile, "utf8"));
		bankLines = b.items;
		for (const p of b.problems) notes.push(p);
	}
	return { config, reportDir, household, bankLines, notes };
}

export function openLocal(ctx: Context, config: ImportConfig): DatabaseSync {
	const db = openDb(findLocalDb(ctx.repoRoot, config.dbFile), ctx.busyTimeoutMs);
	const missing = missingTables(db);
	if (missing.length > 0) {
		db.close();
		throw new Error(
			`The local database isn't migrated (no table: ${missing.join(", ")}). Run npm run db:migrate:local -w @home-budget/worker first.`,
		);
	}
	return db;
}

/** Reads the download (outside any database transaction: it is only a file). */
export function readDownload(loaded: Loaded): Workbook {
	return readWorkbook(readFileSync(loaded.config.importFile));
}

export function planFrom(loaded: Loaded, workbook: Workbook, existing: ExistingFacts): ImportPlan {
	const asOf = loaded.config.asOf;
	if (asOf !== undefined && !isIsoDate(asOf))
		throw new Error("IMPORT_AS_OF in the env file must be a day written YYYY-MM-DD.");
	// Trimmed to recent months unless the env file says otherwise: IMPORT_START_MONTH=all loads every tab.
	const start = loaded.config.startMonth;
	return buildImportPlan({
		workbook,
		household: loaded.household,
		existing,
		bankLines: loaded.bankLines,
		...(start === undefined ? { recentMonths: RECENT_MONTHS } : start === "all" ? {} : { startMonth: start }),
		...(asOf === undefined ? {} : { asOf }),
		...(loaded.config.expectedMonths === undefined ? {} : { expectedMonths: loaded.config.expectedMonths }),
	});
}

function applyWords(a: ApplyResult): string[] {
	const out: string[] = [`Import run ${String(a.run)} written to the local database.`];
	const archived = Object.entries(a.archived).filter(([, n]) => n > 0);
	if (archived.length > 0)
		out.push(
			`The earlier import's rows were archived (never deleted): ${archived.map(([t, n]) => `${String(n)} in ${t}`).join(", ")}.`,
		);
	out.push(
		`Written: ${String(a.settingsWritten)} settings, ${String(a.weeklyWritten)} weekly amounts, ${String(a.peopleAdded)} people, ${String(a.envelopesAdded)} envelopes (the rest are this run's rows).`,
	);
	if (a.forced.length > 0)
		out.push(
			"Forced re-run (--force-rerun): these were set aside, not deleted (the earlier rows are archived):",
			...a.forced.map((f) => `  ${f}`),
		);
	for (const k of a.kept) out.push(`Kept: ${k}`);
	for (const s of a.stale) out.push(`Left: ${s}`);
	return out;
}

/** Runs one command. Never throws for a problem a person can fix: it comes back as lines with exit code 2. */
export function runCommand(cmd: Command, ctx: Context): Outcome {
	try {
		assertLocalOnly(ctx.argv, ctx.shellEnv);
		assertKnownOptions(cmd, ctx.argv);
		if (cmd === "fixture") return fixture(ctx);
		return cmd === "run" ? doRun(ctx) : cmd === "check" ? doCheck(ctx) : doCompare(ctx);
	} catch (e) {
		if (isLockedError(e))
			return fail([
				"The local database is in use by another program (is wrangler dev running?). Stop wrangler dev and try again. Nothing was changed.",
			]);
		if (e instanceof Error) return fail([e.message]);
		return fail(["The import stopped for a reason it couldn't name."]);
	}
}

/** The options each command takes; anything else is refused (a mistyped option must not run as if it were fine). */
function optionsOf(cmd: Command): readonly string[] {
	switch (cmd) {
		case "run":
			return ["--no-write", "--rollback-on-fail", "--force-rerun"];
		case "fixture":
			return ["--out", "--mismatch"];
		default:
			return [];
	}
}

function assertKnownOptions(cmd: Command, argv: readonly string[]): void {
	const allowed = optionsOf(cmd);
	argv.forEach((a, i) => {
		if (cmd === "fixture" && argv.at(i - 1) === "--out" && i > 0) return; // the folder
		if (!allowed.includes(a))
			throw new Error(
				`${a} isn't an option of "${cmd}"${allowed.length > 0 ? ` (it takes ${allowed.join(", ")})` : " (it takes none)"}.`,
			);
	});
}

function doRun(ctx: Context): Outcome {
	const loaded = load(ctx, false);
	const preview = ctx.argv.includes("--no-write");
	const rollback = ctx.argv.includes("--rollback-on-fail");
	const stamp = stampOf(ctx.now);
	const workbook = readDownload(loaded);
	let db: DatabaseSync | undefined;
	try {
		db = preview ? undefined : openLocal(ctx, loaded.config);
		const lines: string[] = [];
		// What the transaction saw: the plan it built, and the check it ran on the rows it had just written.
		const seen: { plan?: ImportPlan; check?: CheckResult } = {};
		let rolledBack = false;
		let plan: ImportPlan;
		if (db) {
			try {
				const applied = applyPlan(
					db,
					(existing) => {
						seen.plan = planFrom(loaded, workbook, existing);
						return seen.plan;
					},
					ctx.now,
					{
						forceRerun: ctx.argv.includes("--force-rerun"),
						keep: (d, a) => {
							const c = oneTimeCheck(a.plan, readCounts(d, a.run));
							seen.check = c;
							return !rollback || c.pass;
						},
					},
				);
				plan = applied.plan;
				lines.push(...applyWords(applied), "");
			} catch (e) {
				if (e instanceof RerunRefused)
					return {
						exitCode: 1,
						lines: [
							"Not re-running: the earlier import has been changed in the app since it was loaded.",
							...e.reasons.map((r) => `  ${r}`),
							"A re-run archives the earlier import's rows, so these would no longer be live. Nothing was changed.",
							"If that is what you want, run it again with --force-rerun (nothing is deleted: the old rows are archived, and the run says what it set aside).",
						],
						files: [],
					};
				if (!(e instanceof ImportRolledBack) || seen.plan === undefined) throw e;
				plan = seen.plan;
				rolledBack = true;
				lines.push(
					"The check failed and --rollback-on-fail was given, so NOTHING was saved to the local database.",
					"",
				);
			}
		} else {
			plan = planFrom(loaded, workbook, { people: [], envelopes: [] });
			lines.push("Preview only (--no-write): nothing was written to the database.", "");
		}
		// The check that was run on the database rows (also after a rollback: it is the one that failed), or the file alone.
		const check = seen.check ?? oneTimeCheck(plan);
		const review = reviewList(plan, loaded.household, loaded.bankLines);
		const compare =
			loaded.bankLines.length > 0
				? reconcileCompare({ plan, household: loaded.household, bankLines: loaded.bankLines })
				: undefined;

		const full = { limit: 0 };
		const screen = { limit: SCREEN_LIMIT };
		const files: string[] = [];
		const out = (name: string, body: readonly string[]): void => {
			const file = join(loaded.reportDir, `${name}-${stamp}.txt`);
			writePrivate(file, body);
			files.push(file);
		};
		out("import-report", [...importSummary(plan, full), "", ...checkText(check, full)]);
		out("review-list", reviewText(review, full));
		if (compare) out("compare-report", compareText(compare, full));

		lines.push(...importSummary(plan, screen), "", ...reviewText(review, screen), "");
		if (compare) lines.push(...compareText(compare, screen), "");
		for (const n of loaded.notes) lines.push(`Note: ${n}`);
		lines.push("", ...checkText(check, screen));
		if (db && !check.pass && !rolledBack)
			lines.push(
				"",
				"FAIL: the rows ARE loaded in the local database. Fix the cause and run again (a run archives the earlier one) before you use the app with this data; or add --rollback-on-fail to load nothing when the check fails.",
			);
		lines.push("", `Full reports (only you can read them): ${loaded.reportDir}`);
		return { exitCode: check.pass ? 0 : 1, lines, files };
	} finally {
		db?.close();
	}
}

function doCheck(ctx: Context): Outcome {
	const loaded = load(ctx, false);
	const workbook = readDownload(loaded);
	let db: DatabaseSync | undefined;
	try {
		db = openLocal(ctx, loaded.config);
		const open = db;
		const { run, check } = readConsistent(open, () => {
			const plan = planFrom(loaded, workbook, readExisting(open));
			const run = latestRun(open);
			return { run, check: oneTimeCheck(plan, run === 0 ? undefined : readCounts(open, run)) };
		});
		const lines = [
			run === 0
				? "No import has been loaded yet: the database part of the check is skipped."
				: `Checking the file against import run ${String(run)}.`,
			"",
			...checkText(check, { limit: SCREEN_LIMIT }),
		];
		const file = join(loaded.reportDir, `check-report-${stampOf(ctx.now)}.txt`);
		writePrivate(file, checkText(check, { limit: 0 }));
		lines.push("", `Full report (only you can read it): ${file}`);
		return { exitCode: check.pass ? 0 : 1, lines, files: [file] };
	} finally {
		db?.close();
	}
}

function doCompare(ctx: Context): Outcome {
	const loaded = load(ctx, true);
	const plan = planFrom(loaded, readDownload(loaded), { people: [], envelopes: [] });
	const compare = reconcileCompare({ plan, household: loaded.household, bankLines: loaded.bankLines });
	const file = join(loaded.reportDir, `compare-report-${stampOf(ctx.now)}.txt`);
	writePrivate(file, compareText(compare, { limit: 0 }));
	const nothingCompared = !compare.hasMarks;
	const lines = [
		...compareText(compare, { limit: SCREEN_LIMIT }),
		...(nothingCompared
			? [
					"Nothing was compared automatically: the file keeps no marks on the cells, so there is no Sheet outcome to set the app's beside (exit code 3). Read the list above against the Sheet.",
				]
			: []),
		...loaded.notes.map((n) => `Note: ${n}`),
		"",
		`Full report (only you can read it): ${file}`,
	];
	// Nothing may go missing: a difference or bank lines that don't add up is 1; no marks to compare with is 3.
	const exitCode = compare.differences.length > 0 || !compare.reconciled ? 1 : nothingCompared ? 3 : 0;
	return { exitCode, lines, files: [file] };
}

/** The household file's JSON for the fake household (the shape `household.example.json` shows). */
export function householdFileJson(h: HouseholdFacts): string {
	const { moneyMovements, ...rest } = h;
	return `${JSON.stringify(
		{
			...rest,
			...(moneyMovements === undefined
				? {}
				: {
						moneyMovements: moneyMovements.map((m) => ({
							match: m.match,
							...(m.moneyIn === undefined ? {} : { in: m.moneyIn }),
							...(m.moneyOut === undefined ? {} : { out: m.moneyOut }),
							...(m.personId === undefined ? {} : { person: m.personId }),
						})),
					}),
		},
		null,
		2,
	)}\n`;
}

function fixture(ctx: Context): Outcome {
	assertLocalOnly(ctx.argv, ctx.shellEnv);
	const at = ctx.argv.indexOf("--out");
	const out = at === -1 ? undefined : ctx.argv[at + 1];
	if (out === undefined || out === "")
		return fail([
			"Give the folder to write the fake files into: npm run import:fixture -- --out <folder> [--mismatch]",
		]);
	const dir = resolve(out);
	assertOutsideRepos(dir, "The fixture folder");
	mkdirSync(dir, { recursive: true });
	const mismatch = ctx.argv.includes("--mismatch");
	const files = [
		[
			join(dir, mismatch ? "fake-download-mismatch.xlsx" : "fake-download.xlsx"),
			writeWorkbook(fakeSheetDownload({ mismatch })),
		],
		[join(dir, "fake-household.json"), Buffer.from(householdFileJson(fakeHousehold()))],
		[join(dir, "fake-bank-lines.csv"), Buffer.from(fakeBankLinesCsv())],
	] as const;
	for (const [file, data] of files) {
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, data);
	}
	return {
		exitCode: 0,
		lines: ["Fake (fictional) files written:", ...files.map(([f]) => `  ${f}`)],
		files: files.map(([f]) => f),
	};
}
