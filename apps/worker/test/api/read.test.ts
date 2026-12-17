import { describe, expect, test } from "vitest";
import { client, ok, seedApi } from "./helpers.ts";

seedApi();

const gomez = client("gomez");
const morticia = client("morticia");

describe("GET /api/people", () => {
	test("lists the active people with their roles, tags and built-in avatar icons (null = initials), colours and pictures (null = none), and never their login identity", async () => {
		for (const c of [gomez, morticia]) {
			const res = await c.api.people.$get({ query: {} });
			const { people } = ok(res, await res.json());
			expect(people).toEqual([
				{
					id: "gomez",
					name: "Gomez",
					avatar: "badge-1",
					colour: null,
					picture: null,
					role: "admin",
					tag: "gomez",
				},
				{
					id: "morticia",
					name: "Morticia",
					avatar: "badge-2",
					colour: null,
					picture: null,
					role: "member",
					tag: "morticia",
				},
				{
					id: "pugsley",
					name: "Pugsley",
					avatar: null,
					colour: null,
					picture: null,
					role: null,
					tag: "pugsley",
				},
				{
					id: "wednesday",
					name: "Wednesday",
					avatar: null,
					colour: null,
					picture: null,
					role: null,
					tag: "wednesday",
				},
			]);
		}
	});
});

describe("GET /api/entries", () => {
	const list = async (query: Record<string, string> = {}) => {
		const res = await gomez.api.entries.$get({ query });
		return ok(res, await res.json());
	};

	test("answers the default window (a month either side of today) and says which", async () => {
		const body = await list();
		expect(body.from).toBe("2026-11-03");
		expect(body.to).toBe("2027-01-02");
		expect(body.entries.map((e) => e.id)).toEqual([
			"entry-001",
			"entry-002",
			"entry-003",
			"entry-004",
			"entry-005",
			"entry-101",
			"entry-006",
			"entry-102",
			"entry-103",
			"entry-104",
			"entry-105",
		]);
	});

	test("shows an entry's status, source, amount changed and expected final", async () => {
		const { entries } = await list();
		const byId = (id: string) => entries.find((e) => e.id === id);
		expect(byId("entry-002")).toMatchObject({
			status: "posted",
			source: "typed",
			amountCents: -4_200,
			previousAmountCents: -4_000,
			amountChanged: true,
			confirmed: true,
			owner: "morticia",
			createdBy: "morticia",
			parts: [
				{ envelopeId: "groceries", envelopeName: "Groceries", cents: 3_000 },
				{ envelopeId: "shopping", envelopeName: "Shopping", cents: 1_200 },
			],
		});
		expect(byId("entry-003")).toMatchObject({
			status: "pending",
			source: "bank",
			expectedFinalCents: -3_200,
			amountChanged: false,
			previousAmountCents: null,
		});
		expect(byId("entry-001")).toMatchObject({ merchant: "Graveside Grocer", owner: "household" });
		expect(byId("entry-005")).toMatchObject({ recurringId: "recurring-001", scheduledDate: "2026-12-04" });
	});

	test("sends the day the bank posted an entry, and null when it hasn't", async () => {
		const { entries } = await list();
		const posted = (id: string) => entries.find((e) => e.id === id)?.postedOn;
		// Dec 1's card line posted that day; the typed Hemlock entry stays on Dec 1 and the bank posted it Dec 2.
		expect(posted("entry-001")).toBe("2026-12-01");
		expect(posted("entry-002")).toBe("2026-12-02");
		// Pending, charged and planned entries have no posted day.
		expect([posted("entry-003"), posted("entry-004"), posted("entry-005")]).toEqual([null, null, null]);
	});

	test("computes locks: Posted and confirmed entries lock, and so does a day that matches the bank", async () => {
		const { entries } = await list();
		const lock = (id: string) => {
			const e = entries.find((x) => x.id === id);
			return [e?.locked, e?.dayLocked];
		};
		// Dec 1: both entries Posted and confirmed, nothing unposted before it, no bank amounts after it.
		expect(lock("entry-001")).toEqual([true, true]);
		expect(lock("entry-002")).toEqual([true, true]);
		// Dec 2: Pending and Charged.
		expect(lock("entry-003")).toEqual([false, false]);
		expect(lock("entry-004")).toEqual([false, false]);
		// Planned, in the future.
		expect(lock("entry-005")).toEqual([false, false]);
	});

	test("filters by date range, status, source, owner and needs-a-note", async () => {
		const ids = async (query: Record<string, string>) => (await list(query)).entries.map((e) => e.id);
		expect(await ids({ from: "2026-12-02", to: "2026-12-02" })).toEqual(["entry-003", "entry-004"]);
		expect(await ids({ status: "posted" })).toEqual(["entry-001", "entry-002"]);
		expect(await ids({ status: "posted,pending" })).toEqual(["entry-001", "entry-002", "entry-003"]);
		expect(await ids({ source: "bank" })).toEqual(["entry-001", "entry-003"]);
		expect(await ids({ owner: "gomez" })).toEqual(["entry-004"]);
		expect(await ids({ owner: "household", from: "2026-12-01", to: "2026-12-02" })).toEqual([
			"entry-001",
			"entry-003",
		]);
		expect(await ids({ needsNote: "true" })).toEqual([]);
		expect((await ids({ needsNote: "false" })).length).toBe(11);
		expect(await ids({ from: "2027-06-01", to: "2027-06-30" })).toEqual([]);
	});
});

