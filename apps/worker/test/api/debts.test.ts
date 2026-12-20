import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import { debtsSnapshot } from "@home-budget/mocks";
import {
	dashboardSnapshotSchema,
	debtsResponseSchema,
	debtWriteResultSchema,
	recurringSaveResultSchema,
	type DebtsResponse,
	type DebtWriteResult,
} from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import { addDebt } from "../../src/api/debt-writes.ts";
import { call, refused, seedApi, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. Gomez is the Admin, Morticia the Member. The seed lists six debts (debt-001 to debt-006).
const TODAY = "2026-12-03";
let made = 0;
const requestId = (): string => `debt-request-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const count = async (table: string, where = "1 = 1"): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{ n: number }>())?.n ?? -1;
const auditOf = (id: string) =>
	rows(`SELECT * FROM audit_log WHERE table_name = 'debts' AND record_id = '${id}' ORDER BY id`);

const read = async (as: Who = "gomez", query = ""): Promise<DebtsResponse> => {
	const res = await call(`/api/debts${query}`, { as });
	expect(res.status).toBe(200);
	return debtsResponseSchema.parse(await res.json());
};
const debtOf = async (id: string) => {
	const found = (await read()).snapshot.debts.find((d) => d.id === id);
	if (found === undefined) throw new Error(`no debt ${id}`);
	return found;
};
const basisOf = async (id: string): Promise<string> => {
	const meta = (await read()).meta[id];
	if (meta === undefined) throw new Error(`no meta ${id}`);
	return meta.basis;
};

const send = (as: Who, method: string, path: string, body: unknown) => call(path, { as, method, body });
const answer = async (res: Response): Promise<DebtWriteResult> => {
	expect(res.status).toBe(200);
	return debtWriteResultSchema.parse(await res.json());
};

const CARD = {
	name: "Test Card",
	kind: "revolving" as const,
	balanceCents: 50_000,
	aprBp: 1999,
	minimumCents: 2_500,
};
const add = (debt: object = CARD, extra: object = {}, id = requestId(), as: Who = "gomez") =>
	send(as, "POST", "/api/debts", { requestId: id, debt, ...extra });
const edit = (id: string, basis: string, debt: object, extra: object = {}, reqId = requestId()) =>
	send("gomez", "PATCH", `/api/debts/${id}`, { requestId: reqId, basis, debt, ...extra });
const payOff = (id: string, basis: string, reqId = requestId(), as: Who = "gomez") =>
	send(as, "POST", `/api/debts/${id}/paid-off`, { requestId: reqId, basis });

const added = async (debt: object = CARD, extra: object = {}): Promise<string> => {
	const result = await answer(await add(debt, extra));
	if (result.result !== "saved") throw new Error(`not saved: ${JSON.stringify(result)}`);
	return result.debtId;
};

let items = 0;
/** Makes a recurring bill through the Recurring page's own route and returns its id. */
const bill = async (schedule: object): Promise<string> => {
	items += 1;
	const res = await call("/api/recurring", {
		as: "gomez",
		method: "POST",
		body: {
			requestId: `debt-bill-${String(items).padStart(4, "0")}`,
			name: `Debt payment ${String(items)}`,
			amountCents: -5_000,
			kind: "fixed",
			schedule,
		},
	});
	const saved = recurringSaveResultSchema.parse(await res.json());
	if (saved.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(saved)}`);
	return saved.id;
};
const started = { unit: "month", every: 1, day: 10, start: "2026-10-10", shift: "none" } as const;
const recurringRow = async (id: string) =>
	(await rows(`SELECT end_date, archived_at FROM recurring WHERE id = '${id}'`)).at(0);

describe("who may reach the Debts routes", () => {
	test("both people read the page; only the admin writes, and a member is refused before the body is read", async () => {
		for (const as of ["gomez", "morticia"] as const)
			expect((await call("/api/debts", { as })).status).toBe(200);
		const before = await count("audit_log");
		for (const [method, path] of [
			["POST", "/api/debts"],
			["PATCH", "/api/debts/debt-001"],
			["POST", "/api/debts/debt-001/paid-off"],
		] as const) {
			const res = await send("morticia", method, path, { nonsense: true });
			expect((await refused(res)).status).toBe(403);
		}
		expect(await count("audit_log")).toBe(before);
	});

	test("nobody signed in gets 401", async () => {
		expect((await call("/api/debts")).status).toBe(401);
		expect((await call("/api/debts", { method: "POST", body: {} })).status).toBe(401);
	});
});

