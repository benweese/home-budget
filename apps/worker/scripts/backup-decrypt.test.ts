import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { encryptBackup } from "../src/backup/crypto.ts";
import { renderDump } from "../src/backup/format.ts";
import { decryptFile, type DecryptIo } from "./backup-decrypt-lib.ts";

const KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 7 + 3) % 256)).toString("base64");
const OTHER_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 11 + 5) % 256)).toString("base64");

const dump = renderDump(
	{ day: "2026-12-03", createdAt: "2026-12-03T09:00:00.000Z", migrations: ["0000_schema.sql"] },
	[
		{
			name: "people",
			columns: ["id", "name"],
			rows: [
				["p1", "Gomez"],
				["p2", "Morticia"],
			],
		},
		{ name: "entries", columns: ["id", "cents"], rows: [["e1", 1250]] },
		{ name: "settings", columns: ["key"], rows: [] },
	],
);
const sealed = async (text = dump, key = KEY, day = "2026-12-03") =>
	encryptBackup(key, day, new TextEncoder().encode(text));

/** In-memory files, so the refusals are tested without a disk. */
function memory(files: Record<string, Uint8Array>) {
	const written = new Map<string, Uint8Array>();
	const io: DecryptIo = {
		read: (file) => {
			const data = files[file];
			if (data === undefined) throw Object.assign(new Error("gone"), { code: "ENOENT" });
			return data;
		},
		writeNew: (file, data) => {
			if (file in files || written.has(file)) throw Object.assign(new Error("exists"), { code: "EEXIST" });
			written.set(file, data);
		},
	};
	return { io, written };
}

