import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { parseIsoDate, recurringBasis } from "@home-budget/core";
import {
	DEBT_PLAN_OPEN_WORDS,
	debtPlanWriteResultSchema,
	debtsResponseSchema,
	debtWriteResultSchema,
	recurringSaveResultSchema,
	recurringSnapshotSchema,
	type DebtPlanWriteResult,
	type DebtsResponse,
	type DebtWriteResult,
} from "@home-budget/core/wire";
import { call, seedApi, type Who } from "./helpers.ts";

seedApi();

// One database for the file and at most one active plan at a time, so these run in order: set up, change, repoint, pay off, end.
let made = 0;
const requestId = (): string => `pull-request-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const count = async (table: string, where = "1 = 1"): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{ n: number }>())?.n ?? -1;

const read = async (as: Who = "gomez"): Promise<DebtsResponse> => {
	const res = await call("/api/debts", { as });
	expect(res.status).toBe(200);
	return debtsResponseSchema.parse(await res.json());
};
const planAnswer = async (res: Response): Promise<DebtPlanWriteResult> => {
	expect(res.status).toBe(200);
	return debtPlanWriteResultSchema.parse(await res.json());
};
const debtAnswer = async (res: Response): Promise<DebtWriteResult> => {
	expect(res.status).toBe(200);
	return debtWriteResultSchema.parse(await res.json());
};
const createPlan = (body: object, id = requestId()) =>
	call("/api/debts/plan", {
		as: "gomez",
		method: "POST",
		body: { requestId: id, name: "Example Credit Counseling", ...body },
	});
const planId = async (): Promise<string> => (await read()).snapshot.plan?.id ?? "";
const planBasis = async (): Promise<string> => (await read()).planMeta?.basis ?? "";
const editPlan = async (body: object, id = requestId()) =>
	call(`/api/debts/plan/${await planId()}`, {
		as: "gomez",
		method: "PATCH",
		body: { requestId: id, basis: await planBasis(), name: "Example Credit Counseling", ...body },
	});
const endPlan = async (id = requestId()) =>
	call(`/api/debts/plan/${await planId()}/end`, {
		as: "gomez",
		method: "POST",
		body: { requestId: id, basis: await planBasis() },
	});

const items = async () =>
	recurringSnapshotSchema.parse(await (await call("/api/recurring/snapshot", { as: "gomez" })).json()).items;
const item = async (id: string) => (await items()).find((i) => i.id === id);
const bill = async (name: string, day: number): Promise<string> => {
	const res = await call("/api/recurring", {
		as: "gomez",
		method: "POST",
		body: {
			requestId: requestId(),
			name,
			amountCents: -10_000,
			kind: "fixed",
			schedule: { unit: "month", every: 1, day, start: "2026-10-01", shift: "none" },
		},
	});
	const result = recurringSaveResultSchema.parse(await res.json());
	if (result.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(result)}`);
	return result.id;
};

const CARD = { name: "Plan Card", kind: "revolving", balanceCents: 50_000, aprBp: 899, minimumCents: 2_500 };
const links = async () => {
	const meta = (await read()).planMeta;
	return [meta?.recurringId ?? null, meta?.secondRecurringId ?? null];
};