describe("GET /api/debts", () => {
	test("is the household's list for both people, and only the admin can edit", async () => {
		const admin = await read("gomez");
		const member = await read("morticia");
		expect(admin.page.canEdit).toBe(true);
		expect(member.page.canEdit).toBe(false);
		expect(member.snapshot).toEqual(admin.snapshot);
		expect(member.page.active).toEqual(admin.page.active);
		expect(member.meta).toEqual(admin.meta);
		expect(admin.snapshot.today).toBe(TODAY);
		expect(admin.snapshot.debts.map((d) => d.id)).toEqual(
			expect.arrayContaining(["debt-001", "debt-002", "debt-003", "debt-004", "debt-005", "debt-006"]),
		);
		expect(admin.page.paidOff.map((r) => r.name)).toContain("Sample Appliance Plan");
	});

	test("the demo's snapshot (packages/mocks) is what the Worker reads from its own rows", async () => {
		const { snapshot } = await read();
		const mock = debtsSnapshot();
		const seeded = snapshot.debts.filter((d) => d.id.startsWith("debt-00"));
		// The family loan is live, so it reads "as of" today; everything else is as the demo has it.
		expect(seeded).toEqual(
			mock.debts.map((d) => (d.tracksFamilyLoan === true ? { ...d, balanceAsOf: parseIsoDate(TODAY) } : d)),
		);
		expect(snapshot.paychecksLeft["debt-003"]).toBe(mock.paychecksLeft["debt-003"]);
	});

	test("counts the paychecks left before a store deal's deadline from the real schedule, and reminds 60 days out", async () => {
		const { page, snapshot } = await read();
		// Deal ends 2027-01-31, 59 days on: Fridays Dec 4, 18, Dec 31 (Jan 1 is a holiday, shifted before), Jan 15 and 29, and the 15th.
		expect(snapshot.paychecksLeft).toEqual({ "debt-003": 6 });
		const reminder = page.reminders.find((r) => r.debtId === "debt-003");
		expect(reminder).toMatchObject({
			stage: "sixty",
			daysLeft: 59,
			balanceCents: 96_000,
			neededPerPaycheckCents: 16_000,
		});
		// Past the deadline the reminder says past due and asks for nothing from a paycheck.
		const later = await call("/api/debts", { as: "gomez", now: "2027-02-10T15:00:00Z" });
		const pastDue = debtsResponseSchema
			.parse(await later.json())
			.page.reminders.find((r) => r.debtId === "debt-003");
		expect(pastDue?.stage).toBe("past_due");
		expect(pastDue?.neededPerPaycheckCents).toBeUndefined();
	});

	test("a deal that ends today counts a payday that falls today, and a paid-off deal is not counted at all", async () => {
		const deal = {
			name: "Ends Friday",
			kind: "promo_purchase",
			balanceCents: 30_000,
			aprBp: 2999,
			minimumCents: 3_000,
			promoDeadline: "2026-12-04",
		};
		const friday = "2026-12-04T15:00:00Z";
		const made1 = await call("/api/debts", {
			as: "gomez",
			method: "POST",
			now: "2026-12-03T15:00:00Z",
			body: { requestId: requestId(), debt: deal },
		});
		const result = await answer(made1);
		if (result.result !== "saved") throw new Error("not saved");
		const onFriday = await call("/api/debts", { as: "gomez", now: friday });
		const body = debtsResponseSchema.parse(await onFriday.json());
		// Dec 4 is a payday, and it is the deadline day itself.
		expect(body.snapshot.paychecksLeft[result.debtId]).toBe(1);
		await answer(await payOff(result.debtId, await basisOf(result.debtId)));
		expect((await read()).snapshot.paychecksLeft[result.debtId]).toBeUndefined();
	});

	test("the list is in the order the debts were made", async () => {
		await env.DB.prepare(
			`INSERT INTO debts (id, name, kind, balance_cents, balance_as_of, apr_bp, minimum_cents, deferred_interest_cents, status, created_by, created_at, updated_at)
			 VALUES ('a-last', 'Made Last', 'revolving', 100, '2026-12-03', 0, 100, 0, 'active', 'gomez', '2026-12-03T16:00:00.000Z', '2026-12-03T16:00:00.000Z')`,
		).run();
		const ids = (await read()).snapshot.debts.map((d) => d.id);
		expect(ids.at(-1)).toBe("a-last");
		expect(ids.indexOf("debt-001")).toBeLessThan(ids.indexOf("debt-006"));
	});

	test("a closer day makes the 30-day reminder", async () => {
		const res = await call("/api/debts", { as: "morticia", now: "2027-01-10T15:00:00Z" });
		const body = debtsResponseSchema.parse(await res.json());
		expect(body.page.reminders.find((r) => r.debtId === "debt-003")).toMatchObject({
			stage: "thirty",
			daysLeft: 21,
		});
	});

	test("?extra= is the money a month set aside for the plan", async () => {
		const none = await read("gomez");
		const more = await read("gomez", "?extra=50000");
		expect(none.snapshot.extraCents).toBe(0);
		expect(more.snapshot.extraCents).toBe(50_000);
		const months = (r: DebtsResponse): number => r.page.payoff?.plan.months ?? -1;
		expect(months(more)).toBeLessThan(months(none));
	});

	test("refuses an extra that isn't whole cents in range", async () => {
		for (const bad of ["?extra=-1", "?extra=1.5", "?extra=abc", "?extra=1000000000", "?other=1"]) {
			expect((await call(`/api/debts${bad}`, { as: "gomez" })).status, bad).toBe(400);
		}
	});
});

