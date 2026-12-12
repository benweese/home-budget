// `npm run lint`: ESLint in a few separate processes instead of one.
//   node scripts/lint.mjs            all of it (what CI and the pre-PR check run)
//   node scripts/lint.mjs <paths...> just those paths, in one process (the same as `npx eslint <paths>`)
// Why: typescript-eslint's type-aware rules keep every TypeScript program they build in memory. One process over the whole
// repo needed more than a 4 GB heap (exit 134, "heap out of memory"); the biggest workspace alone peaks near 3 GB. Each
// group below is one workspace's own program, so the process for it frees its memory before the next starts. Every rule
// stays on for every file: nothing is skipped, only split. The last group is "everything else", so a new top-level folder
// is still linted without anyone remembering to add it here. Numbers: docs/dev/lint.md.
import { spawnSync } from "node:child_process";

// The ESLint CLI's own file (not a `npx` lookup): it needs no network and no shell.
const ESLINT = new URL("../node_modules/eslint/bin/eslint.js", import.meta.url).pathname;
const WORKSPACES = ["apps/web", "apps/worker", "packages/core"];
const HEAP = "--max-old-space-size=4096";

/** Runs ESLint once on `args`. A caller's own NODE_OPTIONS (CI sets a bigger heap) wins over the default one. */
function eslint(args) {
	const options = process.env["NODE_OPTIONS"] ?? HEAP;
	const result = spawnSync(process.execPath, [ESLINT, ...args], {
		stdio: "inherit",
		env: { ...process.env, NODE_OPTIONS: options },
	});
	return result.status ?? 1;
}

const given = process.argv.slice(2);
const groups =
	given.length > 0
		? [given]
		: [
				...WORKSPACES.map((workspace) => [workspace]),
				[".", ...WORKSPACES.flatMap((w) => ["--ignore-pattern", `${w}/**`])],
			];

let failed = false;
for (const args of groups) {
	if (eslint(args) !== 0) failed = true;
}
process.exitCode = failed ? 1 : 0;
