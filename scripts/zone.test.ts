import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import {
	changedFiles,
	formatSummary,
	globToRegExp,
	parseZoneMap,
	summarize,
	zoneOf,
	type ZoneRow,
} from "./zone-lib.ts";

const map: ZoneRow[] = [
	{ zone: "red", pattern: "db/**", why: "data" },
	{ zone: "red", pattern: "src/{a,b}.ts", why: "money" },
	{ zone: "yellow", pattern: "src/**", why: "code" },
	{ zone: "green", pattern: "docs/**", why: "docs" },
	{ zone: "green", pattern: "src/pages/**", why: "pages" },
	{ zone: "green", pattern: "*.md", why: "notes" },
];

describe("globToRegExp", () => {
	test.each([
		["db/**", "db/x/y.sql", true],
		["db/**", "db", false],
		["db/**", "dbx/y.sql", false],
		["src/*.ts", "src/a.ts", true],
		["src/*.ts", "src/deep/a.ts", false],
		["src/**/a.ts", "src/a.ts", true],
		["src/**/a.ts", "src/x/y/a.ts", true],
		["src/{a,b}.ts", "src/b.ts", true],
		["src/{a,b}.ts", "src/c.ts", false],
		["a.b", "axb", false],
		["x,y", "x,y", true],
		["x,y", "x", false],
	])("%s on %s is %s", (pattern, file, expected) => {
		expect(globToRegExp(pattern).test(file)).toBe(expected);
	});
});

describe("a pattern with a { and no }", () => {
	test("is refused with a message naming the pattern", () => {
		expect(() => globToRegExp("src/{a,b.ts")).toThrow('"src/{a,b.ts" has a { without its }');
	});
});

describe("zoneOf and summarize", () => {
	test("the highest matching row wins, whatever the order", () => {
		expect(zoneOf("src/a.ts", map).zone).toBe("red");
		expect(zoneOf("src/a.ts", [...map].reverse()).zone).toBe("red");
		// A green row inside a yellow folder never lowers it.
		expect(zoneOf("src/pages/X.tsx", map).zone).toBe("yellow");
	});

	test("a path no row matches is yellow and unmapped", () => {
		const z = zoneOf("elsewhere/x.ts", map);
		expect(z).toMatchObject({ zone: "yellow", mapped: false, rows: [] });
	});

	test("the pull request's zone is the highest of its files; no files is green", () => {
		expect(summarize(["docs/a.md", "src/a.ts"], map).zone).toBe("red");
		expect(summarize(["docs/a.md", "src/c.ts"], map).zone).toBe("yellow");
		expect(summarize(["docs/a.md", "README.md"], map).zone).toBe("green");
		expect(summarize([], map).zone).toBe("green");
	});

	test("the summary lists each file under its zone and names unmapped paths", () => {
		const text = formatSummary(summarize(["db/0001.sql", "docs/a.md", "odd/file.ts"], map));
		expect(text).toContain("Zone: red");
		expect(text).toContain("- `db/0001.sql`: data");
		expect(text).toContain("- `docs/a.md`: docs");
		expect(text).toContain("Not on the map (counted as yellow): `odd/file.ts`");
	});
});

describe("parseZoneMap", () => {
	test("reads only table rows that start with a zone and a pattern in backticks", () => {
		const rows = parseZoneMap(
			[
				"| Zone | Pattern | Why |",
				"| ---- | ------- | --- |",
				"| red | `a/**` | because |",
				"| yellow | no backticks | x |",
				"| purple | `b` | x |",
				"text | red | `c` | x |",
				"|  green  |  `d.md`  |  fine  |",
			].join("\n"),
		);
		expect(rows).toEqual([
			{ zone: "red", pattern: "a/**", why: "because" },
			{ zone: "green", pattern: "d.md", why: "fine" },
		]);
	});
});

// ---------------------------------------------------------------------------------------------------------------------
// The real map.

const root = join(import.meta.dirname, "..");
const real = parseZoneMap(readFileSync(join(root, "docs", "ZONES.md"), "utf8"));
const tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
	cwd: root,
	encoding: "utf8",
})
	.split("\n")
	.filter((line) => line !== "");

