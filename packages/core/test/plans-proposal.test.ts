import { describe, expect, it } from "vitest";
import {
	applyPlanWrites,
	blankPlanForm,
	describeProposal,
	parseIsoDate,
	paydaysBetween,
	planFieldProblems,
	planFor,
	lettersOfId,
	planFormCheck,
	planFormOf,
	planChangesOf,
	planTag,
	planProposalCheck,
	plansPage,
	plansSnapshotFor,
	plansVisibleTo,
	PLAN_GONE_WORDS,
	PLAN_MAX_CENTS,
	PLAN_MAX_NAME,
	PLAN_MAX_NOTE,
	PRIVATE_SAVINGS_WORDS,
	PRIVATE_PLAN_NAME,
	savedOf,
	type Plan,
	type PlanFields,
	type PlanProposal,
	type PlansSnapshot,
} from "../src/index.ts";

const d = parseIsoDate;
const TODAY = d("2026-12-10");
const ctx = (viewerId: string) => ({ today: TODAY, viewerId, newId: "plan-new", newDepositId: "dep-new" });

const fields = (over: Partial<PlanFields> = {}): PlanFields => ({
	name: "New kiln",
	costCents: 60_000,
	savedCents: 0,
	targetDate: null,
	planCents: 20_000,
	period: "paycheck",
	holder: "checking",
	private: false,
	note: "",
	...over,
});

const plan = (over: Partial<Plan> = {}): Plan => ({
	id: "p1",
	name: "New kiln",
	costCents: 60_000,
	targetDate: null,
	openingCents: 0,
	planCents: 20_000,
	period: "paycheck",
	note: "",
	private: false,
	holder: "checking",
	ownerId: "morticia",
	startedOn: d("2026-12-01"),
	closedOn: null,
	deposits: [],
	...over,
});

const mine = plan({ id: "mine", private: true, name: "Gift", ownerId: "morticia" });
const shared = plan({ id: "shared", ownerId: "gomez" });
const all = [mine, shared];

describe("MR-205: checking a plan's fields", () => {
	it("a good plan has no problems", () => {
		expect(planFieldProblems(fields(), TODAY)).toEqual({});
	});

	it("each field's mistake is on its own field, in words", () => {
		expect(planFieldProblems(fields({ name: "  " }), TODAY).name).toBe("Say what you want to buy.");
		expect(planFieldProblems(fields({ name: "x".repeat(PLAN_MAX_NAME + 1) }), TODAY).name).toBe(
			"Keep the name to 60 characters or fewer.",
		);
		expect(planFieldProblems(fields({ name: "x".repeat(PLAN_MAX_NAME) }), TODAY).name).toBeUndefined();
		expect(planFieldProblems(fields({ costCents: 0 }), TODAY).cost).toBe(
			"Enter what it costs: more than $0.",
		);
		expect(planFieldProblems(fields({ costCents: PLAN_MAX_CENTS + 1 }), TODAY).cost).toBe(
			"Keep the cost to $1,000,000.00 or less.",
		);
		expect(
			planFieldProblems(fields({ costCents: PLAN_MAX_CENTS, planCents: 100 }), TODAY).cost,
		).toBeUndefined();
		expect(planFieldProblems(fields({ savedCents: -1 }), TODAY).saved).toBe(
			"Enter what is already saved, or $0.",
		);
		expect(planFieldProblems(fields({ savedCents: 60_000 }), TODAY).saved).toBe(
			"That is already the whole cost, so there is nothing to plan.",
		);
		expect(planFieldProblems(fields({ savedCents: 59_999, planCents: 1 }), TODAY).saved).toBeUndefined();
		expect(planFieldProblems(fields({ targetDate: TODAY }), TODAY).date).toBe("Pick a day after today.");
		expect(planFieldProblems(fields({ targetDate: d("2026-12-11") }), TODAY).date).toBeUndefined();
		expect(planFieldProblems(fields({ targetDate: d("2028-12-09") }), TODAY).date).toBeUndefined();
		expect(planFieldProblems(fields({ targetDate: d("2028-12-10") }), TODAY).date).toBe(
			"Pick a day within the next two years.",
		);
		expect(planFieldProblems(fields({ planCents: 0 }), TODAY).amount).toBe(
			"Enter how much to set aside each time: more than $0.",
		);
		expect(planFieldProblems(fields({ planCents: 60_001 }), TODAY).amount).toBe(
			"That is more than what is left to save, $600.00.",
		);
		expect(planFieldProblems(fields({ planCents: 60_000 }), TODAY).amount).toBeUndefined();
		expect(planFieldProblems(fields({ savedCents: 10_000, planCents: 50_001 }), TODAY).amount).toBe(
			"That is more than what is left to save, $500.00.",
		);
		expect(planFieldProblems(fields({ note: "n".repeat(PLAN_MAX_NOTE + 1) }), TODAY).note).toBe(
			"Keep the note to 200 characters or fewer.",
		);
		expect(planFieldProblems(fields({ note: "n".repeat(PLAN_MAX_NOTE) }), TODAY).note).toBeUndefined();
	});

	it("a plan in savings can't be private, said plainly", () => {
		expect(planFieldProblems(fields({ holder: "savings", private: true }), TODAY).private).toBe(
			PRIVATE_SAVINGS_WORDS,
		);
		expect(planFieldProblems(fields({ holder: "savings", private: false }), TODAY).private).toBeUndefined();
		expect(planFieldProblems(fields({ holder: "checking", private: true }), TODAY).private).toBeUndefined();
	});
});

