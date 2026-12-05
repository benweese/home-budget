/**
 * The command line: `node scripts/import/src/cli.ts <run|check|compare|fixture|export|verify-upload> [options]`.
 * The npm scripts at the repo root (`import:run`, `import:check`, `import:compare`, `import:fixture`, `import:export`,
 * `import:verify-upload`) call it.
 * Exit code 0 = fine, 1 = the check failed (or the compare found a difference, or an export was refused), 2 = it couldn't run.
 */

import { fileURLToPath } from "node:url";
import { COMMANDS, runCommand, type Context, type Outcome } from "./run.ts";
import { exportUpload, UPLOAD_COMMANDS, verifyUpload } from "./upload.ts";

const argv = process.argv.slice(2);
const cmd = COMMANDS.find((c) => c === argv[0]);
const upload = UPLOAD_COMMANDS.find((c) => c === argv[0]);
if (cmd === undefined && upload === undefined) {
	process.stdout.write(`Usage: import <${[...COMMANDS, ...UPLOAD_COMMANDS].join("|")}>\n`);
	process.exit(2);
}
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const ctx: Context = { repoRoot, argv: argv.slice(1), shellEnv: process.env, now: new Date() };
const result: Outcome =
	cmd !== undefined ? runCommand(cmd, ctx) : upload === "export" ? exportUpload(ctx) : verifyUpload(ctx);
process.stdout.write(`${result.lines.join("\n")}\n`);
process.exitCode = result.exitCode;
