import { env } from "cloudflare:workers";
import { PULL_NOW_REFUSAL_WORDS, pullNowResultSchema } from "@home-budget/core/wire";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { liveBodies } from "../../src/jobs/bodies.ts";
import { JOB_RECORD_TABLE, runDueJobs } from "../../src/jobs/dispatch.ts";
import { MANUAL_PULL_TABLE } from "../../src/pull/guard.ts";
import { pullNow } from "../../src/pull/now.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { sealText, loadSettingsKey } from "../../src/simplefin/sealed.ts";
import { saveSealed, SIMPLEFIN_KEY } from "../../src/simplefin/store.ts";
import { TEST_KEY } from "../simplefin/keys.ts";
import { call, localBindings, refused, seedApi } from "../api/helpers.ts";

seedApi();

const db = () => createDb(env.DB);
const at = (iso: string) => new Date(iso);
const epoch = (iso: string): number => Date.parse(iso) / 1000;

/** The bank's answer: the checking account with one coffee the record lacks, and the other two accounts empty. */
const answer = (coffee = true) => ({
	errlist: [],
	accounts: [
		{
			id: "acct-checking",
			name: "Everyday Checking",
			balance: "1234.56",
			"balance-date": epoch("2026-12-03T13:00:00Z"),
			transactions: coffee
				? [
						{
							id: "t2",
							posted: epoch("2026-12-02T17:00:00Z"),
							amount: "-5.25",
							description: "Crypt Coffee Cart",
							pending: false,
						},
					]
				: [],
		},
		{ id: "acct-savings", name: "Vault Savings 7702", balance: "5000.00", transactions: [] },
		{ id: "acct-trust", name: "Vault Savings 9903", balance: "900.00", transactions: [] },
	],
});

let asked = 0;
const bank = (body: unknown, status = 200): Fetch => {
	return () => {
		asked += 1;
		return Promise.resolve(new Response(JSON.stringify(body), { status }));
	};
};
const press = (when: string, send: Fetch) =>
	pullNow(db(), "gomez", at(when), { settingsKey: TEST_KEY, send });
const setMode = (value: string, effectiveFrom: string) =>
	db().insert(t.settings).values({ key: "reconcile_mode", value, label: "Mode", effectiveFrom, notes: "" });
const claims = async () =>
	await db().select().from(t.auditLog).where(eq(t.auditLog.tableName, MANUAL_PULL_TABLE));
const entryCount = async () => (await db().select().from(t.entries)).length;

