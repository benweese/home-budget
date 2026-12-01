/**
 * Where the import finds its file and where it puts its reports, and the guards that keep both away from git and
 * keep the run on this computer. Real files and real reports live outside every repository; nothing here reads or
 * writes inside one.
 */

import { chmodSync, existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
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
	return {
		config: {
			importFile: expandHome(importFile),
			...(bank === undefined ? {} : { bankLinesFile: bank }),
			...(household === undefined ? {} : { householdFile: household }),
			reportDir: optional("REPORT_DIR") ?? DEFAULT_REPORT_DIR,
			...(asOf === undefined || asOf === "" ? {} : { asOf }),
			...(db === undefined ? {} : { dbFile: db }),
		},
		problems,
	};
}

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

/** Creates the report folder (mode 0700) once it is known to be outside every repo. */
export function ensureReportDir(dir: string): string {
	assertOutsideRepos(dir, "The report folder");
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	chmodSync(dir, 0o700);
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
