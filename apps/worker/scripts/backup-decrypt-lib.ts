/**
 * The logic behind `npm run backup:decrypt`: opens one encrypted backup on your own computer so it can be loaded into a
 * scratch database (docs/ops-runbook, "Restore drill"). Pure (the key, the arguments and the file operations are
 * parameters), so every refusal is tested without a disk. `backup-decrypt.mjs` is the thin command line around it.
 *
 * - **The key is read from the BACKUP_KEY environment variable only**, never from an argument: arguments end up in shell
 *   history and process lists. Any option, and any argument beyond the two file names, is refused, and the refusal
 *   never repeats it.
 * - The decryption is the Worker's own (`src/backup/crypto.ts`): a wrong key or a changed byte fails, and nothing is
 *   written. The dump is gzipped inside; it is expanded here with a cap (a small file can't fill your memory).
 * - The day is bound into the file: when the input's file name holds a date (`2026-12-03.hbb`), that day is the one
 *   expected, and a genuine backup for another day (a renamed or swapped file) is refused with both days named. The day
 *   in the dump's own header must also match the day the file is sealed for.
 * - Before writing, the rows in the file are counted against the header's counts, table by table: a file that doesn't
 *   add up is refused.
 * - It never overwrites a file, and the output is readable by its owner only (the file is your household's data).
 * - It prints the day, the migrations and the row counts: never a row.
 */

import { BackupError, backupDay, decryptBackup, problemText } from "../src/backup/crypto.ts";
import { readManifest } from "../src/backup/format.ts";

export interface DecryptIo {
	/** The file's bytes. Throws (with a `code`) when it can't be read. */
	readonly read: (file: string) => Uint8Array;
	/** Writes a NEW file (never over one) readable by its owner only. Throws (with a `code`) when it can't. */
	readonly writeNew: (file: string, data: Uint8Array) => void;
}

export interface DecryptResult {
	readonly exitCode: 0 | 1;
	readonly messages: string[];
}

const USAGE = [
	"Usage: BACKUP_KEY=<key> npm run backup:decrypt -w @home-budget/worker -- <backup.hbb> <restore.sql>",
	"The key is read from the BACKUP_KEY environment variable only, never from an argument.",
];

// What a key looks like (43 base64 characters and a `=`): never treated as a file name, so it can't be echoed in a message.
const KEY_SHAPE = /^[A-Za-z0-9+/]{43}=$/;

const refuse = (...messages: string[]): DecryptResult => ({ exitCode: 1, messages });

function plainFileError(error: unknown, action: "read" | "write", file: string): string {
	const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
	switch (code) {
		case "EEXIST":
			return `${file} already exists. This script never overwrites a file: pick another name or move it. Nothing was written.`;
		case "ELOOP":
		case "SYMLINK":
			return `${file} is a symbolic link. This script won't write through one. Nothing was written.`;
		case "ENOENT":
			return `Couldn't ${action} ${file}: no such file or folder. Nothing was written.`;
		case "EISDIR":
			return `${file} is a folder, not a file. Nothing was written.`;
		case "EACCES":
		case "EPERM":
		case "EROFS":
			return `No permission to ${action} ${file}. Nothing was written.`;
		default:
			return `Couldn't ${action} ${file} (${typeof code === "string" ? code : "unknown error"}). Nothing was written.`;
	}
}

/** The date in a file's name (`2026-12-03.hbb`, `/x/backup-2026-12-03.hbb`), or undefined when it has none. */
function dayInName(file: string): string | undefined {
	const name = file.split(/[\\/]/).at(-1) ?? "";
	return /(\d{4}-\d{2}-\d{2})/.exec(name)?.[1];
}

/**
 * Rows per table actually in the file: one line each, an insert, or for a row a migration already made, `INSERT OR REPLACE` or an
 * `UPDATE` (`format.ts`).
 */
