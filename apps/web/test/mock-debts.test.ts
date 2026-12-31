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
		for (const debts of ["list", "empty", "promo", "never", "kinds", "plan"] as const) {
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
			bills: {
				items: () => [
					{ ...base, id: "r-income", kind: "income" },
					{ ...base, id: "r-paycheck", ...(pay.paycheck === undefined ? {} : { paycheck: pay.paycheck }) },
					{ ...base, id: "r-bill" },
				],
				add: () => undefined,
				end: () => undefined,
				onRuleChange: () => undefined,
			},
			fail: () => undefined,
		});
		const add = (recurringId: string) => mock.addDebt({ requestId: rid(), debt: card, recurringId });
		expect(await add("r-income")).toMatchObject({ result: "refused", first: "recurring" });
		expect(await add("r-paycheck")).toMatchObject({ result: "refused", first: "recurring" });
		expect(await add("r-bill")).toMatchObject({ result: "saved" });
	});
});

describe("the mock's debt management plan (MR-480 to MR-483)", () => {
	const loan = {
		name: "Plan Loan",
		kind: "installment",
		balanceCents: 90_000,
		aprBp: 0,
		minimumCents: 5_000,
		endDate: "2028-01-01",
	} as const;

	it("the plan scenario starts with a plan beside debts outside it, and the others have none", async () => {
		const { page, planMeta, snapshot } = await member({ debts: "plan" }).debts(0);
		expect(page.plan?.name).toBe("Example Credit Counseling");
		expect(page.plan?.debts).toHaveLength(3);
		expect(planMeta).toEqual({ basis: "p1", recurringId: null, secondRecurringId: null });
		expect(snapshot.debts.some((d) => d.planId === undefined && d.status === "active")).toBe(true);
		for (const debts of ["list", "empty", "promo", "never", "kinds"] as const) {
			const response = await member({ debts }).debts(0);
			expect(response.page.plan).toBeNull();
			expect(response.planMeta).toBeNull();
		}
	});

	it("sets up, changes and ends a plan; a Member's call is a 403; a repeat writes once", async () => {
		const source = admin({ debts: "empty" });
		const body = { requestId: rid(), name: " Example Plan " };
		const first = await source.addDebtPlan(body);
		expect(first.result).toBe("saved");
		expect(await source.addDebtPlan(body)).toEqual(first);
		expect(source.debtAudit()).toHaveLength(1);
		await expect(source.addDebtPlan({ ...body, name: "Other" })).rejects.toMatchObject({ status: 409 });
		const read = await source.debts(0);
		expect(read.page.plan?.name).toBe("Example Plan");
		const planId = read.snapshot.plan?.id ?? "";
		expect(await source.addDebtPlan({ requestId: rid(), name: "Another" })).toMatchObject({
			result: "refused",
			message: "There is already a debt management plan. End it before setting up another.",
		});
		const renamed = await source.editDebtPlan(planId, {
			requestId: rid(),
			basis: read.planMeta?.basis ?? "",
			name: "Renamed",
		});
		expect(renamed.result).toBe("saved");
		expect(
			await source.editDebtPlan(planId, {
				requestId: rid(),
				basis: read.planMeta?.basis ?? "",
				name: "Late",
			}),
		).toMatchObject({ result: "stale" });
		const again = await source.debts(0);
		expect(
			await source.endDebtPlan(planId, { requestId: rid(), basis: again.planMeta?.basis ?? "" }),
		).toMatchObject({ result: "saved", billEnded: false });
		expect((await source.debts(0)).page.plan).toBeNull();
		expect(await source.editDebtPlan(planId, { requestId: rid(), basis: "x", name: "Nope" })).toMatchObject({
			result: "refused",
		});
		expect(await source.editDebtPlan("nope", { requestId: rid(), basis: "x", name: "Nope" })).toMatchObject({
			result: "gone",
		});
		const error = await member({ debts: "plan" })
			.addDebtPlan({ requestId: rid(), name: "X" })
			.then(
				() => undefined,
				(e: unknown) => e,
			);
		expect(error instanceof DataSourceError && error.status).toBe(403);
	});

	it("refuses a blank name and a bill that is a paycheck or not there", async () => {
		const source = admin({ debts: "empty" });
		expect(await source.addDebtPlan({ requestId: rid(), name: " " })).toMatchObject({
			result: "refused",
			first: "name",
		});
		expect(
			await source.addDebtPlan({ requestId: rid(), name: "P", recurringId: "recurring-nope" }),
		).toMatchObject({ result: "refused", first: "recurring" });
		expect(
			await source.addDebtPlan({ requestId: rid(), name: "P", recurringId: "recurring-001" }),
		).toMatchObject({ result: "refused", first: "recurring" });
	});

	it("enrols a card or a loan with the plan's rate and amount, refuses another kind and an own bill, and keeps or clears the plan on an edit", async () => {
		const source = admin({ debts: "plan" });
		const planId = (await source.debts(0)).snapshot.plan?.id ?? "";
		const made = await source.addDebt({ requestId: rid(), debt: loan, planId });
		expect(made.result).toBe("saved");
		const id = made.result === "saved" ? made.debtId : "";
		expect((await source.debts(0)).snapshot.debts.find((d) => d.id === id)).toMatchObject({
			planId,
			aprBp: 0,
		});
		const deal = {
			name: "Deal",
			kind: "promo_purchase",
			balanceCents: 1_000,
			aprBp: 0,
			minimumCents: 100,
			promoDeadline: "2027-06-01",
		} as const;
		expect(await source.addDebt({ requestId: rid(), debt: deal, planId })).toMatchObject({
			result: "refused",
			first: "plan",
		});
		expect(
			await source.addDebt({ requestId: rid(), debt: loan, planId, recurringId: "recurring-004" }),
		).toMatchObject({ result: "refused", first: "recurring" });
		expect(await source.addDebt({ requestId: rid(), debt: loan, planId: "nope" })).toMatchObject({
			result: "refused",
			first: "plan",
		});
		const basis = (await source.debts(0)).meta[id]?.basis ?? "";
		const kept = await source.editDebt(id, {
			requestId: rid(),
			basis,
			debt: { ...loan, minimumCents: 6_000 },
		});
		expect(kept.result).toBe("saved");
		expect((await source.debts(0)).snapshot.debts.find((d) => d.id === id)).toMatchObject({
			planId,
			minimumCents: 6_000,
		});
		const basis2 = (await source.debts(0)).meta[id]?.basis ?? "";
		await source.editDebt(id, { requestId: rid(), basis: basis2, debt: loan, planId: null });
		expect((await source.debts(0)).snapshot.debts.find((d) => d.id === id)?.planId).toBeUndefined();
	});

	it("can't end the plan while a debt in it is open; paying every one off lets it end", async () => {
		const source = admin({ debts: "plan" });
		const read = await source.debts(0);
		const planId = read.snapshot.plan?.id ?? "";
		const refused = await source.endDebtPlan(planId, { requestId: rid(), basis: read.planMeta?.basis ?? "" });
		expect(refused).toMatchObject({
			result: "refused",
			message: "To end the plan, mark every debt in it paid off first.",
		});
		for (const debt of read.snapshot.debts.filter((d) => d.planId === planId)) {
			const basis = (await source.debts(0)).meta[debt.id]?.basis ?? "";
			expect(await source.markDebtPaidOff(debt.id, { requestId: rid(), basis })).toMatchObject({
				result: "saved",
				recurringEnded: false,
			});
		}
		const after = await source.debts(0);
		expect(after.page.plan?.canEnd).toBe(true);
		expect(
			await source.endDebtPlan(planId, { requestId: rid(), basis: after.planMeta?.basis ?? "" }),
		).toMatchObject({ result: "saved" });
	});
});

