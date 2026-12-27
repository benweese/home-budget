/**
 * The mock of the Debts page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers and uses the SAME core code: a write is checked again by `debtCheck`, the page is built by
 * `debtsPage` from the debts as they stand, and the reminders and the payoff plan come out of it. A debt is written the way the
 * Worker writes it: its id comes from the request id, the same request id answers the same and writes once, the same id for something
 * else rejects with a 409, a debt changed since the page read it is `stale`, and a paid-off debt is final. Everyone reads; only the
 * admin writes (a Member's write rejects 403). The starting debts come from `?debts=list|empty|promo|never|kinds|plan`.
 */

import {
	addDays,
	debtCheck,
	debtLiveCents,
	debtPlanCheck,
	debtsPage,
	debtTagMoves,
	debtTagProblem,
	debtTagWords,
	planBillWords,
	type Debt,
	type DebtPlan,
	type DebtsSnapshot,
	type DebtTagEntry,
	type RecurringRecord,
	type TagVocabulary,
} from "@home-budget/core";
import {
	DEBT_GONE_WORDS,
	DEBT_PAID_OFF_WORDS,
	DEBT_PLAN_ENDED_WORDS,
	DEBT_PLAN_GONE_WORDS,
	DEBT_PLAN_OPEN_WORDS,
	DEBT_PLAN_STALE_WORDS,
	DEBT_PLAN_TAKEN_WORDS,
	DEBT_STALE_WORDS,
	type DebtCreateBody,
	type DebtEditBody,
	type DebtMeta,
	type DebtPaidOffBody,
	type DebtPlanCreateBody,
	type DebtPlanEditBody,
	type DebtPlanEndBody,
	type DebtPlanMeta,
	type DebtPlanWriteResult,
	type DebtsResponse,
	type DebtWriteField,
	type DebtWriteResult,
} from "@home-budget/core/wire";
import { dateInZone } from "@home-budget/core";
import { debtsScenario, shiftDay, tagWords, type DebtsScenario } from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

/** The Debts page calls of the mock data source. */
export interface MockDebts {
	debts(extraCents: number): Promise<DebtsResponse>;
	addDebt(body: DebtCreateBody): Promise<DebtWriteResult>;
	editDebt(id: string, body: DebtEditBody): Promise<DebtWriteResult>;
	markDebtPaidOff(id: string, body: DebtPaidOffBody): Promise<DebtWriteResult>;
	/** The debt management plan (MR-480 to MR-483): set it up, change it, end it. Admin only, like every Debts write. */
	addDebtPlan(body: DebtPlanCreateBody): Promise<DebtPlanWriteResult>;
	editDebtPlan(id: string, body: DebtPlanEditBody): Promise<DebtPlanWriteResult>;
	endDebtPlan(id: string, body: DebtPlanEndBody): Promise<DebtPlanWriteResult>;
	/** What the Worker would write in the audit log, in order: fixed words, never a name or an amount. */
	debtAudit(): readonly string[];
	/** The debts' tags as the Ledger's note reader takes them (MR-484): a debt's tag in a note is a part of a split. */
	debtTagWords(): readonly { readonly tag: string; readonly debtId: string }[];
}

const USED = "That request id was already used for something else. Make a new request.";
const SAVED = "Saved.";
const NOT_FOR_YOU = "Only the admin can change the debts.";
const CHECK_WORDS = "Some of what you entered needs another look.";
const LINK_WORDS = {
	gone: "That payment is not on the Recurring items list any more.",
	income: "A paycheck or other money in can't be the payment on a debt. Pick a bill, or leave this blank.",
	taken: "Another debt already uses that payment.",
	plan: "The debt management plan already uses that payment.",
} as const;
const PLAN_LINK_WORDS = {
	gone: LINK_WORDS.gone,
	income: "A paycheck or other money in can't be the payment on a plan. Pick a bill, or leave this blank.",
	debt: "A debt already uses that payment.",
	plan: "Another plan already uses that payment.",
} as const;
const PLAN_WORDS = {
	gone: "That plan is not there any more.",
	ended: "That plan has ended, so no debt can be put in it.",
} as const;

