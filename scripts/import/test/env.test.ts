import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	assertLocalOnly,
	assertOutsideRepos,
	configFrom,
	DEFAULT_REPORT_DIR,
	ensureReportDir,
	expandHome,
	gitRootOf,
	parseEnvText,
	REPORT_MARKER,
} from "../src/env.ts";
import { fakeRepo, tempDir } from "./helpers.ts";

describe("parseEnvText", () => {
	it("reads KEY=value lines, comments, blank lines and one pair of quotes", () => {
		const text = `# a comment\n\nIMPORT_FILE=/x/y.xlsx\nREPORT_DIR = "/r d"\nBANK_LINES_FILE='/b.csv'\nbad key=1\nlower=2\nEMPTY=\n=3\nQ="a\n`;
		expect(parseEnvText(text)).toEqual({
			IMPORT_FILE: "/x/y.xlsx",
			REPORT_DIR: "/r d",
			BANK_LINES_FILE: "/b.csv",
			EMPTY: "",
			Q: '"a',
		});
	});
	it("keeps an equals sign inside a value and reads CRLF", () => {
		expect(parseEnvText("A=b=c\r\nB=d\r\n")).toEqual({ A: "b=c", B: "d" });
	});
});

describe("configFrom", () => {
	it("needs IMPORT_FILE, and not the placeholder from the example file", () => {
		expect(configFrom({}).problems).toEqual([
			"IMPORT_FILE isn't set: put the path of the downloaded .xlsx in the env file.",
		]);
		expect(configFrom({ IMPORT_FILE: "" }).config).toBeUndefined();
		expect(configFrom({ IMPORT_FILE: "/path/to/spreadsheet-download.xlsx" }).config).toBeUndefined();
	});
	it("takes the optional paths, ignores placeholders, and defaults the report folder", () => {
		const { config, problems } = configFrom({
			IMPORT_FILE: "/a.xlsx",
			HOUSEHOLD_FILE: "/path/to/household.json",
			BANK_LINES_FILE: "/b.csv",
			IMPORT_AS_OF: "2026-01-31",
			LOCAL_DB_FILE: "/d.sqlite",
		});
		expect(problems).toEqual([]);
		expect(config).toEqual({
			importFile: "/a.xlsx",
			bankLinesFile: "/b.csv",
			reportDir: DEFAULT_REPORT_DIR,
			asOf: "2026-01-31",
			dbFile: "/d.sqlite",
		});
		expect(configFrom({ IMPORT_FILE: "/a.xlsx", REPORT_DIR: "/reports" }).config?.reportDir).toBe("/reports");
	});
	it("expands ~ to the home folder", () => {
		expect(expandHome("~/x")).toBe(join(homedir(), "x"));
		expect(expandHome("~")).toBe(homedir());
		expect(expandHome("/~/x")).toBe("/~/x");
		expect(configFrom({ IMPORT_FILE: "~/d.xlsx" }).config?.importFile).toBe(join(homedir(), "d.xlsx"));
	});
	it("keeps the reports in the config folder, outside every repo, by default", () => {
		expect(DEFAULT_REPORT_DIR).toBe(join(homedir(), ".config", "budget-bob", "reports"));
	});
});

describe("assertLocalOnly", () => {
	it("allows an ordinary run", () => {
		expect(() => {
			assertLocalOnly(["--no-write", "--out", "x"], { PATH: "/bin", HOME: "/h" });
		}).not.toThrow();
	});
	it.each(["--remote", "--preview", "--env=production", "--account", "--database=prod", "--d1"])(
		"refuses %s",
		(flag) => {
			expect(() => {
				assertLocalOnly([flag], {});
			}).toThrow(/only writes to the local database/);
		},
	);
	it.each([
		"CLOUDFLARE_API_TOKEN",
		"CLOUDFLARE_ACCOUNT_ID",
		"CF_API_TOKEN",
		"CLOUDFLARE_API_KEY",
		"CLOUDFLARE_EMAIL",
		"CF_ACCOUNT_ID",
		"WRANGLER_API_TOKEN",
		"CLOUDFLARE_R2_KEY",
		"CF_ZONE_ID",
		"WRANGLER_SEND_METRICS",
	])("refuses when %s is set, naming it but never its value", (name) => {
		let message = "";
		try {
			assertLocalOnly([], { [name]: "secret-value-123" });
		} catch (e) {
			message = e instanceof Error ? e.message : "";
		}
		expect(message).toContain(name);
		expect(message).not.toContain("secret-value-123");
	});
	it("names every such variable that is set, in order, and ignores look-alikes", () => {
		expect(() => {
			assertLocalOnly([], { CF_B: "1", CLOUDFLARE_A: "1", NOT_CLOUDFLARE_X: "1", MYCF_Y: "1" });
		}).toThrow(/\(CF_B, CLOUDFLARE_A\)/);
		expect(() => {
			assertLocalOnly([], { NOT_CLOUDFLARE_X: "1", MYCF_Y: "1", WRANGLER: "1" });
		}).not.toThrow();
	});
	it("treats an empty variable as not set", () => {
		expect(() => {
			assertLocalOnly([], { CLOUDFLARE_API_TOKEN: "" });
		}).not.toThrow();
	});
});

