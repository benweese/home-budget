import { mkdirSync, statSync } from "node:fs";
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
	it("tightens a report folder that already exists", () => {
		const dir = tempDir();
		ensureReportDir(dir);
		expect(statSync(dir).mode & 0o777).toBe(0o700);
	});
});