interface Held {
	readonly debt: Debt;
	readonly recurringId: string | null;
	/** Counts up with each change: the debt's `basis`. */
	readonly version: number;
}

const basisOf = (held: Held): string => `v${String(held.version)}`;

/** A plan as the mock holds it: the plan, the bill that pays it and a count that is its `basis`. */
interface HeldPlan {
	readonly plan: DebtPlan;
	readonly recurringId: string | null;
	readonly version: number;
}
const planBasisOf = (held: HeldPlan): string => `p${String(held.version)}`;

/** The draft carries `inPlan` for the check; a saved debt carries `planId` instead. */
const withoutInPlan = <T extends { readonly inPlan?: true }>(draft: T): Omit<T, "inPlan"> => {
	// eslint-disable-next-line @typescript-eslint/no-unused-vars -- dropped on purpose: a saved debt carries `planId` instead
	const { inPlan, ...rest } = draft;
	return rest;
};
const planFields = (planId: string | null): { readonly planId?: string } =>
	planId === null ? {} : { planId };

const shiftDebt = (debt: Debt, days: number): Debt => ({
	...debt,
	balanceAsOf: shiftDay(debt.balanceAsOf, days),
	...(debt.endDate === undefined ? {} : { endDate: shiftDay(debt.endDate, days) }),
	...(debt.promoDeadline === undefined ? {} : { promoDeadline: shiftDay(debt.promoDeadline, days) }),
	...(debt.endedAt === undefined ? {} : { endedAt: shiftDay(debt.endedAt, days) }),
});