describe("decryptFile", () => {
	test("decrypts, checks the rows against the header, writes the SQL and reports the counts, never the rows", async () => {
		const { io, written } = memory({ "in.hbb": await sealed() });
		const result = await decryptFile(["in.hbb", "out.sql"], { BACKUP_KEY: KEY }, io);
		expect(result.exitCode).toBe(0);
		expect(new TextDecoder().decode(written.get("out.sql"))).toBe(dump);
		const text = result.messages.join("\n");
		expect(text).toContain("2026-12-03");
		expect(text).toMatch(/people\s+2/);
		expect(text).toMatch(/entries\s+1/);
		expect(text).toMatch(/settings\s+0/);
		expect(text).toMatch(/total\s+3/i);
		expect(text).not.toContain("Gomez");
		expect(text).not.toContain(KEY);
	});

	test("counts the rows a restore writes over ones a migration already made (settings, the built-in Christmas buyers)", async () => {
		const seeded = renderDump(
			{ day: "2026-12-03", createdAt: "2026-12-03T09:00:00.000Z", migrations: ["0062_christmas_buyers.sql"] },
			[
				{ name: "settings", columns: ["key"], rows: [["time_zone"]] },
				{
					name: "christmas_buyers",
					columns: ["id", "name", "created_at"],
					rows: [
						["santa", "Santa Claus", "2026-12-24T00:00:00.000Z"],
						["buyer-1", "Uncle Fester", "2026-12-24T00:00:00.000Z"],
					],
				},
			],
		);
		expect(seeded).toContain(`UPDATE "christmas_buyers" SET "name" = 'Santa Claus' WHERE "id" = 'santa';`);
		expect(seeded).toContain(`INSERT INTO "christmas_buyers" ("id", "name", "created_at") VALUES ('buyer-1'`);
		const { io } = memory({ "in.hbb": await sealed(seeded) });
		const result = await decryptFile(["in.hbb", "out.sql"], { BACKUP_KEY: KEY }, io);
		expect(result.messages.join("\n")).toMatch(/christmas_buyers\s+2/);
		expect(result.exitCode).toBe(0);
	});

	test("the key comes from BACKUP_KEY only: missing is a plain refusal and nothing is read or written", async () => {
		const { io, written } = memory({ "in.hbb": await sealed() });
		for (const env of [{}, { BACKUP_KEY: "" }, { BACKUP_KEY: "   " }]) {
			const result = await decryptFile(["in.hbb", "out.sql"], env, io);
			expect(result.exitCode).toBe(1);
			expect(result.messages.join(" ")).toMatch(/BACKUP_KEY/);
		}
		expect(written.size).toBe(0);
	});

	test.each([
		["a --key option", ["--key", KEY, "in.hbb", "out.sql"]],
		["a --key=value option", [`--key=${KEY}`, "in.hbb", "out.sql"]],
		["the key as a third argument", ["in.hbb", "out.sql", KEY]],
		["the key as the only argument", [KEY]],
		["the key where a file name goes", [KEY, "out.sql"]],
		["the key as the output name", ["in.hbb", KEY]],
		["any option", ["-k", "in.hbb", "out.sql"]],
		["an option in place of a file name", ["--help", "out.sql"]],
		["three file names", ["in.hbb", "out.sql", "extra.sql"]],
		["too few arguments", ["in.hbb"]],
		["no arguments", []],
	])("refuses %s, says so without echoing it, and writes nothing", async (_name, argv) => {
		const { io, written } = memory({ "in.hbb": await sealed() });
		const result = await decryptFile(argv, { BACKUP_KEY: KEY }, io);
		expect(result.exitCode).toBe(1);
		const text = result.messages.join("\n");
		expect(text).not.toContain(KEY);
		expect(text).toMatch(/BACKUP_KEY/);
		expect(text).toMatch(/Expected exactly two file names/);
		expect(text).toMatch(/Usage/);
		expect(written.size).toBe(0);
	});

	test("the wrong key fails plainly and writes nothing", async () => {
		const { io, written } = memory({ "in.hbb": await sealed() });
		const result = await decryptFile(["in.hbb", "out.sql"], { BACKUP_KEY: OTHER_KEY }, io);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join(" ")).toMatch(/key is wrong, or the file is damaged/);
		expect(written.size).toBe(0);
	});

	test("a changed byte fails plainly and writes nothing", async () => {
		const data = await sealed();
		data[data.length - 20] = (data.at(-20) ?? 0) ^ 1;
		const { io, written } = memory({ "in.hbb": data });
		const result = await decryptFile(["in.hbb", "out.sql"], { BACKUP_KEY: KEY }, io);
		expect(result.exitCode).toBe(1);
		expect(written.size).toBe(0);
	});

	test("a bad key shape is named without printing it", async () => {
		const { io } = memory({ "in.hbb": await sealed() });
		const result = await decryptFile(["in.hbb", "out.sql"], { BACKUP_KEY: "my-secret-not-a-key" }, io);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join(" ")).toMatch(/32 random bytes/);
		expect(result.messages.join(" ")).not.toContain("my-secret");
	});

	test("a file that is not a backup, or a missing file, is a plain refusal", async () => {
		const { io } = memory({
			"plain.sql": new TextEncoder().encode("-- a plain sql file, long enough to pass the length check ok"),
		});
		expect((await decryptFile(["plain.sql", "o.sql"], { BACKUP_KEY: KEY }, io)).messages.join(" ")).toMatch(
			/not an encrypted backup/,
		);
		const missing = await decryptFile(["nope.hbb", "o.sql"], { BACKUP_KEY: KEY }, io);
		expect(missing.exitCode).toBe(1);
		expect(missing.messages.join(" ")).toMatch(/Couldn't read nope\.hbb/);
	});

	test("it never overwrites a file", async () => {
		const { io } = memory({ "in.hbb": await sealed(), "out.sql": new Uint8Array(1) });
		const result = await decryptFile(["in.hbb", "out.sql"], { BACKUP_KEY: KEY }, io);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join(" ")).toMatch(/already exists/);
	});

	test("a file whose rows don't match its own header (counts) is refused and not written", async () => {
		const lines = dump.split("\n");
		const withoutRow = lines.filter((l) => !l.includes("'p2'")).join("\n");
		const { io, written } = memory({ "in.hbb": await sealed(withoutRow) });
		const result = await decryptFile(["in.hbb", "out.sql"], { BACKUP_KEY: KEY }, io);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join(" ")).toMatch(/people/);
		expect(result.messages.join(" ")).toMatch(/header says 2/);
		expect(written.size).toBe(0);
	});

	test("rows for a table the header doesn't list are refused and not written", async () => {
		const unlisted = dump.replace("-- table entries 1\n", "");
		const { io, written } = memory({ "in.hbb": await sealed(unlisted) });
		const result = await decryptFile(["in.hbb", "out.sql"], { BACKUP_KEY: KEY }, io);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join(" ")).toMatch(/entries: rows in the file but not in the header/);
		expect(written.size).toBe(0);
	});

	test("decrypted text that isn't this app's dump is refused and not written", async () => {
		const { io, written } = memory({ "in.hbb": await sealed("hello there") });
		const result = await decryptFile(["in.hbb", "out.sql"], { BACKUP_KEY: KEY }, io);
		expect(result.exitCode).toBe(1);
		expect(written.size).toBe(0);
	});
});