describe("POST /api/debts", () => {
	test("adds a debt of each kind, and the audit line says who, when, and the row after", async () => {
		const shapes: { name: string; [field: string]: unknown }[] = [
			CARD,
			{
				name: "Test Loan",
				kind: "installment",
				balanceCents: 900_000,
				aprBp: 599,
				minimumCents: 30_000,
				endDate: "2030-01-15",
			},
			{
				name: "Test Fixed",
				kind: "fixed_term",
				balanceCents: 40_000,
				minimumCents: 4_000,
				endDate: "2027-06-01",
			},
			{
				name: "Test Deal",
				kind: "promo_purchase",
				balanceCents: 20_000,
				aprBp: 2999,
				minimumCents: 2_000,
				promoDeadline: "2027-05-01",
				deferredInterestCents: 300,
			},
			{ name: "Test Plan", kind: "managed_plan", balanceCents: 60_000, minimumCents: 5_000 },
			{ name: "Test Friend", kind: "informal", balanceCents: 10_000, minimumCents: 0 },
		];
		const before = await count("debts");
		for (const debt of shapes) {
			const id = await added(debt);
			const lines = await auditOf(id);
			expect(lines).toHaveLength(1);
			expect(lines[0]).toMatchObject({
				action: "create",
				actor_kind: "person",
				actor_id: "gomez",
				before: null,
			});
			expect(String(lines[0]?.at)).toBe("2026-12-03T15:00:00.000Z");
			expect(JSON.parse(String(lines[0]?.after))).toMatchObject({
				name: debt.name,
				recurringId: null,
			});
		}
		expect(await count("debts")).toBe(before + shapes.length);
	});

	test("the page says the day each balance was entered: the seeded days, then today for a new debt, the same for both people", async () => {
		const id = await added();
		const admin = await read();
		const member = await read("morticia");
		const text = (r: DebtsResponse, debtId: string) => r.page.active.find((x) => x.id === debtId)?.asOfText;
		expect(text(admin, "debt-001")).toBe("Balance as of Dec 1, 2026");
		expect(text(admin, "debt-002")).toBe("Balance as of Nov 20, 2026");
		expect(text(admin, id)).toBe("Balance as of Dec 3, 2026");
		expect(member.page.active.map((r) => r.asOfText)).toEqual(admin.page.active.map((r) => r.asOfText));
		expect((await debtOf(id)).balanceAsOf).toBe(TODAY);
		expect(admin.page.paidOff.length).toBeGreaterThan(0);
		expect(admin.page.paidOff.every((r) => r.asOfText === "")).toBe(true);
	});

	test("saves the row as core read it: whole cents, the rate in basis points, the day the balance was entered", async () => {
		const id = await added({ ...CARD, name: "  Padded Card  " });
		const [row] = await rows(`SELECT * FROM debts WHERE id = '${id}'`);
		expect(row).toMatchObject({
			name: "Padded Card",
			status: "active",
			balance_cents: 50_000,
			apr_bp: 1999,
			minimum_cents: 2_500,
			balance_as_of: TODAY,
			created_by: "gomez",
			updated_at: "2026-12-03T15:00:00.000Z",
			recurring_id: null,
			ended_at: null,
		});
		const meta = (await read()).meta[id];
		expect(meta).toEqual({ basis: "2026-12-03T15:00:00.000Z", recurringId: null });
	});

	test("refuses what core's check refuses, with its words per field, and writes nothing", async () => {
		const before = { debts: await count("debts"), audit: await count("audit_log") };
		const bad = await answer(
			await add({
				name: "",
				kind: "installment",
				balanceCents: -5,
				minimumCents: 0,
				aprBp: 20_000,
				endDate: "nope",
			}),
		);
		expect(bad).toMatchObject({ result: "refused", first: "name" });
		if (bad.result === "refused") {
			expect(Object.keys(bad.errors).sort()).toEqual(["apr", "balance", "endDate", "minimum", "name"]);
			expect(bad.errors.name).toBe("Type a name for this debt.");
		}
		const stray = await answer(await add({ ...CARD, endDate: "2027-01-01" }));
		expect(stray).toMatchObject({ result: "refused", first: "endDate" });
		const person = await answer(
			await add({ name: "Rate Friend", kind: "informal", balanceCents: 100, minimumCents: 0, aprBp: 5 }),
		);
		expect(person).toMatchObject({ result: "refused", first: "apr" });
		expect(await count("debts")).toBe(before.debts);
		expect(await count("audit_log")).toBe(before.audit);
	});

	test("refuses a body that isn't the shape (400): extra keys, a wrong kind, a non-integer", async () => {
		for (const body of [
			{ requestId: requestId(), debt: { ...CARD, kind: "mortgage" } },
			{ requestId: requestId(), debt: { ...CARD, balanceCents: 1.5 } },
			{ requestId: requestId(), debt: CARD, createdBy: "morticia" },
			{ requestId: requestId(), debt: { ...CARD, status: "paid_off" } },
			{ debt: CARD },
			{ requestId: "", debt: CARD },
		]) {
			expect((await send("gomez", "POST", "/api/debts", body)).status).toBe(400);
		}
	});

	test("a repeat of the same press gets the first answer and writes nothing", async () => {
		const id = requestId();
		const first = await answer(await add(CARD, {}, id));
		const before = { debts: await count("debts"), audit: await count("audit_log") };
		expect(await answer(await add(CARD, {}, id))).toEqual(first);
		expect(await count("debts")).toBe(before.debts);
		expect(await count("audit_log")).toBe(before.audit);
	});

	test("the same request id for something else is a 409", async () => {
		const id = requestId();
		await answer(await add(CARD, {}, id));
		const other = await add({ ...CARD, balanceCents: 1 }, {}, id);
		expect((await refused(other)).status).toBe(409);
	});

	test("the owner of a new debt is the signed-in person, never the body's", async () => {
		const id = await added();
		expect((await rows(`SELECT created_by FROM debts WHERE id = '${id}'`)).at(0)).toEqual({
			created_by: "gomez",
		});
	});
});

