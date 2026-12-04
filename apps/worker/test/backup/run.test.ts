import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { BackupError, decryptBackup } from "../../src/backup/crypto.ts";
import { DUMP_TABLES } from "../../src/backup/dump.ts";
import { readManifest } from "../../src/backup/format.ts";
import { DAILY_PREFIX, WEEKLY_PREFIX, backupKey } from "../../src/backup/names.ts";
import { describeOutcome, runBackup, type BackupEnv } from "../../src/backup/run.ts";
import type { BackupBucket } from "../../src/backup/types.ts";
import { seedApi } from "../api/helpers.ts";

seedApi();

const KEY = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => (i * 7 + 3) % 256)));
const SECRET_NOTE = "a very private note about the mortgage";
const d = parseIsoDate;
const NOW = new Date("2026-12-03T09:00:00Z");

beforeAll(async () => {
	await createDb(env.DB).insert(t.settings).values({
		key: "backup_test_note",
		value: "x",
		label: "Backup test",
		effectiveFrom: "2026-12-01",
		notes: SECRET_NOTE,
	});
});

const bucket = (): R2Bucket => env.BACKUPS;
const good = (): BackupEnv => ({ DB: env.DB, BACKUPS: bucket(), BACKUP_KEY: KEY });

async function keys(prefix = ""): Promise<string[]> {
	const out: string[] = [];
	let cursor: string | undefined;
	do {
		const page = await bucket().list({ prefix, ...(cursor === undefined ? {} : { cursor }) });
		out.push(...page.objects.map((o) => o.key));
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor !== undefined);
	return out;
}

async function emptyBucket(): Promise<void> {
	const all = await keys();
	if (all.length > 0) await bucket().delete(all);
}

async function put(key: string, text = "stand-in"): Promise<void> {
	await bucket().put(key, text);
}

beforeEach(emptyBucket);
afterEach(() => {
	vi.restoreAllMocks();
});

/** The bucket with its calls watched, and `head` or `put` optionally replaced. */
function watched(overrides: { head?: BackupBucket["head"]; put?: BackupBucket["put"] } = {}) {
	const calls: string[] = [];
	/** The options of every `put`. */
	const putOptions: unknown[] = [];
	const real: BackupBucket = bucket();
	const spy: BackupBucket = {
		head: (key) => {
			calls.push("head");
			return overrides.head === undefined ? real.head(key) : overrides.head(key);
		},
		put: (key, value, options) => {
			calls.push("put");
			putOptions.push(options);
			return overrides.put === undefined ? real.put(key, value, options) : overrides.put(key, value, options);
		},
		list: (options) => {
			calls.push("list");
			return real.list(options);
		},
		delete: (keys) => {
			calls.push("delete");
			return real.delete(keys);
		},
	};
	return { calls, putOptions, bucket: spy };
}