describe("the form", () => {
	it("reads typed text into fields", () => {
		const result = planFormCheck(
			{
				...blankPlanForm(),
				name: " New kiln ",
				costText: "$600",
				savedText: "",
				date: "2027-02-01",
				amountText: "200",
			},
			TODAY,
		);
		expect(result).toEqual({
			ok: true,
			fields: fields({ name: " New kiln ", targetDate: d("2027-02-01"), planCents: 20_000 }),
		});
	});

	it("each mistake is on its own field, the first in the form's order", () => {
		const result = planFormCheck(
			{ ...blankPlanForm(), costText: "abc", date: "soon", amountText: "" },
			TODAY,
		);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.first).toBe("name");
			expect(result.errors.name).toBe("Say what you want to buy.");
			expect(result.errors.cost).toBe("Enter an amount in dollars and cents, like 12.50.");
			expect(result.errors.date).toBe("Pick a real day.");
			expect(result.errors.amount).toBe("Enter an amount in dollars and cents, like 12.50.");
		}
	});

	it("a Check needs no amount each time; a Save does", () => {
		const input = { ...blankPlanForm(), name: "Kiln", costText: "600" };
		expect(planFormCheck(input, TODAY, false).ok).toBe(true);
		const save = planFormCheck(input, TODAY);
		expect(save.ok).toBe(false);
		// A typed but wrong amount still counts as a mistake on a Check.
		const bad = planFormCheck({ ...input, amountText: "x" }, TODAY, false);
		expect(bad.ok).toBe(false);
		// So does an amount that parses but is nothing: only a blank one is skipped.
		const zero = planFormCheck({ ...input, amountText: "0" }, TODAY, false);
		expect(zero.ok).toBe(false);
		if (!zero.ok) expect(zero.first).toBe("amount");
	});
});