describe("GET /api/envelopes", () => {
	test("gives each open envelope's period, amounts and reserve for today, computed by core", async () => {
		const res = await morticia.api.envelopes.$get({ query: {} });
		const body = ok(res, await res.json());
		expect(body).toMatchObject({ date: "2026-12-03", today: "2026-12-03" });
		const byId = (id: string) => body.envelopes.find((e) => e.id === id);
		expect(byId("groceries")).toMatchObject({
			name: "Groceries",
			cadence: "weekly",
			period: { start: "2026-12-01", end: "2026-12-07" },
			budgetCents: 22_500,
			spentCents: 11_740,
			movedCents: 2_000,
			leftCents: 12_760,
			over: false,
			reserveCents: 12_760,
		});
		expect(byId("shopping")).toMatchObject({ budgetCents: 9_000, movedCents: -2_000, leftCents: 5_800 });
		expect(byId("eatingout")).toMatchObject({ spentCents: 2_650, leftCents: 4_850 });
		expect(byId("fester")).toMatchObject({ kind: "fund", cadence: "custom", budgetCents: 25_000 });
		// Halloween closed on Nov 2: gone from today's list.
		expect(byId("halloween")).toBeUndefined();
	});

	test("lists this week's moves", async () => {
		const res = await gomez.api.envelopes.$get({ query: {} });
		const { moves } = ok(res, await res.json());
		expect(moves).toEqual([
			{
				id: "move-001",
				periodStart: "2026-12-01",
				fromEnvelopeId: "shopping",
				fromName: "Shopping",
				toEnvelopeId: "groceries",
				toName: "Groceries",
				cents: 2_000,
				by: "gomez",
				madeOn: "2026-12-02",
			},
		]);
	});

	test("answers for another day's period", async () => {
		const res = await gomez.api.envelopes.$get({ query: { date: "2026-10-15" } });
		const body = ok(res, await res.json());
		expect(body.date).toBe("2026-10-15");
		const halloween = body.envelopes.find((e) => e.id === "halloween");
		expect(halloween).toMatchObject({ budgetCents: 66_600, closedOn: "2026-11-02" });
		// The weekly envelopes had no amount in force before Nov 24.
		expect(body.envelopes.find((e) => e.id === "groceries")).toMatchObject({
			budgetCents: null,
			leftCents: null,
			over: false,
		});
	});
});

describe("GET /api/balances", () => {
	test("an Admin sees checking, savings and the trust", async () => {
		const res = await gomez.api.balances.$get({ query: {} });
		const body = ok(res, await res.json());
		expect(body.today).toBe("2026-12-03");
		expect(body.accounts.map((a) => a.role)).toEqual(["checking", "savings", "trust"]);
		expect(body.accounts.find((a) => a.role === "trust")).toMatchObject({ balanceCents: 960_000 });
		expect(body.accounts.find((a) => a.role === "checking")).toEqual({
			role: "checking",
			balanceCents: 482_150,
			availableCents: 479_500,
			asOf: "2026-12-03T14:05:00.000Z",
		});
		expect(body.owedToFamilyCents).toBe(1_300_000);
	});

	test("a Member sees checking and savings, never the trust", async () => {
		const res = await morticia.api.balances.$get({ query: {} });
		const text = JSON.stringify(await res.clone().json());
		expect(ok(res, await res.json()).accounts.map((a) => a.role)).toEqual(["checking", "savings"]);
		expect(text).not.toContain("trust");
		expect(text).not.toContain("960000");
		expect(text).toContain("1250000");
	});
});