describe("the day is bound into the file", () => {
	test("a file name with the right date: the day is checked and the report says so", async () => {
		const { io } = memory({ "2026-12-03.hbb": await sealed() });
		const result = await decryptFile(["2026-12-03.hbb", "out.sql"], { BACKUP_KEY: KEY }, io);
		expect(result.exitCode).toBe(0);
		expect(result.messages.join("\n")).toContain(
			"matches the date in the file name (expected day 2026-12-03)",
		);
	});

	test("a date anywhere in the name counts, in a folder path too, and only the last part of the path is read", async () => {
		const { io } = memory({ "/home/me/2026-01-01/backup-2026-12-03.hbb": await sealed() });
		const ok = await decryptFile(
			["/home/me/2026-01-01/backup-2026-12-03.hbb", "o.sql"],
			{ BACKUP_KEY: KEY },
			io,
		);
		expect(ok.exitCode).toBe(0);
		// A folder with a date and a file name without one: nothing to check, and the report says so.
		const none = memory({ "/home/me/2026-01-01/latest.hbb": await sealed() });
		const result = await decryptFile(
			["/home/me/2026-01-01/latest.hbb", "o.sql"],
			{ BACKUP_KEY: KEY },
			none.io,
		);
		expect(result.exitCode).toBe(0);
		expect(result.messages.join("\n")).toContain("The file name has no date, so nothing checked it");
	});

	test("a genuine backup under another day's name is refused, with both days named, and nothing is written", async () => {
		const { io, written } = memory({ "2026-12-04.hbb": await sealed() }); // the 3rd's backup, named as the 4th
		const result = await decryptFile(["2026-12-04.hbb", "out.sql"], { BACKUP_KEY: KEY }, io);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join(" ")).toContain(
			"The file name says 2026-12-04 but this genuine backup is for 2026-12-03",
		);
		expect(written.size).toBe(0);
	});

	test("the day in the dump must be the day it is sealed for", async () => {
		const { io, written } = memory({ "in.hbb": await sealed(dump, KEY, "2026-12-05") });
		const result = await decryptFile(["in.hbb", "out.sql"], { BACKUP_KEY: KEY }, io);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join(" ")).toContain("sealed for 2026-12-05 but its dump says 2026-12-03");
		expect(written.size).toBe(0);
	});

	test("a backup that expands past the cap is refused plainly and nothing is written", async () => {
		const { io, written } = memory({ "in.hbb": await sealed("x".repeat(30 * 1024 * 1024)) });
		const result = await decryptFile(["in.hbb", "out.sql"], { BACKUP_KEY: KEY }, io);
		expect(result.exitCode).toBe(1);
		expect(result.messages.join(" ")).toMatch(/expands to more than this app ever writes/);
		expect(written.size).toBe(0);
	});

	test("the old format (HBB1) is not a backup any more", async () => {
		const old = new TextEncoder().encode("HBB1" + "x".repeat(60));
		const { io } = memory({ "in.hbb": old });
		const result = await decryptFile(["in.hbb", "out.sql"], { BACKUP_KEY: KEY }, io);
		expect(result.messages.join(" ")).toMatch(/not an encrypted backup/);
	});
});