describe("Pull now", () => {
	test("with no SimpleFIN connection it says so, asks the bank nothing, and records no run", async () => {
		const runs = (await db().select().from(t.reconcileRuns)).length;
		const lines = (await claims()).length;
		const result = await press("2026-12-03T15:00:00Z", bank(answer()));
		expect(result).toEqual({
			kind: "refused",
			reason: "not-connected",
			message: PULL_NOW_REFUSAL_WORDS["not-connected"],
		});
		expect(asked).toBe(0);
		expect((await db().select().from(t.reconcileRuns)).length).toBe(runs);
		// It claimed nothing, so a press right after connecting isn't told to wait.
		expect((await claims()).length).toBe(lines);
	});

	test("in dry-run (the seed's mode) it records the run and writes nothing else, and says it was a dry run", async () => {
		const key = await loadSettingsKey(TEST_KEY);
		if (!key.ok) throw new Error("test key");
		await saveSealed(
			db(),
			await sealText(key.key, "https://user1:secret1@bridge.example.com/simplefin", SIMPLEFIN_KEY),
			"gomez",
			"2026-12-03T15:00:00.000Z",
		);
		const before = await entryCount();
		const result = await press("2026-12-03T15:05:00Z", bank(answer()));
		expect(pullNowResultSchema.parse(result)).toMatchObject({ kind: "done", mode: "dry-run" });
		expect(result.message).toMatch(/^Dry run done: nothing was added/);
		expect(await entryCount()).toBe(before);
		const run = (
			await db().select().from(t.reconcileRuns).where(eq(t.reconcileRuns.id, "run-20261203T150500000Z"))
		).at(0);
		expect(run).toMatchObject({ mode: "dry-run", outcome: "ok" });
		const claim = (await claims()).at(-1);
		expect(claim).toMatchObject({ actorKind: "person", actorId: "gomez", action: "pull-now" });
		expect(claim?.after).toBeNull();
	});

	test("a second press within the cooldown is refused as busy and asks the bank nothing", async () => {
		const asks = asked;
		const lines = (await claims()).length;
		const result = await press("2026-12-03T15:05:30Z", bank(answer()));
		expect(result).toEqual({ kind: "refused", reason: "busy", message: PULL_NOW_REFUSAL_WORDS.busy });
		expect(asked).toBe(asks);
		expect(await claims()).toHaveLength(lines);
	});

	test("two presses at the same moment: exactly one runs", async () => {
		const asks = asked;
		const both = await Promise.all([
			press("2026-12-03T15:20:00Z", bank(answer())),
			press("2026-12-03T15:20:00Z", bank(answer())),
		]);
		expect(both.map((r) => r.kind).sort()).toEqual(["done", "refused"]);
		expect(asked).toBe(asks + 1);
	});

	test("a pull the schedule claimed a moment ago also blocks it, and an old one doesn't", async () => {
		const claimLine = (recordId: string, when: string) =>
			db().insert(t.auditLog).values({
				at: when,
				actorKind: "system",
				action: "run",
				tableName: JOB_RECORD_TABLE,
				recordId,
			});
		await claimLine("pull@2026-12-03T11", "2026-12-03T16:00:00.000Z");
		expect((await press("2026-12-03T16:00:40Z", bank(answer()))).kind).toBe("refused");
		// A health check or backup line is not a pull.
		await claimLine("job-health@2026-12-03T11", "2026-12-03T16:10:00.000Z");
		expect((await press("2026-12-03T16:10:20Z", bank(answer()))).kind).toBe("done");
		// The cooldown is two minutes: a pull claimed longer ago doesn't block.
		await claimLine("pull@2026-12-03T12", "2026-12-03T16:30:00.000Z");
		expect((await press("2026-12-03T16:33:00Z", bank(answer()))).kind).toBe("done");
	});

	test("the cooldown is exact: a claim 119.9 seconds old blocks, and one exactly two minutes old no longer does (the edge is open), and the claim names who pressed", async () => {
		await pullNow(db(), "gomez", at("2026-12-03T18:00:00.000Z"), {
			settingsKey: TEST_KEY,
			send: bank(answer()),
		});
		const early = await press("2026-12-03T18:01:59.900Z", bank(answer()));
		expect(early).toMatchObject({ kind: "refused", reason: "busy" });
		const exact = await pullNow(db(), "morticia", at("2026-12-03T18:02:00.000Z"), {
			settingsKey: TEST_KEY,
			send: bank(answer()),
		});
		expect(exact.kind).toBe("done");
		expect((await claims()).at(-1)).toMatchObject({ actorId: "morticia", at: "2026-12-03T18:02:00.000Z" });
	});

	test("in live it writes the bank's lines into the record and says it was saved", async () => {
		await setMode("live", "2026-12-04");
		const before = await entryCount();
		const result = await press("2026-12-04T15:00:00Z", bank(answer()));
		expect(result).toMatchObject({ kind: "done", mode: "live" });
		expect(result.message).toMatch(/^Pulled and saved\./);
		expect(await entryCount()).toBe(before + 1);
		const run = (
			await db().select().from(t.reconcileRuns).where(eq(t.reconcileRuns.id, "run-20261204T150000000Z"))
		).at(0);
		expect(run).toMatchObject({ mode: "live", outcome: "ok", added: 1 });
	});

	test("a pull that fails is a recorded failed run and an answer in words, with nothing from the bank", async () => {
		const result = await press("2026-12-04T16:00:00Z", bank({ message: "SECRET-BANK-TEXT" }, 403));
		expect(result.kind).toBe("failed");
		// The pull's own sentence about what went wrong, not the catch-all one.
		expect(result.message).not.toMatch(/didn't finish/);
		expect(result.message).not.toMatch(/SECRET|user1|bridge/);
		const run = (
			await db().select().from(t.reconcileRuns).where(eq(t.reconcileRuns.id, "run-20261204T160000000Z"))
		).at(0);
		expect(run?.outcome).not.toBe("ok");
	});

	test("an unexpected error is an answer too, not a crash", async () => {
		const boom: Fetch = () => Promise.reject(new TypeError("network down SECRET-BANK-TEXT"));
		const result = await press("2026-12-04T17:00:00Z", boom);
		expect(result.kind).toBe("failed");
		expect(result.message).not.toMatch(/SECRET/);
	});

	test("with pulls off, or a mode that isn't one, nothing is claimed or asked", async () => {
		const lines = (await claims()).length;
		const asks = asked;
		await setMode("off", "2026-12-06");
		expect(await press("2026-12-06T15:00:00Z", bank(answer()))).toEqual({
			kind: "refused",
			reason: "off",
			message: PULL_NOW_REFUSAL_WORDS.off,
		});
		await setMode("sometimes", "2026-12-07");
		expect((await press("2026-12-07T15:00:00Z", bank(answer()))).kind).toBe("refused");
		expect((await claims()).length).toBe(lines);
		expect(asked).toBe(asks);
	});
});

describe("the schedule and the button never pull at once", () => {
	test("a scheduled pull a moment after a press stands aside and asks the bank nothing; later it runs", async () => {
		await setMode("dry-run", "2026-12-09");
		const bodies = liveBodies({ ...localBindings(), SETTINGS_KEY: TEST_KEY }, db(), bank(answer()));
		await press("2026-12-09T13:59:30Z", bank(answer()));
		const asks = asked;
		const early = await runDueJobs(db(), at("2026-12-09T14:00:10Z"), bodies.run, bodies.real);
		expect(early.ran.find((r) => r.job.job === "pull")?.message).toMatch(/pulled the bank by hand/);
		expect(asked).toBe(asks);
		// Two minutes after the press nothing stands in the way (the next slot, six hours later).
		const later = await runDueJobs(db(), at("2026-12-09T20:00:10Z"), bodies.run, bodies.real);
		expect(later.ran.find((r) => r.job.job === "pull")?.message).toMatch(/dry-run/);
	});
});

describe("POST /api/reconcile/pull", () => {
	test("is for the admin only: a Member is refused before anything is read, and nobody gets a 401", async () => {
		const lines = (await claims()).length;
		const member = await call("/api/reconcile/pull", { as: "morticia", method: "POST" });
		expect((await refused(member)).status).toBe(403);
		expect((await call("/api/reconcile/pull", { method: "POST" })).status).toBe(401);
		expect((await claims()).length).toBe(lines);
	});

	test("an admin gets the answer as a 200 (here, pulls are off by then)", async () => {
		const res = await call("/api/reconcile/pull", {
			as: "gomez",
			method: "POST",
			now: "2026-12-08T15:00:00Z",
			bindings: { SETTINGS_KEY: TEST_KEY },
		});
		expect(res.status).toBe(200);
		expect(pullNowResultSchema.parse(await res.json())).toMatchObject({
			kind: "refused",
			reason: "off",
		});
	});
});