describe("MR-205: the one write path", () => {
	it("creates a plan owned by the person asking, starting today, with an insert and nothing else", () => {
		const check = planProposalCheck(
			all,
			{ kind: "create", plan: fields({ name: " Bike  ", note: " for Pugsley " }) },
			ctx("morticia"),
		);
		expect(check.ok).toBe(true);
		if (check.ok) {
			expect(check.planId).toBe("plan-new");
			expect(check.message).toBe('Started the plan "Bike".');
			expect(check.writes).toEqual([
				{
					op: "insert",
					plan: {
						id: "plan-new",
						name: "Bike",
						costCents: 60_000,
						targetDate: null,
						openingCents: 0,
						planCents: 20_000,
						period: "paycheck",
						note: "for Pugsley",
						private: false,
						holder: "checking",
						ownerId: "morticia",
						startedOn: TODAY,
						closedOn: null,
						deposits: [],
					},
				},
			]);
			expect(check.next).toHaveLength(3);
		}
	});

	it("refuses a bad create with the field's words", () => {
		const check = planProposalCheck(
			all,
			{ kind: "create", plan: fields({ holder: "savings", private: true }) },
			ctx("morticia"),
		);
		expect(check).toMatchObject({
			ok: false,
			result: "refused",
			first: "private",
			message: PRIVATE_SAVINGS_WORDS,
		});
	});

	it("an owner edits any field but where the money is kept; a shared plan is open to the other person too", () => {
		const check = planProposalCheck(
			all,
			{
				kind: "edit",
				planId: "shared",
				changes: {
					name: " Kiln 2 ",
					costCents: 80_000,
					planCents: 25_000,
					targetDate: d("2027-03-01"),
					note: "x",
				},
			},
			ctx("morticia"),
		);
		expect(check.ok).toBe(true);
		if (check.ok) {
			expect(check.message).toBe('Saved the plan "Kiln 2".');
			expect(check.next.find((p) => p.id === "shared")).toMatchObject({
				name: "Kiln 2",
				costCents: 80_000,
				planCents: 25_000,
				targetDate: "2027-03-01",
				note: "x",
				ownerId: "gomez",
				holder: "checking",
			});
		}
		const clear = planProposalCheck(
			[plan({ targetDate: d("2027-03-01") })],
			{ kind: "edit", planId: "p1", changes: { targetDate: null } },
			ctx("morticia"),
		);
		expect(clear.ok && clear.next.at(0)?.targetDate).toBeNull();
	});

	it("only the maker changes whether a shared plan is private", () => {
		const check = planProposalCheck(
			all,
			{ kind: "edit", planId: "shared", changes: { private: true } },
			ctx("morticia"),
		);
		expect(check).toMatchObject({
			ok: false,
			result: "refused",
			first: "private",
			message: "Only the person who made a plan changes whether it is private.",
		});
		expect(
			planProposalCheck(all, { kind: "edit", planId: "shared", changes: { private: true } }, ctx("gomez")).ok,
		).toBe(true);
		// Setting what it already is isn't a change.
		expect(
			planProposalCheck(all, { kind: "edit", planId: "shared", changes: { private: false } }, ctx("morticia"))
				.ok,
		).toBe(true);
	});

	it("a plan can't be made private while it is kept in savings", () => {
		const fund = plan({ id: "fund", holder: "savings" });
		expect(
			planProposalCheck(
				[fund],
				{ kind: "edit", planId: "fund", changes: { private: true } },
				ctx("morticia"),
			),
		).toMatchObject({ ok: false, first: "private", message: PRIVATE_SAVINGS_WORDS });
	});

	it("an edit can't take the cost below what is already set aside, nor change a closed plan", () => {
		const held = plan({
			openingCents: 10_000,
			deposits: [{ id: "d1", day: d("2026-12-05"), cents: 20_000, note: "", by: "morticia" }],
		});
		expect(
			planProposalCheck(
				[held],
				{ kind: "edit", planId: "p1", changes: { costCents: 25_000 } },
				ctx("morticia"),
			),
		).toMatchObject({
			ok: false,
			first: "cost",
			message: "$300.00 is already set aside, which is more than $250.00.",
		});
		expect(
			planProposalCheck(
				[held],
				{ kind: "edit", planId: "p1", changes: { costCents: 30_000, planCents: 10_000 } },
				ctx("morticia"),
			).ok,
		).toBe(true);
		const closed = plan({ closedOn: d("2026-12-08") });
		expect(
			planProposalCheck([closed], { kind: "edit", planId: "p1", changes: { name: "x" } }, ctx("morticia")),
		).toMatchObject({ ok: false, message: "A closed plan can't be changed. Reopen it first." });
	});

	it("an edit keeps a date that has since come due, but checks a date being changed", () => {
		const old = plan({ targetDate: d("2026-12-05") });
		expect(
			planProposalCheck([old], { kind: "edit", planId: "p1", changes: { name: "Kiln" } }, ctx("morticia")).ok,
		).toBe(true);
		expect(
			planProposalCheck(
				[old],
				{ kind: "edit", planId: "p1", changes: { targetDate: d("2026-12-06") } },
				ctx("morticia"),
			),
		).toMatchObject({ ok: false, first: "date" });
	});

	it("an edit that changes what was already saved changes the opening amount only", () => {
		const check = planProposalCheck(
			[plan()],
			{ kind: "edit", planId: "p1", changes: { savedCents: 10_000 } },
			ctx("morticia"),
		);
		expect(check.ok && check.next.at(0)?.openingCents).toBe(10_000);
	});

	it("closes and reopens, each only from the right state", () => {
		const closed = planProposalCheck(all, { kind: "close", planId: "shared" }, ctx("morticia"));
		expect(closed.ok).toBe(true);
		if (closed.ok) {
			expect(closed.message).toBe('Closed the plan "New kiln".');
			expect(closed.next.find((p) => p.id === "shared")?.closedOn).toBe(TODAY);
			expect(
				planProposalCheck(closed.next, { kind: "close", planId: "shared" }, ctx("morticia")),
			).toMatchObject({ ok: false, message: "That plan is already closed." });
			const reopened = planProposalCheck(closed.next, { kind: "reopen", planId: "shared" }, ctx("gomez"));
			expect(reopened.ok && reopened.next.find((p) => p.id === "shared")?.closedOn).toBeNull();
			expect(reopened.ok && reopened.message).toBe('Reopened the plan "New kiln".');
		}
		expect(planProposalCheck(all, { kind: "reopen", planId: "shared" }, ctx("gomez"))).toMatchObject({
			ok: false,
			message: "That plan is already open.",
		});
	});

	it("records money set aside: a real day from the plan's start to today, an amount, a short note", () => {
		const ok = planProposalCheck(
			all,
			{ kind: "deposit", planId: "shared", cents: 5_000, day: d("2026-12-05"), note: " Friday " },
			ctx("morticia"),
		);
		expect(ok.ok).toBe(true);
		if (ok.ok) {
			expect(ok.message).toBe('Set aside $50.00 for "New kiln".');
			expect(ok.writes).toEqual([
				{
					op: "deposit",
					planId: "shared",
					deposit: { id: "dep-new", day: "2026-12-05", cents: 5_000, note: "Friday", by: "morticia" },
				},
			]);
			expect(savedOf(ok.next.find((p) => p.id === "shared") ?? plan())).toBe(5_000);
		}
		const bad = (over: object) =>
			planProposalCheck(
				all,
				{ kind: "deposit", planId: "shared", cents: 5_000, day: TODAY, note: "", ...over },
				ctx("morticia"),
			);
		expect(bad({ cents: 0 })).toMatchObject({ first: "amount", message: "Enter an amount more than $0." });
		expect(bad({ cents: 1.5 })).toMatchObject({ first: "amount" });
		expect(bad({ cents: PLAN_MAX_CENTS + 1 })).toMatchObject({
			first: "amount",
			message: "Keep it to $1,000,000.00 or less.",
		});
		expect(bad({ cents: PLAN_MAX_CENTS }).ok).toBe(true);
		expect(bad({ day: "2026-13-01" })).toMatchObject({ first: "day", message: "Pick a real day." });
		expect(bad({ day: d("2026-12-11") })).toMatchObject({
			first: "day",
			message: "Pick today or an earlier day: money can't be set aside in the future.",
		});
		expect(bad({ day: TODAY }).ok).toBe(true);
		expect(bad({ day: d("2026-11-30") })).toMatchObject({
			first: "day",
			message: "Pick Tue, Dec 1, 2026 or later: that is the plan's first day.",
		});
		expect(bad({ day: d("2026-12-01") }).ok).toBe(true);
		expect(bad({ note: "n".repeat(PLAN_MAX_NOTE + 1) })).toMatchObject({ first: "note" });
		expect(bad({ note: "n".repeat(PLAN_MAX_NOTE) }).ok).toBe(true);
		const closedPlan = plan({ id: "c", closedOn: d("2026-12-08") });
		expect(
			planProposalCheck(
				[closedPlan],
				{ kind: "deposit", planId: "c", cents: 100, day: TODAY, note: "" },
				ctx("morticia"),
			),
		).toMatchObject({ ok: false, message: "A closed plan can't take more. Reopen it first." });
	});

	it("takes a deposit back by id, and an id that isn't there is gone", () => {
		const held = plan({
			deposits: [{ id: "d1", day: d("2026-12-05"), cents: 5_000, note: "", by: "morticia" }],
		});
		const ok = planProposalCheck(
			[held],
			{ kind: "undeposit", planId: "p1", depositId: "d1" },
			ctx("morticia"),
		);
		expect(ok.ok && ok.next.at(0)?.deposits).toEqual([]);
		expect(ok.ok && ok.message).toBe('Took back that amount for "New kiln".');
		expect(
			planProposalCheck([held], { kind: "undeposit", planId: "p1", depositId: "nope" }, ctx("morticia")),
		).toEqual({ ok: false, result: "gone", message: PLAN_GONE_WORDS });
	});

	it("another person's private plan does not exist: every proposal about it is gone, the same as a missing id", () => {
		const proposals: Exclude<PlanProposal, { kind: "create" }>[] = [
			{ kind: "edit", planId: "mine", changes: { name: "x" } },
			{ kind: "close", planId: "mine" },
			{ kind: "reopen", planId: "mine" },
			{ kind: "deposit", planId: "mine", cents: 100, day: TODAY, note: "" },
			{ kind: "undeposit", planId: "mine", depositId: "d1" },
		];
		for (const proposal of proposals) {
			const asAdmin = planProposalCheck(all, proposal, ctx("gomez"));
			const missing = planProposalCheck(all, { ...proposal, planId: "no-such" }, ctx("gomez"));
			expect(asAdmin).toEqual({ ok: false, result: "gone", message: PLAN_GONE_WORDS });
			expect(asAdmin).toEqual(missing);
		}
		expect(planFor(all, "gomez", "mine")).toBeUndefined();
		expect(planFor(all, "morticia", "mine")?.id).toBe("mine");
	});

	it("applyPlanWrites applies insert, update, deposit and undeposit in order and changes nothing else", () => {
		const added = { id: "d9", day: d("2026-12-05"), cents: 100, note: "", by: "gomez" };
		const next = applyPlanWrites(all, [
			{ op: "deposit", planId: "shared", deposit: added },
			{ op: "update", plan: { ...mine, name: "Gift 2" } },
			{ op: "undeposit", planId: "shared", depositId: "d9" },
			{ op: "deposit", planId: "shared", deposit: added },
		]);
		expect(next.find((p) => p.id === "mine")?.name).toBe("Gift 2");
		expect(next.find((p) => p.id === "shared")?.deposits).toEqual([added]);
		expect(all.find((p) => p.id === "shared")?.deposits).toEqual([]);
	});
});

