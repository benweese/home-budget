// `npm run lint`: ESLint in a few separate processes instead of one.
//   node scripts/lint.mjs            all of it (what CI and the pre-PR check run)
//   node scripts/lint.mjs <flags...> all of it, with the flags (`--fix`, `--quiet`, `--max-warnings 0`) on every process
//   node scripts/lint.mjs <paths...> just those paths, in one process (the same as `npx eslint <paths>`)
// Why: typescript-eslint's type-aware rules keep every TypeScript program they build in memory. One process over the whole
// repo needed more than a 4 GB heap (exit 134, "heap out of memory"); the biggest workspace alone peaks near 3 GB. Each
// group below is one workspace's own program, so the process for it frees its memory before the next starts. Every rule
// stays on for every file: nothing is skipped, only split. The last group is "everything else", so a new top-level folder
// is still linted without anyone remembering to add it here. Numbers: docs/dev/lint.md.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The ESLint CLI's own file (not a `npx` lookup): it needs no network and no shell.
const ESLINT = fileURLToPath(new URL("../node_modules/eslint/bin/eslint.js", import.meta.url));
const WORKSPACES = ["apps/web", "apps/worker", "packages/core"];
const HEAP = "--max-old-space-size=4096";
// ESLint flags that take their value as the next argument (`--max-warnings 0`): that value is not a path.
const VALUE_FLAGS = new Set([
	"-c",
	"--config",
	"-f",
	"--format",
	"-o",
	"--output-file",
	"--max-warnings",
	"--rule",
	"--ignore-pattern",
	"--cache-location",
	"--cache-strategy",
	"--report-unused-disable-directives-severity",
	"--concurrency",
	"--flag",
	"--plugin",
]);

/** Runs ESLint once on `args`. A heap size the caller already set (CI sets a bigger one) wins; otherwise the 4 GB default is added. */
function eslint(args) {
	const own = process.env["NODE_OPTIONS"] ?? "";
	const options = own.includes("--max-old-space-size") ? own : `${own} ${HEAP}`.trim();
	const result = spawnSync(process.execPath, [ESLINT, ...args], {
		stdio: "inherit",
		env: { ...process.env, NODE_OPTIONS: options },
	});
	return result.status ?? 1;
}

// Flags only (`npm run lint -- --fix`) still run the four groups, the flags on each; any path runs one process, as given.
const given = process.argv.slice(2);
const hasPath = given.some((arg, i) => !arg.startsWith("-") && !VALUE_FLAGS.has(given[i - 1] ?? ""));
const flagsOnly = !hasPath;
const groups = flagsOnly
	? [
			...WORKSPACES.map((workspace) => [workspace, ...given]),
			[".", ...WORKSPACES.flatMap((w) => ["--ignore-pattern", `${w}/**`]), ...given],
		]
	: [given];

let failed = false;
for (const args of groups) {
	if (eslint(args) !== 0) failed = true;
}
process.exitCode = failed ? 1 : 0;
