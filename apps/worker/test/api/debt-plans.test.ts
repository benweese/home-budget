import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import {
	DEBT_PLAN_STALE_BILL_ENDED_WORDS,
	debtPlanWriteResultSchema,
	debtsResponseSchema,
	debtWriteResultSchema,
	recurringSaveResultSchema,
	type DebtPlanWriteResult,
	type DebtsResponse,
	type DebtWriteResult,
} from "@home-budget/core/wire";
import { sha256 } from "../../src/api/sha256.ts";
import { endPlan as endPlanWrite } from "../../src/api/debt-plan-writes.ts";
import { createDb } from "../../src/db/index.ts";
import { call, refused, seedApi, type Who } from "./helpers.ts";

seedApi();

// One database for the file and at most one active plan at a time, so these run in order: set up, enrol, change, pay off, end.
const TODAY = "2026-12-03";
let made = 0;
const requestId = (): string => `plan-request-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const count = async (table: string, where = "1 = 1"): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{ n: number }>())?.n ?? -1;

const read = async (as: Who = "gomez"): Promise<DebtsResponse> => {
	const res = await call("/api/debts", { as });
	expect(res.status).toBe(200);
	return debtsResponseSchema.parse(await res.json());
};
const send = (as: Who, method: string, path: string, body: unknown) => call(path, { as, method, body });
const planAnswer = async (res: Response): Promise<DebtPlanWriteResult> => {
	expect(res.status).toBe(200);
	return debtPlanWriteResultSchema.parse(await res.json());
};
const debtAnswer = async (res: Response): Promise<DebtWriteResult> => {
	expect(res.status).toBe(200);
	return debtWriteResultSchema.parse(await res.json());
};

const createPlan = (body: object = {}, id = requestId(), as: Who = "gomez") =>
	send(as, "POST", "/api/debts/plan", { requestId: id, name: "Example Credit Counseling", ...body });
const editPlan = (planId: string, basis: string, body: object = {}, id = requestId(), now?: string) =>
	call(`/api/debts/plan/${planId}`, {
		as: "gomez",
		method: "PATCH",
		...(now === undefined ? {} : { now }),
		body: { requestId: id, basis, name: "Example Credit Counseling", ...body },
	});
// A later moment moves a row's `updated_at`, so a page read before it holds a basis that is out of date.
const LATER = "2026-12-03T15:01:00Z";
const endPlan = (planId: string, basis: string, id = requestId(), as: Who = "gomez") =>
	send(as, "POST", `/api/debts/plan/${planId}/end`, { requestId: id, basis });

const CARD = {
	name: "Plan Card",
	kind: "revolving" as const,
	balanceCents: 50_000,
	aprBp: 899,
	minimumCents: 2_500,
};
const LOAN = {
	name: "Plan Loan",
	kind: "installment" as const,
	balanceCents: 90_000,
	aprBp: 0,
	minimumCents: 5_000,
	endDate: "2028-01-01",
};
const addDebt = (debt: object, extra: object = {}, id = requestId()) =>
	send("gomez", "POST", "/api/debts", { requestId: id, debt, ...extra });
const editDebt = (
	id: string,
	basis: string,
	debt: object,
	extra: object = {},
	reqId = requestId(),
	now?: string,
) =>
	call(`/api/debts/${id}`, {
		as: "gomez",
		method: "PATCH",
		...(now === undefined ? {} : { now }),
		body: { requestId: reqId, basis, debt, ...extra },
	});
const payOff = (id: string, basis: string) =>
	send("gomez", "POST", `/api/debts/${id}/paid-off`, { requestId: requestId(), basis });

const planBasis = async (): Promise<string> => {
	const meta = (await read()).planMeta;
	if (meta === null) throw new Error("no plan");
	return meta.basis;
};
const basisOf = async (id: string): Promise<string> => {
	const meta = (await read()).meta[id];
	if (meta === undefined) throw new Error(`no meta ${id}`);
	return meta.basis;
};
const saved = async (res: Response): Promise<string> => {
	const result = await debtAnswer(res);
	if (result.result !== "saved") throw new Error(`not saved: ${JSON.stringify(result)}`);
	return result.debtId;
};

let items = 0;
const bill = async (
	schedule: object = { unit: "month", every: 1, day: 10, start: "2026-10-10", shift: "none" },
) => {
	items += 1;
	const res = await call("/api/recurring", {
		as: "gomez",
		method: "POST",
		body: {
			requestId: `plan-bill-${String(items).padStart(4, "0")}`,
			name: `Plan payment ${String(items)}`,
			amountCents: -30_000,
			kind: "fixed",
			schedule,
		},
	});
	const result = recurringSaveResultSchema.parse(await res.json());
	if (result.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(result)}`);
	return result.id;
};
const recurringRow = async (id: string) =>
	(await rows(`SELECT end_date, archived_at FROM recurring WHERE id = '${id}'`)).at(0);