/** Builds the mock debts store, seeded by the `?debts=` switch. */
export function createMockDebts(options: {
	readonly role: Role;
	readonly start: DebtsScenario | undefined;
	readonly clock: Date;
	readonly timeZone: string;
	/** Whole days the public demo follows today by (0 for a scenario). */
	readonly days: number;
	/** The recurring items now (a debt may link one that is a bill). */
	readonly recurringItems: () => readonly RecurringRecord[];
	/** The Ledger's lines now and the tags its notes are read with (without the debts' own): a tagged line moves a debt (MR-485). */
	readonly ledger?: () => { readonly entries: readonly DebtTagEntry[]; readonly vocabulary: TagVocabulary };
	/** The Christmas buyers' tags: no debt may take one. */
	readonly christmasTags?: () => readonly string[];
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
}): MockDebts {
	const { role, fail, days } = options;
	const today = dateInZone(options.clock, options.timeZone);
	const seed = debtsScenario(options.start ?? "list");
	let rows: readonly Held[] = seed.debts.map((debt) => ({
		debt: shiftDebt(debt, days),
		recurringId: null,
		version: 1,
	}));
	let plans: readonly HeldPlan[] =
		seed.plan === undefined ? [] : [{ plan: seed.plan, recurringId: null, version: 1 }];
	const audit: string[] = [];
	const seen = new Map<string, { readonly request: string; readonly result: DebtWriteResult }>();

	const activePlan = (): HeldPlan | undefined => plans.find((p) => p.plan.status === "active");

	/** The debts as the page works them out: a tagged debt is live, the typed balance plus its tagged Ledger lines since (MR-485). */
	const liveDebts = (): readonly Debt[] => {
		const ledger = options.ledger?.();
		const words = debtTagWords(rows.map((r) => r.debt));
		if (ledger === undefined || words.length === 0) return rows.map((r) => r.debt);
		const vocabulary: TagVocabulary = { ...ledger.vocabulary, debts: words };
		const moves = ledger.entries.flatMap((entry) => debtTagMoves(entry, vocabulary));
		return rows.map((r) => {
			const live = debtLiveCents(r.debt, moves, today);
			return live === undefined ? r.debt : { ...r.debt, balanceCents: live };
		});
	};

	/** Why the tag can't be used (the same words as the Worker's), or undefined. The words are the mock's own. */
	const tagProblem = (debtId: string | undefined, tag: string): string | undefined =>
		debtTagProblem(tag, {
			words: tagWords(),
			christmasTags: options.christmasTags?.() ?? [],
			otherDebtTags: rows.flatMap((r) =>
				r.debt.id === debtId || r.debt.tag === undefined ? [] : [r.debt.tag],
			),
		});

	const snapshotOf = (extraCents: number): DebtsSnapshot => {
		const debts = liveDebts();
		const paychecksLeft: Record<string, number> = {};
		for (const debt of debts) {
			if (debt.status !== "active" || debt.kind !== "promo_purchase" || debt.promoDeadline === undefined)
				continue;
			if (debt.promoDeadline < today) continue;
			// A paycheck every other Friday in the Addams household, then the 15th: about one for every 14 days, at least one on the day.
			const left = seed.paychecksLeft[debt.id];
			paychecksLeft[debt.id] =
				left !== undefined && days === 0
					? left
					: Math.max(1, Math.floor(daysTo(debt.promoDeadline) / 14) + 1);
		}
		const active = activePlan();
		return {
			today,
			debts,
			extraCents,
			paychecksLeft,
			...(active === undefined ? {} : { plan: { ...active.plan, billLinked: active.recurringId !== null } }),
		};
	};
	const daysTo = (day: string): number => {
		let n = 0;
		while (addDays(today, n) < day) n += 1;
		return n;
	};

	const guard = (): Promise<never> | undefined => {
		const failed = fail();
		if (failed !== undefined) return failed;
		if (role !== "admin") return Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
		return undefined;
	};

	/** The link as asked, checked against the recurring items now and the other debts (a bill, active, not another debt's). */
	const linkProblem = (recurringId: string, exceptDebtId: string | undefined): string | undefined => {
		const item = options.recurringItems().find((i) => i.id === recurringId);
		if (item === undefined) return LINK_WORDS.gone;
		if (item.kind === "income" || item.paycheck !== undefined) return LINK_WORDS.income;
		if (rows.some((r) => r.recurringId === recurringId && r.debt.id !== exceptDebtId))
			return LINK_WORDS.taken;
		if (plans.some((p) => p.recurringId === recurringId)) return LINK_WORDS.plan;
		return undefined;
	};

	/** The same check for the plan's own bill: a bill, active, and neither a debt's nor another plan's. */
	const planLinkProblem = (recurringId: string, exceptPlanId: string | undefined): string | undefined => {
		const item = options.recurringItems().find((i) => i.id === recurringId);
		if (item === undefined) return PLAN_LINK_WORDS.gone;
		if (item.kind === "income" || item.paycheck !== undefined) return PLAN_LINK_WORDS.income;
		if (rows.some((r) => r.recurringId === recurringId)) return PLAN_LINK_WORDS.debt;
		if (plans.some((p) => p.recurringId === recurringId && p.plan.id !== exceptPlanId))
			return PLAN_LINK_WORDS.plan;
		return undefined;
	};

	/** The plan a debt is to be put in: it exists and is active. */
	const planProblem = (planId: string): string | undefined => {
		const held = plans.find((p) => p.plan.id === planId);
		if (held === undefined) return PLAN_WORDS.gone;
		return held.plan.status === "active" ? undefined : PLAN_WORDS.ended;
	};

	/** Another active debt is already the family loan (only one can be). */
	const familyLoanTaken = (exceptDebtId: string | undefined): boolean =>
		rows.some(
			(r) => r.debt.tracksFamilyLoan === true && r.debt.status === "active" && r.debt.id !== exceptDebtId,
		);
	const FAMILY_LOAN_TAKEN = "Another debt is already the family loan. Only one debt can be.";

	const remember = (requestId: string, request: string, result: DebtWriteResult): DebtWriteResult => {
		seen.set(requestId, {
			request,
			result: result.result === "saved" ? { ...result, message: SAVED } : result,
		});
		return result;
	};

	/** The first answer this request id got, a 409 for the same id with something else, or undefined for a new press. */
	const replay = (requestId: string, request: string): DebtWriteResult | undefined => {
		const first = seen.get(requestId);
		if (first === undefined) return undefined;
		if (first.request !== request) throw new DataSourceError(USED, { status: 409 });
		return first.result;
	};

	const refused = (
		errors: Extract<DebtWriteResult, { result: "refused" }>["errors"],
		first: DebtWriteField,
	): DebtWriteResult => ({
		result: "refused",
		message: CHECK_WORDS,
		errors,
		first,
	});

	const seenPlans = new Map<string, { readonly request: string; readonly result: DebtPlanWriteResult }>();
	const rememberPlan = (
		requestId: string,
		request: string,
		result: DebtPlanWriteResult,
	): DebtPlanWriteResult => {
		seenPlans.set(requestId, { request, result });
		return result;
	};
	const replayPlan = (requestId: string, request: string): DebtPlanWriteResult | undefined => {
		const first = seenPlans.get(requestId);
		if (first === undefined) return undefined;
		if (first.request !== request) throw new DataSourceError(USED, { status: 409 });
		return first.result;
	};
	const writePlan = (run: () => DebtPlanWriteResult): Promise<DebtPlanWriteResult> => {
		try {
			return Promise.resolve(run());
		} catch (error) {
			return Promise.reject(error instanceof Error ? error : new Error("The mock write failed."));
		}
	};

	const write = (run: () => DebtWriteResult): Promise<DebtWriteResult> => {
		try {
			return Promise.resolve(run());
		} catch (error) {
			return Promise.reject(error instanceof Error ? error : new Error("The mock write failed."));
		}
	};

	return {
		debts: (extraCents) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const snapshot = snapshotOf(extraCents);
			const meta: Record<string, DebtMeta> = Object.fromEntries(
				rows.map((r) => [r.debt.id, { basis: basisOf(r), recurringId: r.recurringId }]),
			);
			const active = activePlan();
			const planMeta: DebtPlanMeta | null =
				active === undefined ? null : { basis: planBasisOf(active), recurringId: active.recurringId };
			return Promise.resolve({ snapshot, page: debtsPage(snapshot, role), meta, planMeta });
		},

		addDebt: (body) =>
			guard() ??
			write(() => {
				const planId = body.planId ?? null;
				const request = JSON.stringify(["add", body.debt, body.recurringId ?? null, planId]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const checked = debtCheck({ ...body.debt, inPlan: planId !== null });
				if (!checked.ok) return refused(checked.errors, checked.first);
				const ownBill = planBillWords(planId !== null, (body.recurringId ?? null) !== null);
				if (ownBill !== undefined) return refused({ recurring: ownBill }, "recurring");
				if (planId !== null) {
					const problem = planProblem(planId);
					if (problem !== undefined) return refused({ plan: problem }, "plan");
				}
				if (checked.debt.tracksFamilyLoan === true && familyLoanTaken(undefined))
					return refused({ familyLoan: FAMILY_LOAN_TAKEN }, "familyLoan");
				if (checked.debt.tag !== undefined) {
					const problem = tagProblem(undefined, checked.debt.tag);
					if (problem !== undefined) return refused({ tag: problem }, "tag");
				}
				const recurringId = body.recurringId ?? null;
				if (recurringId !== null) {
					const problem = linkProblem(recurringId, undefined);
					if (problem !== undefined) return refused({ recurring: problem }, "recurring");
				}
				const id = `debt-${body.requestId}`;
				rows = [
					...rows,
					{
						debt: {
							id,
							...withoutInPlan(checked.debt),
							balanceAsOf: today,
							status: "active",
							...planFields(planId),
						},
						recurringId,
						version: 1,
					},
				];
				audit.push(`create ${id}`);
				return remember(body.requestId, request, { result: "saved", debtId: id, message: SAVED });
			}),

		editDebt: (id, body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify([
					"edit",
					id,
					body.basis,
					body.debt,
					body.recurringId ?? "keep",
					body.planId === undefined ? "keep" : body.planId,
				]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const held = rows.find((r) => r.debt.id === id);
				if (held === undefined) return { result: "gone", message: DEBT_GONE_WORDS };
				if (held.debt.status === "paid_off")
					return { result: "refused", message: DEBT_PAID_OFF_WORDS, errors: {}, first: null };
				if (basisOf(held) !== body.basis) return { result: "stale", message: DEBT_STALE_WORDS };
				const plan = body.planId === undefined ? (held.debt.planId ?? null) : body.planId;
				const checked = debtCheck({ ...body.debt, inPlan: plan !== null });
				if (!checked.ok) return refused(checked.errors, checked.first);
				if (checked.debt.tracksFamilyLoan === true && familyLoanTaken(id))
					return refused({ familyLoan: FAMILY_LOAN_TAKEN }, "familyLoan");
				if (checked.debt.tag !== undefined) {
					const problem = tagProblem(id, checked.debt.tag);
					if (problem !== undefined) return refused({ tag: problem }, "tag");
				}
				const link = body.recurringId === undefined ? held.recurringId : body.recurringId;
				const ownBill = planBillWords(plan !== null, link !== null);
				if (ownBill !== undefined) return refused({ recurring: ownBill }, "recurring");
				if (plan !== null && plan !== (held.debt.planId ?? null)) {
					const problem = planProblem(plan);
					if (problem !== undefined) return refused({ plan: problem }, "plan");
				}
				if (link !== null && link !== held.recurringId) {
					const problem = linkProblem(link, id);
					if (problem !== undefined) return refused({ recurring: problem }, "recurring");
				}
				const next: Held = {
					debt: {
						id,
						...withoutInPlan(checked.debt),
						// The day moves only when the balance was typed in again or the tag changed (the Worker does the same).
						balanceAsOf:
							held.debt.balanceCents === checked.debt.balanceCents && held.debt.tag === checked.debt.tag
								? held.debt.balanceAsOf
								: today,
						status: "active",
						...planFields(plan),
					},
					recurringId: link,
					version: held.version + 1,
				};
				rows = rows.map((r) => (r.debt.id === id ? next : r));
				audit.push(`update ${id}`);
				return remember(body.requestId, request, { result: "saved", debtId: id, message: SAVED });
			}),

		markDebtPaidOff: (id, body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify(["paid-off", id, body.basis]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const held = rows.find((r) => r.debt.id === id);
				if (held === undefined) return { result: "gone", message: DEBT_GONE_WORDS };
				if (held.debt.status === "paid_off")
					return { result: "refused", message: DEBT_PAID_OFF_WORDS, errors: {}, first: null };
				if (basisOf(held) !== body.basis) return { result: "stale", message: DEBT_STALE_WORDS };
				const next: Held = {
					debt: { ...held.debt, balanceCents: 0, balanceAsOf: today, status: "paid_off", endedAt: today },
					recurringId: held.recurringId,
					version: held.version + 1,
				};
				rows = rows.map((r) => (r.debt.id === id ? next : r));
				audit.push(`paid-off ${id}`);
				return remember(body.requestId, request, {
					result: "saved",
					debtId: id,
					message: SAVED,
					recurringEnded: held.recurringId !== null,
				});
			}),

		addDebtPlan: (body) =>
			guard() ??
			writePlan(() => {
				const request = JSON.stringify([
					"plan-add",
					body.name,
					body.recurringId ?? null,
					body.rolloverOrder ?? "smallest_balance",
				]);
				const again = replayPlan(body.requestId, request);
				if (again !== undefined) return again;
				const checked = debtPlanCheck({ name: body.name });
				if (!checked.ok)
					return { result: "refused", message: CHECK_WORDS, errors: { name: checked.error }, first: "name" };
				if (activePlan() !== undefined)
					return { result: "refused", message: DEBT_PLAN_TAKEN_WORDS, errors: {}, first: null };
				const recurringId = body.recurringId ?? null;
				if (recurringId !== null) {
					const problem = planLinkProblem(recurringId, undefined);
					if (problem !== undefined)
						return {
							result: "refused",
							message: CHECK_WORDS,
							errors: { recurring: problem },
							first: "recurring",
						};
				}
				const id = `debt-plan-${body.requestId}`;
				plans = [
					...plans,
					{
						plan: {
							id,
							name: checked.name,
							status: "active",
							billLinked: recurringId !== null,
							rolloverOrder: body.rolloverOrder ?? "smallest_balance",
						},
						recurringId,
						version: 1,
					},
				];
				audit.push(`plan-create ${id}`);
				return rememberPlan(body.requestId, request, { result: "saved", planId: id, message: SAVED });
			}),

		editDebtPlan: (id, body) =>
			guard() ??
			writePlan(() => {
				const request = JSON.stringify([
					"plan-edit",
					id,
					body.basis,
					body.name,
					body.recurringId ?? "keep",
					body.rolloverOrder ?? "keep",
				]);
				const again = replayPlan(body.requestId, request);
				if (again !== undefined) return again;
				const held = plans.find((p) => p.plan.id === id);
				if (held === undefined) return { result: "gone", message: DEBT_PLAN_GONE_WORDS };
				if (held.plan.status === "ended")
					return { result: "refused", message: DEBT_PLAN_ENDED_WORDS, errors: {}, first: null };
				if (planBasisOf(held) !== body.basis) return { result: "stale", message: DEBT_PLAN_STALE_WORDS };
				const checked = debtPlanCheck({ name: body.name });
				if (!checked.ok)
					return { result: "refused", message: CHECK_WORDS, errors: { name: checked.error }, first: "name" };
				const link = body.recurringId === undefined ? held.recurringId : body.recurringId;
				if (link !== null && link !== held.recurringId) {
					const problem = planLinkProblem(link, id);
					if (problem !== undefined)
						return {
							result: "refused",
							message: CHECK_WORDS,
							errors: { recurring: problem },
							first: "recurring",
						};
				}
				plans = plans.map((p) =>
					p.plan.id === id
						? {
								plan: {
									...p.plan,
									name: checked.name,
									billLinked: link !== null,
									rolloverOrder: body.rolloverOrder ?? p.plan.rolloverOrder ?? "smallest_balance",
								},
								recurringId: link,
								version: p.version + 1,
							}
						: p,
				);
				audit.push(`plan-update ${id}`);
				return rememberPlan(body.requestId, request, { result: "saved", planId: id, message: SAVED });
			}),

		endDebtPlan: (id, body) =>
			guard() ??
			writePlan(() => {
				const request = JSON.stringify(["plan-end", id, body.basis]);
				const again = replayPlan(body.requestId, request);
				if (again !== undefined) return again;
				const held = plans.find((p) => p.plan.id === id);
				if (held === undefined) return { result: "gone", message: DEBT_PLAN_GONE_WORDS };
				if (held.plan.status === "ended")
					return { result: "refused", message: DEBT_PLAN_ENDED_WORDS, errors: {}, first: null };
				if (planBasisOf(held) !== body.basis) return { result: "stale", message: DEBT_PLAN_STALE_WORDS };
				if (rows.some((r) => r.debt.planId === id && r.debt.status === "active"))
					return { result: "refused", message: DEBT_PLAN_OPEN_WORDS, errors: {}, first: null };
				plans = plans.map((p) =>
					p.plan.id === id
						? {
								plan: { ...p.plan, status: "ended", endedAt: today },
								recurringId: p.recurringId,
								version: p.version + 1,
							}
						: p,
				);
				audit.push(`plan-end ${id}`);
				return rememberPlan(body.requestId, request, {
					result: "saved",
					planId: id,
					message: SAVED,
					billEnded: held.recurringId !== null,
				});
			}),

		debtAudit: () => audit,
		debtTagWords: () => debtTagWords(rows.map((r) => r.debt)),
	};
}