describe("describeProposal: the exact words of what would be saved", () => {
	it("create, shared and private", () => {
		expect(
			describeProposal({
				kind: "create",
				plan: fields({ targetDate: d("2027-02-01"), savedCents: 5_000, note: "Gift" }),
			}),
		).toBe(
			'Start a plan for "New kiln". It costs $600.00 and $50.00 is already saved. Set aside $200.00 each paycheck. You want it by Mon, Feb 1, 2027. The money stays in checking, held back from spending. Shared: the other person sees it too. Note: Gift',
		);
		expect(
			describeProposal({
				kind: "create",
				plan: fields({ private: true, period: "week", holder: "savings" }),
			}),
		).toBe(
			'Start a plan for "New kiln". It costs $600.00 and $0.00 is already saved. Set aside $200.00 each week. No date is set. The money is kept in savings, as a fund. Private: only you see it. The other person sees only the amount set aside, with no name.',
		);
	});

	it("edit lists what changes, close and reopen, deposit and undeposit; a name is used when the caller can give it", () => {
		expect(
			describeProposal(
				{
					kind: "edit",
					planId: "p1",
					changes: {
						name: "Kiln 2",
						costCents: 70_000,
						savedCents: 1_000,
						targetDate: null,
						planCents: 10_000,
						private: true,
						note: "",
					},
				},
				plan(),
			),
		).toBe(
			'Change the plan "New kiln": rename it to "Kiln 2"; change what it costs to $700.00; change what was already saved to $10.00; take off the date; set aside $100.00 each paycheck; make it private (the other person sees only the amount set aside); clear the note.',
		);
		expect(
			describeProposal({
				kind: "edit",
				planId: "p1",
				changes: { targetDate: d("2027-03-01"), period: "week", private: false, note: "n" },
			}),
		).toBe(
			'Change the plan: want it by Mon, Mar 1, 2027; set money aside each week; share it with the other person; change the note to "n".',
		);
		expect(
			describeProposal({ kind: "edit", planId: "p1", changes: { planCents: 100 } }, plan({ period: "week" })),
		).toBe('Change the plan "New kiln": set aside $1.00 each week.');
		expect(describeProposal({ kind: "edit", planId: "p1", changes: {} })).toBe(
			"Change the plan: nothing changes.",
		);
		expect(describeProposal({ kind: "close", planId: "p1" }, plan())).toBe(
			'Close the plan "New kiln". What is set aside goes back to spending money. The plan stays in its history.',
		);
		expect(describeProposal({ kind: "close", planId: "p1" }, plan({ holder: "savings" }))).toBe(
			'Close the plan "New kiln". The money stays in savings. The plan stays in its history.',
		);
		expect(describeProposal({ kind: "reopen", planId: "p1" })).toBe(
			"Reopen the plan, so money can be set aside for it again.",
		);
		expect(
			describeProposal(
				{ kind: "deposit", planId: "p1", cents: 2_500, day: d("2026-12-05"), note: "" },
				plan(),
			),
		).toBe('Record $25.00 set aside for the plan "New kiln" on Sat, Dec 5, 2026.');
		expect(
			describeProposal({ kind: "deposit", planId: "p1", cents: 2_500, day: d("2026-12-05"), note: "tips" }),
		).toBe("Record $25.00 set aside for the plan on Sat, Dec 5, 2026. Note: tips");
		const held = plan({
			deposits: [{ id: "d1", day: d("2026-12-05"), cents: 2_500, note: "", by: "morticia" }],
		});
		expect(describeProposal({ kind: "undeposit", planId: "p1", depositId: "d1" }, held)).toBe(
			'Take back the $25.00 set aside for the plan "New kiln" on Sat, Dec 5, 2026.',
		);
		expect(describeProposal({ kind: "undeposit", planId: "p1", depositId: "d1" })).toBe(
			"Take back one amount set aside for the plan.",
		);
	});
});