describe("linking a debt to the recurring item that pays it", () => {
	test("links an existing bill, shows it in the page's data, and refuses a second debt on the same bill", async () => {
		const item = await bill(started);
		const id = await added(CARD, { recurringId: item });
		expect((await read()).meta[id]?.recurringId).toBe(item);
		const again = await answer(await add({ ...CARD, name: "Second" }, { recurringId: item }));
		expect(again).toMatchObject({
			result: "refused",
			first: "recurring",
			errors: { recurring: "Another debt already uses that payment." },
		});
	});

	test("refuses a recurring item that isn't there, and a paycheck", async () => {
		const missing = await answer(await add(CARD, { recurringId: "recurring-nope" }));
		expect(missing).toMatchObject({ result: "refused", first: "recurring" });
		// recurring-001 is Gomez's dividends, a paycheck.
		const pay = await answer(await add(CARD, { recurringId: "recurring-001" }));
		expect(pay).toMatchObject({ result: "refused", first: "recurring" });
	});

	test("refuses money coming in even when it carries no paycheck mark", async () => {
		const res = await call("/api/recurring", {
			as: "gomez",
			method: "POST",
			body: {
				requestId: "debt-income-0001",
				name: "Side income",
				amountCents: 5_000,
				kind: "income",
				schedule: started,
			},
		});
		const saved = recurringSaveResultSchema.parse(await res.json());
		if (saved.kind !== "saved") throw new Error("not saved");
		const result = await answer(await add(CARD, { recurringId: saved.id }));
		expect(result).toMatchObject({ result: "refused", first: "recurring" });
	});

	test("two presses at once for the same bill: one debt gets it, the other is told it is taken, never a crash", async () => {
		const item = await bill(started);
		const [a, b] = await Promise.all([
			add({ ...CARD, name: "Racer A" }, { recurringId: item }),
			add({ ...CARD, name: "Racer B" }, { recurringId: item }),
		]);
		const results = [await answer(a), await answer(b)];
		expect(results.map((r) => r.result).sort()).toEqual(["refused", "saved"]);
		expect(await count("debts", `recurring_id = '${item}'`)).toBe(1);
	});

	test("two identical presses at once make one debt and both get the saved answer", async () => {
		const id = requestId();
		const before = await count("debts");
		const [a, b] = await Promise.all([add(CARD, {}, id), add(CARD, {}, id)]);
		expect(await answer(a)).toEqual(await answer(b));
		expect(await count("debts")).toBe(before + 1);
	});

	test("a request id belongs to the person who made it", async () => {
		const id = requestId();
		await answer(await add(CARD, {}, id));
		const elsewhere = { id: "morticia", name: "Morticia", role: "admin" } as const;
		const clock = {
			now: new Date("2026-12-03T15:00:00Z"),
			today: parseIsoDate("2026-12-03"),
			timeZone: "America/Chicago",
			overridden: true,
		};
		await expect(addDebt(createDb(env.DB), clock, elsewhere, id, { ...CARD }, null)).rejects.toMatchObject({
			status: 409,
		});
	});

	test("a link that was already saved still saves an edit after its bill was removed on the Recurring page", async () => {
		const item = await bill(started);
		const id = await added(CARD, { recurringId: item });
		await env.DB.prepare(`UPDATE recurring SET archived_at = '2026-12-03T14:00:00.000Z' WHERE id = ?`)
			.bind(item)
			.run();
		const basis = await basisOf(id);
		expect((await answer(await edit(id, basis, { ...CARD, name: "Renamed" }))).result).toBe("saved");
		expect((await debtOf(id)).name).toBe("Renamed");
		expect((await read()).meta[id]?.recurringId).toBe(item);
	});

	test("a new link to a bill removed in between is refused, not saved", async () => {
		const item = await bill(started);
		await env.DB.prepare(`UPDATE recurring SET archived_at = '2026-12-03T14:00:00.000Z' WHERE id = ?`)
			.bind(item)
			.run();
		const id = await added();
		const result = await answer(await edit(id, await basisOf(id), CARD, { recurringId: item }));
		expect(result).toMatchObject({ result: "refused", first: "recurring" });
	});

	test("a paid-off debt answers refused even when the page was stale", async () => {
		const id = await added();
		const basis = await basisOf(id);
		await answer(await payOff(id, basis));
		const result = await answer(await edit(id, basis, { ...CARD, name: "Late" }));
		expect(result).toMatchObject({ result: "refused" });
	});

	test("an edit keeps the link when it says nothing, and unlinks on null, freeing the bill", async () => {
		const item = await bill(started);
		const id = await added(CARD, { recurringId: item });
		const basis = await basisOf(id);
		expect((await answer(await edit(id, basis, { ...CARD, name: "Renamed" }))).result).toBe("saved");
		expect((await read()).meta[id]?.recurringId).toBe(item);
		const next = await basisOf(id);
		expect(
			(await answer(await edit(id, next, { ...CARD, name: "Renamed" }, { recurringId: null }))).result,
		).toBe("saved");
		expect((await read()).meta[id]?.recurringId).toBeNull();
		const other = await added({ ...CARD, name: "Takes it" }, { recurringId: item });
		expect((await read()).meta[other]?.recurringId).toBe(item);
	});
});