describe("who may reach the plan's routes", () => {
	test("a member is refused before the body is read, and nothing is written", async () => {
		const before = await count("audit_log");
		for (const [method, path] of [
			["POST", "/api/debts/plan"],
			["PATCH", "/api/debts/plan/debt-plan-x"],
			["POST", "/api/debts/plan/debt-plan-x/end"],
		] as const) {
			expect((await refused(await send("morticia", method, path, { nonsense: true }))).status).toBe(403);
		}
		expect(await count("audit_log")).toBe(before);
		expect(await count("debt_plans")).toBe(0);
	});

	test("nobody signed in gets 401", async () => {
		expect((await call("/api/debts/plan", { method: "POST", body: {} })).status).toBe(401);
	});

	test("a body that isn't the shape is a 400: extra keys, no name, a blank bill id", async () => {
		for (const body of [
			{ name: "x" },
			{ requestId: "r", name: "x", status: "ended" },
			{ requestId: "r", name: "x", recurringId: "" },
			{ requestId: "r", name: "x", rolloverOrder: "largest_balance" },
		]) {
			expect((await send("gomez", "POST", "/api/debts/plan", body)).status).toBe(400);
		}
	});
});

describe("with no plan", () => {
	test("both people read a page with no plan section and no plan meta", async () => {
		for (const as of ["gomez", "morticia"] as const) {
			const response = await read(as);
			expect(response.page.plan).toBeNull();
			expect(response.planMeta).toBeNull();
			expect(response.snapshot.plan).toBeUndefined();
		}
	});

	test("a debt can't be put in a plan that isn't there", async () => {
		const result = await debtAnswer(await addDebt(CARD, { planId: "debt-plan-nope" }));
		expect(result).toMatchObject({
			result: "refused",
			first: "plan",
			errors: { plan: "That plan is not there any more." },
		});
		expect(await count("debts", "name = 'Plan Card'")).toBe(0);
	});

	test("a plan that isn't there is gone, for a change and for ending", async () => {
		expect(await planAnswer(await editPlan("debt-plan-nope", "x"))).toMatchObject({ result: "gone" });
		expect(await planAnswer(await endPlan("debt-plan-nope", "x"))).toMatchObject({ result: "gone" });
	});
});