describe("MR-206: the Savings plans page", () => {
	const planning = {
		cushionCents: 50_000,
		paydays: paydaysBetween(
			[
				{
					id: "pay",
					name: "Pay",
					amountCents: 1,
					schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
					paycheck: "paycheck",
				},
			],
			d("2026-11-01"),
			d("2029-01-01"),
		),
		from: d("2026-11-01"),
		headroom: { paycheckCents: 70_000, weekCents: 35_000 },
		hiddenCommitted: { paycheckCents: 0, weekCents: 0 },
	} as const;
	const snapshot = (over: Partial<PlansSnapshot> = {}): PlansSnapshot => ({
		today: TODAY,
		viewerId: "morticia",
		people: [
			{ id: "gomez", name: "Gomez" },
			{ id: "morticia", name: "Morticia" },
		],
		plans: [],
		hidden: [],
		planning,
		...over,
	});

	it("an empty page explains what a plan is", () => {
		const page = plansPage(snapshot());
		expect(page.empty).toBe(true);
		expect(page.countText).toBe("No plans yet.");
		expect(page.explainer).toContain("A savings plan is for something you want to buy.");
		expect(page.freePaycheckCents).toBe(70_000);
		expect(page.freeWeekCents).toBe(35_000);
	});

	it("a row says where the plan stands, with the bar's percent in words", () => {
		const row = plansPage(
			snapshot({
				plans: [
					plan({
						startedOn: d("2026-11-20"),
						openingCents: 15_000,
						deposits: [{ id: "d1", day: d("2026-12-04"), cents: 15_000, note: "", by: "morticia" }],
					}),
				],
			}),
		).open.at(0);
		expect(row).toMatchObject({
			name: "New kiln",
			chips: ["Shared", "In checking"],
			savedCents: 30_000,
			costCents: 60_000,
			leftCents: 30_000,
			percent: 50,
			percentText: "50% saved",
			madeBy: "Morticia",
			mine: true,
			nextCents: 20_000,
			canEdit: true,
			canClose: true,
			canReopen: false,
			canDeposit: true,
		});
		expect(row?.nextText).toBe("Next set-aside: $200.00 on Fri, Dec 18.");
		expect(row?.finishText).toBe("Paid for by Fri, Dec 18, 2026.");
		expect(row?.deposits).toEqual([
			{ id: "d1", dayText: "Fri, Dec 4", cents: 15_000, by: "Morticia", note: "" },
		]);
	});

	it("rounds the percent down and never past 100; the last set-aside is only what is left", () => {
		const nearly = plansPage(snapshot({ plans: [plan({ openingCents: 59_999 })] })).open.at(0);
		expect(nearly?.percent).toBe(99);
		expect(nearly?.nextCents).toBe(1);
		expect(nearly?.nextText).toBe("Next set-aside: $0.01 on Fri, Dec 18.");
		const over = plansPage(snapshot({ plans: [plan({ openingCents: 90_000 })] })).open.at(0);
		expect(over).toMatchObject({
			percent: 100,
			status: "done",
			statusWords: "All saved",
			canDeposit: false,
			nextText: "",
			finishText: "",
		});
	});

	it("words the status, the date and the private flag; shows the other person's private plans only as an amount", () => {
		const page = plansPage(
			snapshot({
				plans: [
					plan({ id: "a", targetDate: d("2027-03-01"), private: true, name: "Gift", ownerId: "morticia" }),
					plan({
						id: "b",
						startedOn: d("2026-12-02"),
						ownerId: "gomez",
						holder: "savings",
						name: "Trip",
						closedOn: d("2026-12-09"),
					}),
				],
				hidden: [{ savedCents: 12_300 }, { savedCents: 5_000 }],
			}),
		);
		expect(page.open.at(0)).toMatchObject({
			chips: ["Private", "In checking"],
			finishText: "You want it by Mon, Mar 1, 2027.",
		});
		expect(page.closed.at(0)).toMatchObject({
			chips: ["Shared", "In savings"],
			statusWords: "Closed",
			canReopen: true,
			canEdit: false,
			canDeposit: false,
		});
		expect(page.hidden).toEqual([
			{ name: PRIVATE_PLAN_NAME, savedCents: 12_300 },
			{ name: PRIVATE_PLAN_NAME, savedCents: 5_000 },
		]);
		expect(PRIVATE_PLAN_NAME).toBe("Private plan");
		expect(page.setAsideCents).toBe(17_300);
		expect(page.countText).toBe("3 plans, 1 closed.");
		expect(page.empty).toBe(false);
		expect(JSON.stringify(page.hidden)).not.toContain("Gift");
	});

	it("what is free each period has the open plans' planned amounts taken out, closed plans' not", () => {
		const open = plan({ planCents: 20_000 });
		const closed = plan({ id: "z", planCents: 30_000, closedOn: d("2026-12-08") });
		const page = plansPage(
			snapshot({
				plans: [open, closed],
				planning: { ...planning, hiddenCommitted: { paycheckCents: 5_000, weekCents: 2_500 } },
			}),
		);
		expect(page.freePaycheckCents).toBe(45_000);
		expect(page.freeWeekCents).toBe(35_000 - 10_000 - 2_500);
	});

	it("orders open plans by start then id and closed ones latest first; counts one plan in the singular", () => {
		const page = plansPage(
			snapshot({
				plans: [
					plan({ id: "b", startedOn: d("2026-12-03") }),
					plan({ id: "a", startedOn: d("2026-12-03") }),
					plan({ id: "c", startedOn: d("2026-12-01") }),
					plan({ id: "x", closedOn: d("2026-12-05") }),
					plan({ id: "y", closedOn: d("2026-12-07") }),
				],
			}),
		);
		expect(page.open.map((r) => r.id)).toEqual(["c", "a", "b"]);
		expect(page.closed.map((r) => r.id)).toEqual(["y", "x"]);
		expect(plansPage(snapshot({ plans: [plan()] })).countText).toBe("1 plan.");
		expect(plansPage(snapshot({ plans: [], hidden: [{ savedCents: 1 }] })).countText).toBe("1 plan.");
	});

	it("deposits list newest first", () => {
		const row = plansPage(
			snapshot({
				plans: [
					plan({
						deposits: [
							{ id: "d1", day: d("2026-12-04"), cents: 100, note: "", by: "gomez" },
							{ id: "d3", day: d("2026-12-08"), cents: 300, note: "tips", by: "morticia" },
							{ id: "d2", day: d("2026-12-08"), cents: 200, note: "", by: "morticia" },
						],
					}),
				],
			}),
		).open.at(0);
		expect(row?.deposits.map((x) => x.id)).toEqual(["d3", "d2", "d1"]);
		expect(row?.deposits.at(0)).toMatchObject({ by: "Morticia", note: "tips" });
	});
});