describe("PATCH /api/debts/:id", () => {
	test("changes the fields in place; the audit line holds the row before and after", async () => {
		const id = await added();
		const basis = await basisOf(id);
		const result = await answer(
			await edit(id, basis, { ...CARD, balanceCents: 40_000, minimumCents: 3_000, name: "Test Card 2" }),
		);
		expect(result).toMatchObject({ result: "saved", debtId: id });
		expect(await debtOf(id)).toMatchObject({
			name: "Test Card 2",
			balanceCents: 40_000,
			minimumCents: 3_000,
		});
		const lines = await auditOf(id);
		expect(lines.map((l) => l.action)).toEqual(["create", "update"]);
		expect(JSON.parse(String(lines[1]?.before))).toMatchObject({
			name: "Test Card",
			balanceCents: 50_000,
			status: "active",
		});
		expect(JSON.parse(String(lines[1]?.after))).toMatchObject({ name: "Test Card 2", balanceCents: 40_000 });
		expect(lines[1]?.actor_id).toBe("gomez");
	});

	test("the day the balance was entered moves only when the balance does", async () => {
		const id = await added();
		const basis = await basisOf(id);
		await env.DB.prepare(`UPDATE debts SET balance_as_of = '2026-11-20' WHERE id = ?`).bind(id).run();
		await answer(await edit(id, basis, { ...CARD, name: "Only a name" }));
		expect((await rows(`SELECT balance_as_of FROM debts WHERE id = '${id}'`)).at(0)).toEqual({
			balance_as_of: "2026-11-20",
		});
		await answer(
			await edit(
				id,
				await basisOf(id),
				{ ...CARD, name: "Only a name", balanceCents: 49_000 },
				{},
				requestId(),
			),
		);
		expect((await rows(`SELECT balance_as_of FROM debts WHERE id = '${id}'`)).at(0)).toEqual({
			balance_as_of: TODAY,
		});
	});

	test("a change made since the page was read is stale, and nothing is written", async () => {
		const id = await added();
		const basis = await basisOf(id);
		// Another change a minute later moves the row's `updated_at`, so the first page's basis is out of date.
		const minuteLater = await call(`/api/debts/${id}`, {
			as: "gomez",
			method: "PATCH",
			now: "2026-12-03T15:01:00Z",
			body: { requestId: requestId(), basis, debt: { ...CARD, name: "First change" } },
		});
		expect((await answer(minuteLater)).result).toBe("saved");
		const audits = await count("audit_log");
		const old = await answer(await edit(id, basis, { ...CARD, name: "Old page" }));
		expect(old.result).toBe("stale");
		expect((await debtOf(id)).name).toBe("First change");
		expect(await count("audit_log")).toBe(audits);
		expect(await answer(await payOff(id, basis))).toMatchObject({ result: "stale" });
		expect((await debtOf(id)).status).toBe("active");
	});

	test("a debt that isn't there is gone", async () => {
		const result = await answer(await edit("debt-nope", "2026-12-03T15:00:00.000Z", CARD));
		expect(result).toMatchObject({ result: "gone" });
	});

	test("refuses what core refuses, and a paid-off debt is final", async () => {
		const id = await added();
		const basis = await basisOf(id);
		const bad = await answer(await edit(id, basis, { ...CARD, minimumCents: 0 }));
		expect(bad).toMatchObject({ result: "refused", first: "minimum" });
		expect((await debtOf(id)).minimumCents).toBe(2_500);
		await answer(await payOff(id, basis));
		const final = await answer(await edit(id, await basisOf(id), { ...CARD, name: "Back again" }));
		expect(final.result).toBe("refused");
		expect(final.message).toContain("paid off");
		expect((await debtOf(id)).status).toBe("paid_off");
	});

	test("a repeat gets the first answer; the same id for another change is a 409", async () => {
		const id = await added();
		const basis = await basisOf(id);
		const reqId = requestId();
		const first = await answer(await edit(id, basis, { ...CARD, name: "Once" }, {}, reqId));
		const count1 = await count("audit_log");
		expect(await answer(await edit(id, basis, { ...CARD, name: "Once" }, {}, reqId))).toEqual(first);
		expect(await count("audit_log")).toBe(count1);
		expect((await refused(await edit(id, basis, { ...CARD, name: "Twice" }, {}, reqId))).status).toBe(409);
	});
});