function countInserts(text: string): Map<string, number> {
	const counts = new Map<string, number>();
	for (const line of text.split("\n")) {
		const table = /^(?:INSERT INTO|INSERT OR REPLACE INTO|UPDATE) "([A-Za-z_][A-Za-z0-9_]*)" /.exec(
			line,
		)?.[1];
		if (table !== undefined) counts.set(table, (counts.get(table) ?? 0) + 1);
	}
	return counts;
}

export async function decryptFile(
	argv: readonly string[],
	env: Readonly<Record<string, string | undefined>>,
	io: DecryptIo,
): Promise<DecryptResult> {
	// Never echo an argument: a key typed here by mistake must not be printed back.
	if (argv.length !== 2 || argv.some((arg) => arg.startsWith("-") || arg === "" || KEY_SHAPE.test(arg)))
		return refuse(
			"Expected exactly two file names: the encrypted backup, then the new SQL file. Nothing was written.",
			...USAGE,
		);
	const [input, output] = argv;
	if (input === undefined || output === undefined) return refuse(...USAGE);

	let data: Uint8Array;
	try {
		data = io.read(input);
	} catch (error) {
		return refuse(plainFileError(error, "read", input));
	}

	const expectedDay = dayInName(input);
	let plain: Uint8Array;
	let day: string;
	try {
		({ plain, day } = await decryptBackup(env["BACKUP_KEY"], data, {
			...(expectedDay === undefined ? {} : { expectedDay }),
		}));
	} catch (error) {
		if (error instanceof BackupError) {
			const extra = error.code === "key_missing" ? USAGE : [];
			const message =
				error.code === "not_a_backup"
					? `${input} is not an encrypted backup from this app (the start of the file is wrong).`
					: error.code === "day_mismatch"
						? `The file name says ${expectedDay ?? "a day"} but this genuine backup is for ${backupDay(data) ?? "another day"}: the file was renamed or swapped. Nothing was written.`
						: problemText(error.code);
			return refuse(message, ...extra);
		}
		throw error;
	}

	const text = new TextDecoder().decode(plain);
	const manifest = readManifest(text);
	if (manifest === undefined)
		return refuse(
			"The file decrypted, but it is not a dump from this app (its header is missing). Nothing was written.",
		);
	if (manifest.day !== day)
		return refuse(`The backup is sealed for ${day} but its dump says ${manifest.day}. Nothing was written.`);
	const inFile = countInserts(text);
	const problems = manifest.tables
		.filter((table) => (inFile.get(table.name) ?? 0) !== table.rows)
		.map(
			(table) =>
				`${table.name}: the header says ${String(table.rows)} rows, the file has ${String(inFile.get(table.name) ?? 0)}.`,
		);
	const listed = new Set(manifest.tables.map((table) => table.name));
	for (const name of inFile.keys())
		if (!listed.has(name)) problems.push(`${name}: rows in the file but not in the header.`);
	if (problems.length > 0)
		return refuse("The rows in the file don't match its header. Nothing was written.", ...problems);

	try {
		io.writeNew(output, plain);
	} catch (error) {
		return refuse(plainFileError(error, "write", output));
	}

	const width = Math.max(5, ...manifest.tables.map((table) => table.name.length));
	const total = manifest.tables.reduce((sum, table) => sum + table.rows, 0);
	return {
		exitCode: 0,
		messages: [
			`Decrypted ${input} to ${output} (readable by you only). It holds your household's data: don't commit or share it, and delete it when the drill is done.`,
			`Backup day ${manifest.day}, made ${manifest.createdAt}. ${
				expectedDay === undefined
					? "The file name has no date, so nothing checked it: make sure this is the day you meant."
					: `It matches the date in the file name (expected day ${expectedDay}).`
			}`,
			`Migrations in force then: ${manifest.migrations.length === 0 ? "not recorded" : String(manifest.migrations.length)}.`,
			"Rows per table (the restore must show the same):",
			...manifest.tables.map((table) => `  ${table.name.padEnd(width)}  ${String(table.rows)}`),
			`  ${"total".padEnd(width)}  ${String(total)}`,
		],
	};
}
