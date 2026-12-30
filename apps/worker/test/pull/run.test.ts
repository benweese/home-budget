import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { liveBodies } from "../../src/jobs/bodies.ts";
import { JOB_RECORD_TABLE, runDueJobs } from "../../src/jobs/dispatch.ts";
import { parseIsoDate } from "@home-budget/core";
import { PullError, runPull } from "../../src/pull/run.ts";
import { sealText, loadSettingsKey } from "../../src/simplefin/sealed.ts";
import { saveSealed, wipeSealed, SIMPLEFIN_KEY } from "../../src/simplefin/store.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { TEST_KEY } from "../simplefin/keys.ts";
import { client, localBindings, ok, seedApi } from "../api/helpers.ts";

seedApi();

const db = () => createDb(env.DB);
/** The seed's Thursday, 10:00 in New York. */
const NOW = new Date("2026-12-03T15:00:00Z");
const epoch = (iso: string): number => Date.parse(iso) / 1000;
const ACCESS = "https://user1:secret1@bridge.example.com/simplefin";

async function connect(): Promise<void> {
	const key = await loadSettingsKey(TEST_KEY);
	if (!key.ok) throw new Error("test key");
	await saveSealed(db(), await sealText(key.key, ACCESS, SIMPLEFIN_KEY), "gomez", NOW.toISOString());
}

interface Calls {
	url: string;
	headers: Record<string, string>;
}
function bank(body: unknown, status = 200): { send: Fetch; calls: Calls[] } {
	const calls: Calls[] = [];
	const send: Fetch = (input, init) => {
		const headers = new Headers(init.headers);
		calls.push({ url: input, headers: { authorization: headers.get("Authorization") ?? "" } });
		return Promise.resolve(new Response(JSON.stringify(body), { status }));
	};
	return { send, calls };
}

/** What the bank says on the seed's Thursday: the pending Raven's Roost posted, a coffee the record lacks, the train set pending. */
const goodAnswer = {
	errlist: [],
	accounts: [
		{
			id: "acct-checking",
			name: "Everyday Checking",
			balance: "1234.56",
			"available-balance": "1200.00",
			"balance-date": epoch("2026-12-03T13:00:00Z"),
			transactions: [
				{
					id: "t1",
					posted: epoch("2026-12-02T17:00:00Z"),
					amount: "-26.50",
					description: "RAVENS ROOST #4",
					pending: false,
				},
				{
					id: "t2",
					posted: epoch("2026-12-02T17:00:00Z"),
					amount: "-5.25",
					description: "Crypt Coffee Cart",
					pending: false,
				},
				{ id: "t3", posted: 0, amount: "-129.00", description: "MODEL RAIL EMPORIUM", pending: true },
			],
		},
		{
			id: "acct-savings",
			name: "Vault Savings 7702",
			balance: "5000.00",
			"balance-date": epoch("2026-12-03T13:00:00Z"),
			transactions: [],
		},
		{
			id: "acct-trust",
			name: "Vault Savings 9903",
			balance: "900.00",
			"balance-date": epoch("2026-12-03T13:00:00Z"),
			transactions: [],
		},
	],
};

const entryByNote = async (note: string) =>
	(await db().select().from(t.entries).where(eq(t.entries.note, note))).at(0);
/** The run a pull at `iso` saved (its id is made from the moment). */
const runAt = async (iso: string) =>
	(
		await db()
			.select()
			.from(t.reconcileRuns)
			.where(eq(t.reconcileRuns.id, `run-${iso.replace(/[^0-9A-Za-z]/g, "")}`))
	).at(0);
const checking = async () =>
	(await db().select().from(t.accounts).where(eq(t.accounts.role, "checking"))).at(0);

