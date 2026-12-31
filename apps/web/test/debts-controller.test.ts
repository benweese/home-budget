import { parseIsoDate, recurringBasis } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createDebtsController } from "../src/pages/debts/debts-controller.ts";
import { DEBTS_WORDS as W } from "../src/pages/debts/debts-words.ts";
import { ADD_PULL } from "../src/pages/debts/plan-form.ts";

const admin = () => createMockDataSource({ as: "admin", now: demoNow });
let n = 0;
const ids = (): string => `ctrl-${String((n += 1)).padStart(4, "0")}`;

async function started(source: DataSource = admin(), makeId: () => string = ids) {
	const ctrl = createDebtsController(source, makeId);
	await ctrl.start();
	return ctrl;
}

const fillCard = (ctrl: Awaited<ReturnType<typeof started>>) => {
	ctrl.setField("name", "Test Card");
	ctrl.setField("balanceText", "500");
	ctrl.setField("aprText", "20");
	ctrl.setField("minimumText", "25");
};

describe("the Debts controller", () => {
	it("loads, starts the extra money at what the page was read with, and builds core's page", async () => {
		const ctrl = await started();
		expect(ctrl.load.value.kind).toBe("ready");
		expect(ctrl.extraText.value).toBe("0.00");
		expect(ctrl.page()?.active).toHaveLength(5);
	});

	it("an unreadable page is an error with its words, and start() reads again", async () => {
		const source = admin();
		let fail = true;
		const ctrl = await started({
			...source,
			debts: (extra) => (fail ? Promise.reject(new DataSourceError("Down.")) : source.debts(extra)),
		});
		expect(ctrl.load.value).toEqual({ kind: "error", message: "Down." });
		fail = false;
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
	});

	it("the extra money moves the plan without asking again, bad text keeps the last good plan, and blank is 0", async () => {
		let reads = 0;
		const source = admin();
		const ctrl = await started({
			...source,
			debts: (extra) => {
				reads += 1;
				return source.debts(extra);
			},
		});
		const first = ctrl.page()?.payoff?.headline;
		ctrl.setExtra("300");
		const moved = ctrl.page()?.payoff?.headline;
		expect(moved).toContain("$300.00 extra");
		expect(moved).not.toBe(first);
		ctrl.setExtra("12.345");
		expect(ctrl.extraProblem.value).toContain("dollars and cents");
		expect(ctrl.page()?.payoff?.headline).toBe(moved);
		ctrl.setExtra("");
		expect(ctrl.extraProblem.value).toBeUndefined();
		expect(ctrl.page()?.payoff?.headline).toBe(first);
		ctrl.setExtra("99999999");
		expect(ctrl.extraProblem.value).toBe("That amount is too big.");
		expect(reads).toBe(1);
	});

	it("a refresh after a write reads with the extra money typed", async () => {
		const asked: number[] = [];
		const source = admin();
		const ctrl = await started({
			...source,
			debts: (extra) => {
				asked.push(extra);
				return source.debts(extra);
			},
		});
		ctrl.setExtra("100");
		await ctrl.refresh();
		expect(asked).toEqual([0, 10_000]);
	});

	it("changing the kind clears what the new kind doesn't show and the errors of the fields that went", async () => {
		const ctrl = await started();
		ctrl.openAdd();
		ctrl.setField("kind", "promo_purchase");
		ctrl.setField("promoDeadline", "2027-02-01");
		ctrl.setField("deferredText", "5");
		ctrl.setField("kind", "revolving");
		expect(ctrl.form.value?.input).toMatchObject({ promoDeadline: "", deferredText: "" });
		ctrl.setField("kind", "installment");
		ctrl.setField("endDate", "2030-01-01");
		ctrl.setField("kind", "informal");
		expect(ctrl.form.value?.input).toMatchObject({ endDate: "", aprText: "" });
	});

	it("save on a bad form shows the errors and sends nothing, with focus on the first", async () => {
		const source = admin();
		const ctrl = await started(source);
		ctrl.openAdd();
		await ctrl.save();
		expect(ctrl.form.value?.errors.name).toBe("Type a name for this debt.");
		expect(ctrl.focusTarget.value.id).toBe("field:name");
		expect(source.debtAudit()).toEqual([]);
	});

	it("an add saves, closes the form, says Saved and reads the list again", async () => {
		const source = admin();
		const ctrl = await started(source);
		ctrl.openAdd();
		fillCard(ctrl);
		await ctrl.save();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: "Saved." });
		expect(ctrl.page()?.active.map((r) => r.name)).toContain("Test Card");
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(source.debtAudit()).toHaveLength(1);
	});

	it("a retry of a press that never got an answer reuses its request id and writes once", async () => {
		const source = admin();
		const seen: string[] = [];
		let first = true;
		const ctrl = await started(
			{
				...source,
				addDebt: (body) => {
					seen.push(body.requestId);
					if (first) {
						first = false;
						return Promise.reject(new DataSourceError("Couldn't reach the server."));
					}
					return source.addDebt(body);
				},
			},
			ids,
		);
		ctrl.openAdd();
		fillCard(ctrl);
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", title: "Couldn't reach the server." });
		expect(ctrl.form.value).toBeDefined();
		await ctrl.save();
		expect(seen[1]).toBe(seen[0]);
		expect(source.debtAudit()).toHaveLength(1);
		// A new press after the answer gets a new id.
		ctrl.openAdd();
		fillCard(ctrl);
		ctrl.setField("name", "Second");
		await ctrl.save();
		expect(source.debtAudit()).toHaveLength(2);
	});

	it("a refusal from the server goes on its field, or in the notice when the form has no box for it", async () => {
		const source = admin();
		const ctrl = await started({
			...source,
			addDebt: () =>
				Promise.resolve({
					result: "refused",
					message: "Some of what you entered needs another look.",
					errors: { name: "Taken." },
					first: "name",
				}),
		});
		ctrl.openAdd();
		fillCard(ctrl);
		await ctrl.save();
		expect(ctrl.form.value?.errors.name).toBe("Taken.");
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("field:name");
		const loose = await started({
			...source,
			editDebt: () =>
				Promise.resolve({
					result: "refused",
					message: "This debt is already marked paid off.",
					errors: {},
					first: null,
				}),
		});
		loose.openEdit("debt-001");
		await loose.save();
		expect(loose.notice.value).toMatchObject({
			kind: "refused",
			title: "This debt is already marked paid off.",
		});
	});

	it("an edit sends the debt's basis and leaves the link alone when the payments couldn't be read", async () => {
		const source = admin();
		const bodies: unknown[] = [];
		const ctrl = await started({
			...source,
			recurringSnapshot: () => Promise.reject(new DataSourceError("Down.")),
			editDebt: (id, body) => {
				bodies.push(body);
				return source.editDebt(id, body);
			},
		});
		ctrl.openEdit("debt-001");
		await new Promise((r) => setTimeout(r, 0));
		expect(ctrl.linkOptions.value).toBe("unread");
		ctrl.setField("name", "Renamed");
		await ctrl.save();
		expect(bodies).toHaveLength(1);
		expect(bodies[0]).toMatchObject({ basis: "v1" });
		expect(bodies[0]).not.toHaveProperty("recurringId");
		expect(ctrl.notice.value?.kind).toBe("saved");
	});

	it("the links offered are bills (not paychecks) that no other debt uses", async () => {
		const source = admin();
		const ctrl = await started(source);
		const bill = (await source.recurringSnapshot()).items.find(
			(i) => i.kind !== "income" && i.paycheck === undefined,
		);
		ctrl.openAdd();
		fillCard(ctrl);
		ctrl.setField("recurringId", bill?.id ?? "");
		await new Promise((r) => setTimeout(r, 0));
		await ctrl.save();
		ctrl.openAdd();
		await new Promise((r) => setTimeout(r, 0));
		const offered = ctrl.linkOptions.value;
		const ids = offered === undefined || offered === "unread" ? [] : offered.map((o) => o.id);
		expect(ids).not.toContain(bill?.id);
		expect(ids.length).toBeGreaterThan(0);
	});

	it("paying off asks first, Keep it goes back to the button, and Yes writes once and reads again", async () => {
		const source = admin();
		const ctrl = await started(source);
		ctrl.askPaidOff("debt-005");
		expect(ctrl.confirmingPaidOff.value).toBe("debt-005");
		expect(ctrl.focusTarget.value.id).toBe("keep:debt-005");
		ctrl.cancelPaidOff("debt-005");
		expect(ctrl.confirmingPaidOff.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("paid:debt-005");
		await ctrl.markPaidOff("debt-005");
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: "Marked paid off." });
		expect(ctrl.page()?.paidOff.map((r) => r.name)).toContain("Uncle Fester");
		expect(source.debtAudit()).toEqual(["paid-off debt-005"]);
	});

	it("a debt changed meanwhile is stale: the notice says so and the form closes", async () => {
		const source = admin();
		const ctrl = await started({
			...source,
			editDebt: () =>
				Promise.resolve({
					result: "stale",
					message: "This debt was changed since you opened it. Reload the page and try again.",
				}),
		});
		ctrl.openEdit("debt-001");
		await ctrl.save();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "stale" });
	});

	it("opening the form for a paid-off or missing debt does nothing", async () => {
		const ctrl = await started();
		ctrl.openEdit("debt-006");
		ctrl.openEdit("debt-nope");
		expect(ctrl.form.value).toBeUndefined();
	});

	it("a list that can't be read again after a write is marked stale", async () => {
		const source = admin();
		let reads = 0;
		const ctrl = await started({
			...source,
			debts: (extra) => {
				reads += 1;
				return reads > 1 ? Promise.reject(new DataSourceError("Down.")) : source.debts(extra);
			},
		});
		await ctrl.markPaidOff("debt-005");
		expect(ctrl.staleList.value).toBe(true);
	});

	it("Cancel closes the form and focus goes back to the button that opened it", async () => {
		const ctrl = await started();
		ctrl.openEdit("debt-001");
		ctrl.cancel();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("edit:debt-001");
		ctrl.openAdd();
		ctrl.cancel();
		expect(ctrl.focusTarget.value.id).toBe("add");
	});

	it("the extra money may be exactly the most, and not a cent over", async () => {
		const ctrl = await started();
		ctrl.setExtra("1000000.00");
		expect(ctrl.extraProblem.value).toBeUndefined();
		ctrl.setExtra("1000000.01");
		expect(ctrl.extraProblem.value).toBe("That amount is too big.");
	});

	it("a new kind clears the rate it doesn't take, and every mistake but the name's (the fields changed)", async () => {
		const ctrl = await started();
		ctrl.openAdd();
		ctrl.setField("aprText", "10");
		ctrl.setField("kind", "informal");
		expect(ctrl.form.value?.input.aprText).toBe("");
		await ctrl.save();
		expect(Object.keys(ctrl.form.value?.errors ?? {}).length).toBeGreaterThan(1);
		ctrl.setField("name", "Cousin");
		expect(ctrl.form.value?.errors.name).toBeUndefined();
		expect(ctrl.form.value?.errors.balance).toBeDefined();
		ctrl.setField("name", "");
		await ctrl.save();
		ctrl.setField("kind", "revolving");
		expect(ctrl.form.value?.errors.name).toBeDefined();
		expect(ctrl.form.value?.errors.balance).toBeUndefined();
	});

	it("a Member's page can't edit, and says so in the Member's words", async () => {
		const ctrl = await started(createMockDataSource({ as: "member", now: demoNow }));
		expect(ctrl.page()?.canEdit).toBe(false);
		const empty = await started(createMockDataSource({ as: "member", now: demoNow, debts: "empty" }));
		expect(empty.page()?.emptyText).toBe("No debts have been added yet.");
	});

	it("a Member's controller can't open a form, ask to mark paid off, or write, whatever calls it", async () => {
		const member = createMockDataSource({ as: "member", now: demoNow });
		const writes: string[] = [];
		const ctrl = await started({
			...member,
			addDebt: (body) => {
				writes.push("add");
				return member.addDebt(body);
			},
			editDebt: (id, body) => {
				writes.push("edit");
				return member.editDebt(id, body);
			},
			markDebtPaidOff: (id, body) => {
				writes.push("paid");
				return member.markDebtPaidOff(id, body);
			},
		});
		ctrl.openAdd();
		ctrl.openEdit("debt-001");
		ctrl.askPaidOff("debt-001");
		await ctrl.save();
		await ctrl.markPaidOff("debt-001");
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.confirmingPaidOff.value).toBeUndefined();
		expect(ctrl.notice.value).toBeUndefined();
		expect(writes).toEqual([]);
	});

	it("any edit of the form is a new write: the next Save gets a new request id, an unchanged retry keeps it", async () => {
		const source = admin();
		const seen: string[] = [];
		const ctrl = await started({
			...source,
			addDebt: (body) => {
				seen.push(body.requestId);
				return Promise.reject(new DataSourceError("Couldn't reach the server."));
			},
		});
		ctrl.openAdd();
		fillCard(ctrl);
		await ctrl.save();
		await ctrl.save();
		expect(seen[1]).toBe(seen[0]);
		ctrl.setField("balanceText", "600");
		await ctrl.save();
		expect(seen[2]).not.toBe(seen[0]);
	});

	it("an edit or a paid-off press with no basis to send reads the list again and says it may have changed", async () => {
		const source = admin();
		const writes: string[] = [];
		const ctrl = await started({
			...source,
			debts: (extra) => source.debts(extra).then((r) => ({ ...r, meta: {} })),
			editDebt: (id, body) => {
				writes.push("edit");
				return source.editDebt(id, body);
			},
			markDebtPaidOff: (id, body) => {
				writes.push("paid");
				return source.markDebtPaidOff(id, body);
			},
		});
		ctrl.openEdit("debt-001");
		ctrl.setField("name", "Renamed");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "stale", title: W.basisMissing });
		expect(ctrl.form.value).toBeUndefined();
		ctrl.askPaidOff("debt-001");
		await ctrl.markPaidOff("debt-001");
		expect(ctrl.notice.value).toMatchObject({ kind: "stale", title: W.basisMissing });
		expect(ctrl.confirmingPaidOff.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(writes).toEqual([]);
	});

	it("a refusal on a field this kind doesn't show puts focus on the summary (or the form's heading), not a missing field", async () => {
		const source = admin();
		let errors: Record<string, string> = { apr: "Not for this kind." };
		const ctrl = await started({
			...source,
			addDebt: () =>
				Promise.resolve({ result: "refused", message: "Look again.", errors, first: "apr" } as const),
		});
		ctrl.openAdd();
		fillCard(ctrl);
		ctrl.setField("kind", "informal");
		ctrl.setField("minimumText", "");
		await ctrl.save();
		expect(ctrl.focusTarget.value.id).toBe("summary");
		errors = {};
		ctrl.setField("name", "Other");
		await ctrl.save();
		expect(ctrl.focusTarget.value.id).toBe("form-heading");
		ctrl.setField("kind", "revolving");
		await ctrl.save();
		expect(ctrl.focusTarget.value.id).toBe("field:apr");
	});

	it("the plan's headline is announced when the extra money is left, not at each key", async () => {
		const ctrl = await started();
		expect(ctrl.announced.value).toBe("");
		ctrl.setExtra("3");
		ctrl.setExtra("30");
		expect(ctrl.announced.value).toBe("");
		ctrl.announce();
		expect(ctrl.announced.value).toBe(ctrl.page()?.payoff?.headline);
		expect(ctrl.announced.value).toContain("$30.00 extra");
	});

	it("a second press while a save is on its way sends nothing", async () => {
		const source = admin();
		let sent = 0;
		const ctrl = await started({
			...source,
			addDebt: (body) => {
				sent += 1;
				return source.addDebt(body);
			},
		});
		ctrl.openAdd();
		fillCard(ctrl);
		await Promise.all([ctrl.save(), ctrl.save()]);
		expect(sent).toBe(1);
	});

	it("a second paid-off press while one is on its way sends nothing, and a retry after a failure keeps its request id", async () => {
		const source = admin();
		const seen: string[] = [];
		let fail = true;
		const ctrl = await started({
			...source,
			markDebtPaidOff: (id, body) => {
				seen.push(body.requestId);
				if (fail) {
					fail = false;
					return Promise.reject(new DataSourceError("Couldn't reach the server."));
				}
				return source.markDebtPaidOff(id, body);
			},
		});
		await Promise.all([ctrl.markPaidOff("debt-005"), ctrl.markPaidOff("debt-005")]);
		expect(seen).toHaveLength(1);
		expect(ctrl.notice.value?.kind).toBe("problem");
		await ctrl.markPaidOff("debt-005");
		expect(seen[1]).toBe(seen[0]);
	});

	it("a linked payment that ended says so in the notice", async () => {
		const source = admin();
		const ctrl = await started({
			...source,
			markDebtPaidOff: () =>
				Promise.resolve({ result: "saved", debtId: "debt-005", message: "Saved.", recurringEnded: true }),
		});
		await ctrl.markPaidOff("debt-005");
		expect(ctrl.notice.value?.title).toBe("Marked paid off. Its payment ended today.");
	});

	it("the links offered leave out money in (a paycheck, or an item of the income kind) and keep an ordinary bill", async () => {
		const source = admin();
		const real = await source.recurringSnapshot();
		const bill = real.items.find((i) => i.kind !== "income" && i.paycheck === undefined);
		const pay = real.items.find((i) => i.paycheck !== undefined);
		const base = bill ?? real.items[0];
		if (base === undefined || pay === undefined) throw new Error("the demo has no bill or paycheck");
		const ctrl = await started({
			...source,
			recurringSnapshot: () =>
				Promise.resolve({
					today: real.today,
					items: [
						{ ...base, id: "r-bill" },
						{ ...base, id: "r-income", kind: "income" },
						{ ...base, id: "r-paycheck", ...(pay.paycheck === undefined ? {} : { paycheck: pay.paycheck }) },
					],
				}),
		});
		ctrl.openAdd();
		await new Promise((r) => setTimeout(r, 0));
		const offered = ctrl.linkOptions.value;
		const ids = offered === undefined || offered === "unread" ? [] : offered.map((o) => o.id);
		expect(ids).toEqual(["r-bill"]);
	});
});