describe("POST /api/debts/plan", () => {
	test("refuses a blank name and a name over 60 characters, in words, and writes nothing", async () => {
		const blank = await planAnswer(await createPlan({ name: "   " }));
		expect(blank).toMatchObject({
			result: "refused",
			first: "name",
			errors: { name: "Type a name for this plan." },
		});
		const long = await planAnswer(await createPlan({ name: "x".repeat(61) }));
		expect(long).toMatchObject({ result: "refused", first: "name" });
		expect(await count("debt_plans")).toBe(0);
	});

	test("refuses a bill that isn't there, a paycheck and money coming in", async () => {
		const gone = await planAnswer(await createPlan({ recurringId: "recurring-nope" }));
		expect(gone).toMatchObject({ result: "refused", first: "recurring" });
		// recurring-001 is Gomez's dividends, a paycheck.
		const paycheck = await planAnswer(await createPlan({ recurringId: "recurring-001" }));
		expect(paycheck).toMatchObject({ result: "refused", first: "recurring" });
		expect(await count("debt_plans")).toBe(0);
	});

	test("sets up the plan: saved, trimmed, with a content-free audit line that names no plan and no amount", async () => {
		const reqId = requestId();
		const result = await planAnswer(await createPlan({ name: "  Example Credit Counseling  " }, reqId));
		expect(result.result).toBe("saved");
		if (result.result !== "saved") return;
		expect(result.planId).toBe(`debt-plan-${reqId}`);
		const row = (await rows(`SELECT * FROM debt_plans WHERE id = '${result.planId}'`)).at(0);
		expect(row).toMatchObject({
			name: "Example Credit Counseling",
			status: "active",
			ended_at: null,
			recurring_id: null,
			created_by: "gomez",
		});
		const line = (
			await rows(`SELECT * FROM audit_log WHERE table_name = 'debt_plans' AND record_id = '${result.planId}'`)
		).at(0);
		expect(line).toMatchObject({ action: "create", actor_id: "gomez", actor_kind: "person" });
		expect(String(line?.["after"])).not.toContain("Example Credit Counseling");
		expect(String(line?.["after"])).not.toMatch(/"name"/);
		expect(JSON.parse(String(line?.["after"]))).toMatchObject({
			status: "active",
			recurringId: null,
			rolloverOrder: "smallest_balance",
			requestId: reqId,
		});
		// Nothing said about the order: the plan rolls the smallest balance first, as plans always did.
		expect(row).toMatchObject({ rollover_order: "smallest_balance" });
		expect((await read()).snapshot.plan?.rolloverOrder).toBe("smallest_balance");
		// A request that never named the order hashes as it always did, so a retry from before this setting still replays.
		const hash = await sha256(JSON.stringify(["plan-add", "  Example Credit Counseling  ", null]));
		expect(JSON.parse(String(line?.["after"]))).toMatchObject({ request: hash });
	});

	test("a repeat of the same press gets the first answer and writes nothing; another name under the same id is a 409", async () => {
		const first = (await rows("SELECT id FROM debt_plans")).at(0);
		const reqId = `plan-request-${String(made).padStart(4, "0")}`;
		const lines = await count("audit_log", "table_name = 'debt_plans'");
		const again = await planAnswer(await createPlan({ name: "  Example Credit Counseling  " }, reqId));
		expect(again).toMatchObject({ result: "saved", planId: first?.["id"] });
		expect(await count("audit_log", "table_name = 'debt_plans'")).toBe(lines);
		expect(await count("debt_plans")).toBe(1);
		const other = await send("gomez", "POST", "/api/debts/plan", {
			requestId: reqId,
			name: "Something else",
		});
		expect((await refused(other)).status).toBe(409);
	});

	test("both people read the plan after it is set up, with the same snapshot and plan section", async () => {
		const admin = await read("gomez");
		const member = await read("morticia");
		expect(admin.snapshot.plan).toMatchObject({
			name: "Example Credit Counseling",
			status: "active",
			billLinked: false,
		});
		expect(member.snapshot).toEqual(admin.snapshot);
		expect(member.page.plan).toEqual(admin.page.plan);
		expect(admin.page.plan).toMatchObject({ state: "none", canEnd: true, billLinked: false });
		expect(admin.page.canEdit).toBe(true);
		expect(member.page.canEdit).toBe(false);
		expect(admin.planMeta?.recurringId).toBeNull();
	});

	test("only one plan is active: a second set-up is refused in words and writes nothing", async () => {
		const result = await planAnswer(await createPlan({ name: "Another Plan" }));
		expect(result).toMatchObject({
			result: "refused",
			first: null,
			message: "There is already a debt management plan. End it before setting up another.",
		});
		expect(await count("debt_plans")).toBe(1);
	});
});