describe("the mock's debt tags (MR-484 to MR-487)", () => {
	const tagged = { ...card, name: "Tagged Card", tag: "taggedcard" };
	const pay = (source: ReturnType<typeof admin>, note: string, amountText: string, date: string) =>
		source.addTransaction({
			direction: "out",
			amountText,
			note,
			date,
			envelopeId: "",
			private: false,
			requestId: rid(),
		});
	const owed = async (source: ReturnType<typeof admin>, id: string) =>
		(await source.debts(0)).snapshot.debts.find((d) => d.id === id)?.balanceCents;

	it("only the `plan` household's enrolled debts start with tags, and the others carry none", async () => {
		const plan = (await member({ debts: "plan" }).debts(0)).snapshot.debts;
		expect(plan.filter((d) => d.tag !== undefined).map((d) => d.tag)).toEqual([
			"storecard",
			"medicalcard",
			"personalloan",
		]);
		for (const debts of ["list", "empty", "promo", "never", "kinds"] as const) {
			const read = (await member({ debts }).debts(0)).snapshot.debts;
			expect(
				read.some((d) => d.tag !== undefined),
				debts,
			).toBe(false);
		}
	});

	it("a tagged debt is saved with its tag tidied, and the Ledger's note reader knows the word", async () => {
		const source = admin();
		const made = await source.addDebt({ requestId: rid(), debt: { ...tagged, tag: " #TaggedCard " } });
		expect(made.result).toBe("saved");
		const id = made.result === "saved" ? made.debtId : "";
		expect((await source.debts(0)).snapshot.debts.find((d) => d.id === id)?.tag).toBe("taggedcard");
		expect((await source.ledgerSnapshot()).tagVocabulary.debts).toEqual([{ tag: "taggedcard", debtId: id }]);
		expect((await source.partnerSnapshot()).tagVocabulary.debts).toEqual([{ tag: "taggedcard", debtId: id }]);
	});

	it("a line on the typed day or later lowers it, a line from the day before and one later than today don't, and it floors at $0.00", async () => {
		const source = admin();
		const made = await source.addDebt({ requestId: rid(), debt: tagged });
		const id = made.result === "saved" ? made.debtId : "";
		// The balance was typed today (Dec 3): a payment dated today, logged after the save, counts; one from the day before does not.
		expect((await pay(source, "before #taggedcard", "40.00", "2026-12-02")).ok).toBe(true);
		expect(await owed(source, id)).toBe(50_000);
		expect((await pay(source, "x #taggedcard", "100.00", "2026-12-03")).ok).toBe(true);
		expect(await owed(source, id)).toBe(40_000);
		// A line later than today is Planned and waits.
		expect((await pay(source, "later #taggedcard", "100.00", "2026-12-08")).ok).toBe(true);
		expect(await owed(source, id)).toBe(40_000);
	});

	it("a debt in the plan is a closed account: tagged money in is ignored, a payment still lowers it, and a debt outside the plan rises", async () => {
		const source = admin({ debts: "plan" });
		const store = (await source.debts(0)).snapshot.debts.find((d) => d.tag === "storecard");
		const before = store?.balanceCents ?? 0;
		expect((await pay(source, "Agency #storecard", "120.00", "2026-12-03")).ok).toBe(true);
		expect(await owed(source, store?.id ?? "")).toBe(before - 12_000);
		const credit = await source.addTransaction({
			direction: "in",
			amountText: "50.00",
			note: "Credit #storecard",
			date: "2026-12-03",
			envelopeId: "",
			private: false,
			requestId: rid(),
		});
		expect(credit.ok).toBe(true);
		expect(await owed(source, store?.id ?? "")).toBe(before - 12_000);
		// The same money in on a debt outside the plan raises it.
		const open = await source.addDebt({ requestId: rid(), debt: { ...tagged, tag: "opencard" } });
		const id = open.result === "saved" ? open.debtId : "";
		await source.addTransaction({
			direction: "in",
			amountText: "50.00",
			note: "Charge #opencard",
			date: "2026-12-03",
			envelopeId: "",
			private: false,
			requestId: rid(),
		});
		expect(await owed(source, id)).toBe(50_000 + 5_000);
	});

	it("saving a debt again with its live balance or a new tag starts the count from today", async () => {
		const source = admin({ debts: "plan" });
		const read = await source.debts(0);
		const store = read.snapshot.debts.find((d) => d.tag === "storecard");
		expect(store?.balanceAsOf).toBe("2026-12-01");
		const basis = read.meta[store?.id ?? ""]?.basis ?? "";
		const saved = await source.editDebt(store?.id ?? "", {
			requestId: rid(),
			basis,
			planId: store?.planId ?? null,
			debt: {
				name: "Sample Store Card",
				kind: "revolving",
				balanceCents: store?.balanceCents ?? 0,
				aprBp: 899,
				minimumCents: 12_000,
				tag: "storecard",
			},
		});
		expect(saved.result).toBe("saved");
		// Nothing changed in the balance or the tag: the day stays.
		expect((await source.debts(0)).snapshot.debts.find((d) => d.id === store?.id)?.balanceAsOf).toBe(
			"2026-12-01",
		);
		const next = (await source.debts(0)).meta[store?.id ?? ""]?.basis ?? "";
		await source.editDebt(store?.id ?? "", {
			requestId: rid(),
			basis: next,
			planId: store?.planId ?? null,
			debt: {
				name: "Sample Store Card",
				kind: "revolving",
				balanceCents: store?.balanceCents ?? 0,
				aprBp: 899,
				minimumCents: 12_000,
				tag: "storecardtwo",
			},
		});
		expect((await source.debts(0)).snapshot.debts.find((d) => d.id === store?.id)?.balanceAsOf).toBe(
			"2026-12-03",
		);
	});

	it("a Member's try to tag a debt is a 403", async () => {
		const error: unknown = await member()
			.addDebt({ requestId: rid(), debt: tagged })
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(DataSourceError);
		expect(error).toHaveProperty("status", 403);
	});

	it("a word that means something else, is another debt's or can't be read is refused with core's words", async () => {
		const source = admin();
		await source.addDebt({ requestId: rid(), debt: tagged });
		const words = async (tag: string) => {
			const result = await source.addDebt({ requestId: rid(), debt: { ...card, name: "Other", tag } });
			return result.result === "refused" ? result.errors.tag : undefined;
		};
		expect(await words("groceries")).toContain("an envelope's tag");
		expect(await words("TaggedCard")).toBe("Another debt already uses #taggedcard. Pick another word.");
		expect(await words("card2")).toContain("lowercase letters and hyphens");
	});
});

describe("the mock's debt flags (MR-624)", () => {
	const rules = async (source: ReturnType<typeof admin>) =>
		(await source.flagsSnapshot()).flags
			.map((flag) => flag.rule)
			.filter((rule) => rule === "debt-payment" || rule === "closed-card-charge");

	it("raises the plan's missed payment and the charge on a closed card", async () => {
		const raised = await rules(admin({ debts: "plan" }));
		expect(raised).toContain("debt-payment");
		expect(raised).toContain("closed-card-charge");
	});

	it("raises neither for the default debts, which have no bank lines", async () => {
		expect(await rules(admin())).toEqual([]);
	});
});
