import { describe, expect, it } from "vitest";
import { debtsPage } from "@home-budget/core";
import {
	debtCreateBodySchema,
	debtEditBodySchema,
	debtMetaSchema,
	debtPaidOffBodySchema,
	debtPlanCreateBodySchema,
	debtPlanEditBodySchema,
	debtPlanEndBodySchema,
	debtPlanWriteResultSchema,
	debtsPageSchema,
	debtsQuerySchema,
	debtsResponseSchema,
	debtWriteResultSchema,
	DEBTS_EXTRA_MAX_CENTS,
} from "@home-budget/core/wire";
import { debtFixtures, debtsScenario, debtsSnapshot, demoToday } from "../src/index.ts";

const overTheWire = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

const input = { name: "Test Card", kind: "revolving", balanceCents: 50_000, aprBp: 1999, minimumCents: 2500 };

describe("the Debts API on the wire (MR-420 to MR-425)", () => {
	it("the demo's household survives JSON as the page and as the whole answer", () => {
		for (const role of ["admin", "member"] as const) {
			const page = debtsPage(debtsSnapshot(20_000), role);
			expect(debtsPageSchema.parse(overTheWire(page))).toEqual(page);
		}
		const snapshot = debtsSnapshot();
		const meta = Object.fromEntries(
			debtFixtures().map((d) => [d.id, { basis: "2026-12-03T15:00:00.000Z", recurringId: null }]),
		);
		const response = { snapshot, page: debtsPage(snapshot, "admin"), meta, planMeta: null };
		expect(debtsResponseSchema.parse(overTheWire(response))).toEqual(response);
	});

	it("a household with a plan survives JSON as the page and as the whole answer, for both roles", () => {
		const { debts, paychecksLeft, plan } = debtsScenario("plan");
		const snapshot = {
			today: demoToday,
			debts,
			extraCents: 20_000,
			paychecksLeft,
			...(plan === undefined ? {} : { plan }),
		};
		for (const role of ["admin", "member"] as const) {
			const page = debtsPage(snapshot, role);
			expect(page.plan?.debts).toHaveLength(3);
			expect(debtsPageSchema.parse(overTheWire(page))).toEqual(page);
		}
		const meta = Object.fromEntries(
			debts.map((d) => [d.id, { basis: "2026-12-03T15:00:00.000Z", recurringId: null }]),
		);
		const response = {
			snapshot,
			page: debtsPage(snapshot, "admin"),
			meta,
			planMeta: {
				basis: "2026-12-03T15:00:00.000Z",
				recurringId: "recurring-004",
				secondRecurringId: null,
			},
		};
		expect(debtsResponseSchema.parse(overTheWire(response))).toEqual(response);
		expect(
			debtsResponseSchema.safeParse(
				overTheWire({ ...response, planMeta: { basis: "", recurringId: null, secondRecurringId: null } }),
			).success,
		).toBe(false);
	});

	it("the plan's bodies carry only what they name, and its results survive JSON", () => {
		expect(debtPlanCreateBodySchema.safeParse({ requestId: "r1", name: "Example Plan" }).success).toBe(true);
		expect(
			debtPlanCreateBodySchema.safeParse({ requestId: "r1", name: "x", recurringId: null }).success,
		).toBe(true);
		expect(debtPlanCreateBodySchema.safeParse({ requestId: "r1", name: "x", recurringId: "" }).success).toBe(
			false,
		);
		expect(debtPlanCreateBodySchema.safeParse({ requestId: "r1", name: "x", status: "ended" }).success).toBe(
			false,
		);
		expect(debtPlanCreateBodySchema.safeParse({ name: "x" }).success).toBe(false);
		expect(debtPlanEditBodySchema.safeParse({ requestId: "r1", basis: "b", name: "x" }).success).toBe(true);
		expect(debtPlanEditBodySchema.safeParse({ requestId: "r1", name: "x" }).success).toBe(false);
		expect(debtPlanEndBodySchema.safeParse({ requestId: "r1", basis: "b" }).success).toBe(true);
		expect(debtPlanEndBodySchema.safeParse({ requestId: "r1", basis: "b", force: true }).success).toBe(false);
		expect(
			debtCreateBodySchema.safeParse({
				requestId: "r1",
				debt: { ...input, inPlan: true },
				planId: "debt-plan-1",
			}).success,
		).toBe(true);
		expect(
			debtEditBodySchema.safeParse({ requestId: "r1", basis: "b", debt: input, planId: null }).success,
		).toBe(true);
		expect(debtCreateBodySchema.safeParse({ requestId: "r1", debt: input, planId: "" }).success).toBe(false);
		for (const result of [
			{ result: "saved", planId: "plan-1", message: "Saved." },
			{ result: "saved", planId: "plan-1", message: "Saved.", billEnded: true },
			{
				result: "refused",
				message: "Look again.",
				errors: { name: "Type a name.", recurring: "Taken." },
				first: "name",
			},
			{ result: "refused", message: "Open.", errors: {}, first: null },
			{ result: "stale", message: "Reload." },
			{ result: "gone", message: "Gone." },
		] as const) {
			expect(debtPlanWriteResultSchema.parse(overTheWire(result))).toEqual(result);
		}
		expect(
			debtPlanWriteResultSchema.safeParse({
				result: "refused",
				message: "x",
				errors: { color: "red" },
				first: null,
			}).success,
		).toBe(false);
	});

	it("a debt write can be refused on the plan field", () => {
		const refusal = {
			result: "refused",
			message: "Look.",
			errors: { plan: "Only a card." },
			first: "plan",
		} as const;
		expect(debtWriteResultSchema.parse(overTheWire(refusal))).toEqual(refusal);
	});

	it("the page of no debts, of only paid-off ones and of a plan that never ends survive too", () => {
		const today = debtsSnapshot().today;
		const empty = debtsPage({ today, debts: [], extraCents: 0, paychecksLeft: {} }, "member");
		expect(debtsPageSchema.parse(overTheWire(empty))).toEqual(empty);
		const paid = debtFixtures().filter((d) => d.status === "paid_off");
		const only = debtsPage({ today, debts: paid, extraCents: 0, paychecksLeft: {} }, "admin");
		expect(debtsPageSchema.parse(overTheWire(only))).toEqual(only);
		const never = debtsPage(
			{
				today,
				debts: debtFixtures()
					.filter((d) => d.id === "debt-001")
					.map((d) => ({ ...d, minimumCents: 100 })),
				extraCents: 0,
				paychecksLeft: {},
			},
			"admin",
		);
		expect(never.payoff?.state).toBe("never");
		expect(debtsPageSchema.parse(overTheWire(never))).toEqual(never);
	});

	it("refuses a response whose meta or page is off", () => {
		expect(debtMetaSchema.safeParse({ basis: "", recurringId: null }).success).toBe(false);
		expect(debtMetaSchema.safeParse({ basis: "x", recurringId: "" }).success).toBe(false);
		expect(debtMetaSchema.safeParse({ basis: "x", recurringId: null }).success).toBe(true);
		expect(debtsPageSchema.safeParse({ canEdit: true }).success).toBe(false);
	});

	it("the bodies carry only what they name: an extra key, a missing request id or basis, a bad kind are refused", () => {
		expect(debtCreateBodySchema.safeParse({ requestId: "r1", debt: input }).success).toBe(true);
		expect(debtCreateBodySchema.safeParse({ requestId: "r1", debt: input, recurringId: null }).success).toBe(
			true,
		);
		expect(
			debtCreateBodySchema.safeParse({ requestId: "r1", debt: input, recurringId: "recurring-004" }).success,
		).toBe(true);
		for (const bad of [
			{ debt: input },
			{ requestId: "", debt: input },
			{ requestId: "x".repeat(55), debt: input },
			{ requestId: "r1", debt: { ...input, kind: "gift" } },
			{ requestId: "r1", debt: { ...input, status: "paid_off" } },
			{ requestId: "r1", debt: input, createdBy: "morticia" },
			{ requestId: "r1", debt: input, recurringId: "" },
		]) {
			expect(debtCreateBodySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
		}
		expect(debtEditBodySchema.safeParse({ requestId: "r1", basis: "b", debt: input }).success).toBe(true);
		expect(debtEditBodySchema.safeParse({ requestId: "r1", debt: input }).success).toBe(false);
		expect(debtEditBodySchema.safeParse({ requestId: "r1", basis: "b", debt: input, id: "x" }).success).toBe(
			false,
		);
		expect(debtPaidOffBodySchema.safeParse({ requestId: "r1", basis: "b" }).success).toBe(true);
		expect(debtPaidOffBodySchema.safeParse({ requestId: "r1" }).success).toBe(false);
		expect(debtPaidOffBodySchema.safeParse({ requestId: "r1", basis: "b", status: "active" }).success).toBe(
			false,
		);
	});

	it("the write results survive JSON in each of their four shapes", () => {
		for (const result of [
			{ result: "saved", debtId: "debt-1", message: "Saved." },
			{ result: "saved", debtId: "debt-1", message: "Saved.", recurringEnded: true },
			{
				result: "refused",
				message: "Look again.",
				errors: { name: "Type a name.", recurring: "Taken." },
				first: "name",
			},
			{ result: "refused", message: "Final.", errors: {}, first: null },
			{ result: "stale", message: "Reload." },
			{ result: "gone", message: "Gone." },
		] as const) {
			expect(debtWriteResultSchema.parse(overTheWire(result))).toEqual(result);
		}
		expect(
			debtWriteResultSchema.safeParse({
				result: "refused",
				message: "x",
				errors: { color: "red" },
				first: null,
			}).success,
		).toBe(false);
		expect(debtWriteResultSchema.safeParse({ result: "other", message: "x" }).success).toBe(false);
	});

	it("the extra money a month is whole cents in range, or left out", () => {
		expect(debtsQuerySchema.parse({})).toEqual({});
		expect(debtsQuerySchema.parse({ extra: "0" })).toEqual({ extra: 0 });
		expect(debtsQuerySchema.parse({ extra: "20000" })).toEqual({ extra: 20_000 });
		expect(debtsQuerySchema.parse({ extra: String(DEBTS_EXTRA_MAX_CENTS) })).toEqual({
			extra: DEBTS_EXTRA_MAX_CENTS,
		});
		for (const bad of [
			{ extra: "-1" },
			{ extra: "1.5" },
			{ extra: "" },
			{ extra: "1e3" },
			{ extra: String(DEBTS_EXTRA_MAX_CENTS + 1) },
			{ extra: "1000000000" },
			{ other: "1" },
		]) {
			expect(debtsQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
		}
	});
});
