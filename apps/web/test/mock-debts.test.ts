import { demoNow } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { DataSourceError } from "../src/data/data-source.ts";
import { createMockDebts } from "../src/data/mock-debts.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

const member = (over = {}) => createMockDataSource({ as: "member", now: demoNow, ...over });
const admin = (over = {}) => createMockDataSource({ as: "admin", now: demoNow, ...over });

let n = 0;
const rid = (): string => `mock-debt-${String((n += 1)).padStart(4, "0")}`;
const card = {
	name: "Test Card",
	kind: "revolving",
	balanceCents: 50_000,
	aprBp: 1999,
	minimumCents: 2_500,
} as const;

describe("the mock's Debts (the Worker's own core checks, in memory)", () => {
	it("both people read the same list, and only the admin's page can edit", async () => {
		const [a, m] = await Promise.all([admin().debts(0), member().debts(0)]);
		expect(a.page.canEdit).toBe(true);
		expect(m.page.canEdit).toBe(false);
		expect(a.page.active.map((r) => r.name)).toEqual(m.page.active.map((r) => r.name));
		expect(a.page.paidOff.map((r) => r.name)).toEqual(["Sample Appliance Plan"]);
	});

	it("the extra money goes into the snapshot the plan runs on", async () => {
		const response = await member().debts(25_000);
		expect(response.snapshot.extraCents).toBe(25_000);
		expect(response.page.payoff?.headline).toContain("$250.00 extra a month");
	});

	it("every scenario reads", async () => {
		for (const debts of ["list", "empty", "promo", "never", "kinds"] as const) {
			const response = await member({ debts }).debts(0);
			expect(response.page.empty, debts).toBe(debts === "empty");
		}
		expect((await member({ debts: "promo" }).debts(0)).page.reminders.map((r) => r.stage)).toEqual([
			"past_due",
			"thirty",
		]);
		expect((await member({ debts: "never" }).debts(0)).page.payoff?.state).toBe("never");
		expect((await member({ debts: "kinds" }).debts(0)).page.paidOff).toEqual([]);
	});

	it("the demo's default shows the 60-day reminder with the paychecks left", async () => {
		const { page } = await member().debts(0);
		expect(page.reminders).toHaveLength(1);
		expect(page.reminders[0]).toMatchObject({ stage: "sixty", neededPerPaycheckCents: 16_000 });
	});

	it("a Member's write is a 403 and writes nothing", async () => {
		const source = member();
		const error = await source.addDebt({ requestId: rid(), debt: card }).then(
			() => undefined,
			(e: unknown) => e,
		);
		expect(error).toBeInstanceOf(DataSourceError);
		expect(error instanceof DataSourceError && error.status).toBe(403);
		expect(source.debtAudit()).toEqual([]);
	});

	it("the error scenario rejects reads and writes", async () => {
		const source = createMockDataSource({ scenario: "error", as: "admin" });
		await expect(source.debts(0)).rejects.toBeInstanceOf(DataSourceError);
		await expect(source.addDebt({ requestId: rid(), debt: card })).rejects.toBeInstanceOf(DataSourceError);
	});

	it("an added debt is checked by core, kept with its basis, and the same press writes once", async () => {
		const source = admin();
		const refused = await source.addDebt({ requestId: rid(), debt: { ...card, name: " " } });
		expect(refused).toMatchObject({ result: "refused", first: "name" });
		const request = rid();
		const saved = await source.addDebt({ requestId: request, debt: card });
		expect(saved).toMatchObject({ result: "saved", debtId: `debt-${request}` });
		expect(await source.addDebt({ requestId: request, debt: card })).toEqual(saved);
		const response = await source.debts(0);
		expect(response.page.active.filter((r) => r.name === "Test Card")).toHaveLength(1);
		expect(response.meta[`debt-${request}`]?.basis).toBe("v1");
		expect(source.debtAudit()).toEqual([`create debt-${request}`]);
	});

	it("the same request id for something else is a 409", async () => {
		const source = admin();
		const request = rid();
		await source.addDebt({ requestId: request, debt: card });
		const error = await source.addDebt({ requestId: request, debt: { ...card, name: "Other" } }).then(
			() => undefined,
			(e: unknown) => e,
		);
		expect(error instanceof DataSourceError && error.status).toBe(409);
	});

	it("a change needs the basis: a changed debt is stale, a missing one gone, a paid-off one final", async () => {
		const source = admin();
		const id = "debt-001";
		const basis = (await source.debts(0)).meta[id]?.basis ?? "";
		const first = await source.editDebt(id, { requestId: rid(), basis, debt: { ...card, name: "Renamed" } });
		expect(first).toMatchObject({ result: "saved" });
		const stale = await source.editDebt(id, { requestId: rid(), basis, debt: card });
		expect(stale.result).toBe("stale");
		expect((await source.debts(0)).meta[id]?.basis).toBe("v2");
		expect((await source.editDebt("debt-nope", { requestId: rid(), basis: "v1", debt: card })).result).toBe(
			"gone",
		);
		const paid = await source.markDebtPaidOff(id, { requestId: rid(), basis: "v2" });
		expect(paid).toMatchObject({ result: "saved", recurringEnded: false });
		const after = await source.editDebt(id, { requestId: rid(), basis: "v3", debt: card });
		expect(after.result).toBe("refused");
		expect((await source.markDebtPaidOff(id, { requestId: rid(), basis: "v3" })).result).toBe("refused");
	});

	it("paying off keeps the row with $0.00 and today's date, and ends the payment it was linked to", async () => {
		const source = admin();
		const bill = (await source.recurringSnapshot()).items.find(
			(i) => i.kind !== "income" && i.paycheck === undefined,
		);
		expect(bill).toBeDefined();
		const request = rid();
		const saved = await source.addDebt({ requestId: request, debt: card, recurringId: bill?.id ?? "" });
		expect(saved.result).toBe("saved");
		const id = `debt-${request}`;
		const response = await source.debts(0);
		expect(response.meta[id]?.recurringId).toBe(bill?.id);
		const paid = await source.markDebtPaidOff(id, {
			requestId: rid(),
			basis: response.meta[id]?.basis ?? "",
		});
		expect(paid).toMatchObject({ result: "saved", recurringEnded: true });
		const row = (await source.debts(0)).snapshot.debts.find((d) => d.id === id);
		expect(row).toMatchObject({ balanceCents: 0, status: "paid_off", endedAt: response.snapshot.today });
	});

	it("a link must be a bill that no other debt uses", async () => {
		const source = admin();
		const items = (await source.recurringSnapshot()).items;
		const income = items.find((i) => i.kind === "income" || i.paycheck !== undefined);
		const bill = items.find((i) => i.kind !== "income" && i.paycheck === undefined);
		const onIncome = await source.addDebt({ requestId: rid(), debt: card, recurringId: income?.id ?? "" });
		expect(onIncome).toMatchObject({ result: "refused", first: "recurring" });
		const missing = await source.addDebt({ requestId: rid(), debt: card, recurringId: "recurring-nope" });
		expect(missing).toMatchObject({ result: "refused", first: "recurring" });
		await source.addDebt({ requestId: rid(), debt: card, recurringId: bill?.id ?? "" });
		const taken = await source.addDebt({ requestId: rid(), debt: card, recurringId: bill?.id ?? "" });
		expect(taken).toMatchObject({
			result: "refused",
			errors: { recurring: "Another debt already uses that payment." },
		});
	});

	it("a change that leaves the link out keeps it, and null unlinks it", async () => {
		const source = admin();
		const bill = (await source.recurringSnapshot()).items.find(
			(i) => i.kind !== "income" && i.paycheck === undefined,
		);
		const request = rid();
		await source.addDebt({ requestId: request, debt: card, recurringId: bill?.id ?? "" });
		const id = `debt-${request}`;
		await source.editDebt(id, { requestId: rid(), basis: "v1", debt: card });
		expect((await source.debts(0)).meta[id]?.recurringId).toBe(bill?.id);
		await source.editDebt(id, { requestId: rid(), basis: "v2", debt: card, recurringId: null });
		expect((await source.debts(0)).meta[id]?.recurringId).toBeNull();
	});

	it("a debt added by the demo has its paychecks counted when it is a store deal", async () => {
		const source = admin();
		const request = rid();
		await source.addDebt({
			requestId: request,
			debt: {
				name: "Test Deal",
				kind: "promo_purchase",
				balanceCents: 30_000,
				aprBp: 2500,
				minimumCents: 2_000,
				promoDeadline: "2027-01-10",
			},
		});
		const { snapshot, page } = await source.debts(0);
		expect(snapshot.paychecksLeft[`debt-${request}`]).toBeGreaterThanOrEqual(1);
		expect(page.reminders.map((r) => r.name)).toContain("Test Deal");
	});

	it("a store deal added with a deadline has a paycheck counted for about every 14 days, and one at least on the day", async () => {
		const source = admin();
		const add = async (promoDeadline: string, name: string) => {
			const request = rid();
			await source.addDebt({
				requestId: request,
				debt: {
					name,
					kind: "promo_purchase",
					balanceCents: 30_000,
					aprBp: 2500,
					minimumCents: 2_000,
					promoDeadline,
				},
			});
			return `debt-${request}`;
		};
		const far = await add("2027-01-10", "Far Deal");
		const today = await add("2026-12-03", "Today Deal");
		const { snapshot } = await source.debts(0);
		expect(snapshot.paychecksLeft[far]).toBe(3);
		expect(snapshot.paychecksLeft[today]).toBe(1);
	});

	it("a link is refused for an item of the income kind and for a paycheck, each on its own", async () => {
		const real = (await admin().recurringSnapshot()).items;
		const base = real.find((i) => i.kind !== "income" && i.paycheck === undefined);
		const pay = real.find((i) => i.paycheck !== undefined);
		if (base === undefined || pay === undefined) throw new Error("the demo has no bill or paycheck");
		const mock = createMockDebts({
			role: "admin",
			start: undefined,
			clock: demoNow,
			timeZone: "America/Chicago",
			days: 0,
			recurringItems: () => [
				{ ...base, id: "r-income", kind: "income" },
				{ ...base, id: "r-paycheck", ...(pay.paycheck === undefined ? {} : { paycheck: pay.paycheck }) },
				{ ...base, id: "r-bill" },
			],
			fail: () => undefined,
		});
		const add = (recurringId: string) => mock.addDebt({ requestId: rid(), debt: card, recurringId });
		expect(await add("r-income")).toMatchObject({ result: "refused", first: "recurring" });
		expect(await add("r-paycheck")).toMatchObject({ result: "refused", first: "recurring" });
		expect(await add("r-bill")).toMatchObject({ result: "saved" });
	});
});