describe("a backup", () => {
	test("is one encrypted object per household day, Standard storage, that opens with the key into a dump of every table", async () => {
		const spy = watched();
		const outcome = await runBackup({ ...good(), BACKUPS: spy.bucket }, d("2026-12-03"), NOW);
		expect(outcome).toMatchObject({ status: "written", day: "2026-12-03", weekly: true, removed: 0 });
		expect(await keys(DAILY_PREFIX)).toEqual(["backups/daily/2026-12-03.hbb"]);

		// The local R2 simulator doesn't keep a storage class, so what the job asks for is checked on the call: Standard,
		// and never over an existing object, for the daily object and the weekly copy alike.
		expect(spy.putOptions).toEqual([
			{ storageClass: "Standard", onlyIf: { etagDoesNotMatch: "*" } },
			{ storageClass: "Standard", onlyIf: { etagDoesNotMatch: "*" } },
		]);
		const stored = await bucket().get(backupKey("daily", d("2026-12-03")));
		const sealed = new Uint8Array((await stored?.arrayBuffer()) ?? new ArrayBuffer(0));
		const opened = await decryptBackup(KEY, sealed, { expectedDay: "2026-12-03" });
		expect(opened.day).toBe("2026-12-03");
		const text = new TextDecoder().decode(opened.plain);
		const manifest = readManifest(text);
		expect(manifest).toMatchObject({ day: "2026-12-03", createdAt: "2026-12-03T09:00:00.000Z" });
		expect(manifest?.tables.map((x) => x.name)).toEqual([...DUMP_TABLES]);
		for (const table of manifest?.tables ?? []) {
			const count = await env.DB.prepare(`SELECT count(*) AS n FROM "${table.name}"`).first<number>("n");
			expect(table.rows, table.name).toBe(count);
		}
		expect(text).toContain(SECRET_NOTE);
		expect(outcome.status === "written" && outcome.rows).toBe(
			manifest?.tables.reduce((sum, x) => sum + x.rows, 0),
		);
		// The outcome reports both sizes: the dump as text, and what is stored (compressed, then encrypted).
		expect(outcome.status === "written" && outcome.dumpBytes).toBe(new TextEncoder().encode(text).length);
		expect(outcome.status === "written" && outcome.bytes).toBe(sealed.length);
		expect(sealed.length).toBeLessThan(new TextEncoder().encode(text).length);
	});

	test("the day is bound into the object: the same bytes under another day's name are refused when that day is expected", async () => {
		await runBackup(good(), d("2026-12-03"), NOW);
		const stored = await bucket().get(backupKey("daily", d("2026-12-03")));
		const sealed = new Uint8Array((await stored?.arrayBuffer()) ?? new ArrayBuffer(0));
		await expect(decryptBackup(KEY, sealed, { expectedDay: "2026-12-04" })).rejects.toThrow(
			expect.objectContaining({ code: "day_mismatch" }),
		);
	});

	test("nothing readable is stored: no plaintext and no key in any object", async () => {
		await runBackup(good(), d("2026-12-03"), NOW);
		for (const key of await keys()) {
			const object = await bucket().get(key);
			const raw = new TextDecoder("latin1").decode(await object?.arrayBuffer());
			expect(raw, key).not.toContain(SECRET_NOTE);
			expect(raw, key).not.toContain("INSERT INTO");
			expect(raw, key).not.toContain(KEY);
		}
	});

	test("the weekly copy is the same bytes, and only the first backup of a Monday-to-Sunday week makes one", async () => {
		await runBackup(good(), d("2026-12-03"), NOW); // a Thursday: first of its week
		await runBackup(good(), d("2026-12-04"), NOW); // the Friday: the week has one
		await runBackup(good(), d("2026-12-07"), NOW); // the next Monday: a new week
		expect(await keys(WEEKLY_PREFIX)).toEqual([
			"backups/weekly/2026-12-03.hbb",
			"backups/weekly/2026-12-07.hbb",
		]);
		const daily = await bucket().get(backupKey("daily", d("2026-12-03")));
		const weekly = await bucket().get(backupKey("weekly", d("2026-12-03")));
		expect(new Uint8Array((await weekly?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(
			new Uint8Array((await daily?.arrayBuffer()) ?? new ArrayBuffer(0)),
		);
	});

	test("two backups never share a nonce, even of the same data on the same day's neighbours", async () => {
		await runBackup(good(), d("2026-12-03"), NOW);
		await runBackup(good(), d("2026-12-04"), NOW);
		const nonce = async (key: string) =>
			Array.from(
				new Uint8Array((await (await bucket().get(key))?.arrayBuffer()) ?? new ArrayBuffer(0)).slice(14, 26),
			).join(",");
		expect(await nonce(backupKey("daily", d("2026-12-03")))).not.toBe(
			await nonce(backupKey("daily", d("2026-12-04"))),
		);
	});
});

describe("idempotent per day", () => {
	test("a second run for the same day does nothing: no dump, no write, the object is untouched", async () => {
		await runBackup(good(), d("2026-12-03"), NOW);
		const before = await bucket().head(backupKey("daily", d("2026-12-03")));
		const spy = watched();
		const again = await runBackup(
			{ ...good(), BACKUPS: spy.bucket },
			d("2026-12-03"),
			new Date("2026-12-03T12:00:00Z"),
		);
		expect(again).toEqual({ status: "skipped", day: "2026-12-03" });
		expect(spy.calls).toEqual(["head"]);
		expect((await bucket().head(backupKey("daily", d("2026-12-03"))))?.etag).toBe(before?.etag);
	});

	test("a night that failed after the daily write is healed the next night: the week still gets its weekly copy", async () => {
		// Thursday's daily object is there, but its weekly copy and the thinning never happened (a later step threw).
		await put(backupKey("daily", d("2026-12-03")));
		// Thursday's own retry stops at the existing object, on purpose: nothing is rewritten and no weekly is made.
		expect((await runBackup(good(), d("2026-12-03"), NOW)).status).toBe("skipped");
		expect(await keys(WEEKLY_PREFIX)).toEqual([]);
		// Friday is the first backup of that week to write, so it makes the week's weekly copy and thins the old ones.
		const friday = await runBackup(good(), d("2026-12-04"), NOW);
		expect(friday).toMatchObject({ status: "written", weekly: true });
		expect(await keys(WEEKLY_PREFIX)).toEqual([backupKey("weekly", d("2026-12-04"))]);
	});

	test("an object that appears between the check and the write is never overwritten", async () => {
		await put(backupKey("daily", d("2026-12-03")), "the first writer's bytes");
		const spy = watched({ head: () => Promise.resolve(null) }); // the check saw nothing
		const outcome = await runBackup({ ...good(), BACKUPS: spy.bucket }, d("2026-12-03"), NOW);
		expect(outcome.status).toBe("skipped");
		expect(await (await bucket().get(backupKey("daily", d("2026-12-03"))))?.text()).toBe(
			"the first writer's bytes",
		);
		expect(await keys(WEEKLY_PREFIX)).toEqual([]);
	});
});

describe("a missing or bad key or bucket fails loudly and writes nothing", () => {
	test.each([
		["no key", undefined, "key_missing"],
		["an empty key", "", "key_missing"],
		["a short key", "c2hvcnQ=", "key_invalid"],
		["not base64", "this is not base64 at all, sorry", "key_invalid"],
		["an all-zero key", btoa(String.fromCharCode(...new Array<number>(32).fill(0))), "key_invalid"],
	])("%s", async (_name, key, code) => {
		const spy = watched();
		const bad: BackupEnv = {
			DB: env.DB,
			BACKUPS: spy.bucket,
			...(key === undefined ? {} : { BACKUP_KEY: key }),
		};
		await expect(runBackup(bad, d("2026-12-03"), NOW)).rejects.toThrow(expect.objectContaining({ code }));
		expect(spy.calls).toEqual([]);
		expect(await keys()).toEqual([]);
	});

	test("no bucket bound", async () => {
		await expect(runBackup({ DB: env.DB, BACKUP_KEY: KEY }, d("2026-12-03"), NOW)).rejects.toThrow(
			expect.objectContaining({ code: "bucket_missing" }),
		);
	});

	test("the failure is a BackupError with a plain message that holds neither the key nor any data", async () => {
		try {
			await runBackup(
				{ DB: env.DB, BACKUPS: bucket(), BACKUP_KEY: "hunter2-not-a-key" },
				d("2026-12-03"),
				NOW,
			);
			expect.unreachable();
		} catch (error) {
			expect(error).toBeInstanceOf(BackupError);
			expect(String(error)).not.toContain("hunter2");
			expect(String(error)).toMatch(/32 random bytes/);
		}
	});

	test("a dump bigger than the limit is refused before anything is encrypted or written", async () => {
		const spy = watched();
		await expect(
			runBackup({ ...good(), BACKUPS: spy.bucket }, d("2026-12-03"), NOW, { maxBytes: 1000 }),
		).rejects.toThrow(expect.objectContaining({ code: "too_large" }));
		expect(spy.calls).toEqual(["head"]);
		expect(await keys()).toEqual([]);
	});

	test("a failed write deletes nothing", async () => {
		for (let i = 1; i <= 20; i++) await put(backupKey("daily", d(`2026-11-${String(i).padStart(2, "0")}`)));
		const spy = watched({ put: () => Promise.reject(new Error("R2 said no")) });
		await expect(runBackup({ ...good(), BACKUPS: spy.bucket }, d("2026-12-03"), NOW)).rejects.toThrow(
			"R2 said no",
		);
		expect(spy.calls).not.toContain("delete");
		expect(await keys(DAILY_PREFIX)).toHaveLength(20);
	});
});

describe("retention", () => {
	test("keeps 14 daily and 8 weekly copies, deleting the oldest of its own names after a good write", async () => {
		for (let i = 1; i <= 25; i++) await put(backupKey("daily", d(`2026-11-${String(i).padStart(2, "0")}`)));
		for (const day of [
			"2026-10-05",
			"2026-10-12",
			"2026-10-19",
			"2026-10-26",
			"2026-11-02",
			"2026-11-09",
			"2026-11-16",
			"2026-11-23",
		])
			await put(backupKey("weekly", d(day)));
		const outcome = await runBackup(good(), d("2026-12-01"), NOW); // a Tuesday: no weekly yet this week
		expect(outcome).toMatchObject({ status: "written", weekly: true });
		const daily = await keys(DAILY_PREFIX);
		expect(daily).toHaveLength(14);
		expect(daily.at(0)).toBe("backups/daily/2026-11-13.hbb");
		expect(daily.at(-1)).toBe("backups/daily/2026-12-01.hbb");
		const weekly = await keys(WEEKLY_PREFIX);
		expect(weekly).toHaveLength(8);
		expect(weekly).not.toContain("backups/weekly/2026-10-05.hbb");
		expect(weekly).toContain("backups/weekly/2026-12-01.hbb");
		expect(outcome.status === "written" && outcome.removed).toBe(11 + 2);
	});

	test("never deletes anything it didn't name itself", async () => {
		const others = [
			"backups/daily/notes.txt",
			"backups/daily/2020-01-01.hbb.bak",
			"backups/other/2020-01-01.hbb",
			"manual/2020-01-01.hbb",
			"readme",
			"backups/weekly/2020-13-45.hbb",
		];
		for (const key of others) await put(key);
		for (let i = 1; i <= 20; i++) await put(backupKey("daily", d(`2026-11-${String(i).padStart(2, "0")}`)));
		await runBackup(good(), d("2026-12-03"), NOW);
		const left = await keys();
		for (const key of others) expect(left, key).toContain(key);
		expect(await keys(DAILY_PREFIX)).toHaveLength(14 + 2); // 14 of ours + the two odd names under the folder
	});

	test("lists every page: more objects than one listing returns are all considered", async () => {
		// 1,050 objects is more than one page of R2's list (1,000).
		const batch: Promise<void>[] = [];
		for (let i = 0; i < 1050; i++) {
			const day = new Date(Date.UTC(2020, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
			batch.push(put(backupKey("daily", d(day)), "x"));
		}
		await Promise.all(batch);
		await runBackup(good(), d("2026-12-03"), NOW);
		expect(await keys(DAILY_PREFIX)).toHaveLength(14);
	}, 60_000);
});

describe("logs", () => {
	test("the job writes nothing to the console (no key, no row, no note)", async () => {
		const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
		await runBackup(good(), d("2026-12-03"), NOW);
		await runBackup(good(), d("2026-12-03"), NOW);
		await expect(runBackup({ ...good(), BACKUP_KEY: "nope" }, d("2026-12-04"), NOW)).rejects.toThrow();
		for (const spy of spies) expect(spy).not.toHaveBeenCalled();
	});

	test("the summary line has counts only", async () => {
		const outcome = await runBackup(good(), d("2026-12-03"), NOW);
		const line = describeOutcome(outcome);
		expect(line).toMatch(
			/^Backup written for 2026-12-03: \d+ tables, \d+ rows, \d+ bytes of dump, \d+ bytes stored \(compressed, encrypted\)/,
		);
		expect(line).not.toContain(SECRET_NOTE);
		expect(describeOutcome({ status: "skipped", day: d("2026-12-03") })).toBe(
			"Backup for 2026-12-03 already exists: nothing written.",
		);
	});
});