describe("putting debts in the plan", () => {
	test("a card and a loan are enrolled at the rate and amount typed, and the plan's words follow", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		const cardId = await saved(await addDebt(CARD, { planId }));
		await saved(await addDebt(LOAN, { planId }));
		const response = await read();
		const card = response.snapshot.debts.find((d) => d.id === cardId);
		expect(card).toMatchObject({ planId, aprBp: 899, minimumCents: 2_500 });
		expect(response.page.plan).toMatchObject({ state: "paid_off", paymentCents: 7_500, canEnd: false });
		expect(response.page.plan?.debts.map((d) => d.name).sort()).toEqual(["Plan Card", "Plan Loan"]);
		expect(response.page.active.find((r) => r.id === cardId)?.planText).toBe(
			"In the Example Credit Counseling plan",
		);
		const line = (
			await rows(`SELECT after FROM audit_log WHERE table_name = 'debts' AND record_id = '${cardId}'`)
		).at(0);
		expect(JSON.parse(String(line?.["after"]))).toMatchObject({ planId });
	});

	test("a rate of 0 is fine for an enrolled debt", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		const id = await saved(await addDebt({ ...CARD, name: "Zero Rate Card", aprBp: 0 }, { planId }));
		expect((await read()).snapshot.debts.find((d) => d.id === id)?.aprBp).toBe(0);
	});

	test("refuses a kind that can't be enrolled, with the words on the plan field, and writes nothing", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		const before = await count("debts");
		for (const debt of [
			{
				name: "Store Deal",
				kind: "promo_purchase",
				balanceCents: 10_000,
				aprBp: 0,
				minimumCents: 500,
				promoDeadline: "2027-06-01",
			},
			{ name: "Owed", kind: "informal", balanceCents: 10_000, minimumCents: 0 },
			{ name: "Fixed", kind: "fixed_term", balanceCents: 10_000, minimumCents: 500, endDate: "2027-06-01" },
			{ name: "Payment Plan", kind: "managed_plan", balanceCents: 10_000, minimumCents: 500 },
		]) {
			const result = await debtAnswer(await addDebt(debt, { planId }));
			expect(result, debt.kind).toMatchObject({
				result: "refused",
				first: "plan",
				errors: { plan: "Only a credit card or a loan with an end day can be in a debt management plan." },
			});
		}
		expect(await count("debts")).toBe(before);
	});

	test("refuses an enrolled debt that also has a bill of its own, in words", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		const billId = await bill();
		const result = await debtAnswer(
			await addDebt({ ...CARD, name: "Own Bill Card" }, { planId, recurringId: billId }),
		);
		expect(result).toMatchObject({
			result: "refused",
			first: "recurring",
			errors: {
				recurring: "A debt in the plan is paid through the plan's bill. Take off its own payment link.",
			},
		});
		expect(await count("debts", "name = 'Own Bill Card'")).toBe(0);
	});

	test("an outside debt with its own bill can still be enrolled only after the link is taken off, in the same change", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		const billId = await bill();
		const outside = await saved(
			await addDebt({ ...CARD, name: "Outside With Bill" }, { recurringId: billId }),
		);
		// Enrolling while it keeps its bill is refused; sending the unlink with it works, and frees the bill.
		const keep = await debtAnswer(
			await editDebt(outside, await basisOf(outside), { ...CARD, name: "Outside With Bill" }, { planId }),
		);
		expect(keep).toMatchObject({ result: "refused", first: "recurring" });
		const both = await debtAnswer(
			await editDebt(
				outside,
				await basisOf(outside),
				{ ...CARD, name: "Outside With Bill" },
				{ planId, recurringId: null },
			),
		);
		expect(both.result).toBe("saved");
		const row = (await rows(`SELECT plan_id, recurring_id FROM debts WHERE id = '${outside}'`)).at(0);
		expect(row).toEqual({ plan_id: planId, recurring_id: null });
		// Taking it out of the plan leaves the typed rate and amount, and it may link a bill again.
		const out = await debtAnswer(
			await editDebt(
				outside,
				await basisOf(outside),
				{ ...CARD, name: "Outside With Bill" },
				{ planId: null, recurringId: billId },
			),
		);
		expect(out.result).toBe("saved");
		expect(
			(
				await rows(`SELECT plan_id, recurring_id, apr_bp, minimum_cents FROM debts WHERE id = '${outside}'`)
			).at(0),
		).toEqual({
			plan_id: null,
			recurring_id: billId,
			apr_bp: 899,
			minimum_cents: 2_500,
		});
	});

	test("an edit that says nothing about the plan keeps it; null takes the debt out", async () => {
		const response = await read();
		const id = response.snapshot.debts.find((d) => d.name === "Plan Loan")?.id ?? "";
		const planId = response.snapshot.plan?.id ?? "";
		const kept = await debtAnswer(await editDebt(id, await basisOf(id), { ...LOAN, minimumCents: 6_000 }));
		expect(kept.result).toBe("saved");
		expect((await rows(`SELECT plan_id, minimum_cents FROM debts WHERE id = '${id}'`)).at(0)).toEqual({
			plan_id: planId,
			minimum_cents: 6_000,
		});
		const out = await debtAnswer(
			await editDebt(id, await basisOf(id), { ...LOAN, minimumCents: 6_000 }, { planId: null }),
		);
		expect(out.result).toBe("saved");
		expect((await rows(`SELECT plan_id FROM debts WHERE id = '${id}'`)).at(0)).toEqual({ plan_id: null });
		const back = await debtAnswer(
			await editDebt(id, await basisOf(id), { ...LOAN, minimumCents: 5_000 }, { planId }),
		);
		expect(back.result).toBe("saved");
	});

	test("changing an enrolled debt to a kind the plan can't take is refused", async () => {
		const id = (await read()).snapshot.debts.find((d) => d.name === "Plan Card")?.id ?? "";
		const result = await debtAnswer(
			await editDebt(id, await basisOf(id), {
				name: "Plan Card",
				kind: "managed_plan",
				balanceCents: 50_000,
				minimumCents: 2_500,
			}),
		);
		expect(result).toMatchObject({ result: "refused", first: "plan" });
	});

	test("a stale change to an enrolled debt writes nothing, as for any debt", async () => {
		const id = (await read()).snapshot.debts.find((d) => d.name === "Plan Card")?.id ?? "";
		const basis = await basisOf(id);
		await saved(await editDebt(id, basis, { ...CARD, minimumCents: 2_600 }, {}, requestId(), LATER));
		const stale = await debtAnswer(await editDebt(id, basis, { ...CARD, minimumCents: 2_700 }));
		expect(stale.result).toBe("stale");
		expect((await rows(`SELECT minimum_cents FROM debts WHERE id = '${id}'`)).at(0)).toEqual({
			minimum_cents: 2_600,
		});
	});

	test("the plan's payment is the sum of the amounts, and extra money does not move the plan's date", async () => {
		const plain = await read();
		const rich = debtsResponseSchema.parse(
			await (await call("/api/debts?extra=500000", { as: "gomez" })).json(),
		);
		expect(plain.page.plan?.paymentCents).toBe(
			plain.snapshot.debts
				.filter((d) => d.planId !== undefined && d.status === "active")
				.reduce((sum, d) => sum + d.minimumCents, 0),
		);
		expect(rich.page.plan).toEqual(plain.page.plan);
	});

	test("both people see the enrolled debts the same way", async () => {
		const admin = await read("gomez");
		const member = await read("morticia");
		expect(member.page.active).toEqual(admin.page.active);
		expect(member.page.plan).toEqual(admin.page.plan);
	});
});

