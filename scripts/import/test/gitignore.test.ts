import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const ignored = (path: string): boolean =>
	spawnSync("git", ["check-ignore", "-q", "--no-index", path], { cwd: root }).status === 0;

describe("a stray copy of the import's files can't be committed", () => {
	it.each([
		"import.env",
		"scripts/import/import.env",
		"household.json",
		"scripts/import/household.json",
		"download.xlsx",
		"bank-lines.csv",
		"reports/import-report-2026-12-04T10-20-30Z.txt",
		"review-list-2026-12-04T10-20-30Z.txt",
		"compare-report-2026-12-04T10-20-30Z.txt",
		"check-report-2026-12-04T10-20-30Z.txt",
	])("ignores %s", (path) => {
		expect(ignored(path)).toBe(true);
	});

	it.each(["scripts/import/import.env.example", "scripts/import/household.example.json"])(
		"keeps the example file %s",
		(path) => {
			expect(ignored(path)).toBe(false);
		},
	);
});