describe("the debt management plan in the controller (MR-480 to MR-483)", () => {
	const planAdmin = () => createMockDataSource({ as: "admin", now: demoNow, debts: "plan" });
	const emptyAdmin = () => createMockDataSource({ as: "admin", now: demoNow, debts: "list" });

	it("both people read the plan; the member can't open, save or end anything", async () => {
		const source = createMockDataSource({ as: "member", now: demoNow, debts: "plan" });
		const ctrl = await started(source);
		expect(ctrl.page()?.plan?.name).toBe("Example Credit Counseling");
		ctrl.openPlanSetUp();
		ctrl.openPlanEdit();
		ctrl.askEndPlan();
		await ctrl.endPlan();
		await ctrl.savePlan();
		expect(ctrl.planForm.value).toBeUndefined();
		expect(ctrl.confirmingEndPlan.value).toBe(false);
		expect(source.debtAudit()).toEqual([]);
	});

	it("sets up a plan: the form opens with focus on its heading, a blank name is said under the field, and a good one saves", async () => {
		const source = emptyAdmin();
		const ctrl = await started(source);
		ctrl.openPlanSetUp();
		expect(ctrl.planForm.value).toMatchObject({
			mode: "new",
			name: "",
			pulls: [{ choice: "" }, { choice: "" }],
		});
		expect(ctrl.focusTarget.value.id).toBe("plan-form-heading");
		await ctrl.savePlan();
		expect(ctrl.planForm.value?.errors.name).toBe("Type a name for this plan.");
		expect(ctrl.focusTarget.value.id).toBe("field:plan-name");
		expect(source.debtAudit()).toEqual([]);
		ctrl.setPlanField("name", "Example Credit Counseling");
		expect(ctrl.planForm.value?.errors).toEqual({});
		await ctrl.savePlan();
		expect(ctrl.planForm.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: "Saved." });
		expect(ctrl.page()?.plan?.name).toBe("Example Credit Counseling");
		expect(ctrl.focusTarget.value.id).toBe("status");
		// A plan is already there, so the set-up form no longer opens.
		ctrl.openPlanSetUp();
		expect(ctrl.planForm.value).toBeUndefined();
	});

	it("a bill picked for the plan is sent and shown as linked, and stays on the list when the plan is changed", async () => {
		const source = emptyAdmin();
		const ctrl = await started(source);
		ctrl.openPlanSetUp();
		await new Promise((resolve) => setTimeout(resolve, 0));
		const options = ctrl.linkOptions.value;
		expect(options).not.toBe("unread");
		if (options === "unread" || options === undefined) return;
		const first = options.at(0);
		expect(first).toBeDefined();
		ctrl.setPlanField("name", "Example Credit Counseling");
		ctrl.setPlanField("pull1", first?.id ?? "");
		await ctrl.savePlan();
		expect(ctrl.page()?.plan).toMatchObject({ billLinked: true });
		expect(ctrl.load.value.kind === "ready" && ctrl.load.value.response.planMeta?.recurringId).toBe(
			first?.id,
		);
		// Changing it: the form starts from the saved name and bill, and the picked bill is still on the list (it is the plan's own).
		ctrl.openPlanEdit();
		expect(ctrl.planForm.value).toMatchObject({
			mode: "edit",
			name: "Example Credit Counseling",
			pulls: [{ choice: first?.id }, { choice: "" }],
		});
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(JSON.stringify(ctrl.linkOptions.value)).toContain(first?.id ?? "?");
		ctrl.setPlanField("pull1", "");
		await ctrl.savePlan();
		expect(ctrl.page()?.plan?.billLinked).toBe(false);
	});

	it("two pulls added by the form become two bills, shown on the plan with their amounts and days, and end with it", async () => {
		const source = emptyAdmin();
		const ctrl = await started(source);
		ctrl.openPlanSetUp();
		await new Promise((resolve) => setTimeout(resolve, 0));
		ctrl.setPlanField("name", "Example Credit Counseling");
		for (const [field, value] of [
			["pull1", ADD_PULL],
			["amount1", "200"],
			["day1", "5"],
			["pull2", ADD_PULL],
			["amount2", "165.50"],
			["day2", "20"],
		] as const)
			ctrl.setPlanField(field, value);
		await ctrl.savePlan();
		expect(ctrl.page()?.plan?.pulls.map((p) => p.cents)).toEqual([20_000, 16_550]);
		expect(ctrl.page()?.plan?.pulls.at(0)?.text).toContain("on the 5th of every month");
		const bills = (await source.recurringSnapshot()).items.filter(
			(i) => i.name === "Example Credit Counseling",
		);
		expect(bills.map((b) => b.amountCents)).toEqual([-20_000, -16_550]);
		// A rule change on the Recurring page moves the plan's link to the new row.
		const [one] = bills;
		if (one === undefined) throw new Error("no bill was added");
		const changed = await source.saveRecurring({
			requestId: "mock-pull-change-1",
			id: one.id,
			basis: recurringBasis(one),
			name: one.name,
			amountCents: -21_000,
			kind: "fixed",
			schedule: { unit: "month", every: 1, day: 5, start: parseIsoDate("2027-01-05"), shift: "after" },
		});
		expect(changed).toMatchObject({ kind: "saved", change: "changed" });
		await ctrl.refresh();
		expect(ctrl.page()?.plan?.pulls.map((p) => p.cents)).toEqual([21_000, 16_550]);
		ctrl.openPlanEdit();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(ctrl.planForm.value?.pulls.map((p) => p.choice)).toEqual([
			changed.kind === "saved" ? changed.id : "",
			bills.at(1)?.id,
		]);
		ctrl.cancelPlanForm();
		ctrl.askEndPlan();
		await ctrl.endPlan();
		expect(ctrl.notice.value?.title).toBe("The plan has ended. Its bills ended today.");
	});

	it("a new pull that isn't right is said on its own field and nothing is sent", async () => {
		const source = emptyAdmin();
		const ctrl = await started(source);
		ctrl.openPlanSetUp();
		await new Promise((resolve) => setTimeout(resolve, 0));
		ctrl.setPlanField("name", "Example Credit Counseling");
		ctrl.setPlanField("pull2", ADD_PULL);
		ctrl.setPlanField("amount2", "0");
		ctrl.setPlanField("day2", "32");
		await ctrl.savePlan();
		expect(ctrl.planForm.value?.errors).toEqual({
			pullAmount2: "Enter an amount more than $0.00.",
			pullDay2: "Enter a day from 1 to 31.",
		});
		expect(ctrl.focusTarget.value.id).toBe("field:plan-pullAmount2");
		expect(source.debtAudit()).toEqual([]);
		ctrl.setPlanField("day2", "3");
		expect(ctrl.planForm.value?.errors).toEqual({ pullAmount2: "Enter an amount more than $0.00." });
	});

	it("the rollover order starts at smallest balance, is sent with the plan, is read back when changing it, and ignores a word it doesn't know", async () => {
		const source = emptyAdmin();
		const ctrl = await started(source);
		ctrl.openPlanSetUp();
		expect(ctrl.planForm.value?.rolloverOrder).toBe("smallest_balance");
		ctrl.setPlanField("name", "Example Credit Counseling");
		ctrl.setPlanField("rolloverOrder", "highest_rate");
		expect(ctrl.planForm.value?.rolloverOrder).toBe("highest_rate");
		ctrl.setPlanField("rolloverOrder", "largest_balance");
		expect(ctrl.planForm.value?.rolloverOrder).toBe("highest_rate");
		await ctrl.savePlan();
		expect(ctrl.page()?.plan).toMatchObject({ rolloverOrder: "highest_rate" });
		expect(ctrl.load.value.kind === "ready" && ctrl.load.value.response.snapshot.plan?.rolloverOrder).toBe(
			"highest_rate",
		);
		ctrl.openPlanEdit();
		expect(ctrl.planForm.value?.rolloverOrder).toBe("highest_rate");
		ctrl.setPlanField("rolloverOrder", "smallest_balance");
		await ctrl.savePlan();
		expect(ctrl.page()?.plan?.rolloverOrder).toBe("smallest_balance");
	});

	it("a retry of a plan save that never got an answer reuses its request id and writes once", async () => {
		const source = emptyAdmin();
		const seen: string[] = [];
		let first = true;
		const ctrl = await started({
			...source,
			addDebtPlan: (body) => {
				seen.push(body.requestId);
				if (first) {
					first = false;
					return Promise.reject(new DataSourceError("Couldn't reach the server."));
				}
				return source.addDebtPlan(body);
			},
		});
		ctrl.openPlanSetUp();
		ctrl.setPlanField("name", "Example Credit Counseling");
		await ctrl.savePlan();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", title: "Couldn't reach the server." });
		expect(ctrl.planForm.value).toBeDefined();
		await ctrl.savePlan();
		expect(seen[1]).toBe(seen[0]);
		expect(source.debtAudit()).toHaveLength(1);
	});

	it("a refusal on the name or bill lands on its field; a refusal with no field is the notice", async () => {
		const source = emptyAdmin();
		const ctrl = await started({
			...source,
			addDebtPlan: () =>
				Promise.resolve({
					result: "refused",
					message: "Some of what you entered needs another look.",
					errors: { recurring: "A debt already uses that payment." },
					first: "recurring",
				}),
		});
		ctrl.openPlanSetUp();
		ctrl.setPlanField("name", "Example Credit Counseling");
		await ctrl.savePlan();
		expect(ctrl.planForm.value?.errors.recurring).toBe("A debt already uses that payment.");
		expect(ctrl.focusTarget.value.id).toBe("field:plan-recurring");
		const loose = await started({
			...source,
			addDebtPlan: () =>
				Promise.resolve({ result: "refused", message: "There is already a plan.", errors: {}, first: null }),
		});
		loose.openPlanSetUp();
		loose.setPlanField("name", "X");
		await loose.savePlan();
		expect(loose.notice.value).toMatchObject({ kind: "refused", title: "There is already a plan." });
		expect(loose.focusTarget.value.id).toBe("status");
	});

	it("cancelling the plan form puts focus back on the button that opened it", async () => {
		const ctrl = await started(planAdmin());
		ctrl.openPlanEdit();
		ctrl.cancelPlanForm();
		expect(ctrl.planForm.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("plan-change");
		const none = await started(emptyAdmin());
		none.openPlanSetUp();
		none.cancelPlanForm();
		expect(none.focusTarget.value.id).toBe("plan-set-up");
	});

	it("opening a debt form closes the plan form, and the other way round", async () => {
		const ctrl = await started(planAdmin());
		ctrl.openPlanEdit();
		ctrl.openAdd();
		expect(ctrl.planForm.value).toBeUndefined();
		expect(ctrl.form.value).toBeDefined();
		ctrl.openPlanEdit();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.planForm.value).toBeDefined();
	});

	it("ending asks first, and a refusal while a debt is open says so; paying every debt off lets it end", async () => {
		const source = planAdmin();
		const ctrl = await started(source);
		ctrl.askEndPlan();
		expect(ctrl.confirmingEndPlan.value).toBe(true);
		expect(ctrl.focusTarget.value.id).toBe("plan-end-keep");
		await ctrl.endPlan();
		expect(ctrl.notice.value).toMatchObject({
			kind: "refused",
			title: "To end the plan, mark every debt in it paid off first.",
		});
		expect(ctrl.confirmingEndPlan.value).toBe(false);
		ctrl.askEndPlan();
		ctrl.cancelEndPlan();
		expect(ctrl.confirmingEndPlan.value).toBe(false);
		expect(ctrl.focusTarget.value.id).toBe("plan-end");
		for (const id of ["debt-007", "debt-008", "debt-009"]) {
			ctrl.askPaidOff(id);
			await ctrl.markPaidOff(id);
		}
		expect(ctrl.page()?.plan?.canEnd).toBe(true);
		ctrl.askEndPlan();
		await ctrl.endPlan();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: "The plan has ended." });
		expect(ctrl.page()?.plan).toBeNull();
	});

	it("a retry of an end press that never got an answer reuses its request id", async () => {
		const source = planAdmin();
		const ctrl0 = await started(source);
		for (const id of ["debt-007", "debt-008", "debt-009"]) await ctrl0.markPaidOff(id);
		const seen: string[] = [];
		let first = true;
		const ctrl = await started({
			...source,
			endDebtPlan: (id, body) => {
				seen.push(body.requestId);
				if (first) {
					first = false;
					return Promise.reject(new DataSourceError("Couldn't reach the server."));
				}
				return source.endDebtPlan(id, body);
			},
		});
		await ctrl.endPlan();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem" });
		await ctrl.endPlan();
		expect(seen[1]).toBe(seen[0]);
		expect(ctrl.notice.value).toMatchObject({ kind: "saved" });
	});

	it("ticking In the plan on a debt form takes only a card or a loan, clears the bill and sends the plan with the debt", async () => {
		const source = planAdmin();
		const bodies: { planId?: string | null | undefined; recurringId?: string | null | undefined }[] = [];
		const ctrl = await started({
			...source,
			addDebt: (body) => {
				bodies.push({ planId: body.planId, recurringId: body.recurringId });
				return source.addDebt(body);
			},
		});
		ctrl.openAdd();
		ctrl.setField("kind", "promo_purchase");
		ctrl.setField("recurringId", "recurring-004");
		ctrl.setField("inPlan", true);
		// The kind went back to a card and the own bill was dropped.
		expect(ctrl.form.value?.input).toMatchObject({ kind: "revolving", inPlan: true, recurringId: "" });
		ctrl.setField("name", "Plan Card");
		ctrl.setField("balanceText", "500");
		ctrl.setField("aprText", "0");
		ctrl.setField("minimumText", "25");
		await ctrl.save();
		const planId = ctrl.page()?.plan?.id;
		expect(bodies).toEqual([{ planId, recurringId: null }]);
		expect(ctrl.page()?.plan?.debts.map((d) => d.name)).toContain("Plan Card");
		// Taking it out sends no plan, and the typed rate and amount stay.
		const row =
			ctrl.load.value.kind === "ready"
				? ctrl.load.value.response.snapshot.debts.find((d) => d.name === "Plan Card")
				: undefined;
		ctrl.openEdit(row?.id ?? "");
		expect(ctrl.form.value?.input).toMatchObject({ inPlan: true, aprText: "0", minimumText: "25.00" });
		ctrl.setField("inPlan", false);
		await ctrl.save();
		expect(ctrl.page()?.plan?.debts.map((d) => d.name)).not.toContain("Plan Card");
	});

	it("a save ticked into a plan that is no longer active is refused with the stale notice and reads the list again, never saved outside the plan", async () => {
		const source = planAdmin();
		let planEnded = false;
		const writes: string[] = [];
		const ctrl = await started({
			...source,
			debts: (extra) =>
				source
					.debts(extra)
					.then((r) =>
						planEnded ? { ...r, snapshot: { ...r.snapshot, plan: undefined }, planMeta: null } : r,
					),
			addDebt: (body) => {
				writes.push("add");
				return source.addDebt(body);
			},
		});
		ctrl.openAdd();
		ctrl.setField("inPlan", true);
		ctrl.setField("name", "Plan Card");
		ctrl.setField("balanceText", "500");
		ctrl.setField("aprText", "0");
		ctrl.setField("minimumText", "25");
		planEnded = true;
		await ctrl.refresh();
		expect(ctrl.page()?.plan).toBeNull();
		await ctrl.save();
		expect(writes).toEqual([]);
		expect(ctrl.notice.value).toMatchObject({ kind: "stale", title: W.planGone });
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("a debt form for a store deal ticked into the plan is refused on the plan field with focus on its box", async () => {
		const source = planAdmin();
		const ctrl = await started(source);
		ctrl.openAdd();
		ctrl.setField("inPlan", true);
		// Force a kind the plan can't take, as a stale form might (the select only offers cards and loans).
		ctrl.setField("kind", "informal");
		ctrl.setField("name", "Owed");
		ctrl.setField("balanceText", "100");
		await ctrl.save();
		expect(ctrl.form.value?.errors.plan).toBe(
			"Only a credit card or a loan with an end day can be in a debt management plan.",
		);
		expect(ctrl.focusTarget.value.id).toBe("field:plan");
	});

	it("the debt form's own error on a plan field the server refused goes to the box", async () => {
		const source = planAdmin();
		const ctrl = await started({
			...source,
			addDebt: () =>
				Promise.resolve({
					result: "refused",
					message: "Some of what you entered needs another look.",
					errors: { plan: "That plan has ended, so no debt can be put in it." },
					first: "plan",
				}),
		});
		ctrl.openAdd();
		ctrl.setField("inPlan", true);
		ctrl.setField("name", "Plan Card");
		ctrl.setField("balanceText", "500");
		ctrl.setField("aprText", "0");
		ctrl.setField("minimumText", "25");
		await ctrl.save();
		expect(ctrl.form.value?.errors.plan).toBe("That plan has ended, so no debt can be put in it.");
		expect(ctrl.focusTarget.value.id).toBe("field:plan");
	});
});

