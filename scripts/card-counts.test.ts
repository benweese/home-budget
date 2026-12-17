import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { hardCodedCardCounts } from "./card-counts-lib.ts";

describe("hardCodedCardCounts", () => {
	test("finds a typed card count after querySelectorAll, in the forms the tests use", () => {
		const text = [
			'expect(root.querySelectorAll(".grid-stack-item")).toHaveLength(10);',
			"expect(root.querySelectorAll('.dash-tile').length).toBe(4);",
			'expect(root.querySelectorAll("[data-arrange-bar]")).toHaveLength(9);',
			'expect(root.querySelectorAll("[data-edit-hide]")).toHaveLength(10);',
		].join("\n");
		expect(hardCodedCardCounts(text)).toEqual([
			{ line: 1, selector: ".grid-stack-item", count: 10 },
			{ line: 2, selector: ".dash-tile", count: 4 },
			{ line: 3, selector: "[data-arrange-bar]", count: 9 },
			{ line: 4, selector: "[data-edit-hide]", count: 10 },
		]);
	});

	test("leaves alone a derived count, zero (none), another selector and a selector that only starts the same", () => {
		const text = [
			'expect(root.querySelectorAll(".grid-stack-item")).toHaveLength(shown.length);',
			'expect(root.querySelectorAll(".grid-stack-item")).toHaveLength(0);',
			'expect(root.querySelectorAll(".dash-payday")).toHaveLength(3);',
			'expect(root.querySelectorAll(".dash-w--needs-note")).toHaveLength(2);',
		].join("\n");
		expect(hardCodedCardCounts(text)).toEqual([]);
	});
});

// The ratchet: the files that still type a card count, and how many literals each holds. Fix one by deriving the number
// (from core's layout functions) and lower the number here; nothing may be added.
const BASELINE: Readonly<Record<string, number>> = {
	"apps/web/test/components/DashboardArrange.test.tsx": 4,
	"apps/web/test/components/DashboardDrag.test.tsx": 1,
	"apps/web/test/components/DashboardNoDrag.test.tsx": 1,
	"apps/web/test/components/DashboardPage.test.tsx": 1,
};

const root = join(import.meta.dirname, "..");
const testFiles = execFileSync(
	"git",
	["ls-files", "--cached", "--others", "--exclude-standard", "apps", "packages"],
	{
		cwd: root,
		encoding: "utf8",
	},
)
	.split("\n")
	.filter((file) => /\.test\.tsx?$/.test(file) && existsSync(join(root, file)));

describe("the tests in this repo", () => {
	test("type no new dashboard card counts, and the list of old ones is as short as it can be", () => {
		const now: Record<string, number> = {};
		for (const file of testFiles) {
			const literals = hardCodedCardCounts(readFileSync(join(root, file), "utf8"));
			if (literals.length > 0) now[file] = literals.length;
		}
		expect(now).toEqual(BASELINE);
	});
});