describe("PATCH /api/debts/plan/:id", () => {
	test("renames the plan in place; the audit line is content-free", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		const result = await planAnswer(await editPlan(planId, await planBasis(), { name: " Renamed Plan " }));
		expect(result).toMatchObject({ result: "saved", planId });
		expect((await rows(`SELECT name FROM debt_plans WHERE id = '${planId}'`)).at(0)).toEqual({
			name: "Renamed Plan",
		});
		const lines = await rows(
			`SELECT before, after FROM audit_log WHERE table_name = 'debt_plans' AND action = 'update' AND record_id = '${planId}'`,
		);
		expect(lines).toHaveLength(1);
		expect(JSON.stringify(lines)).not.toContain("Renamed Plan");
		expect(JSON.parse(String(lines[0]?.["before"]))).toEqual({
			status: "active",
			recurringId: null,
			secondRecurringId: null,
			rolloverOrder: "smallest_balance",
		});
		await planAnswer(await editPlan(planId, await planBasis(), { name: "Example Credit Counseling" }));
	});

	test("picks the rollover order, keeps it when the body says nothing, and both people read it", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		const set = await planAnswer(
			await editPlan(planId, await planBasis(), { rolloverOrder: "highest_rate" }),
		);
		expect(set).toMatchObject({ result: "saved", planId });
		expect((await rows(`SELECT rollover_order FROM debt_plans WHERE id = '${planId}'`)).at(0)).toEqual({
			rollover_order: "highest_rate",
		});
		for (const who of ["gomez", "morticia"] as const) {
			const response = await read(who);
			expect(response.snapshot.plan?.rolloverOrder).toBe("highest_rate");
			expect(response.page.plan?.rolloverOrder).toBe("highest_rate");
		}
		await planAnswer(await editPlan(planId, await planBasis(), { name: "Example Credit Counseling" }));
		expect((await read()).snapshot.plan?.rolloverOrder).toBe("highest_rate");
		const line = (
			await rows(
				`SELECT before, after FROM audit_log WHERE table_name = 'debt_plans' AND action = 'update' AND record_id = '${planId}' ORDER BY at DESC, id DESC LIMIT 2`,
			)
		).at(1);
		expect(JSON.parse(String(line?.["before"]))).toMatchObject({ rolloverOrder: "smallest_balance" });
		expect(JSON.parse(String(line?.["after"]))).toMatchObject({ rolloverOrder: "highest_rate" });
		await planAnswer(await editPlan(planId, await planBasis(), { rolloverOrder: "smallest_balance" }));
		expect((await read()).snapshot.plan?.rolloverOrder).toBe("smallest_balance");
	});

	test("links one bill, keeps it when the body says nothing, and unlinks it on null", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		const billId = await bill();
		await planAnswer(await editPlan(planId, await planBasis(), { recurringId: billId }));
		const linked = await read();
		expect(linked.planMeta?.recurringId).toBe(billId);
		expect(linked.page.plan).toMatchObject({
			billLinked: true,
			billText: "One bill on the Recurring items list takes this plan's money from checking.",
		});
		expect(linked.snapshot.plan?.billLinked).toBe(true);
		await planAnswer(await editPlan(planId, await planBasis(), { name: "Example Credit Counseling" }));
		expect((await read()).planMeta?.recurringId).toBe(billId);
		await planAnswer(await editPlan(planId, await planBasis(), { recurringId: null }));
		expect((await read()).planMeta?.recurringId).toBeNull();
		await planAnswer(await editPlan(planId, await planBasis(), { recurringId: billId }));
	});

	test("a bill can be linked once: not to a debt too, and not to a second plan (set up after this one ends)", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		const planBill = (await read()).planMeta?.recurringId ?? "";
		const debtResult = await debtAnswer(
			await addDebt({ ...CARD, name: "Takes Plan Bill" }, { recurringId: planBill }),
		);
		expect(debtResult).toMatchObject({
			result: "refused",
			first: "recurring",
			errors: { recurring: "The debt management plan already uses that payment." },
		});
		const debtBill = await bill();
		await saved(await addDebt({ ...CARD, name: "Holds A Bill" }, { recurringId: debtBill }));
		const taken = await planAnswer(await editPlan(planId, await planBasis(), { recurringId: debtBill }));
		expect(taken).toMatchObject({
			result: "refused",
			first: "recurring",
			errors: { recurring: "A debt already uses that payment." },
		});
		expect((await read()).planMeta?.recurringId).toBe(planBill);
	});

	test("refuses a paycheck, a bill that isn't there, and a blank name", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		expect(
			await planAnswer(await editPlan(planId, await planBasis(), { recurringId: "recurring-nope" })),
		).toMatchObject({ result: "refused", first: "recurring" });
		expect(await planAnswer(await editPlan(planId, await planBasis(), { name: " " }))).toMatchObject({
			result: "refused",
			first: "name",
		});
	});

	test("a change made since the page was read is stale and writes nothing", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		const basis = await planBasis();
		await planAnswer(await editPlan(planId, basis, { name: "First Change" }, requestId(), LATER));
		const lines = await count("audit_log", "table_name = 'debt_plans'");
		expect(await planAnswer(await editPlan(planId, basis, { name: "Late Change" }))).toMatchObject({
			result: "stale",
		});
		expect(await count("audit_log", "table_name = 'debt_plans'")).toBe(lines);
		expect((await rows(`SELECT name FROM debt_plans WHERE id = '${planId}'`)).at(0)).toEqual({
			name: "First Change",
		});
		await planAnswer(await editPlan(planId, await planBasis(), { name: "Example Credit Counseling" }));
	});

	test("a repeat gets the first answer; the same id for another change is a 409", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		const reqId = requestId();
		const basis = await planBasis();
		const first = await planAnswer(await editPlan(planId, basis, { name: "Repeat Name" }, reqId));
		const lines = await count("audit_log", "table_name = 'debt_plans'");
		expect(await planAnswer(await editPlan(planId, basis, { name: "Repeat Name" }, reqId))).toEqual(first);
		expect(await count("audit_log", "table_name = 'debt_plans'")).toBe(lines);
		expect((await refused(await editPlan(planId, basis, { name: "Another Name" }, reqId))).status).toBe(409);
		await planAnswer(await editPlan(planId, await planBasis(), { name: "Example Credit Counseling" }));
	});

	test("a request id belongs to the person who made it", async () => {
		const reqId = `plan-request-${String(made).padStart(4, "0")}`;
		const planId = (await read()).snapshot.plan?.id ?? "";
		const other = await send("morticia", "PATCH", `/api/debts/plan/${planId}`, {
			requestId: reqId,
			basis: "x",
			name: "Nope",
		});
		expect((await refused(other)).status).toBe(403);
	});
});

