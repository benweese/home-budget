import { describe, expect, it } from "vitest";
import {
	aprText,
	debtsPage,
	DEBT_KIND_WORDS,
	DEBT_KINDS,
	parseIsoDate,
	type Debt,
	type DebtsSnapshot,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03");

const debt = (over: Partial<Debt> & Pick<Debt, "id" | "kind" | "balanceCents" | "minimumCents">): Debt => ({
	name: over.id,
	balanceAsOf: d("2026-12-01"),
	aprBp: 0,
	deferredInterestCents: 0,
	status: "active",
	...over,
});
const snap = (debts: Debt[], over: Partial<DebtsSnapshot> = {}): DebtsSnapshot => ({
	today,
	debts,
	extraCents: 0,
	paychecksLeft: {},
	...over,
});

const household: Debt[] = [
	debt({
		id: "card",
		name: "Example Card",
		kind: "revolving",
		balanceCents: 120_000,
		aprBp: 2499,
		minimumCents: 3500,
	}),
	debt({
		id: "auto",
		name: "Sample Auto Loan",
		kind: "fixed_term",
		balanceCents: 900_000,
		minimumCents: 30_000,
		endDate: d("2029-06-30"),
	}),
	debt({
		id: "sofa",
		name: "Sample Furniture",
		kind: "promo_purchase",
		balanceCents: 60_000,
		aprBp: 2999,
		minimumCents: 2000,
		promoDeadline: d("2027-06-03"),
		deferredInterestCents: 5000,
	}),
	debt({ id: "friend", name: "Loan from a friend", kind: "informal", balanceCents: 25_000, minimumCents: 0 }),
	debt({
		id: "old",
		name: "Old Card",
		kind: "revolving",
		balanceCents: 1000,
		aprBp: 1999,
		minimumCents: 500,
		status: "paid_off",
		endedAt: d("2026-10-15"),
	}),
];

const pick = (id: string): Debt => {
	const found = household.find((x) => x.id === id);
	if (found === undefined) throw new Error(`no ${id}`);
	return found;
};

describe("debtsPage (MR-423)", () => {
	const page = debtsPage(snap(household, { extraCents: 20_000, paychecksLeft: { sofa: 12 } }), "admin");

	it("sorts what needs a look first: the deal by its deadline, then the highest rate, then the biggest balance", () => {
		expect(page.active.map((r) => r.id)).toEqual(["sofa", "card", "auto", "friend"]);
		expect(page.paidOff.map((r) => r.id)).toEqual(["old"]);
		const tied = debtsPage(
			snap([
				debt({ id: "b", name: "B", kind: "revolving", balanceCents: 100, aprBp: 1000, minimumCents: 10 }),
				debt({ id: "a", name: "A", kind: "revolving", balanceCents: 100, aprBp: 1000, minimumCents: 10 }),
				debt({ id: "big", name: "Big", kind: "revolving", balanceCents: 900, aprBp: 1000, minimumCents: 10 }),
				debt({ id: "hi", name: "Hi", kind: "revolving", balanceCents: 1, aprBp: 1001, minimumCents: 10 }),
				debt({
					id: "d2",
					name: "D2",
					kind: "promo_purchase",
					balanceCents: 5,
					aprBp: 100,
					minimumCents: 1,
					promoDeadline: d("2027-08-01"),
				}),
				debt({
					id: "d1",
					name: "D1",
					kind: "promo_purchase",
					balanceCents: 5,
					aprBp: 100,
					minimumCents: 1,
					promoDeadline: d("2027-07-01"),
				}),
			]),
			"member",
		);
		expect(tied.active.map((r) => r.id)).toEqual(["d1", "d2", "hi", "big", "a", "b"]);
	});

	it("debts alike in everything but the id keep id order, and one cent of extra is still extra", () => {
		const twin = (id: string) =>
			debt({ id, name: "Twin", kind: "revolving", balanceCents: 100, aprBp: 1000, minimumCents: 10 });
		expect(
			debtsPage(snap([twin("y"), twin("x")], { extraCents: 1 }), "admin").active.map((r) => r.id),
		).toEqual(["x", "y"]);
		expect(debtsPage(snap([twin("x")], { extraCents: 1 }), "admin").payoff?.headline).toContain(
			"with $0.01 extra a month",
		);
	});

	it("totals what is owed and paid each month, active debts only", () => {
		expect(page.totals).toEqual({
			balanceCents: 1_105_000,
			minimumCents: 35_500,
			text: "You owe $11,050.00 and the payments are $355.00 a month.",
		});
	});

	it("words each debt in plain language", () => {
		const sofa = page.active.find((r) => r.id === "sofa");
		expect(sofa).toMatchObject({
			kindLabel: "Store deal",
			balanceText: "$600.00",
			rateText: "29.99% a year",
			paymentText: "$20.00 a month",
			summary: "Store deal, deadline Jun 3, 2027",
			promoText: "The deal ends in 182 days.",
			daysToDeadline: 182,
		});
		expect(sofa?.facts).toEqual([
			{ id: "owed", term: "Owed", text: "$600.00" },
			{ id: "payment", term: "Payment", text: "$20.00 a month" },
			{ id: "rate", term: "Rate if the deadline is missed", text: "29.99% a year" },
			{ id: "deadline", term: "Deadline", text: "Jun 3, 2027" },
			{ id: "deferred_interest", term: "Interest held back so far", text: "$50.00" },
		]);
		const auto = page.active.find((r) => r.id === "auto");
		expect(auto).toMatchObject({
			rateText: "No interest",
			summary: "Fixed payments, last payment Jun 30, 2029",
			promoText: "",
		});
		expect(auto?.facts.at(-1)).toEqual({ id: "last_payment", term: "Last payment", text: "Jun 30, 2029" });
		const friend = page.active.find((r) => r.id === "friend");
		expect(friend).toMatchObject({
			rateText: "",
			paymentText: "No set payment",
			summary: "Owed to a person",
		});
		expect(friend?.facts.map((f) => f.term)).toEqual(["Owed", "Payment"]);
		expect(page.paidOff.at(0)).toMatchObject({
			summary: "Paid off on Oct 15, 2026",
			status: "paid_off",
			promoText: "",
		});
	});

	it("has plain words for every kind", () => {
		for (const kind of DEBT_KINDS) {
			expect(DEBT_KIND_WORDS[kind].label).not.toBe("");
			expect(DEBT_KIND_WORDS[kind].help.endsWith(".")).toBe(true);
		}
	});

	it("shows the interest held back only when there is some", () => {
		const deal = (deferredInterestCents: number) =>
			debtsPage(snap([{ ...pick("sofa"), deferredInterestCents }]), "admin")
				.active.at(0)
				?.facts.map((f) => f.term);
		expect(deal(0)).not.toContain("Interest held back so far");
		expect(deal(1)).toContain("Interest held back so far");
	});

	it("a deal with nothing owed is not the next deadline", () => {
		const empty = { ...pick("sofa"), balanceCents: 0 };
		expect(debtsPage(snap([empty, pick("card")]), "admin")).not.toHaveProperty("nextPromo");
	});

	it("names the next promo deadline and has the reminders", () => {
		expect(page.nextPromo).toEqual({
			debtId: "sofa",
			name: "Sample Furniture",
			deadline: "2027-06-03",
			daysLeft: 182,
			text: "Sample Furniture: the deal ends Jun 3, 2027, in 182 days.",
		});
		expect(page.reminders).toEqual([]);
		const near = debtsPage(
			{ ...snap(household, { paychecksLeft: { sofa: 3 } }), today: d("2027-05-10") },
			"admin",
		);
		expect(near.reminders).toHaveLength(1);
		expect(near.reminders.at(0)).toMatchObject({
			stage: "thirty",
			daysLeft: 24,
			neededPerPaycheckCents: 20_000,
		});
	});

	it("summarises the payoff, with the snowball beside it", () => {
		expect(page.payoff?.state).toBe("paid_off");
		expect(page.payoff?.headline).toBe(
			"All debts with a set payment are paid off in 2 years, 6 months, by Jun 3, 2029, with $200.00 extra a month.",
		);
		// Hand-checked: the deal is cleared by month 6, the card in month 8, the loan in month 30; $118.80 of interest in all.
		expect(page.payoff?.lines.at(0)).toBe("You pay $118.80 in interest.");
		expect(page.payoff?.lines.at(1)).toBe(
			"Paid off in this order: Sample Furniture, Example Card, Sample Auto Loan.",
		);
		expect(page.payoff?.snowball.status).toBe("paid_off");
	});

	it("claims debt-free only when every debt has a set payment", () => {
		const withPayment = household.filter((x) => x.id !== "friend");
		const p = debtsPage(snap(withPayment, { extraCents: 20_000, paychecksLeft: { sofa: 12 } }), "admin");
		expect(p.payoff?.headline).toBe(
			"Debt-free in 2 years, 6 months, by Jun 3, 2029, with $200.00 extra a month.",
		);
		expect(p.payoff?.warnings).toEqual([]);
	});

	it("says the minimums-only case in words", () => {
		const p = debtsPage(
			snap([
				debt({
					id: "c",
					name: "Example Card",
					kind: "revolving",
					balanceCents: 100_000,
					aprBp: 2400,
					minimumCents: 10_000,
				}),
			]),
			"admin",
		);
		expect(p.payoff?.headline).toBe("Debt-free in 1 year, by Dec 3, 2027, paying only the minimums.");
		// One debt that takes extra money has nothing to compare.
		expect(p.payoff?.lines).toEqual(["You pay $127.04 in interest."]);
		expect(p.totals.text).toBe("You owe $1,000.00 and the payments are $100.00 a month.");
	});

	it("reports deferred interest in the summary and the warnings", () => {
		const p = debtsPage(snap([pick("sofa")]), "admin");
		expect(p.payoff?.lines.at(0)).toBe("You pay $694.60 in interest, $132.50 of it deferred interest.");
		expect(p.payoff?.warnings).toEqual([
			"Sample Furniture is not paid off by its deadline, so $132.50 of deferred interest is added to what you owe.",
		]);
	});

	it("compares to the snowball in words", () => {
		const two = debtsPage(
			snap(
				[
					debt({
						id: "a",
						name: "A",
						kind: "revolving",
						balanceCents: 20_000,
						aprBp: 1200,
						minimumCents: 2000,
					}),
					debt({
						id: "b",
						name: "B",
						kind: "revolving",
						balanceCents: 50_000,
						aprBp: 3000,
						minimumCents: 2000,
					}),
				],
				{ extraCents: 6000 },
			),
			"member",
		);
		expect(two.payoff?.lines).toEqual([
			"You pay $61.30 in interest.",
			"Paid off in this order: B, A.",
			"Highest rate first saves $11.54 in interest over paying the smallest balance first.",
		]);
		const same = debtsPage(
			snap(
				[
					debt({
						id: "a",
						name: "A",
						kind: "revolving",
						balanceCents: 20_000,
						aprBp: 1200,
						minimumCents: 2000,
					}),
					debt({
						id: "b",
						name: "B",
						kind: "revolving",
						balanceCents: 50_000,
						aprBp: 1200,
						minimumCents: 2000,
					}),
				],
				{ extraCents: 6000 },
			),
			"member",
		);
		expect(same.payoff?.lines.at(-1)).toBe("Paying the smallest balance first costs the same in interest.");
	});

	it("says so when it will never be paid off, and when no payment is set", () => {
		const never = debtsPage(
			snap([
				debt({
					id: "c",
					name: "Example Card",
					kind: "revolving",
					balanceCents: 100_000,
					aprBp: 2400,
					minimumCents: 1000,
				}),
			]),
			"admin",
		);
		expect(never.payoff).toMatchObject({
			state: "never",
			headline: "At these payments paying only the minimums, not everything is paid off in 50 years.",
		});
		expect(never.payoff?.warnings).toHaveLength(1);
		const none = debtsPage(snap([pick("friend")]), "admin");
		expect(none.payoff?.state).toBe("none");
		expect(none.payoff?.headline).toBe("No monthly payment is set, so there is no payoff date yet.");
	});

	it("both people read; only the admin edits", () => {
		expect(debtsPage(snap(household), "admin").canEdit).toBe(true);
		const member = debtsPage(snap(household), "member");
		expect(member.canEdit).toBe(false);
		expect(member.active.map((r) => r.id)).toEqual(page.active.map((r) => r.id));
	});

	it("the empty page says what to do (admin) or that nothing is there (member)", () => {
		const empty = debtsPage(snap([]), "admin");
		expect(empty).toMatchObject({
			empty: true,
			countText: "No debts right now.",
			emptyText: "No debts yet. Add a card, a loan or a store deal to see when each is paid off.",
			payoff: null,
			active: [],
			totals: { balanceCents: 0, minimumCents: 0 },
		});
		expect(empty).not.toHaveProperty("nextPromo");
		expect(debtsPage(snap([]), "member").emptyText).toBe("No debts have been added yet.");
	});

	it("only paid-off debts: not empty, no payoff, nothing owed", () => {
		const done = debtsPage(snap([pick("old")]), "admin");
		expect(done).toMatchObject({ empty: false, countText: "No debts right now.", payoff: null });
		expect(done.paidOff).toHaveLength(1);
	});

	it("counts debts", () => {
		expect(page.countText).toBe("4 debts.");
		expect(debtsPage(snap([pick("card")]), "admin").countText).toBe("1 debt.");
	});

	it("a deal past its deadline reads as ended", () => {
		const late = debtsPage(snap([pick("sofa")], { today: d("2027-06-10") }), "admin");
		expect(late.active.at(0)?.promoText).toBe("The deal ended 7 days ago.");
		expect(late.nextPromo?.text).toBe("Sample Furniture: the deal ended 7 days ago.");
		const same = debtsPage(snap([pick("sofa")], { today: d("2027-06-03") }), "admin");
		expect(same.active.at(0)?.promoText).toBe("The deal ends today.");
		expect(same.nextPromo?.text).toBe("Sample Furniture: the deal ends today.");
	});

	it("paid-off debts are newest first", () => {
		const p = debtsPage(
			snap([
				{ ...pick("old"), id: "x", name: "X", endedAt: d("2026-01-01") },
				{ ...pick("old"), id: "y", name: "Y", endedAt: d("2026-09-01") },
				{ ...pick("old"), id: "z", name: "Z", endedAt: undefined },
			]),
			"admin",
		);
		expect(p.paidOff.map((r) => r.id)).toEqual(["y", "x", "z"]);
		expect(p.paidOff.at(2)?.summary).toBe("Paid off");
	});
});

describe("row ids and promoNear", () => {
	it("gives every fact a unique typed id and a term", () => {
		const all = debtsPage(snap(household, { extraCents: 0 }), "admin");
		const ids = new Set<string>();
		for (const row of [...all.active, ...all.paidOff]) {
			const own = row.facts.map((f) => f.id);
			expect(new Set(own).size).toBe(own.length);
			for (const fact of row.facts) {
				expect(fact.id).toMatch(/^(owed|payment|rate|last_payment|deadline|deferred_interest)$/);
				expect(fact.term).not.toBe("");
				ids.add(fact.id);
			}
		}
		expect([...ids].sort()).toEqual([
			"deadline",
			"deferred_interest",
			"last_payment",
			"owed",
			"payment",
			"rate",
		]);
	});
	it("flags a deal at 60 days or fewer (the first reminder), not before, not once paid off", () => {
		const row = (deadline: string, over: Partial<Debt> = {}) =>
			debtsPage(snap([{ ...pick("sofa"), promoDeadline: d(deadline), ...over }]), "admin").active.at(0);
		expect(row("2027-02-01")?.daysToDeadline).toBe(60);
		expect(row("2027-02-01")?.promoNear).toBe(true);
		expect(row("2027-02-02")?.promoNear).toBe(false);
		expect(row("2026-12-01")?.promoNear).toBe(true);
		const paid = debtsPage(
			snap([{ ...pick("sofa"), status: "paid_off", promoDeadline: d("2027-01-01") }]),
			"admin",
		).paidOff.at(0);
		expect(paid?.promoNear).toBe(false);
		expect(debtsPage(snap(household), "admin").active.find((r) => r.id === "card")?.promoNear).toBe(false);
	});
});

describe("aprText", () => {
	it("shows basis points as a percent", () => {
		expect(aprText(2499)).toBe("24.99%");
		expect(aprText(1200)).toBe("12%");
		expect(aprText(1250)).toBe("12.5%");
		expect(aprText(5)).toBe("0.05%");
		expect(aprText(0)).toBe("0%");
		expect(aprText(10_000)).toBe("100%");
	});
});

describe("the day each balance was last typed in", () => {
	it("says 'Balance as of' and the plain day on an active debt, from the debt's own day", () => {
		const page = debtsPage(
			snap([
				debt({
					id: "a",
					kind: "revolving",
					balanceCents: 100,
					minimumCents: 10,
					balanceAsOf: d("2026-11-02"),
				}),
				debt({ id: "b", kind: "informal", balanceCents: 50, minimumCents: 0, balanceAsOf: d("2026-12-03") }),
			]),
			"member",
		);
		const text = Object.fromEntries(page.active.map((r) => [r.id, r.asOfText]));
		expect(text).toEqual({ a: "Balance as of Nov 2, 2026", b: "Balance as of Dec 3, 2026" });
	});

	it("is the same for an admin and a member and never calls a balance old", () => {
		const debts = [
			debt({ id: "a", kind: "revolving", balanceCents: 100, minimumCents: 10, balanceAsOf: d("2025-01-09") }),
		];
		expect(debtsPage(snap(debts), "admin").active.at(0)?.asOfText).toBe("Balance as of Jan 9, 2025");
		expect(debtsPage(snap(debts), "member").active.at(0)?.asOfText).toBe("Balance as of Jan 9, 2025");
	});

	it("leaves a paid-off debt without one (its balance is zero and the card says when it was paid)", () => {
		const page = debtsPage(
			snap([
				debt({
					id: "old",
					kind: "fixed_term",
					balanceCents: 0,
					minimumCents: 0,
					status: "paid_off",
					endedAt: d("2026-10-15"),
				}),
			]),
			"member",
		);
		expect(page.paidOff.at(0)?.asOfText).toBe("");
	});
});

describe("a balance from the bank on the page (MR-551)", () => {
	it("says so on the card, over the tag's words, and only while the debt is open", () => {
		const filled = {
			...debt({ id: "a", kind: "revolving", balanceCents: 1_000, minimumCents: 500 }),
			tag: "examplecard",
			balanceFromBank: true,
		};
		const row = debtsPage(snap([filled]), "member").active.at(0);
		expect(row?.asOfText).toBe("Balance as of Dec 1, 2026, from the bank");
		expect(row?.tagHelp).toContain("bank");
	});
});

describe("debtsPage: the family loan", () => {
	const loan = (over: Partial<Debt> = {}): Debt =>
		debt({
			id: "loan",
			name: "Uncle Fester",
			kind: "informal",
			balanceCents: 1_300_000,
			minimumCents: 0,
			...over,
		});

	it("marks the row of the family loan and says so in its summary", () => {
		const row = debtsPage(snap([loan({ tracksFamilyLoan: true })]), "admin").active.at(0);
		expect(row?.tracksFamilyLoan).toBe(true);
		expect(row?.summary).toBe("Owed to a person, the family loan");
	});

	it("leaves an ordinary debt, and a paid-off family loan, unmarked", () => {
		const page = debtsPage(
			snap([
				loan({ id: "other", name: "Aunt Hester" }),
				loan({ tracksFamilyLoan: true, status: "paid_off", balanceCents: 0, endedAt: d("2026-12-02") }),
			]),
			"member",
		);
		expect(page.active.map((r) => [r.name, r.tracksFamilyLoan, r.summary])).toEqual([
			["Aunt Hester", false, "Owed to a person"],
		]);
		expect(page.paidOff.map((r) => [r.tracksFamilyLoan, r.summary])).toEqual([
			[false, "Paid off on Dec 2, 2026"],
		]);
	});
});

describe("debtsPage: the debt management plan section (MR-482)", () => {
	const plan = {
		id: "plan-1",
		name: "Example Credit Counseling",
		status: "active" as const,
		billLinked: true,
	};
	const inPlan = (id: string, balance: number, apr: number, minimum: number, name = id) =>
		debt({
			id,
			name,
			kind: "revolving",
			balanceCents: balance,
			aprBp: apr,
			minimumCents: minimum,
			planId: "plan-1",
		});
	const a = inPlan("a", 30_000, 1200, 20_000, "Plan Card A");
	const b = inPlan("b", 4_000, 0, 10_000, "Plan Card B");
	const outside = debt({
		id: "o",
		name: "Outside Card",
		kind: "revolving",
		balanceCents: 50_000,
		aprBp: 2400,
		minimumCents: 5_000,
	});

	it("has no plan section when there is no plan, for either role", () => {
		expect(debtsPage(snap([outside]), "admin").plan).toBeNull();
		expect(debtsPage(snap([outside]), "member").plan).toBeNull();
	});
	it("an ended plan is not shown", () => {
		const ended = { ...plan, status: "ended" as const, endedAt: d("2026-11-01") };
		expect(debtsPage(snap([outside], { plan: ended }), "admin").plan).toBeNull();
	});
	it("words the plan: its payment, its bill, the date it is paid off and each debt", () => {
		const linked = { ...plan, pulls: [{ cents: 30_000, when: "On the 5th of every month" }] };
		const section = debtsPage(snap([a, b, outside], { plan: linked }), "admin").plan;
		expect(section).toMatchObject({
			id: "plan-1",
			name: "Example Credit Counseling",
			state: "paid_off",
			billLinked: true,
			billText: "One bill on the Recurring items list takes this plan's money from checking.",
			paymentCents: 30_000,
			paymentText: "$300.00 a month",
			headline: "The plan is paid off in 2 months, by Feb 3, 2027.",
			totalInterestCents: 343,
			interestText: "About $3.43 of interest inside the plan, at the rates typed.",
		});
		expect(section?.debts.map((x) => [x.name, x.rateText, x.monthlyText, x.payoffText])).toEqual([
			["Plan Card B", "No interest", "$100.00 a month", "Paid off by Jan 3, 2027"],
			["Plan Card A", "12% a year", "$200.00 a month", "Paid off by Feb 3, 2027"],
		]);
		expect(section?.outsideNote).toBe(
			"Debts outside the plan are listed separately and still get the extra money.",
		);
	});
	it("words the rollover order: smallest balance first unless the plan says otherwise", () => {
		const unset = debtsPage(snap([a, b], { plan }), "admin").plan;
		expect(unset).toMatchObject({
			rolloverOrder: "smallest_balance",
			rolloverText:
				"When a debt in the plan is paid off, its payment goes to the debt in the plan with the smallest balance.",
		});
		const rate = debtsPage(snap([a, b], { plan: { ...plan, rolloverOrder: "highest_rate" } }), "member").plan;
		expect(rate).toMatchObject({
			rolloverOrder: "highest_rate",
			rolloverText:
				"When a debt in the plan is paid off, its payment goes to the debt in the plan with the highest rate.",
		});
	});
	it("the rollover order moves where a freed payment goes, in the page's own run", () => {
		// B ($40.00, 0%) clears in month 1 and frees $60.00 of its $100.00. A ($300.00, 12%) has the smaller balance, C ($900.00, 24%)
		// the higher rate: the order decides which one gets it.
		const c = inPlan("c", 90_000, 2400, 1_000, "Plan Card C");
		const small = debtsPage(snap([a, b, c], { plan }), "admin").plan;
		const rate = debtsPage(
			snap([a, b, c], { plan: { ...plan, rolloverOrder: "highest_rate" } }),
			"admin",
		).plan;
		expect(small?.totalInterestCents).toBeGreaterThan(rate?.totalInterestCents ?? 0);
	});
	it("says when no bill is linked", () => {
		const section = debtsPage(snap([a], { plan: { ...plan, billLinked: false } }), "member").plan;
		expect(section).toMatchObject({
			billLinked: false,
			billText: "No bill is linked to this plan yet.",
			pulls: [],
		});
	});
	it("words what each linked bill takes from checking, for both people (MR-508)", () => {
		const pulls = [
			{ cents: 20_000, when: "On the 5th of every month" },
			{ cents: 16_500, when: "Every Friday", from: d("2026-12-04"), ended: d("2026-12-01") },
		];
		for (const role of ["admin", "member"] as const) {
			const section = debtsPage(snap([a], { plan: { ...plan, pulls } }), role).plan;
			expect(section?.billText).toBe(
				"Two bills on the Recurring items list take this plan's money from checking.",
			);
			expect(section?.pulls).toEqual([
				{ cents: 20_000, text: "on the 5th of every month" },
				{ cents: 16_500, text: "every Friday, from Dec 4, 2026, ended Dec 1, 2026" },
			]);
		}
		const removed = debtsPage(snap([a], { plan: { ...plan, pulls: [] } }), "admin").plan;
		expect(removed?.billText).toBe("A linked bill is no longer on the Recurring items list.");
	});
	it("words what the agency lists, on the plan's list and on the debt's card (MR-509)", () => {
		const both = { ...a, agencyDay: 22, agencyPayoffDate: d("2029-03-12") };
		const day = { ...b, agencyDay: 1 };
		const page = debtsPage(snap([both, day, outside], { plan }), "member");
		expect(page.plan?.debts.map((x) => [x.debtId, x.agencyDayText, x.agencyPayoffText])).toEqual([
			["b", "The 1st of each month", ""],
			["a", "The 22nd of each month", "Mar 12, 2029"],
		]);
		expect(Object.fromEntries(page.active.map((r) => [r.id, r.agencyText]))).toEqual({
			a: "The agency pays this on the 22nd of each month. Its estimated payoff date is Mar 12, 2029.",
			b: "The agency pays this on the 1st of each month.",
			o: "",
		});
		const dateOnly = debtsPage(snap([{ ...a, agencyPayoffDate: d("2029-03-12") }], { plan }), "admin");
		expect(dateOnly.active.at(0)?.agencyText).toBe("Its estimated payoff date is Mar 12, 2029.");
		// A paid-off debt says nothing of the agency any more.
		const done = { ...both, status: "paid_off" as const, balanceCents: 0, endedAt: d("2026-12-01") };
		expect(debtsPage(snap([done], { plan }), "admin").paidOff.at(0)?.agencyText).toBe("");
		// The agency's day and date never move the page's own numbers.
		const plain = debtsPage(snap([a, b, outside], { plan }), "member");
		expect(page.plan?.headline).toBe(plain.plan?.headline);
		expect(page.totals).toEqual(plain.totals);
	});
	it("a member reads the same section; only the admin may end it", () => {
		const admin = debtsPage(snap([outside], { plan }), "admin").plan;
		const member = debtsPage(snap([outside], { plan }), "member").plan;
		expect(member).toEqual(admin);
		expect(debtsPage(snap([outside], { plan }), "admin").canEdit).toBe(true);
		expect(debtsPage(snap([outside], { plan }), "member").canEdit).toBe(false);
	});
	it("an empty plan says so and may be ended; a plan with an open debt says what to do first", () => {
		const empty = debtsPage(snap([outside], { plan }), "admin").plan;
		expect(empty).toMatchObject({
			state: "none",
			debts: [],
			canEnd: true,
			paymentText: "$0.00 a month",
			headline: "No debt is in this plan yet.",
			endHint: "",
		});
		const open = debtsPage(snap([a], { plan }), "admin").plan;
		expect(open).toMatchObject({
			canEnd: false,
			endHint: "To end the plan, mark every debt in it paid off first.",
		});
	});
	it("a plan whose debts are all paid off can be ended", () => {
		const done = { ...a, status: "paid_off" as const, balanceCents: 0, endedAt: d("2026-11-01") };
		expect(debtsPage(snap([done], { plan }), "admin").plan?.canEnd).toBe(true);
	});
	it("a debt paid off keeps the words of an ordinary debt", () => {
		const done = { ...a, status: "paid_off" as const, balanceCents: 0, endedAt: d("2026-11-01") };
		const row = debtsPage(snap([done, b], { plan }), "admin").paidOff.at(0);
		expect(row?.planText).toBe("");
		expect(row?.facts.map((f) => f.term)).toEqual(["Owed", "Payment", "Rate"]);
	});
	it("one debt that never clears: the whole plan says it never pays off, with no date", () => {
		const stuck = inPlan("stuck", 5_000_000, 2999, 15_000, "Stuck Card");
		const section = debtsPage(snap([a, stuck], { plan }), "admin").plan;
		expect(section).toMatchObject({
			state: "never",
			headline: "At these monthly amounts, the plan is not paid off in 50 years.",
			interestText: "",
		});
		expect(section?.debts.at(-1)).toMatchObject({
			name: "Stuck Card",
			payoffText: "Does not pay off at this amount",
		});
	});
	it("an enrolled debt's row says it is in the plan and words its rate and payment as the plan's", () => {
		const page = debtsPage(snap([a, outside], { plan }), "admin");
		const row = page.active.find((r) => r.id === "a");
		expect(row?.planText).toBe("In the Example Credit Counseling plan");
		expect(row?.facts.map((f) => f.term)).toEqual(["Owed", "Monthly amount in the plan", "Rate in the plan"]);
		const out = page.active.find((r) => r.id === "o");
		expect(out?.planText).toBe("");
		expect(out?.facts.map((f) => f.term)).toEqual(["Owed", "Payment", "Rate"]);
	});
	it("the extra money goes to the outside debts and the main payoff plan still covers everything", () => {
		const page = debtsPage(snap([a, b, outside], { plan, extraCents: 10_000 }), "admin");
		expect(page.payoff?.state).toBe("paid_off");
		expect(page.plan?.headline).toBe("The plan is paid off in 2 months, by Feb 3, 2027.");
		// The comparison is between debts that can take extra money: only one is outside the plan, so there is nothing to compare.
		expect(page.payoff?.lines.join(" ")).not.toContain("smallest balance first");
		const two = debtsPage(
			snap([a, b, outside, { ...outside, id: "o2", name: "Second Outside Card", aprBp: 1500 }], { plan }),
			"admin",
		);
		expect(two.payoff?.lines.join(" ")).toContain("smallest balance first");
	});
});

describe("a debt with a tag on the page (MR-484, MR-485)", () => {
	const tagged = debt({
		id: "t",
		name: "Tagged Card",
		kind: "revolving",
		balanceCents: 76_000,
		aprBp: 2400,
		minimumCents: 3500,
		tag: "examplecard",
	});
	const plain = debt({
		id: "p",
		name: "Plain Card",
		kind: "revolving",
		balanceCents: 5_000,
		minimumCents: 500,
	});

	it("says the balance is the typed one plus the tagged Ledger lines, and shows the tag with a line on what it does", () => {
		const row = debtsPage(snap([tagged, plain]), "admin").active.find((r) => r.id === "t");
		expect(row).toMatchObject({
			balanceText: "$760.00",
			asOfText: "Balance as of Dec 1, 2026 plus tagged Ledger lines",
			tagText: "#examplecard",
			tagHelp:
				"A Ledger note with this tag lowers the balance when money goes out and raises it when money comes in. Lines dated the day shown or later count.",
		});
	});

	it("a tagged debt in the plan says only payments lower it: money in is ignored", () => {
		const enrolled = { ...tagged, id: "e", planId: "plan-1" };
		const plan = {
			id: "plan-1",
			name: "Example Credit Counseling",
			status: "active" as const,
			billLinked: true,
		};
		const row = debtsPage(snap([enrolled], { plan }), "admin").active.find((r) => r.id === "e");
		expect(row?.tagHelp).toBe(
			"A Ledger note with this tag lowers the balance when money goes out. Money coming in is ignored, because the accounts in the plan are closed. Lines dated the day shown or later count.",
		);
		expect(row?.tagHelp).not.toContain("raises");
	});

	it("leaves an untagged debt's words alone", () => {
		const row = debtsPage(snap([tagged, plain]), "member").active.find((r) => r.id === "p");
		expect(row).toMatchObject({ asOfText: "Balance as of Dec 1, 2026", tagText: "", tagHelp: "" });
	});

	it("a paid-off debt shows no tag line and no balance line", () => {
		const done = { ...tagged, status: "paid_off" as const, balanceCents: 0, endedAt: d("2026-12-02") };
		expect(debtsPage(snap([done]), "admin").paidOff.at(0)).toMatchObject({
			asOfText: "",
			tagText: "",
			tagHelp: "",
		});
	});

	it("the payoff plan runs on the balance it is given, so a smaller live balance gives an earlier date", () => {
		const before = debtsPage(snap([{ ...tagged, balanceCents: 100_000 }]), "admin").payoff;
		const after = debtsPage(snap([tagged]), "admin").payoff;
		expect(after?.plan.months).toBeLessThan(before?.plan.months ?? 0);
	});
});
