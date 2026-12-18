import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	parseIsoDate,
	plannedBasis,
	plannedCostsPage,
	type PlannedCost,
	type PlannedCostsData,
	PLANNED_MAX_ACTIVE,
} from "@home-budget/core";
import {
	partnerSnapshotSchema,
	plannedCostsDataSchema,
	plannedRemoveResultSchema,
	plannedSaveResultSchema,
} from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import { persistNewPlanned } from "../../src/api/planned-writes.ts";
import { call, refused, seedApi, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03 (15:00 UTC).
let made = 0;
const requestId = (): string => `planned-request-${String(++made).padStart(4, "0")}`;

const count = async (table: string): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;

const data = async (as: Who = "gomez"): Promise<PlannedCostsData> => {
	const res = await call("/api/planned-costs", { as });
	expect(res.status).toBe(200);
	return plannedCostsDataSchema.parse(await res.json());
};
const costOf = async (id: string, as: Who = "gomez"): Promise<PlannedCost | undefined> =>
	(await data(as)).costs.find((c) => c.id === id);

const post = (as: Who, body: unknown) => call("/api/planned-costs", { as, method: "POST", body });
const remove = (as: Who, id: string, body: unknown) =>
	call(`/api/planned-costs/${id}/remove`, { as, method: "POST", body });

const body = (over: object = {}) => ({
	requestId: requestId(),
	name: "Gargoyle repair",
	amountCents: 25_000,
	kind: "need",
	date: "2026-12-10",
	event: null,
	...over,
});

const saved = async (as: Who, over: object = {}) => {
	const res = await post(as, body(over));
	expect(res.status).toBe(200);
	return plannedSaveResultSchema.parse(await res.json());
};
const made1 = async (as: Who, over: object = {}): Promise<PlannedCost> => {
	const answer = await saved(as, over);
	if (answer.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(answer)}`);
	const found = await costOf(answer.id, as);
	if (found === undefined) throw new Error("not listed");
	return found;
};

describe("reading the list", () => {
	test("starts empty and is for both people, never for a stranger", async () => {
		for (const who of ["gomez", "morticia"] as const) {
			const d = await data(who);
			expect(d.costs).toEqual([]);
			partnerSnapshotSchema.parse(d.snapshot);
		}
		expect((await call("/api/planned-costs")).status).toBe(401);
		expect((await call("/api/planned-costs", { method: "POST", body: body() })).status).toBe(401);
	});
});

describe("saving", () => {
	test("a person adds a cost: stored with who added it, an audit line, and read back by both", async () => {
		const before = { rows: await count("planned_costs"), audit: await count("audit_log") };
		const cost = await made1("morticia", { name: "Nevermore tuition", date: "2026-12-12" });
		expect(cost.id).toMatch(/^planned-/);
		expect(cost).toEqual({
			id: cost.id,
			name: "Nevermore tuition",
			amountCents: 25_000,
			kind: "need",
			date: "2026-12-12",
			addedBy: "morticia",
		});
		expect(await count("planned_costs")).toBe(before.rows + 1);
		expect(await count("audit_log")).toBe(before.audit + 1);
		expect(await costOf(cost.id, "gomez")).toEqual(cost);
		// The page's own words: who added it, and that either person may change it only when it is theirs or they are the admin.
		const page = plannedCostsPage(await data("gomez"), new Date("2026-12-03T15:00:00Z"));
		expect(page.needs.find((n) => n.id === cost.id)?.canChange).toBe(true);
		const hers = plannedCostsPage(await data("morticia"), new Date("2026-12-03T15:00:00Z"));
		expect(hers.needs.find((n) => n.id === cost.id)?.addedBy.name).toBe("Morticia");
	});

	test("a need with a day is money out in the forecast the pages read; a want and an event-only need are not", async () => {
		const day = "2026-12-14";
		const before = await (
			await call("/api/forecast?days=30", { as: "gomez" })
		).json<{ days: { date: string; endingCents: number }[] }>();
		const endBefore = before.days.find((d) => d.date === day)?.endingCents ?? 0;
		const need = await made1("gomez", { name: "Crypt roof", amountCents: 40_000, date: day });
		await made1("gomez", { name: "Telescope", kind: "want", amountCents: 90_000, date: day });
		await made1("gomez", { name: "Sale thing", amountCents: 12_300, date: null, event: "Spring sale" });
		const after = await (
			await call("/api/forecast?days=30", { as: "gomez" })
		).json<{
			days: { date: string; endingCents: number; lines: { kind: string; label: string | null }[] }[];
		}>();
		const row = after.days.find((d) => d.date === day);
		expect(row?.endingCents).toBe(endBefore - 40_000);
		expect(row?.lines.filter((l) => l.kind === "planned-cost").map((l) => l.label)).toEqual(["Crypt roof"]);
		// Both people's snapshots carry the same one need.
		for (const who of ["gomez", "morticia"] as const) {
			const ledger = (await data(who)).snapshot.ledger;
			expect(ledger.plannedCosts?.map((c) => c.id)).toContain(need.id);
			expect(ledger.plannedCosts?.some((c) => c.name === "Telescope" || c.name === "Sale thing")).toBe(false);
		}
	});

	test("refuses a mistake with core's words and writes nothing", async () => {
		const before = { rows: await count("planned_costs"), audit: await count("audit_log") };
		const res = await post("gomez", body({ name: " ", amountCents: 0, date: null, event: null }));
		expect(res.status).toBe(200);
		expect(plannedSaveResultSchema.parse(await res.json())).toMatchObject({
			kind: "refused",
			first: "name",
			errors: { name: "Enter what it is, like Gargoyle repair.", amount: "Enter an amount above $0.00." },
		});
		const past = plannedSaveResultSchema.parse(
			await (await post("gomez", body({ date: "2026-12-02" }))).json(),
		);
		expect(past).toMatchObject({ kind: "refused", errors: { date: "Pick today or a later day." } });
		expect(await count("planned_costs")).toBe(before.rows);
		expect(await count("audit_log")).toBe(before.audit);
	});

	test("a bad body is a 400, an unknown field too", async () => {
		expect((await refused(await post("gomez", body({ kind: "maybe" })))).status).toBe(400);
		expect((await refused(await post("gomez", { ...body(), extra: 1 }))).status).toBe(400);
		expect((await refused(await post("gomez", body({ date: "2026-02-30" })))).status).toBe(400);
		expect((await refused(await post("gomez", body({ amountCents: 1.5 })))).status).toBe(400);
	});

	test("the adder changes their own, the admin changes anyone's, another member can't", async () => {
		const hers = await made1("morticia", { name: "Her cost" });
		const edit = (c: PlannedCost, over: object) => ({
			...body({
				name: c.name,
				date: c.date ?? null,
				event: c.event ?? null,
				amountCents: c.amountCents,
				kind: c.kind,
			}),
			id: c.id,
			basis: plannedBasis(c),
			...over,
		});
		const own = await saved("morticia", edit(hers, { amountCents: 26_000 }));
		expect(own).toMatchObject({ kind: "saved", change: "edited" });
		const current = await costOf(hers.id);
		expect(current?.amountCents).toBe(26_000);
		const byAdmin = await saved("gomez", edit(current ?? hers, { name: "Renamed by admin" }));
		expect(byAdmin).toMatchObject({ kind: "saved", change: "edited" });

		const his = await made1("gomez", { name: "His cost" });
		const blocked = await saved("morticia", edit(his, { amountCents: 1 }));
		expect(blocked).toMatchObject({ kind: "not yours" });
		expect((await costOf(his.id))?.amountCents).toBe(25_000);
	});

	test("a change from a page that is out of date is stale, a missing row is gone, no change writes nothing", async () => {
		const c = await made1("gomez", { name: "Stale one" });
		const full = (over: object) => ({
			...body({ name: c.name, date: c.date ?? null, amountCents: c.amountCents, kind: c.kind }),
			id: c.id,
			basis: plannedBasis(c),
			...over,
		});
		await saved("gomez", full({ amountCents: 30_000 }));
		expect(await saved("gomez", full({ amountCents: 31_000 }))).toMatchObject({ kind: "stale" });
		expect(await saved("gomez", full({ id: "planned-nope" }))).toMatchObject({ kind: "gone" });
		const now = await costOf(c.id);
		const auditBefore = await count("audit_log");
		expect(await saved("gomez", full({ basis: plannedBasis(now ?? c), amountCents: 30_000 }))).toMatchObject({
			kind: "saved",
			change: "same",
		});
		expect(await count("audit_log")).toBe(auditBefore);
	});

	test("a repeat of one press writes once and answers the same; the same id for another request is a 409", async () => {
		const rows = await count("planned_costs");
		const once = body({ name: "Press once" });
		const a = await post("gomez", once);
		const b = await post("gomez", once);
		expect(await a.json()).toEqual(await b.json());
		expect(await count("planned_costs")).toBe(rows + 1);
		const other = await post("gomez", { ...once, amountCents: 1 });
		expect((await refused(other)).status).toBe(409);
		const someoneElse = await post("morticia", once);
		expect((await refused(someoneElse)).status).toBe(409);
	});

	test("two presses at once write once", async () => {
		const rows = await count("planned_costs");
		const same = body({ name: "Two at once" });
		const [x, y] = await Promise.all([post("gomez", same), post("gomez", same)]);
		expect(x.status).toBe(200);
		expect(y.status).toBe(200);
		expect(await count("planned_costs")).toBe(rows + 1);
	});
});

describe("removing", () => {
	test("the adder and the admin remove; another member can't; a removed row leaves the list and the forecast but stays in the table", async () => {
		const mine = await made1("morticia", { name: "Remove me" });
		const his = await made1("gomez", { name: "Keep me from her" });
		const nope = await remove("morticia", his.id, { requestId: requestId(), basis: plannedBasis(his) });
		expect(plannedRemoveResultSchema.parse(await nope.json())).toMatchObject({ kind: "not yours" });
		expect(await costOf(his.id)).toBeDefined();

		const rows = await count("planned_costs");
		const ok = await remove("morticia", mine.id, { requestId: requestId(), basis: plannedBasis(mine) });
		expect(plannedRemoveResultSchema.parse(await ok.json())).toEqual({ kind: "removed", same: false });
		expect(await costOf(mine.id)).toBeUndefined();
		expect(await count("planned_costs")).toBe(rows);
		expect((await data()).snapshot.ledger.plannedCosts?.some((c) => c.id === mine.id)).toBe(false);

		const again = await remove("gomez", mine.id, { requestId: requestId(), basis: plannedBasis(mine) });
		expect(plannedRemoveResultSchema.parse(await again.json())).toMatchObject({ kind: "gone" });

		const byAdmin = await remove("gomez", his.id, { requestId: requestId(), basis: plannedBasis(his) });
		expect(plannedRemoveResultSchema.parse(await byAdmin.json())).toEqual({ kind: "removed", same: false });
	});

	test("a stale remove is refused, a repeat writes once", async () => {
		const c = await made1("gomez", { name: "Remove stale" });
		const stale = await remove("gomez", c.id, { requestId: requestId(), basis: "[]" });
		expect(plannedRemoveResultSchema.parse(await stale.json())).toMatchObject({ kind: "stale" });
		const press = { requestId: requestId(), basis: plannedBasis(c) };
		const a = await remove("gomez", c.id, press);
		const audit = await count("audit_log");
		const b = await remove("gomez", c.id, press);
		expect(await a.json()).toEqual(await b.json());
		expect(await count("audit_log")).toBe(audit);
	});
});

describe("the limit", () => {
	test("a new row is refused once the list is full; a change still works", async () => {
		const have = (await data()).costs.length;
		for (let i = have; i < PLANNED_MAX_ACTIVE; i += 1) await made1("gomez", { name: `Filler ${String(i)}` });
		expect(await saved("gomez", { name: "One too many" })).toMatchObject({ kind: "full" });
		const first = (await data()).costs.at(0);
		if (first === undefined) throw new Error("no rows");
		const edit = await saved("gomez", {
			...body({
				name: "Changed when full",
				date: first.date ?? null,
				kind: first.kind,
				amountCents: first.amountCents,
			}),
			id: first.id,
			basis: plannedBasis(first),
		});
		expect(edit).toMatchObject({ kind: "saved", change: "edited" });
	});

	test("the insert refuses a row past the limit on its own, so two presses at once can't make 101", async () => {
		const rows = await count("planned_costs");
		const active = (await data()).costs.length;
		expect(active).toBe(PLANNED_MAX_ACTIVE);
		const written = await persistNewPlanned(createDb(env.DB), {
			requestId: "planned-request-race",
			request: "{}",
			viewer: { id: "gomez", name: "Gomez", role: "admin" },
			clock: {
				now: new Date("2026-12-03T15:00:00Z"),
				today: parseIsoDate("2026-12-03"),
				timeZone: "America/New_York",
				overridden: false,
			},
			fields: { name: "Race", amountCents: 100, kind: "need", date: null, event: "A sale" },
			answer: { kind: "saved", id: "planned-planned-request-race", change: "created" },
		});
		expect(written).toBeUndefined();
		expect(await count("planned_costs")).toBe(rows);
	});
});