describe("POST /api/debts/:id/paid-off", () => {
	test("sets paid off, the day and a zero balance, keeps the row, and the audit line keeps what was owed", async () => {
		const id = await added();
		const total = await count("debts");
		const result = await answer(await payOff(id, await basisOf(id)));
		expect(result).toMatchObject({ result: "saved", debtId: id, recurringEnded: false });
		expect(await debtOf(id)).toMatchObject({ status: "paid_off", endedAt: TODAY, balanceCents: 0 });
		expect(await count("debts")).toBe(total);
		const lines = await auditOf(id);
		expect(lines.map((l) => l.action)).toEqual(["create", "update"]);
		expect(JSON.parse(String(lines[1]?.before))).toMatchObject({
			balanceCents: 50_000,
			status: "active",
			endedAt: null,
		});
		expect(JSON.parse(String(lines[1]?.after))).toMatchObject({
			balanceCents: 0,
			status: "paid_off",
			endedAt: TODAY,
		});
	});

	test("moves the debt from the list to the paid-off list and out of the plan and the totals", async () => {
		const id = await added({ ...CARD, name: "Plan Mover" });
		const before = await read();
		expect(before.page.active.map((r) => r.id)).toContain(id);
		await answer(await payOff(id, await basisOf(id)));
		const after = await read();
		expect(after.page.active.map((r) => r.id)).not.toContain(id);
		expect(after.page.paidOff.map((r) => r.id)).toContain(id);
		expect(after.page.totals.minimumCents).toBe(before.page.totals.minimumCents - 2_500);
		expect(after.page.totals.balanceCents).toBe(before.page.totals.balanceCents - 50_000);
	});

	test("ends the linked payment with the Recurring page's own writer: its last day is today, with its own audit line", async () => {
		const item = await bill(started);
		const id = await added(CARD, { recurringId: item });
		const result = await answer(await payOff(id, await basisOf(id)));
		expect(result).toMatchObject({ result: "saved", recurringEnded: true });
		expect((await recurringRow(item))?.end_date).toBe(TODAY);
		const [line] = await rows(
			`SELECT * FROM audit_log WHERE table_name = 'recurring' AND record_id = '${item}' AND action = 'update' ORDER BY id DESC LIMIT 1`,
		);
		expect(line).toMatchObject({ actor_id: "gomez", actor_kind: "person" });
		expect(JSON.parse(String(line?.after))).toMatchObject({ endDate: TODAY });
		// The link stays on the debt as its record.
		expect((await read()).meta[id]?.recurringId).toBe(item);
	});

	test("a payment that has not started yet is removed (archived), not given an end before its start", async () => {
		const item = await bill({ unit: "month", every: 1, day: 10, start: "2027-03-10", shift: "none" });
		const id = await added(CARD, { recurringId: item });
		expect(await answer(await payOff(id, await basisOf(id)))).toMatchObject({ recurringEnded: true });
		expect((await recurringRow(item))?.archived_at).not.toBeNull();
	});

	test("a payment that starts today is given its end day, not removed", async () => {
		const item = await bill({ unit: "month", every: 1, day: 3, start: TODAY, shift: "none" });
		const id = await added(CARD, { recurringId: item });
		expect(await answer(await payOff(id, await basisOf(id)))).toMatchObject({ recurringEnded: true });
		expect(await recurringRow(item)).toEqual({ end_date: TODAY, archived_at: null });
	});

	test("a payment that already ended is left as it is", async () => {
		const item = await bill({ ...started, end: "2026-11-30" });
		const id = await added(CARD, { recurringId: item });
		expect(await answer(await payOff(id, await basisOf(id)))).toMatchObject({ recurringEnded: false });
		expect((await recurringRow(item))?.end_date).toBe("2026-11-30");
	});

	test("a payment with a later end day is cut back to today", async () => {
		const item = await bill({ ...started, end: "2027-06-10" });
		const id = await added(CARD, { recurringId: item });
		expect(await answer(await payOff(id, await basisOf(id)))).toMatchObject({ recurringEnded: true });
		expect((await recurringRow(item))?.end_date).toBe(TODAY);
	});

	test("a payment that was removed on the Recurring page has nothing to end, and the debt still pays off", async () => {
		const item = await bill(started);
		const id = await added(CARD, { recurringId: item });
		const basis = await basisOf(id);
		await env.DB.prepare(`UPDATE recurring SET archived_at = '2026-12-03T14:00:00.000Z' WHERE id = ?`)
			.bind(item)
			.run();
		expect(await answer(await payOff(id, basis))).toMatchObject({ result: "saved", recurringEnded: false });
		expect((await debtOf(id)).status).toBe("paid_off");
	});

	test("a second press on a paid-off debt is refused; a repeat of the same press gets the first answer", async () => {
		const id = await added();
		const basis = await basisOf(id);
		const reqId = requestId();
		const first = await answer(await payOff(id, basis, reqId));
		const audits = await count("audit_log");
		expect(await answer(await payOff(id, basis, reqId))).toEqual(first);
		expect(await count("audit_log")).toBe(audits);
		expect(await answer(await payOff(id, basis))).toMatchObject({ result: "refused" });
		expect(
			(
				await refused(
					await send("gomez", "POST", `/api/debts/${id}/paid-off`, { requestId: reqId, basis: "other" }),
				)
			).status,
		).toBe(409);
	});

	test("a stale page and a missing debt are told so", async () => {
		const id = await added();
		expect(await answer(await payOff(id, "2020-01-01T00:00:00.000Z"))).toMatchObject({ result: "stale" });
		expect((await debtOf(id)).status).toBe("active");
		expect(await answer(await payOff("debt-nope", "x"))).toMatchObject({ result: "gone" });
	});

	test("a retry after the payment ended but the debt did not finishes the debt", async () => {
		const item = await bill(started);
		const id = await added(CARD, { recurringId: item });
		const basis = await basisOf(id);
		// As if a first press ended the item and then failed before the debt's own write.
		await env.DB.prepare(`UPDATE recurring SET end_date = ? WHERE id = ?`).bind(TODAY, item).run();
		expect(await answer(await payOff(id, basis))).toMatchObject({ result: "saved", recurringEnded: false });
		expect((await debtOf(id)).status).toBe("paid_off");
		expect((await recurringRow(item))?.end_date).toBe(TODAY);
	});

	test("nothing is ever deleted: the table only grows", async () => {
		const before = await count("debts");
		await added();
		expect(await count("debts")).toBe(before + 1);
	});
});