describe("GET /api/mortgage", () => {
	const at = async (now: string, as: "gomez" | "morticia" = "morticia") => {
		const res = await client(as, { now }).api.mortgage.$get({ query: {} });
		return ok(res, await res.json());
	};

	test("the pot is set-asides − borrows + paybacks this month, not the trust balance", async () => {
		expect((await at("2026-12-03T15:00:00Z")).potCents).toBe(0);
		expect((await at("2026-12-04T15:00:00Z")).potCents).toBe(72_500);
		expect((await at("2026-12-16T15:00:00Z")).potCents).toBe(72_500 - 15_000);
		expect((await at("2026-12-18T15:00:00Z")).potCents).toBe(72_500 - 15_000 + 72_500);
		expect((await at("2026-12-23T15:00:00Z")).potCents).toBe(72_500 - 15_000 + 72_500 + 15_000);
	});

	test("a set-aside on a payday a holiday shifted counts toward the month it was for", async () => {
		// Dec 31's set-aside was scheduled Jan 1: December's pot doesn't have it, January's starts with it.
		expect((await at("2026-12-31T15:00:00Z")).potCents).toBe(72_500 - 15_000 + 72_500 + 15_000);
		expect((await at("2027-01-02T15:00:00Z")).potCents).toBe(72_500);
	});

	test("carries the escrow target and the lock window", async () => {
		expect(await at("2026-12-03T15:00:00Z")).toMatchObject({
			escrowCents: 150_000,
			lock: { locked: true, from: "2026-11-20", to: "2026-12-03" },
		});
		expect((await at("2026-12-05T15:00:00Z")).lock).toEqual({
			locked: false,
			from: "2026-12-31",
			to: "2027-01-14",
		});
		expect((await at("2026-12-31T15:00:00Z")).lock).toEqual({
			locked: true,
			from: "2026-12-31",
			to: "2027-01-14",
		});
	});

	test("both roles see the same numbers", async () => {
		expect(await at("2026-12-18T15:00:00Z", "gomez")).toEqual(await at("2026-12-18T15:00:00Z", "morticia"));
	});
});

describe("GET /api/job-health", () => {
	test("an Admin sees the whole line: mode, login state, errors and the last run", async () => {
		const res = await gomez.api["job-health"].$get({ query: {} });
		const body = ok(res, await res.json());
		expect(body).toMatchObject({
			status: "ok",
			lastGoodLiveRunAt: "2026-12-03T14:00:08.000Z",
			reconcileLink: { enabled: true, reason: null },
			detail: {
				mode: "dry-run",
				lastGoodPullAt: "2026-12-03T14:00:00.000Z",
				needsRelogin: false,
				lastError: null,
				lastRun: { id: "run-003", mode: "live" },
			},
		});
	});

	test("a Member gets only the line, with the Reconcile link shown but disabled", async () => {
		const res = await morticia.api["job-health"].$get({ query: {} });
		const body = ok(res, await res.json());
		expect(body).toEqual({
			status: "ok",
			lastGoodLiveRunAt: "2026-12-03T14:00:08.000Z",
			reconcileLink: { enabled: false, reason: "Only an Admin can open the Reconcile page." },
		});
	});
});

describe("GET /api/forecast", () => {
	test("is 90 days from today, with the cushion, the scariest day and the next payday", async () => {
		const res = await morticia.api.forecast.$get({ query: {} });
		const body = ok(res, await res.json());
		expect(body.days).toHaveLength(90);
		expect(body).toMatchObject({
			today: "2026-12-03",
			last: "2027-03-02",
			openingCents: 482_150,
			cushionCents: 50_000,
			nextPayday: { date: "2026-12-04", cents: 310_000 },
		});
		expect(body.days.at(0)).toMatchObject({ date: "2026-12-03", flags: { today: true } });
		const lowest = body.days.reduce((low, d) => (d.endingCents < low.endingCents ? d : low));
		expect(body.scariestDay).toEqual({ date: lowest.date, cents: lowest.endingCents });
	});

	test("can be cut short", async () => {
		const res = await gomez.api.forecast.$get({ query: { days: "7" } });
		const body = ok(res, await res.json());
		expect(body.days.map((d) => d.date)).toEqual([
			"2026-12-03",
			"2026-12-04",
			"2026-12-05",
			"2026-12-06",
			"2026-12-07",
			"2026-12-08",
			"2026-12-09",
		]);
		expect(body.last).toBe("2027-03-02");
	});
});
