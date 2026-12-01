/**
 * The command line: `node scripts/import/src/cli.ts <run|check|compare|fixture> [--no-write] [--out <folder>] [--mismatch]`.
 * The npm scripts at the repo root (`import:run`, `import:check`, `import:compare`, `import:fixture`) call it.
 * Exit code 0 = fine, 1 = the check failed (or the compare found a difference), 2 = it couldn't run.
 */

import { fileURLToPath } from "node:url";
import { COMMANDS, runCommand } from "./run.ts";

const argv = process.argv.slice(2);
const cmd = COMMANDS.find((c) => c === argv[0]);
if (cmd === undefined) {
	process.stdout.write(`Usage: import <${COMMANDS.join("|")}>\n`);
	process.exit(2);
}
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const result = runCommand(cmd, {
	repoRoot,
	argv: argv.slice(1),
	shellEnv: process.env,
	now: new Date(),
});
process.stdout.write(`${result.lines.join("\n")}\n`);
process.exitCode = result.exitCode;
