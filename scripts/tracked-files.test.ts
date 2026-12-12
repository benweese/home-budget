import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

// What Git must never hold. A symlink to `node_modules` once got committed (it points into one person's machine, and
// `npm ci` then replaces it with a folder, so every checkout starts dirty), and `.gitignore`'s `node_modules/` doesn't
// match a symlink. This reads the index, so it catches the file whatever the ignore rules say.

const root = join(import.meta.dirname, "..");
const entries = execFileSync("git", ["ls-files", "-s"], { cwd: root, encoding: "utf8" })
	.split("\n")
	.filter((line) => line !== "")
	.map((line) => {
		const [meta = "", ...rest] = line.split("\t");
		return { mode: meta.split(" ")[0] ?? "", path: rest.join("\t") };
	});

/** Symlinks that may be committed on purpose (none today). */
const ALLOWED_SYMLINKS: readonly string[] = [];

describe("what Git holds", () => {
	test("no committed node_modules or build output, at any depth", () => {
		const bad = entries.filter(({ path }) =>
			path.split("/").some((part) => part === "node_modules" || part === "dist"),
		);
		expect(bad.map((entry) => entry.path)).toEqual([]);
	});

	test("no symlinks, except the ones listed here", () => {
		const links = entries.filter(({ mode, path }) => mode === "120000" && !ALLOWED_SYMLINKS.includes(path));
		expect(links.map((entry) => entry.path)).toEqual([]);
	});
});
