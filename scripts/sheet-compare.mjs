// Local-only dev tool: compares a Sheet export with the app's own numbers and prints one row per number.
// Run: npm run sheet:compare -- <path-to-export.json> [--now <ISO moment>]
// It reads one file and prints. It never writes anything, never uses the network and never touches the Sheet.
// The export holds real data: it must stay outside every repo (or under a gitignored .private/ folder).
import { readFileSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, relative, resolve, sep } from "node:path";
import {
	compareExitCode,
	compareSheetToApp,
	exportPathProblem,
	formatCompareTable,
	parseCompareArgs,
	parseSheetSnapshot,
} from "@home-budget/core";

const fail = (message) => {
	console.error(message);
	process.exit(2);
};

const args = parseCompareArgs(process.argv.slice(2));
if (!args.ok) fail(args.problem);

let file;
try {
	file = realpathSync(resolve(args.path));
} catch {
	fail(`Can't find ${args.path}`);
}

// Where is it? Ask git, from the file's own folder. Not in a worktree = fine.
const git = (...a) => spawnSync("git", ["-C", dirname(file), ...a], { encoding: "utf8" });
const top = git("rev-parse", "--show-toplevel");
let relativePath = null;
let ignored = false;
if (top.status === 0) {
	relativePath = relative(realpathSync(top.stdout.trim()), file).split(sep).join("/");
	ignored = git("check-ignore", "-q", file).status === 0;
}
const where = exportPathProblem(relativePath, ignored);
if (where !== undefined) fail(where);

let exp;
try {
	exp = parseSheetSnapshot(JSON.parse(readFileSync(file, "utf8")));
} catch (error) {
	fail(error instanceof Error ? error.message : String(error));
}

try {
	const result = compareSheetToApp(exp, args.now ?? new Date(exp.generatedAt));
	console.log(formatCompareTable(result));
	process.exit(compareExitCode(result));
} catch (error) {
	fail(error instanceof Error ? error.message : String(error));
}
