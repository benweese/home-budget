import { demoNow } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createDebtsController } from "../src/pages/debts/debts-controller.ts";
import { DEBTS_WORDS as W } from "../src/pages/debts/debts-words.ts";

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
