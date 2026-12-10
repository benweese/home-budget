import { env } from "cloudflare:workers";
import { MOVEMENT_KINDS, parseIsoDate, scheduledDates, addDays, type MovementKind } from "@home-budget/core";
import { describe, expect, test } from "vitest";
import { loadHousehold } from "../../src/api/load.ts";
import { envelopesResponse } from "../../src/api/views.ts";
import { entryMortgageKind, mortgagePaydays } from "../../src/api/model.ts";
import { createDb } from "../../src/db/index.ts";
import { client, ok, seedApi, sql } from "./helpers.ts";

// Edge cases the mutation sweep found that the route tests did not pin down.

seedApi();

const d = parseIsoDate;
const gomez = client("gomez");

describe("an envelope move made after today", () => {
	test("is left out of the list until its day", async () => {
		await sql(
			`INSERT INTO envelope_moves (id, period_start, from_envelope_id, to_envelope_id, cents, by_person_id, made_on, created_at)
			 VALUES ('move-future', '2026-12-01', 'groceries', 'shopping', 500, 'gomez', '2026-12-05', '2026-12-03T10:00:00.000Z')`,
		);
		const res = await gomez.api.envelopes.$get({ query: {} });
		const { moves } = ok(res, await res.json());
		expect(moves.map((m) => m.id)).toEqual(["move-001"]);
		const later = await client("gomez", { now: "2026-12-05T15:00:00Z" }).api.envelopes.$get({ query: {} });
		expect(
			ok(later, await later.json())
				.moves.map((m) => m.id)
				.sort(),
		).toEqual(["move-001", "move-future"]);
	});
});

describe("closed envelopes", () => {
	test("one closed inside its own period shows for a day after it closed only when asked", async () => {
		const household = await loadHousehold(createDb(env.DB));
		const halloween = household.envelopes.find((e) => e.id === "halloween");
		if (halloween === undefined || halloween.cadence.kind !== "custom") throw new Error("seed changed");
		// The seeded one ended before it closed, so stretch its period past the closing day.
		const stretched = {
			...halloween,
			cadence: { ...halloween.cadence, end: d("2026-12-31") },
		};
		const longer = { ...household, envelopes: [stretched] };
		const clock = {
			now: new Date("2026-12-03T15:00:00Z"),
			today: d("2026-12-03"),
			timeZone: "UTC",
			overridden: true,
		};
		const viewer = { id: "gomez", name: "Gomez", role: "admin" } as const;
		const ids = (includeClosed: boolean) =>
			envelopesResponse(longer, clock, viewer, d("2026-11-02"), includeClosed).envelopes.map((e) => e.id);
		expect(ids(false)).toEqual([]);
		expect(ids(true)).toEqual(["halloween"]);
		// Before it closed, it shows either way.
		const before = (includeClosed: boolean) =>
			envelopesResponse(longer, clock, viewer, d("2026-10-15"), includeClosed).envelopes.length;
		expect(before(false)).toBe(1);
		expect(before(true)).toBe(1);
	});
});