describe("the tag a plan's envelope gets", () => {
	it("a shared plan takes its name's letters, a taken tag gets letters added, and the length is kept", () => {
		expect(planTag("New kiln!", false, "plan-abc", [])).toBe("newkiln");
		expect(planTag("New kiln", false, "plan-abc", [{ tag: "newkiln" }])).toBe("newkilna");
		expect(planTag("New kiln", false, "plan-abc", [{ tag: "new_kiln" }, { tag: "newkilna" }])).toBe(
			"newkilnb",
		);
		expect(planTag("1234", false, "plan-abc", [])).toBe("plan");
		const long = "x".repeat(40);
		expect(planTag(long, false, "plan-abc", [])).toHaveLength(24);
		expect(planTag(long, false, "plan-abc", [{ tag: "x".repeat(24) }])).toBe(`${"x".repeat(23)}a`);
		const taken = [
			{ tag: "kiln" },
			...Array.from({ length: 26 }, (_, i) => ({ tag: `kiln${String.fromCharCode(97 + i)}` })),
		];
		expect(planTag("Kiln", false, "plan-abc", taken)).toBe("kilnaa");
	});

	it("keeps finding a free tag through 703 tries (a, b ... zz, aaa...), then says there is none", () => {
		const taken: { tag: string }[] = [];
		for (let i = 0; i < 703; i++) taken.push({ tag: planTag("Kiln", false, "plan-abc", taken) });
		expect(new Set(taken.map((t) => t.tag)).size).toBe(703);
		expect(() => planTag("Kiln", false, "plan-abc", taken)).toThrow(RangeError);
	});

	it("a private plan's tag is made of its id alone, never its name", () => {
		const tag = planTag("Surprise for Gomez", true, "plan-req-12345abc", []);
		expect(tag).toBe(`plan${lettersOfId("plan-req-12345abc")}`);
		expect(tag).toMatch(/^plan[a-z]{6}$/);
		expect(tag).not.toContain("surprise");
		expect(lettersOfId("plan-req-12345abc")).toBe(lettersOfId("plan-req-12345abc"));
		expect(lettersOfId("plan-req-12345abc")).not.toBe(lettersOfId("plan-req-12345abd"));
		expect(planTag("x", true, "plan-req-12345abc", [{ tag }])).toBe(`${tag}a`);
	});

	it("gives up only when 700 tags are taken", () => {
		const letters = ["", ..."abcdefghijklmnopqrstuvwxyz".split("")];
		const everything = letters.flatMap((a) => letters.map((b) => `kiln${a}${b}`));
		expect(() =>
			planTag(
				"Kiln",
				false,
				"id",
				everything.map((tag) => ({ tag })),
			),
		).toThrow(RangeError);
	});
});