describe("a pull with no connection", () => {
	test("does nothing and says so (not an alarm: the connection may not be made yet)", async () => {
		const { send, calls } = bank(goodAnswer);
		const line = await runPull(db(), "live", NOW, { settingsKey: TEST_KEY, send });
		expect(line).toMatch(/isn't connected/);
		expect(calls).toEqual([]);
		expect(await runAt(NOW.toISOString())).toBeUndefined();
	});

	test("a saved connection with no usable key is a recorded failure", async () => {
		await connect();
		const { send, calls } = bank(goodAnswer);
		await expect(
			runPull(db(), "live", new Date("2026-12-03T12:00:00Z"), { settingsKey: undefined, send }),
		).rejects.toMatchObject({
			name: "PullError",
			code: "key-missing",
		});
		expect(calls).toEqual([]);
		expect(await runAt("2026-12-03T12:00:00.000Z")).toMatchObject({ outcome: "error", mode: "live" });
		const logs = await db().select().from(t.pullLog).where(eq(t.pullLog.runId, "run-20261203T120000000Z"));
		expect(logs).toHaveLength(3);
		expect(logs.every((l) => !l.ok && l.error === "key-missing")).toBe(true);
	});
});

describe("a dry-run pull", () => {
	test("reports and records, and writes no entry, balance or roll state", async () => {
		const before = (await db().select().from(t.entries)).length;
		const accountBefore = await checking();
		const { send, calls } = bank(goodAnswer);
		const line = await runPull(db(), "dry-run", new Date("2026-12-03T14:00:00Z"), {
			settingsKey: TEST_KEY,
			send,
		});
		expect(line).toMatch(/dry-run, nothing written/);
		expect(line).toMatch(/1 would be added/);
		expect((await db().select().from(t.entries)).length).toBe(before);
		expect(await checking()).toEqual(accountBefore);
		expect(await runAt("2026-12-03T14:00:00.000Z")).toMatchObject({
			mode: "dry-run",
			outcome: "ok",
			added: 0,
			updated: 0,
			missing: 1,
		});
		const health = (await db().select().from(t.jobHealth)).at(0);
		expect(health?.lastGoodPullAt).toBe("2026-12-03T14:00:00.000Z");
		// The live-run stamp is the one dry runs never move.
		expect(health?.lastGoodLiveRunAt).not.toBe("2026-12-03T14:00:00.000Z");
		// The request: the bare address, the Basic header, pending lines asked for, no credentials in the URL.
		const call = calls.at(0);
		expect(call?.url).toMatch(
			/^https:\/\/bridge\.example\.com\/simplefin\/accounts\?start-date=\d+&end-date=\d+&pending=1&version=2$/,
		);
		expect(call?.url).not.toMatch(/secret1|user1/);
		expect(call?.headers["authorization"]).toBe(`Basic ${btoa("user1:secret1")}`);
	});
});

describe("a live pull", () => {
	test("posts what posted, adds what is missing, moves what is pending and keeps the bank's balances", async () => {
		// A person's note on a line the pull is about to post and match: the pull never touches it (MR-270).
		await env.DB.prepare("UPDATE entries SET user_note = 'Lunch with the cousins' WHERE note = ?")
			.bind("The Raven's Roost")
			.run();
		const { send } = bank(goodAnswer);
		const line = await runPull(db(), "live", NOW, { settingsKey: TEST_KEY, send });
		expect(line).toMatch(/^Pulled the bank \(live\)/);

		const roost = await entryByNote("The Raven's Roost");
		expect(roost).toMatchObject({
			userNote: "Lunch with the cousins",
			status: "posted",
			confirmed: true,
			postedOn: "2026-12-02",
			amountCents: -2_650,
		});
		const coffee = await entryByNote("Crypt Coffee Cart");
		expect(coffee).toMatchObject({
			status: "posted",
			source: "bank",
			confirmed: true,
			date: "2026-12-02",
			postedOn: "2026-12-02",
			amountCents: -525,
			owner: "household",
			createdBy: null,
			// No alias knows this line, so its note stays open to fix once it locks.
			neededNote: true,
		});
		const train = await entryByNote("Model Rail Emporium #trains");
		expect(train?.status).toBe("pending");

		expect(await checking()).toMatchObject({
			balanceCents: 123_456,
			availableCents: 120_000,
			balanceAsOf: "2026-12-03T13:00:00.000Z",
		});
		const savings = (await db().select().from(t.accounts).where(eq(t.accounts.role, "savings"))).at(0);
		expect(savings?.balanceCents).toBe(500_000);

		expect(await runAt(NOW.toISOString())).toMatchObject({
			mode: "live",
			outcome: "ok",
			added: 1,
			error: null,
		});
		const health = (await db().select().from(t.jobHealth)).at(0);
		expect(health).toMatchObject({
			lastGoodPullAt: NOW.toISOString(),
			lastGoodLiveRunAt: NOW.toISOString(),
			needsRelogin: false,
			lastError: null,
		});

		// Every change has an audit line from the system, under this run.
		const audit = await db()
			.select()
			.from(t.auditLog)
			.where(and(eq(t.auditLog.tableName, "entries"), eq(t.auditLog.actorKind, "system")));
		expect(audit.map((a) => a.action).sort()).toEqual(["create", "update", "update"]);
		expect(audit.every((a) => a.runId !== null)).toBe(true);
		// Nothing in the pull's own records holds bank text beyond the entry's note.
		const logs = await db()
			.select()
			.from(t.pullLog)
			.where(eq(t.pullLog.runId, (await runAt(NOW.toISOString()))?.id ?? ""));
		expect(logs.map((l) => [l.ok, l.itemCount, l.pendingCount, l.bankUpdatedOn])).toContainEqual([
			true,
			3,
			1,
			"2026-12-03",
		]);
	});

	test("the next pull of the same lines changes nothing", async () => {
		const entries = (await db().select().from(t.entries)).length;
		const { send } = bank(goodAnswer);
		await runPull(db(), "live", new Date("2026-12-03T21:00:00Z"), { settingsKey: TEST_KEY, send });
		expect((await db().select().from(t.entries)).length).toBe(entries);
		expect(await runAt("2026-12-03T21:00:00.000Z")).toMatchObject({ added: 0, updated: 0, matched: 3 });
	});

	test("a balance-date older than the pull's own posted lines is stamped with the newest posted line (no double count)", async () => {
		// The bank's balance-date lags a day (Wed) while a line posted Thu: the balance already holds it, so the
		// stored as-of must not sit before that line's day or the app adds the line on top again.
		const lagging = {
			...goodAnswer,
			accounts: goodAnswer.accounts.map((a) =>
				a.id === "acct-checking"
					? {
							...a,
							"balance-date": epoch("2026-12-02T20:00:00Z"),
							transactions: [
								...a.transactions,
								{
									id: "t9",
									posted: epoch("2026-12-03T14:00:00Z"),
									amount: "-12.00",
									description: "Cobweb Hardware",
									pending: false,
								},
							],
						}
					: a,
			),
		};
		const { send } = bank(lagging);
		await runPull(db(), "live", new Date("2026-12-03T21:30:00Z"), { settingsKey: TEST_KEY, send });
		// The stamp is the newest posted line's own moment, not the pull's: lines the app holds beyond it still add on top.
		expect((await checking())?.balanceAsOf).toBe("2026-12-03T14:00:00.000Z");
	});

	test("a balance-date on the same day as the newest posted line stays the bank's own", async () => {
		const sameDay = {
			...goodAnswer,
			accounts: goodAnswer.accounts.map((a) =>
				a.id === "acct-checking"
					? {
							...a,
							"balance-date": epoch("2026-12-03T20:00:00Z"),
							transactions: [
								...a.transactions,
								{
									id: "t8",
									posted: epoch("2026-12-03T14:00:00Z"),
									amount: "-3.00",
									description: "Cobweb Hardware",
									pending: false,
								},
							],
						}
					: a,
			),
		};
		const { send } = bank(sameDay);
		await runPull(db(), "live", new Date("2026-12-03T21:45:00Z"), { settingsKey: TEST_KEY, send });
		expect((await checking())?.balanceAsOf).toBe("2026-12-03T20:00:00.000Z");
	});

	test("a line dated after the pull itself never pushes the stamp past the pull", async () => {
		const ahead = {
			...goodAnswer,
			accounts: goodAnswer.accounts.map((a) =>
				a.id === "acct-checking"
					? {
							...a,
							transactions: [
								...a.transactions,
								{
									id: "t7",
									posted: epoch("2026-12-04T10:00:00Z"),
									amount: "-1.00",
									description: "Cobweb Hardware",
									pending: false,
								},
							],
						}
					: a,
			),
		};
		const { send } = bank(ahead);
		await runPull(db(), "live", new Date("2026-12-03T21:55:00Z"), { settingsKey: TEST_KEY, send });
		expect((await checking())?.balanceAsOf).toBe("2026-12-03T21:55:00.000Z");
	});

	test("an entry the bank never shows rolls forward behind it and is remembered", async () => {
		// The planned manicure (Dec 5) is in the future: untouched. A Charged entry dated Dec 1 the bank doesn't know rolls.
		await db().insert(t.entries).values({
			id: "entry-lost-1",
			date: "2026-12-01",
			amountCents: -999,
			status: "charged",
			source: "typed",
			confirmed: false,
			note: "Lost receipt",
			owner: "household",
			createdAt: "2026-12-01T12:00:00.000Z",
			updatedAt: "2026-12-01T12:00:00.000Z",
		});
		const { send } = bank(goodAnswer);
		await runPull(db(), "live", new Date("2026-12-03T22:00:00Z"), { settingsKey: TEST_KEY, send });
		const lost = await entryByNote("Lost receipt");
		expect(lost?.date).toBe("2026-12-03");
		expect(lost?.updatedAt).toBe("2026-12-03T22:00:00.000Z");
		const state = (await db().select().from(t.rollState).where(eq(t.rollState.entryId, "entry-lost-1"))).at(
			0,
		);
		expect(state?.origin).toBe("2026-12-01");
	});
});

describe("roll state across pulls", () => {
	const seedEntry = (id: string, note: string, status: "charged" | "pending") =>
		db().insert(t.entries).values({
			id,
			date: "2026-12-02",
			amountCents: -300,
			status,
			source: "typed",
			confirmed: false,
			note,
			owner: "household",
			createdAt: "2026-12-02T12:00:00.000Z",
			updatedAt: "2026-12-02T12:00:00.000Z",
		});
	const rollOf = async (id: string) =>
		(await db().select().from(t.rollState).where(eq(t.rollState.entryId, id))).at(0);

	test("a Pending entry whose bank line vanished goes back to Charged, and its state gains the day it vanished", async () => {
		await seedEntry("entry-vanish-1", "Gone pending thing", "pending");
		await db()
			.insert(t.rollState)
			.values({ entryId: "entry-vanish-1", origin: "2026-12-01", vanishedOn: null });
		const { send } = bank(goodAnswer);
		await runPull(db(), "live", new Date("2026-12-03T23:00:00Z"), { settingsKey: TEST_KEY, send });
		expect(await entryByNote("Gone pending thing")).toMatchObject({ status: "charged" });
		expect(await rollOf("entry-vanish-1")).toMatchObject({ origin: "2026-12-01", vanishedOn: "2026-12-03" });
	});

	test("an entry the bank shows as pending keeps the day it was spent, and isn't listed as missed", async () => {
		await seedEntry("entry-pending-1", "Hollow Hardware", "charged");
		await db()
			.insert(t.rollState)
			.values({ entryId: "entry-pending-1", origin: "2026-11-20", vanishedOn: null });
		const withPending = {
			...goodAnswer,
			accounts: [
				{
					...goodAnswer.accounts[0],
					transactions: [
						...(goodAnswer.accounts[0]?.transactions ?? []),
						{ id: "t8", posted: 0, amount: "-3.00", description: "Hollow Hardware", pending: true },
					],
				},
				...goodAnswer.accounts.slice(1),
			],
		};
		await runPull(db(), "live", new Date("2026-12-03T23:15:00Z"), {
			settingsKey: TEST_KEY,
			send: bank(withPending).send,
		});
		expect(await entryByNote("Hollow Hardware")).toMatchObject({ status: "pending" });
		// Well past the roll cap from its origin, yet the bank has it: it keeps the origin and is not "Didn't post".
		expect(await rollOf("entry-pending-1")).toMatchObject({ origin: "2026-11-20", vanishedOn: null });
		const page = await client("gomez").api.reconcile.$get({ query: {} });
		expect(ok(page, await page.json()).needsAdmin.didntPost.map((i) => i.entryId)).toEqual([]);
	});

	test("an entry the bank now shows drops its roll state", async () => {
		await seedEntry("entry-matched-1", "Cobweb Cafe", "charged");
		await db()
			.insert(t.rollState)
			.values({ entryId: "entry-matched-1", origin: "2026-11-30", vanishedOn: null });
		const withLine = {
			...goodAnswer,
			accounts: [
				{
					...goodAnswer.accounts[0],
					transactions: [
						...(goodAnswer.accounts[0]?.transactions ?? []),
						{
							id: "t9",
							posted: epoch("2026-12-02T17:00:00Z"),
							amount: "-3.00",
							description: "Cobweb Cafe",
							pending: false,
						},
					],
				},
				...goodAnswer.accounts.slice(1),
			],
		};
		await runPull(db(), "live", new Date("2026-12-03T23:30:00Z"), {
			settingsKey: TEST_KEY,
			send: bank(withLine).send,
		});
		expect(await entryByNote("Cobweb Cafe")).toMatchObject({ status: "posted", confirmed: true });
		expect(await rollOf("entry-matched-1")).toBeUndefined();
	});
});

describe("a pull that can't work", () => {
	const record = async (iso: string) => ({
		run: await runAt(iso),
		health: (await db().select().from(t.jobHealth)).at(0),
	});

	test("a bank that needs a new login stops before anything is reconciled, and says so", async () => {
		const { send } = bank({
			errlist: [{ code: "con.auth", msg: "log in again", conn_id: "c1" }],
			accounts: goodAnswer.accounts,
		});
		const entries = (await db().select().from(t.entries)).length;
		await expect(
			runPull(db(), "live", new Date("2026-12-04T14:00:00Z"), { settingsKey: TEST_KEY, send }),
		).rejects.toBeInstanceOf(PullError);
		expect((await db().select().from(t.entries)).length).toBe(entries);
		const { run, health } = await record("2026-12-04T14:00:00.000Z");
		expect(run).toMatchObject({ outcome: "needs-relogin", mode: "live" });
		expect(health).toMatchObject({ needsRelogin: true });
		expect(health?.lastError).toMatch(/new login/);
	});

	test("a good pull afterwards clears the login flag", async () => {
		const { send } = bank(goodAnswer);
		await runPull(db(), "live", new Date("2026-12-04T20:00:00Z"), { settingsKey: TEST_KEY, send });
		expect((await record("2026-12-04T20:00:00.000Z")).health).toMatchObject({
			needsRelogin: false,
			lastError: null,
		});
	});

	test("a refused access (403) is a failed run, flags a new login and never leaks the address", async () => {
		const { send } = bank({}, 403);
		const caught = await runPull(db(), "live", new Date("2026-12-05T14:00:00Z"), {
			settingsKey: TEST_KEY,
			send,
		}).catch((e: unknown) => e);
		expect(caught).toMatchObject({ code: "revoked" });
		expect(JSON.stringify(caught instanceof Error ? caught.message : caught)).not.toMatch(
			/bridge|secret|user1/,
		);
		expect((await record("2026-12-05T14:00:00.000Z")).run).toMatchObject({ outcome: "needs-relogin" });
	});

	test("an unreachable bank, a payment problem and nonsense are failed runs with a fixed code", async () => {
		const down: Fetch = () => Promise.reject(new Error("boom https://user1:secret1@bridge.example.com"));
		await expect(
			runPull(db(), "live", new Date("2026-12-05T15:00:00Z"), { settingsKey: TEST_KEY, send: down }),
		).rejects.toMatchObject({ code: "unreachable" });
		await expect(
			runPull(db(), "live", new Date("2026-12-05T16:00:00Z"), {
				settingsKey: TEST_KEY,
				send: bank({}, 402).send,
			}),
		).rejects.toMatchObject({ code: "payment-required" });
		await expect(
			runPull(db(), "live", new Date("2026-12-05T17:00:00Z"), {
				settingsKey: TEST_KEY,
				send: bank("nope").send,
			}),
		).rejects.toMatchObject({ code: "bad-answer" });
		const runs = await db().select().from(t.reconcileRuns).where(eq(t.reconcileRuns.outcome, "error"));
		expect(JSON.stringify(runs)).not.toMatch(/secret1|user1|bridge\.example/);
	});

	test("a redirect is asked again once; when it stays, the run says the status and host but nothing else", async () => {
		let calls = 0;
		const send: Fetch = () => {
			calls++;
			return Promise.resolve(
				new Response("", {
					status: 302,
					headers: { Location: "https://user1:secret1@moved.example.net/p?token=secret1" },
				}),
			);
		};
		let caught: unknown;
		try {
			await runPull(db(), "live", new Date("2026-12-06T15:00:00Z"), {
				settingsKey: TEST_KEY,
				send,
				pause: () => Promise.resolve(),
			});
		} catch (error) {
			caught = error;
		}
		expect(caught).toMatchObject({ code: "redirected" });
		expect(calls).toBe(2);
		const message = caught instanceof Error ? caught.message : "";
		expect(message).toContain("HTTP 302, to moved.example.net");
		expect(message).not.toMatch(/secret1|user1|token|bridge\.example/);
		const runs = await db().select().from(t.reconcileRuns).where(eq(t.reconcileRuns.outcome, "error"));
		expect(JSON.stringify(runs)).toContain("HTTP 302, to moved.example.net");
		expect(JSON.stringify(runs)).not.toMatch(/secret1|user1|token/);
	});

	test("a bank with no checking account is a failed run", async () => {
		const { send } = bank({ accounts: [goodAnswer.accounts[1]] });
		await expect(
			runPull(db(), "live", new Date("2026-12-06T14:00:00Z"), { settingsKey: TEST_KEY, send }),
		).rejects.toMatchObject({ code: "no-checking" });
	});

	test("a savings account the bank reports an error for is logged, and the pull still reconciles checking", async () => {
		const { send } = bank({
			...goodAnswer,
			errlist: [{ code: "act.hmm", msg: "x", account_id: "acct-savings" }],
		});
		await runPull(db(), "live", new Date("2026-12-06T20:00:00Z"), { settingsKey: TEST_KEY, send });
		const run = await runAt("2026-12-06T20:00:00.000Z");
		expect(run?.outcome).toBe("ok");
		const logs = await db()
			.select()
			.from(t.pullLog)
			.where(eq(t.pullLog.runId, run?.id ?? ""));
		expect(logs.filter((l) => !l.ok).map((l) => l.error)).toEqual(["act.hmm"]);
		expect((await db().select().from(t.jobHealth)).at(0)?.lastError).toMatch(/act\.hmm/);
	});
});

describe("another connection in trouble never stops checking", () => {
	/** The household's accounts on the connection "c-home"; a card and a savings login elsewhere. */
	const home = goodAnswer.accounts.map((a) => ({ ...a, conn_id: "c-home" }));
	const connections = [
		{ conn_id: "c-home", name: "Home Bank" },
		{ conn_id: "c-card", name: "Crypt Card" },
	];
	const card = {
		id: "acct-card",
		conn_id: "c-card",
		name: "Rewards Checking",
		balance: "-10.00",
		"balance-date": epoch("2026-12-01T13:00:00Z"),
		transactions: [],
	};
	const cardLogin = { code: "con.auth", msg: "secret words", conn_id: "c-card" };
	const logsOf = async (iso: string) =>
		db()
			.select()
			.from(t.pullLog)
			.where(eq(t.pullLog.runId, (await runAt(iso))?.id ?? ""));
	const account = async (role: "savings" | "checking") =>
		(await db().select().from(t.accounts).where(eq(t.accounts.role, role))).at(0);

	test("its login problem: checking is reconciled, and the admin is told which connection", async () => {
		const { send } = bank({ connections, errlist: [cardLogin], accounts: [...home, card] });
		const line = await runPull(db(), "live", new Date("2026-12-07T01:00:00Z"), {
			settingsKey: TEST_KEY,
			send,
		});
		expect(line).toMatch(/^Pulled the bank \(live\)/);
		expect(line).toContain("Crypt Card needs a new login in SimpleFIN Bridge.");
		expect(await runAt("2026-12-07T01:00:00.000Z")).toMatchObject({
			outcome: "ok",
			error: "Crypt Card needs a new login in SimpleFIN Bridge. Checking was pulled as usual.",
		});
		const health = (await db().select().from(t.jobHealth)).at(0);
		expect(health).toMatchObject({
			needsRelogin: false,
			lastGoodLiveRunAt: "2026-12-07T01:00:00.000Z",
			lastError: "Crypt Card needs a new login in SimpleFIN Bridge.",
		});
		expect(JSON.stringify([line, health])).not.toMatch(/secret words/);
	});

	test("a household account on that login is logged as failed and keeps the balance it had", async () => {
		const before = await account("savings");
		const answer = {
			connections,
			errlist: [cardLogin],
			accounts: [home[0], { ...home[1], conn_id: "c-card", balance: "0.00" }, home[2]],
		};
		await runPull(db(), "live", new Date("2026-12-07T02:00:00Z"), {
			settingsKey: TEST_KEY,
			send: bank(answer).send,
		});
		expect(await account("savings")).toEqual(before);
		expect((await account("checking"))?.balanceAsOf).not.toBeNull();
		const logs = await logsOf("2026-12-07T02:00:00.000Z");
		expect(logs.filter((l) => !l.ok).map((l) => [l.accountId, l.error])).toEqual([[before?.id, "con.auth"]]);
	});

	test("its other connection errors pass too, and are still noted", async () => {
		const { send } = bank({
			connections,
			errlist: [{ code: "con.", msg: "x", conn_id: "c-card" }],
			accounts: home,
		});
		await runPull(db(), "live", new Date("2026-12-07T03:00:00Z"), { settingsKey: TEST_KEY, send });
		expect(await runAt("2026-12-07T03:00:00.000Z")).toMatchObject({ outcome: "ok", error: null });
		expect((await db().select().from(t.jobHealth)).at(0)?.lastError).toBe("The bank reported: con..");
	});

	test("an error that isn't a login still saves what the bank sent for that account", async () => {
		const answer = {
			connections,
			errlist: [{ code: "act.missingdata", msg: "x", account_id: "acct-savings" }],
			accounts: [home[0], { ...home[1], balance: "4321.00" }, home[2]],
		};
		await runPull(db(), "live", new Date("2026-12-07T06:30:00Z"), {
			settingsKey: TEST_KEY,
			send: bank(answer).send,
		});
		expect((await account("savings"))?.balanceCents).toBe(432_100);
	});

	test.each([
		[["One", "Two"], "One and Two need a new login in SimpleFIN Bridge.", "07T08"],
		[["One", "Two", "Six"], "One, Two and Six need a new login in SimpleFIN Bridge.", "07T09"],
		[["One", "Two", "Six", "Ten"], "One, Two, Six and 1 more need a new login in SimpleFIN Bridge.", "07T10"],
	])("several logins to renew are said in one short sentence: %j", async (names, sentence, when) => {
		const { send } = bank({
			connections: names.map((name) => ({ conn_id: `c-${name}`, name })),
			errlist: names.map((name) => ({ code: "con.auth", msg: "x", conn_id: `c-${name}` })),
			accounts: home,
		});
		const line = await runPull(db(), "live", new Date(`2026-12-${when}:00:00Z`), {
			settingsKey: TEST_KEY,
			send,
		});
		expect(line.endsWith(` ${sentence}`)).toBe(true);
	});

	test("a checking account linked again is still found while another login has trouble", async () => {
		await db().update(t.accounts).set({ bankAccountId: "old-id" }).where(eq(t.accounts.role, "checking"));
		const relinked = [{ ...home[0], name: "Everyday Checking (4401)" }, home[1], home[2]];
		const { send } = bank({ connections, errlist: [cardLogin], accounts: [...relinked, card] });
		await runPull(db(), "live", new Date("2026-12-07T11:00:00Z"), { settingsKey: TEST_KEY, send });
		expect(await runAt("2026-12-07T11:00:00.000Z")).toMatchObject({ outcome: "ok" });
		expect((await account("checking"))?.bankAccountId).toBe("acct-checking");
	});

	test("a login problem on checking's own connection still stops the pull, naming it", async () => {
		const { send } = bank({
			connections,
			errlist: [{ code: "con.auth", msg: "x", conn_id: "c-home" }],
			accounts: home,
		});
		await expect(
			runPull(db(), "live", new Date("2026-12-07T04:00:00Z"), { settingsKey: TEST_KEY, send }),
		).rejects.toMatchObject({
			code: "needs-relogin",
			message: "Home Bank needs a new login in SimpleFIN Bridge.",
		});
	});

	test("any other error on checking's own connection stops it too", async () => {
		const { send } = bank({ errlist: [{ code: "con.", msg: "x", conn_id: "c-home" }], accounts: home });
		await expect(
			runPull(db(), "live", new Date("2026-12-07T05:00:00Z"), { settingsKey: TEST_KEY, send }),
		).rejects.toMatchObject({ code: "bank-error" });
	});

	test("checking missing with a login to renew: no other account named Checking takes its place", async () => {
		const before = await account("checking");
		const { send } = bank({
			connections,
			errlist: [{ code: "con.auth", msg: "x", conn_id: "c-gone" }],
			accounts: [home[1], home[2], card],
		});
		await expect(
			runPull(db(), "live", new Date("2026-12-07T06:00:00Z"), { settingsKey: TEST_KEY, send }),
		).rejects.toMatchObject({
			code: "needs-relogin",
			message:
				"The checking account didn't come back from SimpleFIN. A bank connection needs a new login in SimpleFIN Bridge.",
		});
		expect(await account("checking")).toEqual(before);
	});
});

describe("what a pull keeps about every account (MR-600)", () => {
	const home = goodAnswer.accounts.map((a) => ({ ...a, conn_id: "c-home" }));
	const connections = [
		{ conn_id: "c-home", name: "Home Bank" },
		{ conn_id: "c-card", name: "Crypt Card" },
		{ conn_id: "c-quiet", name: "Quiet Bank" },
	];
	const card = {
		id: "acct-card",
		conn_id: "c-card",
		name: `Rewards Card (xxxx${"31" + "41"})`,
		balance: "-10.00",
		"balance-date": epoch("2026-12-08T13:00:00Z"),
		transactions: [],
	};
	const logins = [
		{ code: "con.auth", msg: "secret words", conn_id: "c-card" },
		{ code: "con.auth", msg: "secret words", conn_id: "c-quiet" },
	];
	const rows = async () =>
		(await db().select().from(t.bankAccounts)).toSorted((a, b) => a.name.localeCompare(b.name));
	const pull = (mode: "live" | "dry-run", iso: string, body: unknown) =>
		runPull(db(), mode, new Date(iso), { settingsKey: TEST_KEY, send: bank(body).send });

	test("a dry run keeps them too: names made safe, the household's last 4, and who needs a login", async () => {
		await db().delete(t.bankAccounts);
		const line = await pull("dry-run", "2026-12-08T15:00:00Z", {
			connections,
			errlist: logins,
			accounts: [...home, card],
		});
		expect(line).not.toContain("Account status");
		const kept = await rows();
		expect(kept.map((r) => [r.name, r.institution, r.last4, r.problem])).toEqual([
			["Accounts at this bank", "Quiet Bank", null, "login"],
			["Everyday Checking", "Home Bank", expect.stringMatching(/^\d{4}$/), null],
			["Rewards Card", "Crypt Card", "3141", "login"],
			["Vault Savings", "Home Bank", "7702", null],
			["Vault Savings", "Home Bank", "9903", null],
		]);
		expect(kept.at(2)).toMatchObject({ balanceCents: -1000, problemSince: "2026-12-08T15:00:00.000Z" });
		expect(JSON.stringify(kept)).not.toMatch(/secret words/);
	});

	test("the next pull updates them in place, keeps the old balance behind a login and clears what mended", async () => {
		const before = await rows();
		await pull("live", "2026-12-08T21:00:00Z", {
			connections,
			errlist: [logins[0]],
			accounts: [...home, { ...card, balance: "0.00" }],
		});
		const after = await rows();
		expect(after.map((r) => r.id)).toEqual(
			before.filter((r) => r.institution !== "Quiet Bank").map((r) => r.id),
		);
		expect(after.find((r) => r.name === "Rewards Card")).toMatchObject({
			balanceCents: -1000,
			problemSince: "2026-12-08T15:00:00.000Z",
			checkedAt: "2026-12-08T21:00:00.000Z",
		});
	});

	test("they are kept when checking's own trouble stops the pull", async () => {
		await expect(
			pull("live", "2026-12-09T01:00:00Z", {
				connections,
				errlist: [{ code: "con.auth", msg: "x", conn_id: "c-home" }],
				accounts: home,
			}),
		).rejects.toMatchObject({ code: "needs-relogin" });
		expect((await rows()).find((r) => r.name === "Everyday Checking")).toMatchObject({ problem: "login" });
	});

	test("an error marks the account it names, and one that names nothing marks none", async () => {
		await db().delete(t.bankAccounts);
		await pull("live", "2026-12-09T02:00:00Z", {
			connections,
			errlist: [{ code: "act.failed", msg: "x", conn_id: "c-card", account_id: "acct-card" }],
			accounts: [...home, card],
		});
		expect((await rows()).filter((r) => r.problem !== null).map((r) => [r.name, r.problem])).toEqual([
			["Rewards Card", "error"],
		]);
		await expect(
			pull("live", "2026-12-09T02:30:00Z", {
				connections,
				errlist: [{ code: "gen.", msg: "x" }],
				accounts: [...home, card],
			}),
		).rejects.toMatchObject({ code: "bank-error" });
		expect((await rows()).filter((r) => r.problem !== null)).toEqual([]);
	});

	test("an empty or doubtful list of logins forgets nothing", async () => {
		await db().delete(t.bankAccounts);
		await pull("live", "2026-12-09T04:00:00Z", { connections, accounts: [...home, card] });
		const count = (await rows()).length;
		for (const [iso, body] of [
			["2026-12-09T04:10:00Z", { connections: [], accounts: home }],
			[
				"2026-12-09T04:20:00Z",
				{ connections: connections.slice(0, 1), errlist: [{ code: "gen." }], accounts: home },
			],
		] as const) {
			await pull("live", iso, body).catch(() => "stopped");
			expect(await rows()).toHaveLength(count);
		}
		await pull("live", "2026-12-09T04:30:00Z", { connections: connections.slice(0, 1), accounts: home });
		expect((await rows()).map((r) => r.name)).not.toContain("Rewards Card");
	});

	test("a year at the end of a fund's name is not its number", async () => {
		await db().delete(t.bankAccounts);
		const fund = (id: string, name: string) => ({ ...card, id, name });
		await pull("live", "2026-12-09T05:00:00Z", {
			connections,
			accounts: [
				...home,
				fund("f1", "Target Retirement " + "2045"),
				fund("f2", "Plan (" + "2045)"),
				fund("f3", "Brokerage " + "8812"),
				fund("f4", "Card x" + "1999"),
			],
		});
		const last4 = new Map((await db().select().from(t.bankAccounts)).map((r) => [r.bankAccountId, r.last4]));
		expect(["f1", "f2", "f3", "f4"].map((id) => last4.get(id))).toEqual([null, "2045", "8812", "1999"]);
	});

	test("a status that can't be saved is said, and the pull goes on", async () => {
		await db().delete(t.bankAccounts);
		await env.DB.prepare(
			"CREATE TRIGGER no_status BEFORE INSERT ON bank_accounts BEGIN SELECT RAISE(ABORT, 'no'); END",
		).run();
		try {
			const line = await pull("live", "2026-12-09T03:00:00Z", { connections, accounts: home });
			expect(line).toMatch(/^Pulled the bank \(live\).*Account status wasn't updated\./);
		} finally {
			await env.DB.prepare("DROP TRIGGER no_status").run();
		}
		expect(await rows()).toEqual([]);
		expect(await runAt("2026-12-09T03:00:00.000Z")).toMatchObject({ outcome: "ok" });
	});
});

describe("a pull the bank only half answered, or the database refused", () => {
	test("an error the bank reports for the checking account stops the pull before anything is reconciled or the window moves", async () => {
		const before = (await db().select().from(t.jobHealth)).at(0);
		const entries = (await db().select().from(t.entries)).length;
		const { send } = bank({
			...goodAnswer,
			errlist: [{ code: "act.hmm", msg: "x", account_id: "acct-checking" }],
		});
		await expect(
			runPull(db(), "live", new Date("2026-12-07T14:00:00Z"), { settingsKey: TEST_KEY, send }),
		).rejects.toMatchObject({ code: "bank-error" });
		expect((await db().select().from(t.entries)).length).toBe(entries);
		const health = (await db().select().from(t.jobHealth)).at(0);
		expect(health?.lastGoodLiveRunAt).toBe(before?.lastGoodLiveRunAt);
		expect(health?.lastError).toMatch(/checking account/);
		expect(await runAt("2026-12-07T14:00:00.000Z")).toMatchObject({ outcome: "error" });
	});

	test("an error with no account named counts the same", async () => {
		const { send } = bank({ ...goodAnswer, errlist: [{ code: "gen.", msg: "x" }] });
		await expect(
			runPull(db(), "live", new Date("2026-12-07T15:00:00Z"), { settingsKey: TEST_KEY, send }),
		).rejects.toMatchObject({ code: "bank-error" });
	});

	test("a batch the database refuses is saved as a failed run (nothing else changes), then thrown", async () => {
		// The id the next added entry would get is taken: the guard trigger refuses the insert, so the whole batch rolls back.
		const at = "2026-12-07T16:00:00.000Z";
		await db().insert(t.entries).values({
			id: "bank-20261207T160000000Z-0001",
			date: "2026-12-01",
			amountCents: -1,
			status: "charged",
			source: "typed",
			confirmed: false,
			note: "Id squatter",
			owner: "household",
			createdAt: at,
			updatedAt: at,
		});
		const answer = {
			...goodAnswer,
			accounts: [
				{
					...goodAnswer.accounts[0],
					transactions: [
						{
							id: "n1",
							posted: epoch("2026-12-07T13:00:00Z"),
							amount: "-1.11",
							description: "Brand new line",
							pending: false,
						},
					],
				},
				...goodAnswer.accounts.slice(1),
			],
		};
		await expect(
			runPull(db(), "live", new Date(at), { settingsKey: TEST_KEY, send: bank(answer).send }),
		).rejects.toMatchObject({ code: "save-failed" });
		expect(await entryByNote("Brand new line")).toBeUndefined();
		const run = await runAt(at);
		expect(run).toMatchObject({ outcome: "error", added: 0 });
		expect(run?.error).toMatch(/couldn't be saved/);
		expect((await db().select().from(t.jobHealth)).at(0)?.lastError).toMatch(/couldn't be saved/);
	});
});

describe("what a live pull does to entries that need care", () => {
	test("a tip-style Pending entry that posts for another amount keeps the was-amount and loses its expected final", async () => {
		await db().insert(t.entries).values({
			id: "entry-tip-1",
			date: "2026-12-07",
			amountCents: -400,
			expectedFinalCents: -450,
			status: "pending",
			source: "typed",
			confirmed: false,
			note: "The Raven's Roost",
			owner: "household",
			createdAt: "2026-12-02T12:00:00.000Z",
			updatedAt: "2026-12-02T12:00:00.000Z",
		});
		const answer = {
			...goodAnswer,
			accounts: [
				{
					...goodAnswer.accounts[0],
					transactions: [
						{
							id: "tip",
							posted: epoch("2026-12-07T17:00:00Z"),
							amount: "-4.55",
							description: "RAVENS ROOST #9",
							pending: false,
						},
					],
				},
				...goodAnswer.accounts.slice(1),
			],
		};
		await runPull(db(), "live", new Date("2026-12-08T10:00:00Z"), {
			settingsKey: TEST_KEY,
			send: bank(answer).send,
		});
		const tip = (await db().select().from(t.entries).where(eq(t.entries.id, "entry-tip-1"))).at(0);
		expect(tip).toMatchObject({
			status: "posted",
			amountCents: -455,
			previousAmountCents: -400,
			expectedFinalCents: null,
			confirmed: false,
			postedOn: "2026-12-07",
		});
	});

	test("a card line gives the entry it pairs with the card's owner, one a person typed for someone else too (MR-186)", async () => {
		const at = "2026-12-08T11:30:00.000Z";
		const base = {
			date: "2026-12-08",
			status: "planned" as const,
			source: "typed" as const,
			confirmed: false,
			owner: "household",
			createdAt: at,
			updatedAt: at,
		};
		await db()
			.insert(t.entries)
			.values([
				{ ...base, id: "entry-card-bill", amountCents: -1_200, note: "Corner Grocer" },
				{
					...base,
					id: "entry-card-typed",
					amountCents: -300,
					note: "Gargoyle Hardware",
					createdBy: "morticia",
				},
			]);
		const line = (id: string, amount: string, description: string) => ({
			id,
			posted: epoch("2026-12-08T17:00:00Z"),
			amount,
			description,
			pending: false,
		});
		const answer = {
			...goodAnswer,
			accounts: [
				{
					...goodAnswer.accounts[0],
					transactions: [
						line("card-1", "-12.00", "Corner Grocer Card 1031"),
						line("card-2", "-3.00", "Gargoyle Hardware Card 1031"),
					],
				},
				...goodAnswer.accounts.slice(1),
			],
		};
		await runPull(db(), "live", new Date("2026-12-08T11:45:00Z"), {
			settingsKey: TEST_KEY,
			send: bank(answer).send,
		});
		const rows = await db().select().from(t.entries).where(eq(t.entries.note, "Corner Grocer"));
		expect(rows.at(0)).toMatchObject({
			id: "entry-card-bill",
			status: "posted",
			confirmed: true,
			owner: "morticia",
		});
		const typed = (await db().select().from(t.entries).where(eq(t.entries.id, "entry-card-typed"))).at(0);
		expect(typed).toMatchObject({ status: "posted", owner: "morticia" });
		// The owner change is in the audit line, with the amounts and day and no bank text.
		const audit = (
			await db()
				.select()
				.from(t.auditLog)
				.where(and(eq(t.auditLog.tableName, "entries"), eq(t.auditLog.recordId, "entry-card-bill")))
		).at(0);
		expect(JSON.parse(audit?.before ?? "{}")).toMatchObject({ owner: "household" });
		expect(JSON.parse(audit?.after ?? "{}")).toMatchObject({ owner: "morticia", why: "bank" });
	});

	test("the card used also takes a bank line's entry a person has changed, and a dry run writes no owner (MR-186)", async () => {
		const at = "2026-12-08T11:35:00.000Z";
		const base = {
			date: "2026-12-08",
			status: "planned" as const,
			source: "typed" as const,
			confirmed: false,
			owner: "household",
			createdAt: at,
			updatedAt: at,
		};
		await db()
			.insert(t.entries)
			.values([
				{ ...base, id: "entry-card-edited", amountCents: -1_700, note: "Cobweb Cafe", source: "bank" },
				{ ...base, id: "entry-card-dry", amountCents: -1_800, note: "Corner Bakery" },
			]);
		// A person changed the first one's note after it was made.
		await db().insert(t.auditLog).values({
			at,
			actorKind: "person",
			actorId: "gomez",
			action: "update",
			tableName: "entries",
			recordId: "entry-card-edited",
			before: "{}",
			after: "{}",
		});
		const line = (id: string, amount: string, description: string) => ({
			id,
			posted: epoch("2026-12-08T17:00:00Z"),
			amount,
			description,
			pending: false,
		});
		const answer = {
			...goodAnswer,
			accounts: [
				{
					...goodAnswer.accounts[0],
					transactions: [
						line("card-3", "-17.00", "Cobweb Cafe Card 1031"),
						line("card-4", "-18.00", "Corner Bakery Card 1031"),
					],
				},
				...goodAnswer.accounts.slice(1),
			],
		};
		const owners = async () =>
			(await db().select().from(t.entries))
				.filter((e) => e.id === "entry-card-edited" || e.id === "entry-card-dry")
				.map((e) => [e.id, e.status, e.owner]);
		// Dry run first: it saves no entry change at all.
		await runPull(db(), "dry-run", new Date("2026-12-08T11:40:00Z"), {
			settingsKey: TEST_KEY,
			send: bank(answer).send,
		});
		expect(await owners()).toEqual([
			["entry-card-edited", "planned", "household"],
			["entry-card-dry", "planned", "household"],
		]);
		await runPull(db(), "live", new Date("2026-12-08T11:50:00Z"), {
			settingsKey: TEST_KEY,
			send: bank(answer).send,
		});
		expect(await owners()).toEqual([
			["entry-card-edited", "posted", "morticia"],
			["entry-card-dry", "posted", "morticia"],
		]);
	});

	describe("who a paired entry belongs to, more cases (MR-186)", () => {
		const at = "2026-12-08T11:35:00.000Z";
		const planned = {
			date: "2026-12-08",
			status: "planned" as const,
			source: "typed" as const,
			confirmed: false,
			owner: "household",
			createdAt: at,
			updatedAt: at,
		};
		/** Today's answer with only these lines on checking (posted on the 8th unless `pending`). */
		const answerWith = (
			...lines: { id: string; amount: string; description: string; pending?: boolean }[]
		) => ({
			...goodAnswer,
			accounts: [
				{
					...goodAnswer.accounts[0],
					transactions: lines.map((l) => ({
						id: l.id,
						posted: l.pending === true ? 0 : epoch("2026-12-08T17:00:00Z"),
						amount: l.amount,
						description: l.description,
						pending: l.pending === true,
					})),
				},
				...goodAnswer.accounts.slice(1),
			],
		});
		const pull = (answer: unknown, when: string) =>
			runPull(db(), "live", new Date(when), { settingsKey: TEST_KEY, send: bank(answer).send });
		const entryRow = async (id: string) =>
			(await db().select().from(t.entries).where(eq(t.entries.id, id))).at(0);
		const auditOf = async (id: string) =>
			db()
				.select()
				.from(t.auditLog)
				.where(and(eq(t.auditLog.tableName, "entries"), eq(t.auditLog.recordId, id)));

		test("a second pull of the same line changes nothing: the same owner and no second audit line", async () => {
			await db()
				.insert(t.entries)
				.values({ ...planned, id: "entry-owner-twice", amountCents: -2_100, note: "Gloom Florist" });
			const answer = answerWith({ id: "twice-1", amount: "-21.00", description: "Gloom Florist Card 1031" });
			await pull(answer, "2026-12-08T12:10:00Z");
			expect(await entryRow("entry-owner-twice")).toMatchObject({ status: "posted", owner: "morticia" });
			const first = await auditOf("entry-owner-twice");
			expect(first).toHaveLength(1);
			const stamp = (await entryRow("entry-owner-twice"))?.updatedAt;
			await pull(answer, "2026-12-08T12:20:00Z");
			expect(await entryRow("entry-owner-twice")).toMatchObject({ owner: "morticia", updatedAt: stamp });
			expect(await auditOf("entry-owner-twice")).toHaveLength(1);
		});

		test("an alias apply by a person (an audit line marked viaAlias) is not a person's change: the owner is still filled", async () => {
			await db()
				.insert(t.entries)
				.values({ ...planned, id: "entry-owner-alias", amountCents: -2_200, note: "Webbed Cleaners" });
			await db().insert(t.auditLog).values({
				at,
				actorKind: "person",
				actorId: "gomez",
				action: "update",
				tableName: "entries",
				recordId: "entry-owner-alias",
				before: "{}",
				after: '{"viaAlias":"alias-made-up"}',
			});
			await pull(
				answerWith({ id: "alias-1", amount: "-22.00", description: "Webbed Cleaners Card 1031" }),
				"2026-12-08T12:11:00Z",
			);
			expect(await entryRow("entry-owner-alias")).toMatchObject({ status: "posted", owner: "morticia" });
		});

		test("a locked entry (Posted and confirmed) gains no owner, and no audit line is written for it", async () => {
			await db()
				.insert(t.entries)
				.values({
					...planned,
					id: "entry-owner-locked",
					amountCents: -2_300,
					note: "Hollow Tree Books",
					status: "posted",
					confirmed: true,
					postedOn: "2026-12-08",
				});
			await pull(
				answerWith({ id: "locked-1", amount: "-23.00", description: "Hollow Tree Books Card 1031" }),
				"2026-12-08T12:12:00Z",
			);
			expect(await entryRow("entry-owner-locked")).toMatchObject({ status: "posted", owner: "household" });
			expect(await auditOf("entry-owner-locked")).toHaveLength(0);
		});

		test("an entry the roll moves is given the owner of the card on the day it moves to", async () => {
			// The card changes hands on the 7th; the planned bill is on the 6th, and rolls up to the 7th behind the bank.
			await db().insert(t.cards).values({
				id: "card-owner-roll",
				last4: "4242",
				owner: "gomez",
				fromDate: "2026-12-07",
				createdAt: at,
			});
			await db()
				.insert(t.entries)
				.values([
					{
						...planned,
						id: "entry-owner-roll",
						date: "2026-12-06",
						amountCents: -2_400,
						note: "Moss Bakery",
					},
					{
						...planned,
						id: "entry-owner-roll-b",
						date: "2026-12-06",
						amountCents: -2_500,
						note: "Fern Pottery",
					},
				]);
			const answer = answerWith(
				{ id: "roll-0", amount: "-1.00", description: "Moon Mart" },
				{ id: "roll-1", amount: "-24.00", description: "Moss Bakery Card 4242", pending: true },
			);
			// A line the bank posted on the 4th sets the posted-through day behind the pending one.
			const posted = answer.accounts[0]?.transactions[0];
			if (posted === undefined) throw new Error("seed");
			posted.posted = epoch("2026-12-04T17:00:00Z");
			await pull(answer, "2026-12-08T12:13:00Z");
			expect(await entryRow("entry-owner-roll")).toMatchObject({
				status: "pending",
				date: "2026-12-07",
				owner: "gomez",
			});
			// Not paired with a line: nothing changes its owner.
			expect((await entryRow("entry-owner-roll-b"))?.owner).toBe("household");
		});
	});

	test("a change that lost a race to a person's edit is skipped, with no audit line and no roll state", async () => {
		const at = "2026-12-08T11:00:00.000Z";
		await db().insert(t.entries).values({
			id: "entry-race-1",
			date: "2026-12-01",
			amountCents: -700,
			status: "charged",
			source: "typed",
			confirmed: false,
			note: "Raced thing",
			owner: "household",
			createdAt: "2026-12-01T12:00:00.000Z",
			updatedAt: "2026-12-08T10:59:00.000Z",
		});
		const stale = (await db().select().from(t.entries).where(eq(t.entries.id, "entry-race-1"))).at(0);
		if (stale === undefined) throw new Error("seed");
		const before = { ...stale, updatedAt: "2026-12-01T12:00:00.000Z" };
		const { savePull } = await import("../../src/pull/persist.ts");
		const { entryFromRows } = await import("../../src/db/map.ts");
		const read = { ...entryFromRows(before, []) };
		const saved = await savePull(db(), {
			run: {
				id: "run-race",
				now: at,
				mode: "live",
				outcome: "ok",
				windowFrom: parseIsoDate("2026-12-01"),
				windowTo: parseIsoDate("2026-12-08"),
				today: parseIsoDate("2026-12-08"),
				counts: { matched: 0, amountDiffers: 0, missing: 0, extra: 1, pending: 0 },
				added: 0,
				updated: 1,
			},
			log: [],
			health: {},
			live: {
				adds: [],
				updates: [],
				moves: [{ entryId: "entry-race-1", to: parseIsoDate("2026-12-08"), reason: "not posted" }],
				stored: new Map([[read.id, read]]),
				oldRollState: new Map(),
				nextRollState: new Map([[read.id, { origin: parseIsoDate("2026-12-01") }]]),
				accounts: [],
				links: [],
			},
		});
		expect(saved.changed).toBe(0);
		expect((await db().select().from(t.entries).where(eq(t.entries.id, "entry-race-1"))).at(0)?.date).toBe(
			"2026-12-01",
		);
		expect(await db().select().from(t.rollState).where(eq(t.rollState.entryId, "entry-race-1"))).toEqual([]);
		const audit = await db().select().from(t.auditLog).where(eq(t.auditLog.recordId, "entry-race-1"));
		expect(audit).toEqual([]);
	});

	test("a roll state is not deleted when the entry's change lost the race (the entry keeps its old date)", async () => {
		const at = "2026-12-08T11:30:00.000Z";
		await db().insert(t.entries).values({
			id: "entry-race-2",
			date: "2026-12-01",
			amountCents: -800,
			status: "charged",
			source: "typed",
			confirmed: false,
			note: "Raced again",
			owner: "household",
			createdAt: "2026-12-01T12:00:00.000Z",
			updatedAt: "2026-12-08T11:29:00.000Z",
		});
		await db()
			.insert(t.rollState)
			.values({ entryId: "entry-race-2", origin: "2026-12-01", vanishedOn: null });
		const stale = (await db().select().from(t.entries).where(eq(t.entries.id, "entry-race-2"))).at(0);
		if (stale === undefined) throw new Error("seed");
		const { entryFromRows } = await import("../../src/db/map.ts");
		const read = entryFromRows({ ...stale, updatedAt: "2026-12-01T12:00:00.000Z" }, []);
		const { savePull } = await import("../../src/pull/persist.ts");
		const saved = await savePull(db(), {
			run: {
				id: "run-race-2",
				now: at,
				mode: "live",
				outcome: "ok",
				windowFrom: parseIsoDate("2026-12-01"),
				windowTo: parseIsoDate("2026-12-08"),
				today: parseIsoDate("2026-12-08"),
				counts: { matched: 0, amountDiffers: 0, missing: 0, extra: 1, pending: 0 },
				added: 0,
				updated: 1,
			},
			log: [],
			health: {},
			live: {
				adds: [],
				updates: [],
				moves: [{ entryId: "entry-race-2", to: parseIsoDate("2026-12-08"), reason: "not posted" }],
				stored: new Map([[read.id, read]]),
				oldRollState: new Map([[read.id, { origin: parseIsoDate("2026-12-01") }]]),
				nextRollState: new Map(),
				accounts: [],
				links: [],
			},
		});
		expect(saved.changed).toBe(0);
		expect(await db().select().from(t.rollState).where(eq(t.rollState.entryId, "entry-race-2"))).toHaveLength(
			1,
		);
	});

	test("after an outage the window reaches back to the last good live run, in 44-day windows", async () => {
		await db().update(t.jobHealth).set({ lastGoodLiveRunAt: "2026-09-01T12:00:00.000Z" });
		const { send, calls } = bank({
			...goodAnswer,
			accounts: goodAnswer.accounts.map((a) => ({ ...a, transactions: [] })),
		});
		await runPull(db(), "dry-run", new Date("2026-12-08T12:00:00Z"), { settingsKey: TEST_KEY, send });
		expect(calls).toHaveLength(3);
		expect(await runAt("2026-12-08T12:00:00.000Z")).toMatchObject({
			windowFrom: "2026-09-01",
			windowTo: "2026-12-08",
		});
		await db().update(t.jobHealth).set({ lastGoodLiveRunAt: "2026-12-07T12:00:00.000Z" });
	});
});

describe("the hourly job runs the real pull in the mode Settings say", () => {
	test("dry-run is the seed's mode; a later `reconcile_mode` row switches the same job to live", async () => {
		const answer = {
			...goodAnswer,
			accounts: [{ ...goodAnswer.accounts[0], transactions: [] }, ...goodAnswer.accounts.slice(1)],
		};
		const { send, calls } = bank(answer);
		const bodies = liveBodies({ ...localBindings(), SETTINGS_KEY: TEST_KEY }, db(), send);
		const first = await runDueJobs(db(), new Date("2026-12-08T14:00:00Z"), bodies.run, bodies.real);
		const pull = first.ran.find((r) => r.job.job === "pull");
		expect(pull?.action).toBe("run");
		expect(pull?.message).toMatch(/\(dry-run, nothing written\)/);
		expect(calls.length).toBe(1);

		await db().insert(t.settings).values({
			key: "reconcile_mode",
			effectiveFrom: "2026-12-08",
			value: "live",
			label: "Reconcile mode",
			notes: "",
		});
		const second = await runDueJobs(db(), new Date("2026-12-08T20:00:00Z"), bodies.run, bodies.real);
		const live = second.ran.find((r) => r.job.job === "pull");
		expect(live?.message).toMatch(/^Pulled the bank \(live\)/);
		const claim = (
			await db()
				.select()
				.from(t.auditLog)
				.where(and(eq(t.auditLog.tableName, JOB_RECORD_TABLE), eq(t.auditLog.recordId, "pull@2026-12-08T15")))
		).at(0);
		expect(claim?.action).toBe("run");
	});

	test("a failing pull is a failed job in the record, with the code and nothing else", async () => {
		const bodies = liveBodies({ ...localBindings(), SETTINGS_KEY: TEST_KEY }, db(), bank({}, 403).send);
		const tick = await runDueJobs(db(), new Date("2026-12-09T14:00:00Z"), bodies.run, bodies.real);
		expect(tick.ran.find((r) => r.job.job === "pull")).toMatchObject({
			action: "failed",
			message: "PullError: revoked",
		});
	});
});

describe("disconnecting", () => {
	test("a wiped connection means no pull, not an error", async () => {
		await wipeSealed(db(), "gomez", NOW.toISOString());
		const { send, calls } = bank(goodAnswer);
		expect(
			await runPull(db(), "live", new Date("2026-12-10T14:00:00Z"), { settingsKey: TEST_KEY, send }),
		).toMatch(/isn't connected/);
		expect(calls).toEqual([]);
		vi.restoreAllMocks();
	});
});