describe("the job-health line reads checking's own good pulls", () => {
	test("a newer savings pull or a failed checking pull does not change it", async () => {
		const accountId = async (role: string): Promise<string> => {
			const row = await env.DB.prepare(`SELECT id FROM accounts WHERE role = ?`)
				.bind(role)
				.first<{ id: string }>();
			if (row === null) throw new Error(`no ${role} account`);
			return row.id;
		};
		const savings = await accountId("savings");
		const checking = await accountId("checking");
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO pull_log (id, run_id, account_id, pulled_at, ok, bank_updated_on) VALUES ('pull-late-savings', 'run-003', ?, '2026-12-03T14:50:00.000Z', 1, '2026-11-01')`,
			).bind(savings),
			env.DB.prepare(
				`INSERT INTO pull_log (id, run_id, account_id, pulled_at, ok, bank_updated_on) VALUES ('pull-late-failed', 'run-003', ?, '2026-12-03T14:55:00.000Z', 0, '2026-11-01')`,
			).bind(checking),
		]);
		const res = await gomez.api["job-health"].$get({ query: {} });
		expect(ok(res, await res.json()).status).toBe("ok");
	});
});

describe("the Member layout's out-of-date warning", () => {
	test("is on when the bank needs a new login, whoever opens the layout", async () => {
		await sql(`UPDATE job_health SET needs_relogin = 1 WHERE id = 1`);
		for (const as of ["gomez", "morticia"] as const) {
			const res = await client(as).api.dashboard.$get({ query: { layout: "member" } });
			const body = ok(res, await res.json());
			expect(body.widgets.find((w) => w.id === "stale-banner")?.data).toEqual({ stale: true });
		}
		await sql(`UPDATE job_health SET needs_relogin = 0 WHERE id = 1`);
	});
});

describe("the mortgage helpers", () => {
	test("only mortgage paychecks make mortgage paydays", async () => {
		const household = await loadHousehold(createDb(env.DB));
		const today = d("2026-12-03");
		const mortgage = household.recurring.filter((r) => r.paycheck === "mortgage paycheck");
		const other = household.recurring.filter((r) => r.paycheck === "paycheck");
		expect(mortgage.length).toBeGreaterThan(0);
		expect(other.length).toBeGreaterThan(0);
		const dates = (items: typeof mortgage) =>
			new Set(
				items.flatMap((r) =>
					scheduledDates(r.schedule, addDays(today, -62), addDays(today, 93)).map((s) => s.actual),
				),
			);
		const wanted = [...dates(mortgage)].sort();
		expect(mortgagePaydays(household, today)).toEqual(wanted);
		const strays = [...dates(other)].filter((x) => !dates(mortgage).has(x));
		expect(strays.length).toBeGreaterThan(0);
		for (const stray of strays) expect(mortgagePaydays(household, today)).not.toContain(stray);
	});

	test("a saved movement kind decides what an entry is to the pot", async () => {
		const household = await loadHousehold(createDb(env.DB));
		const base = household.entries.at(0);
		if (base === undefined) throw new Error("no entries seeded");
		const kindOf = (movementKind: MovementKind) =>
			entryMortgageKind({ ...base, movementKind }, household.movementRows, []);
		expect(kindOf("mortgage borrow")).toBe("borrow");
		expect(kindOf("mortgage payback")).toBe("payback");
		const others = MOVEMENT_KINDS.filter((k) => !k.startsWith("mortgage"));
		expect(others.length).toBeGreaterThan(0);
		for (const kind of others) expect(kindOf(kind)).toBeUndefined();
	});
});

describe("the Escrow splits across the paychecks", () => {
	test("puts a Mortgage to trust transfer on each paycheck and drops the set-aside item's own lines", async () => {
		const res = await gomez.api.forecast.$get({ query: {} });
		const lines = ok(res, await res.json()).days.flatMap((day) =>
			day.lines.flatMap((line) => (line.kind === "recurring" ? [{ date: day.date, ...line }] : [])),
		);
		const transfers = lines.filter((line) => line.label === "Mortgage to trust");
		const february = transfers.filter((l) => l.date.startsWith("2027-02"));
		expect(february.map((l) => l.amountCents)).toEqual([-75_000, -75_000]);
		expect(transfers.length).toBeGreaterThan(0);
		for (const line of transfers) expect(line.amountCents).toBeLessThan(0);
		expect(lines.some((line) => line.label === "Mortgage set-aside")).toBe(false);
	});
});

describe("a set-aside that changes in Settings", () => {
	test("the schedule's later set-asides follow the setting, not the recurring item's own amount", async () => {
		await sql(
			`INSERT INTO settings (key, effective_from, value, label, notes) VALUES ('set_aside', '2027-01-01', '80000', 'Mortgage set-aside', ''), ('escrow', '2026-12-31', '0', 'Escrow', '')`,
		);
		const res = await gomez.api.forecast.$get({ query: {} });
		const lines = ok(res, await res.json())
			.days.filter((day) => day.date >= "2027-01-01")
			.flatMap((day) => day.lines)
			.filter((line) => line.kind === "recurring" && line.label === "Mortgage set-aside");
		expect(lines.length).toBeGreaterThan(0);
		for (const line of lines) expect(line.amountCents).toBe(-80_000);
	});
});
