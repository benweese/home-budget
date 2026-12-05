/**
 * Where the import finds its file and where it puts its reports, and the guards that keep both away from git and
 * keep the run on this computer. Real files and real reports live outside every repository; nothing here reads or
 * writes inside one.
 */

import {
	chmodSync,
	existsSync,
	mkdirSync,
	readdirSync,
	realpathSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const DEFAULT_ENV_FILE = join(homedir(), ".config", "budget-bob", "import.env");
export const DEFAULT_REPORT_DIR = join(homedir(), ".config", "budget-bob", "reports");

const valueOf = (env: Readonly<Record<string, string | undefined>>, key: string): string | undefined =>
	Object.entries(env).find(([k]) => k === key)?.[1];

/** KEY=value lines; `#` starts a comment; one pair of quotes around a value is dropped. */
export function parseEnvText(text: string): Record<string, string> {
	const pairs: [string, string][] = [];
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (line === "" || line.startsWith("#")) continue;
		const eq = line.indexOf("=");
		if (eq < 1) continue;
		const key = line.slice(0, eq).trim();
		let value = line.slice(eq + 1).trim();
		if (
			value.length >= 2 &&
			(value.startsWith('"') || value.startsWith("'")) &&
			value.endsWith(value[0] ?? "")
		)
			value = value.slice(1, -1);
		if (/^[A-Z][A-Z0-9_]*$/.test(key)) pairs.push([key, value]);
	}
	return Object.fromEntries(pairs);
}

/** `~/x` → the home folder's x. */
export const expandHome = (p: string): string =>
	p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p;

export interface ImportConfig {
	readonly importFile: string;
	readonly bankLinesFile?: string;
	readonly householdFile?: string;
	readonly reportDir: string;
	/** The day the download was taken, when the file doesn't say. */
	readonly asOf?: string;
	/** A local database file, when the default can't be found. */
	readonly dbFile?: string;
	/** The months the download should have a tab for (`YYYY-MM`, first and last), when the household says so. */
	readonly expectedMonths?: { readonly from: string; readonly to: string };
	/** The first month to load (`YYYY-MM`); undefined = the last two months up to the download's day; `all` = every tab. */
	readonly startMonth?: string;
}

/** Reads the settings from an env file's text (and nothing else: no environment variables are consulted). */
export function configFrom(env: Record<string, string>): { config?: ImportConfig; problems: string[] } {
	const problems: string[] = [];
	const importFile = env["IMPORT_FILE"];
	if (importFile === undefined || importFile === "" || importFile.includes("/path/to/")) {
		problems.push("IMPORT_FILE isn't set: put the path of the downloaded .xlsx in the env file.");
	}
	if (problems.length > 0 || importFile === undefined) return { problems };
	const optional = (key: string): string | undefined => {
		const v = valueOf(env, key);
		return v === undefined || v === "" || v.includes("/path/to/") ? undefined : expandHome(v);
	};
	const bank = optional("BANK_LINES_FILE");
	const household = optional("HOUSEHOLD_FILE");
	const asOf = env["IMPORT_AS_OF"];
	const db = optional("LOCAL_DB_FILE");
	const first = (env["IMPORT_FIRST_MONTH"] ?? "").trim();
	const last = (env["IMPORT_LAST_MONTH"] ?? "").trim();
	const month = /^\d{4}-(0[1-9]|1[0-2])$/;
	if ((first === "") !== (last === ""))
		problems.push("IMPORT_FIRST_MONTH and IMPORT_LAST_MONTH go together: set both, or neither.");
	else if (first !== "" && (!month.test(first) || !month.test(last)))
		problems.push("IMPORT_FIRST_MONTH and IMPORT_LAST_MONTH must be months written YYYY-MM (like 2025-09).");
	else if (first !== "" && first > last) problems.push("IMPORT_FIRST_MONTH is after IMPORT_LAST_MONTH.");
	else if (first !== "" && monthsBetween(first, last) > 120)
		problems.push("IMPORT_FIRST_MONTH to IMPORT_LAST_MONTH is more than 120 months: check the two.");
	const start = (env["IMPORT_START_MONTH"] ?? "").trim().toLowerCase();
	if (start !== "" && start !== "all" && !month.test(start))
		problems.push("IMPORT_START_MONTH must be a month written YYYY-MM (like 2026-11), or all.");
	if (problems.length > 0) return { problems };
	return {
		config: {
			importFile: expandHome(importFile),
			...(bank === undefined ? {} : { bankLinesFile: bank }),
			...(household === undefined ? {} : { householdFile: household }),
			reportDir: optional("REPORT_DIR") ?? DEFAULT_REPORT_DIR,
			...(asOf === undefined || asOf === "" ? {} : { asOf }),
			...(db === undefined ? {} : { dbFile: db }),
			...(first === "" ? {} : { expectedMonths: { from: first, to: last } }),
			...(start === "" ? {} : { startMonth: start }),
		},
		problems,
	};
}

