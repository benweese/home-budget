import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { eq } from "drizzle-orm";
import app from "../../src/index.ts";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { decryptBackup } from "../../src/backup/crypto.ts";
import { readManifest } from "../../src/backup/format.ts";
import { liveBodies } from "../../src/jobs/bodies.ts";
import { JOB_RECORD_TABLE, runDueJobs } from "../../src/jobs/dispatch.ts";
import { keepHealthFresh } from "./fresh-health.ts";
import { TEST_BACKUP_KEY, localBindings, seedApi } from "../api/helpers.ts";

seedApi();
beforeAll(() => keepHealthFresh());

const db = () => createDb(env.DB);
const lines = () =>
	db().select().from(t.auditLog).where(eq(t.auditLog.tableName, JOB_RECORD_TABLE)).orderBy(t.auditLog.id);
const objects = async () => (await env.BACKUPS.list({ prefix: "backups/" })).objects.map((o) => o.key);
const tick = (iso: string, bindings = localBindings()) =>
	app.scheduled({ scheduledTime: Date.parse(iso) }, bindings);

afterEach(() => {
	vi.restoreAllMocks();
});

// New York is UTC-5 in winter: 14:00Z is 09:00 local, so the 04:00 backup slot is 5 hours old (inside the catch-up window).
describe("the hourly trigger runs the real backup", () => {
	test("the backup slot writes that day's encrypted object, and the claim line says it was a real run", async () => {
		await tick("2027-02-10T14:00:00Z");
		expect(await objects()).toContain("backups/daily/2027-02-10.hbb");
		const rows = await lines();
		const claim = rows.find((r) => r.recordId === "backup@2027-02-10T04");
		expect(claim?.action).toBe("run");
		const after = z
			.object({ job: z.string(), stub: z.boolean(), message: z.string() })
			.parse(JSON.parse(claim?.after ?? "null"));
		expect(after).toMatchObject({ job: "backup", stub: false });
		expect(after.message).toMatch(/^Backup written for 2027-02-10: /);
		// The bank pull is real too (nothing is connected here, so it says so and does nothing); the health check is a stub.
		const pull = rows.find((r) => r.recordId === "pull@2027-02-10T09");
		expect(pull?.action).toBe("run");
		expect(JSON.parse(pull?.after ?? "null")).toMatchObject({ stub: false, mode: "dry-run" });
	});

	test("the backup is stamped with the tick's moment, and the tick reports what the body did (counts only)", async () => {
		const bodies = liveBodies(localBindings(), db());
		const result = await runDueJobs(db(), new Date("2027-02-15T14:00:00Z"), bodies.run, bodies.real);
		const backup = result.ran.find((r) => r.job.job === "backup");
		expect(backup?.action).toBe("run");
		expect(backup?.message).toMatch(
			/^Backup written for 2027-02-15: \d+ tables, \d+ rows, \d+ bytes of dump, \d+ bytes stored/,
		);
		const stored = await env.BACKUPS.get("backups/daily/2027-02-15.hbb");
		const { plain } = await decryptBackup(
			TEST_BACKUP_KEY,
			new Uint8Array((await stored?.arrayBuffer()) ?? new ArrayBuffer(0)),
			{ expectedDay: "2027-02-15" },
		);
		expect(readManifest(new TextDecoder().decode(plain))).toMatchObject({
			day: "2027-02-15",
			createdAt: "2027-02-15T14:00:00.000Z",
		});
	});

	test("a second tick in the same day writes nothing more", async () => {
		await tick("2027-02-12T14:00:00Z");
		const before = await objects();
		await tick("2027-02-12T14:30:00Z");
		await tick("2027-02-12T15:00:00Z");
		expect(await objects()).toEqual(before);
	});

	test("the manual tick route and a bare runDueJobs stay stubs: they never touch the bucket", async () => {
		const before = await objects();
		const result = await runDueJobs(db(), new Date("2027-02-14T14:00:00Z"));
		expect(result.ran.map((r) => r.action)).toContain("would-run");
		expect(await objects()).toEqual(before);
	});
});