describe("a debt's tag in the controller (MR-484 to MR-487)", () => {
	const planAdmin = () => createMockDataSource({ as: "admin", now: demoNow, debts: "plan" });
	const pay = (source: DataSource, note: string, amountText: string, requestId: string) =>
		source.addTransaction({
			direction: "out",
			amountText,
			note,
			date: "2026-12-03",
			envelopeId: "",
			private: false,
			requestId,
		});
	const owedOf = (ctrl: Awaited<ReturnType<typeof started>>, name: string): string | undefined =>
		ctrl.page()?.active.find((r) => r.name === name)?.balanceText;

	it("the plan household's debts carry tags; the card says so, with the balance line and a line on what the tag does", async () => {
		const ctrl = await started(planAdmin());
		const row = ctrl.page()?.active.find((r) => r.name === "Sample Store Card");
		expect(row).toMatchObject({
			tagText: "#storecard",
			asOfText: "Balance as of Dec 1, 2026 plus tagged Ledger lines",
		});
		expect(ctrl.page()?.active.find((r) => r.name === "Example Card")?.tagText).toBe("");
	});

	it("a tag typed in the add form is saved, shown, and a word that means something else is said under the field", async () => {
		const ctrl = await started(admin());
		ctrl.openAdd();
		fillCard(ctrl);
		ctrl.setField("tag", "groceries");
		await ctrl.save();
		expect(ctrl.form.value?.errors.tag).toBe(
			"#groceries is already an envelope's tag, and that meaning stays. Pick another word.",
		);
		expect(ctrl.focusTarget.value.id).toBe("field:tag");
		// Typing in the field takes its mistake away; a free word saves.
		ctrl.setField("tag", "Brand-New");
		expect(ctrl.form.value?.errors.tag).toBeUndefined();
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved" });
		expect(ctrl.page()?.active.find((r) => r.name === "Test Card")?.tagText).toBe("#brand-new");
	});

	it("a tag already on another debt is refused from the server's check too", async () => {
		const ctrl = await started(planAdmin());
		ctrl.openAdd();
		fillCard(ctrl);
		ctrl.setField("tag", "storecard");
		await ctrl.save();
		expect(ctrl.form.value?.errors.tag).toBe("Another debt already uses #storecard. Pick another word.");
	});

	it("the change form starts from the tag, and a debt can keep its own tag", async () => {
		const ctrl = await started(planAdmin());
		const id = ctrl.page()?.active.find((r) => r.name === "Sample Medical Card")?.id ?? "";
		ctrl.openEdit(id);
		expect(ctrl.form.value?.input.tag).toBe("medicalcard");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved" });
		expect(ctrl.page()?.active.find((r) => r.id === id)?.tagText).toBe("#medicalcard");
	});

	it("the family loan takes a tag like any other debt, and its card says so", async () => {
		const ctrl = await started(admin());
		const loan = ctrl.page()?.active.find((r) => r.tracksFamilyLoan);
		ctrl.openEdit(loan?.id ?? "");
		ctrl.setField("tag", "relative");
		await ctrl.save();
		expect(ctrl.form.value).toBeUndefined();
		const after = ctrl.page()?.active.find((r) => r.tracksFamilyLoan);
		expect(after?.tagText).toBe("#relative");
		expect(after?.tagHelp).toContain("never twice");
	});

	it("one payment tagged in the Ledger lowers each debt it names, and the plan's date moves", async () => {
		const source = planAdmin();
		const ctrl = await started(source);
		const owedBefore = owedOf(ctrl, "Sample Store Card");
		const before = ctrl.page()?.plan?.months;
		// The balance was typed on Dec 1; a line on today (Dec 3) counts.
		const saved = await pay(source, "Agency #storecard:1200 #medicalcard", "2000.00", "tag-pay-1");
		expect(saved.ok, JSON.stringify(saved)).toBe(true);
		await ctrl.refresh();
		expect(owedBefore).toBe("$3,200.00");
		expect(owedOf(ctrl, "Sample Store Card")).toBe("$2,000.00");
		expect(owedOf(ctrl, "Sample Medical Card")).toBe("$700.00");
		expect(ctrl.page()?.plan?.months).toBeLessThan(before ?? 0);
	});

	it("a split that doesn't add up is refused by the Ledger and moves nothing", async () => {
		const source = planAdmin();
		const ctrl = await started(source);
		const saved = await pay(source, "Too much #storecard:1500 #medicalcard:1500", "2000.00", "tag-pay-2");
		expect(saved.ok).toBe(false);
		await ctrl.refresh();
		expect(owedOf(ctrl, "Sample Store Card")).toBe("$3,200.00");
	});
});

describe("the managed box with no plan yet (MR-508)", () => {
	it("asks for the plan's name, and Save sets the plan up and puts the card in it", async () => {
		const source = createMockDataSource({ as: "admin", now: demoNow, debts: "empty" });
		const ctrl = await started(source);
		ctrl.openAdd();
		fillCard(ctrl);
		ctrl.setField("inPlan", true);
		expect(ctrl.form.value?.namingPlan).toBe(true);
		await ctrl.save();
		expect(ctrl.form.value?.errors.planName).toBe("Type a name for this plan.");
		expect(ctrl.focusTarget.value.id).toBe("field:planName");
		expect(source.debtAudit()).toEqual([]);
		ctrl.setField("planName", "Example Credit Counseling");
		ctrl.setField("agencyDayText", "12");
		await ctrl.save();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.page()?.plan).toMatchObject({ name: "Example Credit Counseling" });
		expect(ctrl.page()?.active.at(0)).toMatchObject({
			planText: "In the Example Credit Counseling plan",
			agencyText: "The agency pays this on the 12th of each month.",
		});
	});
});
