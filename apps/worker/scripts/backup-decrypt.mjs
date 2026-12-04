// Opens one encrypted nightly backup on your own computer (docs/ops-runbook, "Restore drill"). All the checks are in
// backup-decrypt-lib.ts; the decryption is the Worker's own (src/backup/crypto.ts).
//   BACKUP_KEY=<key> npm run backup:decrypt -w @home-budget/worker -- <backup.hbb> <restore.sql>
// The key is read from the BACKUP_KEY environment variable only, never from an argument. Node 24 runs the TypeScript
// sources directly.
import { closeSync, constants, openSync, readFileSync, writeSync } from "node:fs";
import { resolve } from "node:path";
import { decryptFile } from "./backup-decrypt-lib.ts";

// `npm run -w` starts in apps/worker, so relative names would land there: resolve them against where you typed the command.
const base = process.env["INIT_CWD"] ?? process.cwd();
const result = await decryptFile(process.argv.slice(2), process.env, {
	read: (file) => readFileSync(resolve(base, file)),
	writeNew: (name, data) => {
		const file = resolve(base, name);
		// O_EXCL: never over an existing file; O_NOFOLLOW: never through a symbolic link; owner-only from the first byte.
		const fd = openSync(
			file,
			constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
			0o600,
		);
		try {
			writeSync(fd, data);
		} finally {
			closeSync(fd);
		}
	},
});
for (const message of result.messages) (result.exitCode === 0 ? console.log : console.error)(message);
process.exit(result.exitCode);