describe("a backup that can't be written", () => {
	test("no key: the invocation fails with a plain message, the failure is in the audit log, nothing is written, the other jobs still ran", async () => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const before = await objects();
		const bindings = { ...localBindings(), BACKUP_KEY: undefined };
		await expect(tick("2027-02-16T14:00:00Z", bindings)).rejects.toThrow(
			"Scheduled job failed: backup (BackupError: key_missing). See the scheduled_job lines in the audit log.",
		);
		expect(await objects()).toEqual(before);
		const rows = await lines();
		// A failed backup does not claim its slot (it is tried again the next hour); the failure line names the tick.
		expect(rows.some((r) => r.recordId === "backup@2027-02-16T04")).toBe(false);
		const failed = rows.find((r) => r.recordId === "failed@backup@2027-02-16T04@2027-02-16T14:00:00.000Z");
		expect(failed?.action).toBe("failed");
		expect(JSON.parse(failed?.after ?? "null")).toMatchObject({
			job: "backup",
			error: "BackupError: key_missing",
		});
		// The rest of the tick ran before it was reported.
		expect(rows.some((r) => r.recordId === "pull@2027-02-16T09")).toBe(true);
		expect(rows.some((r) => r.recordId === "job-health@2027-02-16T06")).toBe(true);
		// One plain sentence in the logs.
		expect(spy.mock.calls).toEqual([["No backup key is set (the BACKUP_KEY secret). Nothing was written."]]);
	});

	test("a bad key: the same, and the key itself is nowhere in the failure, the audit log or the logs", async () => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const bad = "hunter2-this-is-not-a-valid-key";
		const bindings = { ...localBindings(), BACKUP_KEY: bad };
		const error = await tick("2027-02-17T14:00:00Z", bindings).then(
			() => undefined,
			(e: unknown) => e,
		);
		expect(String(error)).toContain("BackupError: key_invalid");
		expect(String(error)).not.toContain(bad);
		expect(JSON.stringify(await lines())).not.toContain(bad);
		expect(JSON.stringify(spy.mock.calls)).not.toContain(bad);
		expect(await objects()).not.toContain("backups/daily/2027-02-17.hbb");
	});

	test("no bucket: it fails the same way", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const bindings = { ...localBindings(), BACKUPS: undefined };
		await expect(tick("2027-02-18T14:00:00Z", bindings)).rejects.toThrow(
			"backup (BackupError: bucket_missing)",
		);
	});

	test("a failed tick is retried the next hour: fixing the key within the window saves that night's backup", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		await expect(
			tick("2027-02-19T14:00:00Z", { ...localBindings(), BACKUP_KEY: undefined }),
		).rejects.toThrow();
		expect(await objects()).not.toContain("backups/daily/2027-02-19.hbb");
		await tick("2027-02-19T15:00:00Z", { ...localBindings(), BACKUP_KEY: TEST_BACKUP_KEY });
		expect(await objects()).toContain("backups/daily/2027-02-19.hbb");
		// And it is done for the day.
		const claims = (await lines()).filter((r) => r.recordId === "backup@2027-02-19T04");
		expect(claims).toHaveLength(1);
	});

	test("a key fixed after the window (6 hours after the slot) waits for the next night", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		await expect(
			tick("2027-02-21T14:00:00Z", { ...localBindings(), BACKUP_KEY: undefined }),
		).rejects.toThrow();
		await tick("2027-02-21T16:00:00Z", { ...localBindings(), BACKUP_KEY: TEST_BACKUP_KEY }); // 11:00 local
		expect(await objects()).not.toContain("backups/daily/2027-02-21.hbb");
		// The health check (06:00 local) sees the failed night and says so: that is its job.
		await expect(tick("2027-02-22T14:00:00Z")).rejects.toThrow("job-health (HealthError: backup-failed)");
		expect(await objects()).toContain("backups/daily/2027-02-22.hbb");
	});

	test("every failed hour is a failed invocation (so an alert can fire), and a failure inside the retry never stops the other jobs", async () => {
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const bindings = { ...localBindings(), BACKUP_KEY: undefined };
		await expect(tick("2027-02-23T14:00:00Z", bindings)).rejects.toThrow("backup (BackupError: key_missing)");
		await expect(tick("2027-02-23T15:00:00Z", bindings)).rejects.toThrow("backup (BackupError: key_missing)");
		const failures = (await lines()).filter((r) => r.recordId.startsWith("failed@backup@2027-02-23T04@"));
		expect(failures).toHaveLength(2);
	});
});
