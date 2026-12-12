import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import {
	brokenRefs,
	duplicateLines,
	historyWords,
	lineCount,
	namedPaths,
	namedScripts,
	type TextFile,
} from "./claude-md-lib.ts";

const file = (text: string, path = "dir/CLAUDE.md"): TextFile => ({ path, text });

describe("lineCount", () => {
	test("counts lines with or without a final newline", () => {
		expect(lineCount("a\nb\n")).toBe(2);
		expect(lineCount("a\nb")).toBe(2);
		expect(lineCount("")).toBe(1);
	});
});

describe("historyWords", () => {
	test("finds a phrase that tells a story, with its line, whatever the case", () => {
		expect(historyWords(file("# Title\n\nIt No longer sends mail.\nSet this for now."))).toEqual([
			{ path: "dir/CLAUDE.md", line: 3, what: "no longer" },
			{ path: "dir/CLAUDE.md", line: 4, what: "for now" },
		]);
	});
	test("a phrase inside a longer word does not hide a later real one on the same line", () => {
		expect(historyWords(file("Previouslyx and then previously."))).toEqual([
			{ path: "dir/CLAUDE.md", line: 1, what: "previously" },
		]);
	});
	test("everyday present-tense wording is not history", () => {
		expect(historyWords(file("This helper is used to compute the day."))).toEqual([]);
	});
	test("needs the whole phrase as words, and skips code fences", () => {
		expect(historyWords(file("Reused tokens. Previouslyx. Unpreviously. Xno longer."))).toEqual([]);
		expect(historyWords(file("```\nno longer\n```\nplain"))).toEqual([]);
	});
});

describe("duplicateLines", () => {
	const long = "Money is stored and computed as integer cents, never floats, in every package of the repo.";
	test("finds a long line that two files share, ignoring bullet, spacing and case", () => {
		const dups = duplicateLines([
			file(`- ${long}`, "a/CLAUDE.md"),
			file(`* ${long.toUpperCase()}`, "b/CLAUDE.md"),
		]);
		expect(dups).toHaveLength(1);
		expect(dups[0]?.at).toEqual(["a/CLAUDE.md:1", "b/CLAUDE.md:1"]);
	});
	test("finds a repeat inside one file, but not short lines or code fences", () => {
		expect(duplicateLines([file(`${long}\n\n${long}`)])).toHaveLength(1);
		expect(duplicateLines([file("- short\n- short")])).toEqual([]);
		expect(duplicateLines([file(`\`\`\`\n${long}\n${long}\n\`\`\``)])).toEqual([]);
	});
});

describe("brokenRefs", () => {
	const exists = (path: string): boolean =>
		["docs/a.md", "apps/w/src/api/x.ts", "apps/w/y.md"].includes(path);
	const dirOf = (path: string): string => (dirname(path) === "." ? "" : dirname(path));
	const scripts = new Set(["test", "lint"]);

	test("names the paths and the scripts a text mentions in backticks", () => {
		const text = file("See `docs/a.md` and `x.ts` (no folder, so ignored); run `npm run lint`.");
		expect(namedPaths(text)).toEqual([{ line: 1, path: "docs/a.md" }]);
		expect(namedScripts(text)).toEqual([{ line: 1, name: "lint" }]);
	});

	test("accepts a path from the root, from the file's folder or from its src, and a known script", () => {
		const text = file("`docs/a.md` `api/x.ts` `y.md`.\n`dir/y.md` `npm run test`", "apps/w/CLAUDE.md");
		expect(brokenRefs(text, exists, scripts, dirOf)).toEqual([
			{ path: "apps/w/CLAUDE.md", line: 2, what: "no file dir/y.md" },
		]);
	});

	test("reports a missing file and an unknown script, and skips local-only files", () => {
		const text = file("`docs/gone.md` `.claude/board.json` `npm run nope`", "CLAUDE.md");
		expect(brokenRefs(text, exists, scripts, dirOf, new Set([".claude/board.json"]))).toEqual([
			{ path: "CLAUDE.md", line: 1, what: "no file docs/gone.md" },
			{ path: "CLAUDE.md", line: 1, what: 'no npm script "nope"' },
		]);
	});
});

// ---------------------------------------------------------------------------------------------------------------------
// The real files.

const root = join(import.meta.dirname, "..");
const listed = (...patterns: string[]): string[] =>
	execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", ...patterns], {
		cwd: root,
		encoding: "utf8",
	})
		.split("\n")
		.filter((path) => path !== "" && existsSync(join(root, path)));
const files = listed("CLAUDE.md", "**/CLAUDE.md").map((path) =>
	file(readFileSync(join(root, path), "utf8"), path),
);
/** The names under "scripts" in a package.json's text. */
function scriptNames(json: string): string[] {
	const parsed: unknown = JSON.parse(json);
	if (typeof parsed !== "object" || parsed === null || !("scripts" in parsed)) return [];
	const { scripts: found } = parsed;
	return typeof found === "object" && found !== null ? Object.keys(found) : [];
}
const scripts = new Set(
	listed("package.json", "**/package.json").flatMap((path) =>
		scriptNames(readFileSync(join(root, path), "utf8")),
	),
);
const everything = listed();
const MAX_LINES = 50;
// Files that exist on a machine and are never committed.
const LOCAL_ONLY = new Set([".claude/board.json"]);

describe("the CLAUDE.md files", () => {
	test("are found", () => {
		expect(files.map((f) => f.path)).toContain("CLAUDE.md");
		expect(scripts.has("test")).toBe(true);
	});
	test(`stay at most ${String(MAX_LINES)} lines each`, () => {
		expect(
			files
				.filter((f) => lineCount(f.text) > MAX_LINES)
				.map((f) => `${f.path}: ${String(lineCount(f.text))}`),
		).toEqual([]);
	});
	test("say what is true now: no history words", () => {
		expect(files.flatMap(historyWords)).toEqual([]);
	});
	test("hold each fact once, across all the files", () => {
		expect(duplicateLines(files)).toEqual([]);
	});
	test("name only files that exist and npm scripts that are defined", () => {
		const dirOf = (path: string): string => (dirname(path) === "." ? "" : dirname(path));
		// A file is found by its full path, or as the end of one ("import/history.ts" is core's src/import/history.ts).
		const known = (path: string): boolean =>
			existsSync(join(root, path)) || everything.some((p) => p.endsWith(`/${path}`));
		const missing = files.flatMap((f) => brokenRefs(f, known, scripts, dirOf, LOCAL_ONLY));
		expect(missing).toEqual([]);
	});
});
