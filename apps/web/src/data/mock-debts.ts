/**
 * The mock of the Debts page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers and uses the SAME core code: a write is checked again by `debtCheck`, the page is built by
 * `debtsPage` from the debts as they stand, and the reminders and the payoff plan come out of it. A debt is written the way the
 * Worker writes it: its id comes from the request id, the same request id answers the same and writes once, the same id for something
 * else rejects with a 409, a debt changed since the page read it is `stale`, and a paid-off debt is final. Everyone reads; only the
 * admin writes (a Member's write rejects 403). The starting debts come from `?debts=list|empty|promo|never|kinds`.
 */

import {
	addDays,
	debtCheck,
	debtsPage,
	type Debt,
	type DebtsSnapshot,
	type RecurringRecord,
} from "@home-budget/core";
import {
	DEBT_GONE_WORDS,
	DEBT_PAID_OFF_WORDS,
	DEBT_STALE_WORDS,
	type DebtCreateBody,
	type DebtEditBody,
	type DebtMeta,
	type DebtPaidOffBody,
	type DebtsResponse,
	type DebtWriteField,
	type DebtWriteResult,
} from "@home-budget/core/wire";
import { dateInZone } from "@home-budget/core";
import { debtsScenario, shiftDay, type DebtsScenario } from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

export interface MockDebts {
	debts(extraCents: number): Promise<DebtsResponse>;
	addDebt(body: DebtCreateBody): Promise<DebtWriteResult>;
	editDebt(id: string, body: DebtEditBody): Promise<DebtWriteResult>;
	markDebtPaidOff(id: string, body: DebtPaidOffBody): Promise<DebtWriteResult>;
	/** What the Worker would write in the audit log, in order: fixed words, never a name or an amount. */
	debtAudit(): readonly string[];
}

const USED = "That request id was already used for something else. Make a new request.";
const SAVED = "Saved.";
const NOT_FOR_YOU = "Only the admin can change the debts.";
const CHECK_WORDS = "Some of what you entered needs another look.";
const LINK_WORDS = {
	gone: "That payment is not on the Recurring items list any more.",
	income: "A paycheck or other money in can't be the payment on a debt. Pick a bill, or leave this blank.",
	taken: "Another debt already uses that payment.",
} as const;

interface Held {
	readonly debt: Debt;
	readonly recurringId: string | null;
	/** Counts up with each change: the debt's `basis`. */
	readonly version: number;
}

const basisOf = (held: Held): string => `v${String(held.version)}`;

const shiftDebt = (debt: Debt, days: number): Debt => ({
	...debt,
	balanceAsOf: shiftDay(debt.balanceAsOf, days),
	...(debt.endDate === undefined ? {} : { endDate: shiftDay(debt.endDate, days) }),
	...(debt.promoDeadline === undefined ? {} : { promoDeadline: shiftDay(debt.promoDeadline, days) }),
	...(debt.endedAt === undefined ? {} : { endedAt: shiftDay(debt.endedAt, days) }),
});

export function createMockDebts(options: {
	readonly role: Role;
	readonly start: DebtsScenario | undefined;
	readonly clock: Date;
	readonly timeZone: string;
	/** Whole days the public demo follows today by (0 for a scenario). */
	readonly days: number;
	/** The recurring items now (a debt may link one that is a bill). */
	readonly recurringItems: () => readonly RecurringRecord[];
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
	const audit: string[] = [];
	const seen = new Map<string, { readonly request: string; readonly result: DebtWriteResult }>();

	const snapshotOf = (extraCents: number): DebtsSnapshot => {
		const debts = rows.map((r) => r.debt);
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
		return { today, debts, extraCents, paychecksLeft };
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
		return undefined;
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
			return Promise.resolve({ snapshot, page: debtsPage(snapshot, role), meta });
		},

		addDebt: (body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify(["add", body.debt, body.recurringId ?? null]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const checked = debtCheck(body.debt);
				if (!checked.ok) return refused(checked.errors, checked.first);
				if (checked.debt.tracksFamilyLoan === true && familyLoanTaken(undefined))
					return refused({ familyLoan: FAMILY_LOAN_TAKEN }, "familyLoan");
				const recurringId = body.recurringId ?? null;
				if (recurringId !== null) {
					const problem = linkProblem(recurringId, undefined);
					if (problem !== undefined) return refused({ recurring: problem }, "recurring");
				}
				const id = `debt-${body.requestId}`;
				rows = [
					...rows,
					{ debt: { id, ...checked.debt, balanceAsOf: today, status: "active" }, recurringId, version: 1 },
				];
				audit.push(`create ${id}`);
				return remember(body.requestId, request, { result: "saved", debtId: id, message: SAVED });
			}),

		editDebt: (id, body) =>
			guard() ??
			write(() => {
				const request = JSON.stringify(["edit", id, body.basis, body.debt, body.recurringId ?? "keep"]);
				const again = replay(body.requestId, request);
				if (again !== undefined) return again;
				const held = rows.find((r) => r.debt.id === id);
				if (held === undefined) return { result: "gone", message: DEBT_GONE_WORDS };
				if (held.debt.status === "paid_off")
					return { result: "refused", message: DEBT_PAID_OFF_WORDS, errors: {}, first: null };
				if (basisOf(held) !== body.basis) return { result: "stale", message: DEBT_STALE_WORDS };
				const checked = debtCheck(body.debt);
				if (!checked.ok) return refused(checked.errors, checked.first);
				if (checked.debt.tracksFamilyLoan === true && familyLoanTaken(id))
					return refused({ familyLoan: FAMILY_LOAN_TAKEN }, "familyLoan");
				const link = body.recurringId === undefined ? held.recurringId : body.recurringId;
				if (link !== null && link !== held.recurringId) {
					const problem = linkProblem(link, id);
					if (problem !== undefined) return refused({ recurring: problem }, "recurring");
				}
				const next: Held = {
					debt: {
						id,
						...checked.debt,
						// The day moves only when the balance was typed in again (the Worker does the same).
						balanceAsOf: held.debt.balanceCents === checked.debt.balanceCents ? held.debt.balanceAsOf : today,
						status: "active",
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

		debtAudit: () => audit,
	};
}