const monthsBetween = (from: string, to: string): number =>
	(Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5)) - Number(from.slice(5)) + 1;

/** The nearest folder at or above `path` that is inside a git working tree (has a `.git`), or undefined. */
export function gitRootOf(path: string): string | undefined {
	let dir = resolve(path);
	while (!existsSync(dir)) {
		const up = dirname(dir);
		if (up === dir) return undefined;
		dir = up;
	}
	dir = realpathSync(dir);
	if (!statSync(dir).isDirectory()) dir = dirname(dir);
	for (;;) {
		if (existsSync(join(dir, ".git"))) return dir;
		const up = dirname(dir);
		if (up === dir) return undefined;
		dir = up;
	}
}

/** Throws unless `path` is outside every git working tree: a real download or a report must never sit in a repo. */
export function assertOutsideRepos(path: string, what: string): void {
	const root = gitRootOf(path);
	if (root !== undefined) {
		throw new Error(
			`${what} (${path}) is inside a git repository (${root}). Real files and reports stay outside every repo: move it, then try again.`,
		);
	}
}

/** The file the tool leaves in a report folder it made, so a later run knows the folder is its own. */
export const REPORT_MARKER = ".budget-bob-import-reports";

/**
 * Makes the report folder (mode 0700) once it is known to be outside every repo. Only a folder this tool made is ever
 * changed: one that already exists must be one an earlier run made (it holds the marker file), or be empty and
 * already private. A folder with other things in it (a home folder, a downloads folder) is refused, never chmodded.
 */
export function ensureReportDir(dir: string): string {
	assertOutsideRepos(dir, "The report folder");
	if (existsSync(dir)) {
		if (!statSync(dir).isDirectory()) throw new Error(`The report folder ${dir} isn't a folder.`);
		if (existsSync(join(dir, REPORT_MARKER))) {
			chmodSync(dir, 0o700);
			return dir;
		}
		if (readdirSync(dir).length > 0)
			throw new Error(
				`The report folder ${dir} already exists and holds files this tool didn't make, so it won't write reports into it or change who can read it. Set REPORT_DIR to a new or empty folder.`,
			);
		if ((statSync(dir).mode & 0o077) !== 0)
			throw new Error(
				`The report folder ${dir} already exists, is empty, and can be read by other people on this computer. Make it private (chmod 700) or set REPORT_DIR to a new folder; the tool only changes folders it makes itself.`,
			);
		writeFileSync(
			join(dir, REPORT_MARKER),
			"Reports made by the history import. Only you can read this folder.\n",
			{
				mode: 0o600,
			},
		);
		return dir;
	}
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	chmodSync(dir, 0o700);
	writeFileSync(
		join(dir, REPORT_MARKER),
		"Reports made by the history import. Only you can read this folder.\n",
		{
			mode: 0o600,
		},
	);
	return dir;
}

/** Variables that carry Cloudflare credentials or settings: anything named for Cloudflare, its old CLI or Wrangler. */
const CLOUD_VAR = /^(CLOUDFLARE_|CF_|WRANGLER_)/;

/**
 * The import only ever opens the local database file. This refuses anything that points elsewhere: a remote or
 * preview flag, and any Cloudflare credentials in the environment (so a shell set up for deploys can't be used by
 * mistake). There is no option to switch it off.
 */
export function assertLocalOnly(
	argv: readonly string[],
	env: Readonly<Record<string, string | undefined>>,
): void {
	const bad = argv.find((a) => /^--(remote|preview|env|account|database|d1)(=|$)/.test(a));
	if (bad !== undefined)
		throw new Error(`${bad} isn't allowed: the import only writes to the local database on this computer.`);
	const set = Object.entries(env)
		.filter(([k, v]) => CLOUD_VAR.test(k) && (v ?? "") !== "")
		.map(([k]) => k)
		.sort();
	if (set.length > 0) {
		throw new Error(
			`Cloudflare credentials are set in this shell (${set.join(", ")}). The import never touches Cloudflare; run it without them, for example: env ${set.map((k) => `-u ${k}`).join(" ")} npm run import:run`,
		);
	}
}