describe("the plan's two pulls from checking (MR-508)", () => {
	test("a bad pull is said on its own field and writes nothing: no plan and no bill", async () => {
		const before = [await count("recurring"), await count("debt_plans"), await count("audit_log")];
		const answer = await planAnswer(
			await createPlan({ newPull1: { amountCents: 20_000, day: 5 }, newPull2: { amountCents: 0, day: 40 } }),
		);
		expect(answer).toMatchObject({ result: "refused", first: "pullAmount2" });
		expect([await count("recurring"), await count("debt_plans"), await count("audit_log")]).toEqual(before);
	});

	test("a new pull and a picked bill in one slot, or one bill in both, is refused", async () => {
		const one = await bill("Already There", 9);
		expect(
			await planAnswer(await createPlan({ recurringId: one, newPull1: { amountCents: 1, day: 1 } })),
		).toMatchObject({ result: "refused", first: "recurring" });
		expect(
			await planAnswer(await createPlan({ secondRecurringId: one, newPull2: { amountCents: 1, day: 1 } })),
		).toMatchObject({ result: "refused", first: "recurring2" });
		expect(await planAnswer(await createPlan({ recurringId: one, secondRecurringId: one }))).toMatchObject({
			result: "refused",
			first: "recurring2",
		});
		expect(await planAnswer(await createPlan({ secondRecurringId: "recurring-nope" }))).toMatchObject({
			result: "refused",
			first: "recurring2",
		});
		expect(await count("debt_plans")).toBe(0);
	});

	test("setting up with two new pulls adds two bills named after the plan, once, and both people read what they take", async () => {
		const bills = await count("recurring");
		const id = requestId();
		const body = { newPull1: { amountCents: 20_000, day: 5 }, newPull2: { amountCents: 16_500, day: 20 } };
		const first = await planAnswer(await createPlan(body, id));
		expect(first).toMatchObject({ result: "saved" });
		expect(await planAnswer(await createPlan(body, id))).toEqual(first);
		expect(await count("recurring")).toBe(bills + 2);
		expect(await links()).toEqual([`rec-p1-${id}`, `rec-p2-${id}`]);
		const one = await item(`rec-p1-${id}`);
		expect(one).toMatchObject({
			name: "Example Credit Counseling",
			amountCents: -20_000,
			kind: "fixed",
			schedule: { unit: "month", every: 1, day: 5, start: "2026-12-03", shift: "after" },
		});
		for (const who of ["gomez", "morticia"] as const) {
			const response = await read(who);
			expect(response.snapshot.plan?.pulls).toEqual([
				{ cents: 20_000, when: "On the 5th of every month" },
				{ cents: 16_500, when: "On the 20th of every month" },
			]);
			expect(response.page.plan?.pulls.map((p) => p.cents)).toEqual([20_000, 16_500]);
			expect(JSON.stringify([response.page.plan, response.snapshot.plan])).not.toContain("rec-p");
		}
		// The audit lines: the plan's keeps ids only, and each bill has its own create line.
		const [planLine] = await rows(
			`SELECT after FROM audit_log WHERE table_name = 'debt_plans' AND after LIKE '%${id}%'`,
		);
		expect(String(planLine?.["after"])).not.toContain("20000");
		expect(await count("audit_log", `table_name = 'recurring' AND record_id LIKE 'rec-p%-${id}'`)).toBe(2);
	});

	test("the two bills' links are taken: a debt can't hold either", async () => {
		for (const recurringId of await links()) {
			const answer = await debtAnswer(
				await call("/api/debts", {
					as: "gomez",
					method: "POST",
					body: { requestId: requestId(), debt: { ...CARD, name: "Takes A Bill" }, recurringId },
				}),
			);
			expect(answer).toMatchObject({
				result: "refused",
				errors: { recurring: "The debt management plan already uses that payment." },
			});
		}
	});

	test("a rule change on the Recurring page moves the plan's link to the new row, for either slot", async () => {
		for (const slot of [0, 1]) {
			const old = (await links())[slot] ?? "";
			const current = await item(old);
			if (current === undefined) throw new Error("no bill");
			const basisBefore = await planBasis();
			const res = await call("/api/recurring", {
				as: "gomez",
				method: "POST",
				now: `2026-12-03T1${String(6 + slot)}:00:00Z`,
				body: {
					requestId: requestId(),
					id: old,
					basis: recurringBasis(current),
					name: current.name,
					amountCents: -21_000 - slot,
					kind: "fixed",
					schedule: { ...current.schedule, start: parseIsoDate("2027-01-01") },
				},
			});
			const result = recurringSaveResultSchema.parse(await res.json());
			if (result.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(result)}`);
			expect(result.change).toBe("changed");
			expect((await links())[slot]).toBe(result.id);
			expect(await planBasis()).not.toBe(basisBefore);
		}
		expect((await read()).snapshot.plan?.pulls).toEqual([
			{ cents: 20_000, when: "On the 5th of every month", until: "2026-12-31" },
			{ cents: 21_000, when: "On the 5th of every month", from: "2027-01-01" },
			{ cents: 16_500, when: "On the 20th of every month", until: "2026-12-31" },
			{ cents: 21_001, when: "On the 20th of every month", from: "2027-01-01" },
		]);
	});

	test("a change keeps both bills when it says nothing, can swap or drop one, and can add one", async () => {
		const [one, two] = await links();
		await planAnswer(await editPlan({}));
		expect(await links()).toEqual([one, two]);
		await planAnswer(await editPlan({ recurringId: two, secondRecurringId: one }));
		expect(await links()).toEqual([two, one]);
		const bills = await count("recurring");
		await planAnswer(await editPlan({ secondRecurringId: null }));
		expect(await links()).toEqual([two, null]);
		// The bill that was unlinked stays on the Recurring items list.
		expect(await item(one ?? "")).toBeDefined();
		expect(await count("recurring")).toBe(bills);
		const id = requestId();
		await planAnswer(await editPlan({ newPull2: { amountCents: 500, day: 27 } }, id));
		expect(await links()).toEqual([two, `rec-p2-${id}`]);
		expect(await count("recurring")).toBe(bills + 1);
	});

	test("a change from an old page writes nothing, not even the new bill", async () => {
		const stale = await planBasis();
		await planAnswer(await editPlan({ rolloverOrder: "highest_rate" }));
		const bills = await count("recurring");
		const answer = await planAnswer(
			await call(`/api/debts/plan/${await planId()}`, {
				as: "gomez",
				method: "PATCH",
				body: {
					requestId: requestId(),
					basis: stale === (await planBasis()) ? "2026-01-01T00:00:00.000Z" : stale,
					name: "Example Credit Counseling",
					newPull1: { amountCents: 100, day: 2 },
				},
			}),
		);
		expect(answer).toMatchObject({ result: "stale" });
		expect(await count("recurring")).toBe(bills);
	});
});

describe("what the agency lists for a debt (MR-509)", () => {
	const add = async (debt: object, planned: boolean) =>
		debtAnswer(
			await call("/api/debts", {
				as: "gomez",
				method: "POST",
				body: { requestId: requestId(), debt, ...(planned ? { planId: await planId() } : {}) },
			}),
		);

	test("is saved for a debt in the plan, read by both people, cleared when it leaves, and never makes a bill", async () => {
		const bills = await count("recurring");
		const result = await add({ ...CARD, agencyDay: 12, agencyPayoffDate: "2029-03-12" }, true);
		if (result.result !== "saved") throw new Error(JSON.stringify(result));
		expect(await count("recurring")).toBe(bills);
		for (const who of ["gomez", "morticia"] as const) {
			const response = await read(who);
			expect(response.page.active.find((r) => r.id === result.debtId)?.agencyText).toBe(
				"The agency pays this on the 12th of each month. Its estimated payoff date is Mar 12, 2029.",
			);
			expect(response.page.plan?.debts.find((r) => r.debtId === result.debtId)).toMatchObject({
				agencyDayText: "The 12th of each month",
				agencyPayoffText: "Mar 12, 2029",
			});
		}
		const basis = (await read()).meta[result.debtId]?.basis ?? "";
		const out = await debtAnswer(
			await call(`/api/debts/${result.debtId}`, {
				as: "gomez",
				method: "PATCH",
				body: { requestId: requestId(), basis, debt: CARD, planId: null },
			}),
		);
		expect(out).toMatchObject({ result: "saved" });
		expect(
			await rows(`SELECT agency_day, agency_payoff_date, plan_id FROM debts WHERE id = '${result.debtId}'`),
		).toEqual([{ agency_day: null, agency_payoff_date: null, plan_id: null }]);
	});

	test("is refused outside the plan, and the table refuses it too", async () => {
		const answer = await add({ ...CARD, name: "Outside", agencyDay: 12 }, false);
		expect(answer).toMatchObject({ result: "refused", first: "agencyDay" });
		await expect(
			env.DB.prepare("UPDATE debts SET agency_day = 3 WHERE plan_id IS NULL").run(),
		).rejects.toThrow(/debts_agency_day/);
		await expect(
			env.DB.prepare("UPDATE debts SET agency_payoff_date = '2029-01-01' WHERE plan_id IS NULL").run(),
		).rejects.toThrow(/debts_agency_payoff_date/);
		await expect(
			env.DB.prepare("UPDATE debt_plans SET second_recurring_id = recurring_id").run(),
		).rejects.toThrow(/debt_plans_second_recurring/);
	});
});

describe("ending the plan ends both bills (MR-483, MR-508)", () => {
	test("is refused while a debt in it is open, and leaves the bills running", async () => {
		const result = await debtAnswer(
			await call("/api/debts", {
				as: "gomez",
				method: "POST",
				body: { requestId: requestId(), debt: { ...CARD, name: "Still Open" }, planId: await planId() },
			}),
		);
		if (result.result !== "saved") throw new Error(JSON.stringify(result));
		const [one, two] = await links();
		expect(await planAnswer(await endPlan())).toMatchObject({
			result: "refused",
			message: DEBT_PLAN_OPEN_WORDS,
		});
		for (const id of [one, two]) expect((await item(id ?? ""))?.schedule.end).toBeUndefined();
		const basis = (await read()).meta[result.debtId]?.basis ?? "";
		const paid = await call(`/api/debts/${result.debtId}/paid-off`, {
			as: "gomez",
			method: "POST",
			body: { requestId: requestId(), basis },
		});
		expect(await debtAnswer(paid)).toMatchObject({ result: "saved" });
	});

	test("then ends a running bill and removes one that has not started", async () => {
		const [one, two] = await links();
		const id = requestId();
		expect(await planAnswer(await endPlan(id))).toMatchObject({ result: "saved", billEnded: true });
		// The first is the row a rule change made, which starts next year: it is removed. The second started today: its last day is today.
		expect(await item(one ?? "")).toBeUndefined();
		expect((await item(two ?? ""))?.schedule.end).toBe("2026-12-03");
		expect((await rows(`SELECT status FROM debt_plans`)).at(0)).toEqual({ status: "ended" });
	});
});

describe("a pull whose new amount has not started yet (MR-508)", () => {
	test("still shows what leaves checking now, and ending the plan ends that rule too", async () => {
		await planAnswer(await createPlan({ newPull1: { amountCents: 30_000, day: 8 } }));
		const old = (await links())[0] ?? "";
		const current = await item(old);
		if (current === undefined) throw new Error("no bill");
		const res = await call("/api/recurring", {
			as: "gomez",
			method: "POST",
			now: "2026-12-03T20:00:00Z",
			body: {
				requestId: requestId(),
				id: old,
				basis: recurringBasis(current),
				name: current.name,
				amountCents: -31_000,
				kind: "fixed",
				schedule: { ...current.schedule, start: parseIsoDate("2027-06-01") },
			},
		});
		expect(recurringSaveResultSchema.parse(await res.json())).toMatchObject({ change: "changed" });
		const next = (await links())[0] ?? "";

		expect((await read()).snapshot.plan?.pulls).toEqual([
			{ cents: 30_000, when: "On the 8th of every month", until: "2027-05-31" },
			{ cents: 31_000, when: "On the 8th of every month", from: "2027-06-01" },
		]);
		expect(await planAnswer(await endPlan())).toMatchObject({ result: "saved", billEnded: true });
		expect((await item(old))?.schedule.end).toBe("2026-12-03");
		expect(await item(next)).toBeUndefined();
	});
});