describe("docs/ZONES.md", () => {
	test("has rows in all three zones", () => {
		for (const zone of ["red", "yellow", "green"] as const) {
			expect(real.filter((row) => row.zone === zone).length, zone).toBeGreaterThan(0);
		}
	});

	test("every row matches at least one tracked file (a renamed or deleted path leaves a dead row)", () => {
		const dead = real.filter((row) => !tracked.some((file) => globToRegExp(row.pattern).test(file)));
		expect(dead.map((row) => row.pattern)).toEqual([]);
	});

	test("the sensitive paths the map exists for are red", () => {
		for (const path of [
			"apps/worker/migrations/0001_guards.sql",
			"apps/worker/migrations/meta/_journal.json",
			"apps/worker/src/db/schema.ts",
			"apps/worker/src/api/access.ts",
			"apps/worker/src/api/auth.ts",
			"apps/worker/src/pull/run.ts",
			"apps/worker/src/simplefin/client.ts",
			"apps/worker/wrangler.jsonc",
			".github/workflows/deploy.yml",
			"packages/core/src/forecast.ts",
			"docs/money-rules.md",
			"docs/ZONES.md",
		]) {
			expect(zoneOf(path, real).zone, path).toBe("red");
		}
	});

	test("typical safe work is green and typical shared code is yellow", () => {
		expect(zoneOf("apps/web/src/pages/Foo.tsx", real).zone).toBe("green");
		expect(zoneOf("apps/web/src/components/Foo.tsx", real).zone).toBe("green");
		expect(zoneOf("docs/dashboard.md", real).zone).toBe("green");
		expect(zoneOf("packages/core/src/dashboard-grid.ts", real).zone).toBe("yellow");
		expect(zoneOf("apps/worker/src/jobs/brief.ts", real).zone).toBe("yellow");
	});

	test("every row decides at least one tracked file: a row another row always outranks is dead weight or a wrong claim", () => {
		const shadowed = real.filter((row) =>
			tracked
				.filter((file) => globToRegExp(row.pattern).test(file))
				.every((file) => zoneOf(file, real).zone !== row.zone),
		);
		expect(shadowed.map((row) => `${row.zone} ${row.pattern}`)).toEqual([]);
	});

	test("deploy config and security headers are red in every app", () => {
		expect(zoneOf("apps/landing/wrangler.jsonc", real).zone).toBe("red");
		expect(zoneOf("apps/landing/public/_headers", real).zone).toBe("red");
		expect(zoneOf("apps/worker/src/api/app.ts", real).zone).toBe("red");
		expect(zoneOf("docs/package.json", real).zone).toBe("yellow");
	});

	test("no tracked file falls off the map", () => {
		const unmapped = tracked.filter((file) => !zoneOf(file, real).mapped);
		// Lockfiles, dotfiles and generated folders may sit off the map (yellow by default); this keeps the list visible.
		expect(unmapped.filter((file) => file.startsWith("apps/") || file.startsWith("packages/"))).toEqual([]);
	});
});

// ---------------------------------------------------------------------------------------------------------------------
// git

describe("changedFiles", () => {
	const dir = mkdtempSync(join(tmpdir(), "zone-"));
	afterAll(() => {
		rmSync(dir, { recursive: true, force: true });
	});
	const git = (...args: string[]): void => {
		execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
			cwd: dir,
			stdio: "ignore",
		});
	};

	test("lists both sides of a rename, so a move out of a red folder still counts", () => {
		git("init", "-q", "-b", "main");
		mkdirSync(join(dir, "db"));
		writeFileSync(join(dir, "db", "a.sql"), "select 1;\n".repeat(20));
		git("add", ".");
		git("commit", "-qm", "one");
		git("checkout", "-qb", "work");
		git("mv", "db/a.sql", "a.sql");
		git("commit", "-qam", "move");
		expect(changedFiles(dir, "main").toSorted()).toEqual(["a.sql", "db/a.sql"]);
	});

	test("keeps a name with non-ASCII characters whole", () => {
		writeFileSync(join(dir, "café.md"), "x");
		git("add", ".");
		git("commit", "-qm", "accent");
		expect(changedFiles(dir, "main")).toContain("café.md");
	});
});