describe("keeping files out of repositories", () => {
	it("finds the git folder above a path, even for a path that doesn't exist yet", () => {
		const repo = fakeRepo();
		mkdirSync(join(repo, "a", "b"), { recursive: true });
		expect(gitRootOf(join(repo, "a", "b", "file.xlsx"))).toBe(gitRootOf(repo));
		expect(gitRootOf(join(repo, "new", "deeper", "file"))).toBeDefined();
		expect(gitRootOf(join(tempDir(), "x"))).toBeUndefined();
	});
	it("refuses a path inside a repo, in words", () => {
		const repo = fakeRepo();
		expect(() => {
			assertOutsideRepos(join(repo, "download.xlsx"), "The import file");
		}).toThrow(/^The import file \(.*\) is inside a git repository/);
		expect(() => {
			assertOutsideRepos(join(tempDir(), "download.xlsx"), "The import file");
		}).not.toThrow();
	});
	it("makes the report folder with mode 0700, and never inside a repo", () => {
		const dir = join(tempDir(), "x", "reports");
		expect(ensureReportDir(dir)).toBe(dir);
		expect(statSync(dir).mode & 0o777).toBe(0o700);
		expect(() => ensureReportDir(join(fakeRepo(), "reports"))).toThrow(/inside a git repository/);
	});
	it("keeps using, and tightens, a folder an earlier run made", () => {
		const dir = join(tempDir(), "reports");
		ensureReportDir(dir);
		expect(existsSync(join(dir, REPORT_MARKER))).toBe(true);
		chmodSync(dir, 0o755);
		expect(ensureReportDir(dir)).toBe(dir);
		expect(statSync(dir).mode & 0o777).toBe(0o700);
	});
	it("uses an existing empty private folder, and marks it as its own", () => {
		const dir = tempDir();
		chmodSync(dir, 0o700);
		expect(ensureReportDir(dir)).toBe(dir);
		expect(existsSync(join(dir, REPORT_MARKER))).toBe(true);
		expect(statSync(dir).mode & 0o777).toBe(0o700);
	});
	it("refuses, and never chmods, an existing folder that holds files it didn't make", () => {
		const dir = tempDir();
		writeFileSync(join(dir, "holiday-photos.txt"), "x");
		chmodSync(dir, 0o755);
		expect(() => ensureReportDir(dir)).toThrow(/holds files this tool didn't make/);
		expect(statSync(dir).mode & 0o777).toBe(0o755);
		expect(existsSync(join(dir, REPORT_MARKER))).toBe(false);
	});
	it("refuses, and never chmods, an existing empty folder other people can read", () => {
		const dir = tempDir();
		chmodSync(dir, 0o755);
		expect(() => ensureReportDir(dir)).toThrow(/can be read by other people/);
		expect(statSync(dir).mode & 0o777).toBe(0o755);
		expect(readdirSync(dir)).toEqual([]);
	});
	it("refuses a path that is a file", () => {
		const file = join(tempDir(), "f");
		writeFileSync(file, "x");
		expect(() => ensureReportDir(file)).toThrow(/isn't a folder/);
	});
});

describe("the months the download should hold", () => {
	const base = { IMPORT_FILE: "/x/y.xlsx" };
	it("reads a first and last month", () => {
		expect(
			configFrom({ ...base, IMPORT_FIRST_MONTH: "2025-09", IMPORT_LAST_MONTH: "2026-12" }).config
				?.expectedMonths,
		).toEqual({ from: "2025-09", to: "2026-12" });
		expect(configFrom(base).config?.expectedMonths).toBeUndefined();
		expect(
			configFrom({ ...base, IMPORT_FIRST_MONTH: "2026-03", IMPORT_LAST_MONTH: "2026-03" }).config
				?.expectedMonths,
		).toEqual({ from: "2026-03", to: "2026-03" });
	});
	it.each([
		[{ IMPORT_FIRST_MONTH: "2025-09" }, "go together"],
		[{ IMPORT_LAST_MONTH: "2025-09" }, "go together"],
		[{ IMPORT_FIRST_MONTH: "2025-13", IMPORT_LAST_MONTH: "2026-01" }, "YYYY-MM"],
		[{ IMPORT_FIRST_MONTH: "Sep 2025", IMPORT_LAST_MONTH: "2026-01" }, "YYYY-MM"],
		[{ IMPORT_FIRST_MONTH: "2026-02", IMPORT_LAST_MONTH: "2026-01" }, "is after"],
		[{ IMPORT_FIRST_MONTH: "2000-01", IMPORT_LAST_MONTH: "2026-01" }, "more than 120 months"],
	])("refuses %j", (extra, words) => {
		const r = configFrom({ ...base, ...extra });
		expect(r.config).toBeUndefined();
		expect(r.problems.join(" ")).toContain(words);
	});
	it("allows exactly 120 months", () => {
		expect(
			configFrom({ ...base, IMPORT_FIRST_MONTH: "2016-01", IMPORT_LAST_MONTH: "2025-12" }).config,
		).toBeDefined();
		expect(
			configFrom({ ...base, IMPORT_FIRST_MONTH: "2016-01", IMPORT_LAST_MONTH: "2026-01" }).config,
		).toBeUndefined();
	});
});

describe("the start month", () => {
	const base = { IMPORT_FILE: "/x/y.xlsx" };
	it("reads a month, or all, in any case, and leaves it unset when absent", () => {
		expect(configFrom({ ...base, IMPORT_START_MONTH: "2026-11" }).config?.startMonth).toBe("2026-11");
		expect(configFrom({ ...base, IMPORT_START_MONTH: " ALL " }).config?.startMonth).toBe("all");
		expect(configFrom(base).config?.startMonth).toBeUndefined();
		expect(configFrom({ ...base, IMPORT_START_MONTH: "" }).config?.startMonth).toBeUndefined();
	});
	it.each(["2026-13", "Nov 2026", "2026-1", "latest"])("refuses %j", (value) => {
		const r = configFrom({ ...base, IMPORT_START_MONTH: value });
		expect(r.config).toBeUndefined();
		expect(r.problems.join(" ")).toContain("IMPORT_START_MONTH");
	});
});