describe("POST /api/debts/plan/:id/end", () => {
	test("is refused while a debt in the plan is still active, and writes nothing", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		const lines = await count("audit_log", "table_name = 'debt_plans'");
		const result = await planAnswer(await endPlan(planId, await planBasis()));
		expect(result).toMatchObject({
			result: "refused",
			first: null,
			message: "To end the plan, mark every debt in it paid off first.",
		});
		expect(await count("audit_log", "table_name = 'debt_plans'")).toBe(lines);
		expect((await rows(`SELECT status FROM debt_plans WHERE id = '${planId}'`)).at(0)).toEqual({
			status: "active",
		});
	});

	test("paying off an enrolled debt touches no bill, and the debt keeps its plan", async () => {
		const response = await read();
		const planId = response.snapshot.plan?.id ?? "";
		const planBill = response.planMeta?.recurringId ?? "";
		const before = await recurringRow(planBill);
		const billLines = await count("audit_log", "table_name = 'recurring'");
		for (const debt of response.snapshot.debts.filter((d) => d.planId === planId && d.status === "active")) {
			const result = await debtAnswer(await payOff(debt.id, await basisOf(debt.id)));
			expect(result).toMatchObject({ result: "saved", recurringEnded: false });
		}
		expect(await recurringRow(planBill)).toEqual(before);
		expect(await count("audit_log", "table_name = 'recurring'")).toBe(billLines);
		const after = await read();
		expect(
			after.snapshot.debts.filter((d) => d.planId === planId && d.status === "paid_off").length,
		).toBeGreaterThan(0);
		expect(after.page.plan).toMatchObject({ canEnd: true, state: "none", paymentCents: 0 });
	});

	test("a stale page is told so, and nothing is ended", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		const basis = await planBasis();
		await planAnswer(await editPlan(planId, basis, { name: "Renamed Again" }, requestId(), LATER));
		expect(await planAnswer(await endPlan(planId, basis))).toMatchObject({ result: "stale" });
		await planAnswer(await editPlan(planId, await planBasis(), { name: "Example Credit Counseling" }));
		expect((await rows(`SELECT status FROM debt_plans WHERE id = '${planId}'`)).at(0)).toEqual({
			status: "active",
		});
	});

	test("a debt put in the plan after the bill was ended: the plan stays active and the answer says its bill has already ended", async () => {
		const response = await read();
		const planId = response.snapshot.plan?.id ?? "";
		const oldBill = response.planMeta?.recurringId ?? "";
		const enrolled: string[] = [];
		const result = await endPlanWrite(
			createDb(env.DB),
			{
				now: new Date("2026-12-03T15:00:00Z"),
				today: parseIsoDate("2026-12-03"),
				timeZone: "America/Chicago",
				overridden: true,
			},
			{ id: "gomez", name: "Gomez", role: "admin" },
			requestId(),
			planId,
			await planBasis(),
			async () => {
				// The gap: after the bill ended, before the plan's own write.
				enrolled.push(await saved(await addDebt({ ...CARD, name: "Late Card" }, { planId })));
			},
		);
		expect(result).toEqual({ result: "stale", message: DEBT_PLAN_STALE_BILL_ENDED_WORDS });
		expect((await recurringRow(oldBill))?.["end_date"]).toBe(TODAY);
		expect((await rows(`SELECT status FROM debt_plans WHERE id = '${planId}'`)).at(0)).toEqual({
			status: "active",
		});
		// Put it right for the next test: pay the late debt off and link a new bill.
		const late = enrolled.at(0) ?? "";
		await debtAnswer(await payOff(late, await basisOf(late)));
		const fresh = await bill();
		const relinked = await planAnswer(await editPlan(planId, await planBasis(), { recurringId: fresh }));
		expect(relinked.result).toBe("saved");
	});

	test("ends the plan and its bill today with the Recurring page's own writer; the plan stays on file", async () => {
		const response = await read();
		const planId = response.snapshot.plan?.id ?? "";
		const planBill = response.planMeta?.recurringId ?? "";
		expect((await recurringRow(planBill))?.["end_date"]).toBeNull();
		const reqId = requestId();
		const basis = await planBasis();
		const result = await planAnswer(await endPlan(planId, basis, reqId));
		expect(result).toMatchObject({ result: "saved", planId, billEnded: true });
		expect((await rows(`SELECT status, ended_at FROM debt_plans WHERE id = '${planId}'`)).at(0)).toEqual({
			status: "ended",
			ended_at: TODAY,
		});
		expect((await recurringRow(planBill))?.["end_date"]).toBe(TODAY);
		const lines = await rows(
			`SELECT after FROM audit_log WHERE table_name = 'debt_plans' AND record_id = '${planId}' ORDER BY id`,
		);
		expect(JSON.stringify(lines)).not.toContain("Example Credit Counseling");
		// A repeat of the same press is the same answer and writes nothing.
		const count1 = await count("audit_log");
		expect(await planAnswer(await endPlan(planId, basis, reqId))).toEqual(result);
		expect(await count("audit_log")).toBe(count1);
		const page = await read();
		expect(page.page.plan).toBeNull();
		expect(page.planMeta).toBeNull();
		expect(page.snapshot.plan).toBeUndefined();
	});

	test("an ended plan is final: no change, no second end, no debt put in it", async () => {
		const planId = (await rows("SELECT id FROM debt_plans")).at(0)?.["id"];
		expect(typeof planId).toBe("string");
		const id = String(planId);
		expect(await planAnswer(await editPlan(id, "x"))).toMatchObject({
			result: "refused",
			message: "This plan has ended, so it can no longer be changed.",
		});
		expect(await planAnswer(await endPlan(id, "x"))).toMatchObject({ result: "refused" });
		const result = await debtAnswer(await addDebt({ ...CARD, name: "Late Card" }, { planId: id }));
		expect(result).toMatchObject({
			result: "refused",
			first: "plan",
			errors: { plan: "That plan has ended, so no debt can be put in it." },
		});
		expect(await count("debt_plans")).toBe(1);
	});

	test("a new plan can be set up once the old one has ended, with a bill the old one held refused", async () => {
		const oldBill = (await rows("SELECT recurring_id FROM debt_plans")).at(0)?.["recurring_id"];
		const result = await planAnswer(await createPlan({ name: "Second Plan", recurringId: String(oldBill) }));
		expect(result).toMatchObject({
			result: "refused",
			first: "recurring",
			errors: { recurring: "Another plan already uses that payment." },
		});
		const fresh = await planAnswer(await createPlan({ name: "Second Plan", rolloverOrder: "highest_rate" }));
		expect(fresh.result).toBe("saved");
		// A plan can be set up with the order picked at once.
		expect((await rows("SELECT rollover_order FROM debt_plans WHERE status = 'active'")).at(0)).toEqual({
			rollover_order: "highest_rate",
		});
		expect(await count("debt_plans")).toBe(2);
		expect(await count("debt_plans", "status = 'active'")).toBe(1);
	});

	test("a plan with no debt in it ends at once; a bill that has not started is removed, not given an end", async () => {
		const current = (await read()).snapshot.plan?.id ?? "";
		const future = await bill({ unit: "month", every: 1, day: 10, start: "2027-03-10", shift: "none" });
		await planAnswer(
			await editPlan(current, await planBasis(), { name: "Second Plan", recurringId: future }),
		);
		const result = await planAnswer(await endPlan(current, await planBasis()));
		expect(result).toMatchObject({ result: "saved", billEnded: true });
		expect((await recurringRow(future))?.["archived_at"]).not.toBeNull();
		expect(await count("debt_plans", "status = 'active'")).toBe(0);
	});
});