describe("the family loan debt (MR-137)", () => {
	// The seed's "Fester loan" money movement reads money in as borrowed and money out as paid back; the loan debt (debt-005) is $13,000.00 as of 2026-12-01.
	let entries = 0;
	const entry = async (date: string, cents: number, note = "Fester loan", status = "charged") => {
		entries += 1;
		await env.DB.prepare(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES (?, ?, ?, ?, 'typed', 0, ?, 'gomez', 'gomez', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		)
			.bind(`loan-entry-${String(entries)}`, date, cents, status, note)
			.run();
	};
	const dashboard = async () => {
		const res = await call("/api/snapshot/dashboard", { as: "gomez" });
		expect(res.status).toBe(200);
		return dashboardSnapshotSchema.parse(await res.json());
	};

	test("is typed once, then moves with the tagged money in and out after its day, up to today", async () => {
		expect((await debtOf("debt-005")).balanceCents).toBe(1_300_000);
		await entry("2026-12-02", -25_000); // paid back
		await entry("2026-12-02", 10_000); // borrowed again
		await entry("2026-12-01", -50_000); // on the day it was typed: already in that number
		await entry("2026-12-10", -99_000); // after today: waits
		await entry("2026-12-02", -77_000, "Fester loan", "planned"); // not happened yet
		await entry("2026-12-02", -33_000, "groceries"); // not a family loan line
		const debt = await debtOf("debt-005");
		expect(debt.balanceCents).toBe(1_285_000);
		// A live balance reads "as of" today; the page, the member's page and the saved row agree on it.
		expect(debt.balanceAsOf).toBe(TODAY);
		expect((await read("morticia")).page.active.find((r) => r.id === "debt-005")).toMatchObject({
			balanceText: "$12,850.00",
			tracksFamilyLoan: true,
		});
		expect(
			(await rows("SELECT balance_cents, balance_as_of FROM debts WHERE id = 'debt-005'")).at(0),
		).toEqual({
			balance_cents: 1_300_000,
			balance_as_of: "2026-12-01",
		});
	});

	test("the dashboard's Owed card reads the debt: its typed balance and day, its name, and the moves", async () => {
		const snapshot = await dashboard();
		expect(snapshot.familyLoanOwed).toEqual([{ from: "2026-12-01", cents: 1_300_000 }]);
		expect(snapshot.familyLenderName).toBe("Uncle Fester");
		expect(snapshot.familyLoanMoves).toHaveLength(4);
	});

	test("more paid back than was owed: the page holds the debt at $0.00, it never shows below zero", async () => {
		await entry("2026-12-03", -2_000_000);
		expect((await debtOf("debt-005")).balanceCents).toBe(0);
	});

	test("saving it again rebases it: what is typed is the balance from today on", async () => {
		const basis = await basisOf("debt-005");
		const loan = {
			name: "Uncle Fester",
			kind: "informal",
			balanceCents: 400_000,
			minimumCents: 0,
			tracksFamilyLoan: true,
		};
		expect(await answer(await edit("debt-005", basis, loan))).toMatchObject({ result: "saved" });
		expect(
			(await rows("SELECT balance_cents, balance_as_of FROM debts WHERE id = 'debt-005'")).at(0),
		).toEqual({
			balance_cents: 400_000,
			balance_as_of: TODAY,
		});
		// Moves up to today are in the number typed; the one dated after today still counts when it comes.
		expect((await debtOf("debt-005")).balanceCents).toBe(400_000);
	});

	test("only one active debt can be the family loan: a second is refused with the words, and nothing is written", async () => {
		const before = { debts: await count("debts"), audit: await count("audit_log") };
		const second = await answer(
			await add({
				name: "Aunt Hester",
				kind: "informal",
				balanceCents: 10_000,
				minimumCents: 0,
				tracksFamilyLoan: true,
			}),
		);
		expect(second).toMatchObject({ result: "refused", first: "familyLoan" });
		if (second.result === "refused") expect(second.errors.familyLoan).toContain("already the family loan");
		const other = await added({
			name: "Aunt Hester",
			kind: "informal",
			balanceCents: 10_000,
			minimumCents: 0,
		});
		const basis = await basisOf(other);
		const taken = await answer(
			await edit(other, basis, {
				name: "Aunt Hester",
				kind: "informal",
				balanceCents: 10_000,
				minimumCents: 0,
				tracksFamilyLoan: true,
			}),
		);
		expect(taken).toMatchObject({ result: "refused", first: "familyLoan" });
		expect(await count("debts")).toBe(before.debts + 1);
		expect(await count("audit_log")).toBe(before.audit + 1);
		// Only money owed to a person can be it (core's check, and the table's CHECK says the same).
		expect(await answer(await add({ ...CARD, tracksFamilyLoan: true }))).toMatchObject({
			result: "refused",
			first: "familyLoan",
		});
		await expect(
			env.DB.prepare("UPDATE debts SET tracks_family_loan = 1 WHERE id = 'debt-001'").run(),
		).rejects.toThrow();
		await expect(
			env.DB.prepare("UPDATE debts SET tracks_family_loan = 1 WHERE id = ?").bind(other).run(),
		).rejects.toThrow();
	});

	test("marking it paid off ends it: the card stops reading it, and another debt can be the family loan", async () => {
		await answer(await payOff("debt-005", await basisOf("debt-005")));
		const snapshot = await dashboard();
		expect(snapshot.familyLoanOwed).toEqual([]);
		expect(snapshot.familyLenderName).toBeUndefined();
		const next = await answer(
			await add({
				name: "Cousin Itt",
				kind: "informal",
				balanceCents: 20_000,
				minimumCents: 0,
				tracksFamilyLoan: true,
			}),
		);
		expect(next).toMatchObject({ result: "saved" });
		expect((await dashboard()).familyLenderName).toBe("Cousin Itt");
	});
});