describe("the command line (real files, in a temporary folder)", () => {
	const dir = mkdtempSync(path.join(tmpdir(), "backup-decrypt-"));
	afterAll(() => {
		rmSync(dir, { recursive: true, force: true });
	});
	const script = path.join(import.meta.dirname, "backup-decrypt.mjs");
	const run = (args: string[], env: Record<string, string>) =>
		spawnSync(process.execPath, [script, ...args], {
			env: { PATH: process.env["PATH"] ?? "", ...env },
			encoding: "utf8",
		});

	test("decrypts a file, writes it for its owner only, and prints the counts", async () => {
		const input = path.join(dir, "2026-12-03.hbb");
		const output = path.join(dir, "restore.sql");
		writeFileSync(input, await sealed());
		const result = run([input, output], { BACKUP_KEY: KEY });
		expect(result.status).toBe(0);
		expect(result.stdout).toMatch(/people\s+2/);
		expect(result.stdout + result.stderr).not.toContain(KEY);
		expect(readFileSync(output, "utf8")).toBe(dump);
		expect(statSync(output).mode & 0o777).toBe(0o600);
	});

	test("relative file names are taken from the folder the command was typed in (npm starts in apps/worker)", async () => {
		writeFileSync(path.join(dir, "rel.hbb"), await sealed());
		const result = spawnSync(process.execPath, [script, "rel.hbb", "rel.sql"], {
			cwd: tmpdir(),
			env: { PATH: process.env["PATH"] ?? "", BACKUP_KEY: KEY, INIT_CWD: dir },
			encoding: "utf8",
		});
		expect(result.status).toBe(0);
		expect(readFileSync(path.join(dir, "rel.sql"), "utf8")).toBe(dump);
	});

	test("a renamed file exits 1 with both days named and leaves no output file", async () => {
		const input = path.join(dir, "2026-12-09.hbb");
		const output = path.join(dir, "renamed.sql");
		writeFileSync(input, await sealed());
		const result = run([input, output], { BACKUP_KEY: KEY });
		expect(result.status).toBe(1);
		expect(result.stderr).toContain(
			"The file name says 2026-12-09 but this genuine backup is for 2026-12-03",
		);
		expect(existsSync(output)).toBe(false);
	});

	test("the wrong key exits 1 and leaves no output file", async () => {
		const input = path.join(dir, "wrong.hbb");
		const output = path.join(dir, "wrong.sql");
		writeFileSync(input, await sealed());
		const result = run([input, output], { BACKUP_KEY: OTHER_KEY });
		expect(result.status).toBe(1);
		expect(result.stderr).toMatch(/key is wrong/);
		expect(existsSync(output)).toBe(false);
	});

	test("a key on the command line is refused, with the key never echoed", () => {
		const result = run(["--key", KEY, "a", "b"], {});
		expect(result.status).toBe(1);
		expect(result.stderr + result.stdout).not.toContain(KEY);
	});

	test("it will not write through a symbolic link", async () => {
		const input = path.join(dir, "link.hbb");
		writeFileSync(input, await sealed());
		const target = path.join(dir, "target.sql");
		const link = path.join(dir, "link.sql");
		const { symlinkSync } = await import("node:fs");
		symlinkSync(target, link);
		const result = run([input, link], { BACKUP_KEY: KEY });
		expect(result.status).toBe(1);
		expect(existsSync(target)).toBe(false);
	});
});