describe("two presses at once", () => {
	test("two identical presses make one plan and both get the saved answer", async () => {
		const reqId = requestId();
		const [a, b] = await Promise.all([
			createPlan({ name: "Twin Plan" }, reqId),
			createPlan({ name: "Twin Plan" }, reqId),
		]);
		const [first, second] = [await planAnswer(a), await planAnswer(b)];
		expect(first.result).toBe("saved");
		expect(second).toEqual(first);
		expect(await count("debt_plans")).toBe(3);
		expect(
			await count(
				"audit_log",
				`table_name = 'debt_plans' AND json_extract(after, '$.requestId') = '${reqId}'`,
			),
		).toBe(1);
	});

	test("two different presses at once: one plan is set up, the other is told one exists, never a crash", async () => {
		const planId = (await read()).snapshot.plan?.id ?? "";
		expect((await planAnswer(await endPlan(planId, await planBasis()))).result).toBe("saved");
		const [a, b] = await Promise.all([createPlan({ name: "Race A" }), createPlan({ name: "Race B" })]);
		const results = [await planAnswer(a), await planAnswer(b)];
		expect(results.filter((r) => r.result === "saved")).toHaveLength(1);
		expect(results.filter((r) => r.result === "refused")).toHaveLength(1);
		expect(await count("debt_plans", "status = 'active'")).toBe(1);
		expect(await count("debt_plans")).toBe(4);
	});
});

describe("nothing is deleted and the audit log stays free of content", () => {
	test("plans only ever grow, and no audit line of a plan holds a name or an amount", async () => {
		expect(await count("debt_plans")).toBe(4);
		const lines = await rows("SELECT before, after FROM audit_log WHERE table_name = 'debt_plans'");
		expect(lines.length).toBeGreaterThan(5);
		const text = JSON.stringify(lines);
		for (const word of [
			"Example Credit Counseling",
			"Second Plan",
			"Twin Plan",
			"Race A",
			"Renamed",
			"Repeat Name",
			"First Change",
			"Cents",
		]) {
			expect(text).not.toContain(word);
		}
	});
});