describe("editing from the form", () => {
	const plan: Plan = {
		id: "plan-a",
		name: "Sundial",
		costCents: 90_000,
		targetDate: null,
		openingCents: 12_050,
		planCents: 15_000,
		period: "paycheck",
		note: "garden",
		private: false,
		holder: "checking",
		ownerId: "morticia",
		startedOn: parseIsoDate("2026-12-01"),
		closedOn: null,
		deposits: [],
	};

	it("fills the form from a plan, with the amount left blank for the options", () => {
		expect(planFormOf(plan)).toEqual({
			name: "Sundial",
			costText: "900.00",
			savedText: "120.50",
			date: "",
			amountText: "",
			period: "paycheck",
			holder: "checking",
			private: false,
			note: "garden",
		});
		expect(planFormOf({ ...plan, openingCents: 0, targetDate: parseIsoDate("2027-03-01") })).toMatchObject({
			savedText: "",
			date: "2027-03-01",
		});
		expect(planFormOf({ ...plan, costCents: 5 }).costText).toBe("0.05");
	});

	it("names only what changed", () => {
		const same = {
			name: plan.name,
			costCents: plan.costCents,
			savedCents: plan.openingCents,
			targetDate: plan.targetDate,
			planCents: plan.planCents,
			period: plan.period,
			holder: plan.holder,
			private: plan.private,
			note: plan.note,
		};
		expect(planChangesOf(plan, same)).toEqual({});
		expect(
			planChangesOf(plan, {
				...same,
				name: "Big sundial",
				costCents: 1,
				savedCents: 2,
				targetDate: parseIsoDate("2027-03-01"),
				planCents: 3,
				period: "week",
				private: true,
				note: "",
			}),
		).toEqual({
			name: "Big sundial",
			costCents: 1,
			savedCents: 2,
			targetDate: "2027-03-01",
			planCents: 3,
			period: "week",
			private: true,
			note: "",
		});
	});
});

describe("the snapshot for one viewer", () => {
	const plan = (over: Partial<Plan>): Plan => ({
		id: "plan-a",
		name: "Sundial",
		costCents: 90_000,
		targetDate: null,
		openingCents: 1_000,
		planCents: 15_000,
		period: "paycheck",
		note: "",
		private: false,
		holder: "checking",
		ownerId: "morticia",
		startedOn: d("2026-12-01"),
		closedOn: null,
		deposits: [],
		...over,
	});
	const plans = [
		plan({}),
		plan({ id: "plan-b", name: "Secret", private: true, openingCents: 4_000 }),
		plan({ id: "plan-c", name: "Old secret", private: true, closedOn: d("2026-12-05") }),
		plan({ id: "plan-d", name: "Early", startedOn: d("2026-11-20"), ownerId: "gomez" }),
	];
	const asked: { hidden: number; from: string }[] = [];
	const facts = {
		cushionCents: 0,
		paydays: [],
		from: TODAY,
		headroom: { paycheckCents: 0, weekCents: 0 },
		hiddenCommitted: { paycheckCents: 0, weekCents: 0 },
	};
	const snapshot = (viewerId: string) =>
		plansSnapshotFor({
			today: TODAY,
			viewerId,
			people: [],
			plans,
			planningFor: (hidden, from) => {
				asked.push({ hidden: hidden.length, from });
				return facts;
			},
		});

	it("hands the owner every plan but tells the planner nothing hidden", () => {
		const own = snapshot("morticia");
		expect(own.plans.map((p) => p.id)).toEqual(["plan-a", "plan-b", "plan-c", "plan-d"]);
		expect(own.hidden).toEqual([]);
		expect(asked.at(-1)).toEqual({ hidden: 0, from: "2026-11-20" });
	});

	it("gives the other person the shared plans in full and a private open one as an amount only", () => {
		const other = snapshot("gomez");
		expect(other.plans.map((p) => p.id)).toEqual(["plan-a", "plan-d"]);
		expect(other.hidden).toEqual([{ savedCents: 4_000 }]);
		expect(JSON.stringify(other)).not.toContain("Secret");
		expect(asked.at(-1)).toEqual({ hidden: 1, from: "2026-11-20" });
		expect(plansVisibleTo(plans, "gomez")).toHaveLength(2);
	});
});
