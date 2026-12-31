/**
 * The mock of the Retirement page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but
 * memory). It answers what the Worker answers and runs the SAME core checks: everyone reads, only the admin writes (a Member's write
 * rejects 403), a member is never sent a last 4, the same request id answers the same and writes once, the same id for something else
 * rejects with a 409, and a row changed since the page read it is `stale`. The starting household comes from
 * `?retirement=list|empty|over|due|stale`.
 */

import {
	dateInZone,
	parseIsoDate,
	type IsoDate,
	RETIREMENT_ACCOUNTS_MAX,
	retirementAccountCheck,
	retirementAssumptionsCheck,
	retirementBalanceCheck,
	retirementEstimateCheck,
	retirementProfileCheck,
	type RetirementAccount,
	type RetirementErrors,
	type RetirementField,
	type RetirementPay,
	type RetirementSnapshot,
} from "@home-budget/core";
import type {
	RetirementAccountCreateBody,
	RetirementAccountEditBody,
	RetirementAccountRemoveBody,
	RetirementAssumptionsBody,
	RetirementBalanceBody,
	RetirementEstimateBody,
	RetirementProfileBody,
	RetirementResponse,
	RetirementWriteResult,
} from "@home-budget/core/wire";
import { retirementScenario, shiftDay, type RetirementScenario } from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

/** The Retirement page calls of the mock data source. */
export interface MockRetirement {
	retirement(): Promise<RetirementResponse>;
	saveRetirementProfile(personId: string, body: RetirementProfileBody): Promise<RetirementWriteResult>;
	addRetirementAccount(body: RetirementAccountCreateBody): Promise<RetirementWriteResult>;
	editRetirementAccount(id: string, body: RetirementAccountEditBody): Promise<RetirementWriteResult>;
	removeRetirementAccount(id: string, body: RetirementAccountRemoveBody): Promise<RetirementWriteResult>;
	saveRetirementBalance(id: string, body: RetirementBalanceBody): Promise<RetirementWriteResult>;
	saveRetirementEstimate(body: RetirementEstimateBody): Promise<RetirementWriteResult>;
	saveRetirementAssumptions(body: RetirementAssumptionsBody): Promise<RetirementWriteResult>;
}

const USED = "That request id was already used for something else. Make a new request.";
const NOT_FOR_YOU = "Only an Admin can change the retirement figures.";
const STALE = "This changed while you had the page open. Check it and try again.";
const GONE = "That isn't there any more.";
const REFUSED = "Some of what you entered needs another look.";

const stale: RetirementWriteResult = { result: "stale", message: STALE };
const gone: RetirementWriteResult = { result: "gone", message: GONE };
const saved: RetirementWriteResult = { result: "saved", message: "Saved." };
const refused = (errors: RetirementErrors, first: RetirementField): RetirementWriteResult => ({
	result: "refused",
	message: REFUSED,
	errors: { ...errors },
	first,
});

/** What an account keeps of the percents and salary: nothing when all are blank. */
const payPart = (pay: RetirementPay | undefined): { readonly pay?: RetirementPay } =>
	pay === undefined || Object.keys(pay).length === 0 ? {} : { pay };

/**
 * The public demo follows today, so the bank lines and the months they were worked from move with it, by whole months: a line keeps its
 * day of the month (the 28th at most), so the current month never turns into a full one.
 */
const shiftLines = (account: RetirementAccount, months: number): RetirementAccount => {
	const { deposits, bankLines } = account;
	if (months === 0 || deposits === undefined || bankLines === undefined) return account;
	const month = (text: string): string => {
		const index = Number(text.slice(0, 4)) * 12 + Number(text.slice(5, 7)) - 1 + months;
		return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
	};
	const day = (from: IsoDate): IsoDate =>
		parseIsoDate(`${month(from)}-${String(Math.min(28, Number(from.slice(8)))).padStart(2, "0")}`);
	const { monthly } = deposits;
	return {
		...account,
		deposits: {
			...deposits,
			since: day(deposits.since),
			...(monthly === undefined
				? {}
				: { monthly: { ...monthly, fromMonth: month(monthly.fromMonth), toMonth: month(monthly.toMonth) } }),
		},
		bankLines: bankLines.map((line) => ({ ...line, day: day(line.day) })),
	};
};

/** How many months `days` whole days past `from` lands in. */
const monthsOn = (from: IsoDate, days: number): number => {
	const to = shiftDay(from, days);
	const index = (day: string): number => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
	return index(to) - index(from);
};

/** Builds the mock retirement household, seeded by the `?retirement=` switch. */
export function createMockRetirement(options: {
	readonly role: Role;
	readonly start: RetirementScenario | undefined;
	readonly clock: Date;
	readonly timeZone: string;
	/** Whole days the public demo follows today by (0 for a scenario). */
	readonly days: number;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
}): MockRetirement {
	const { role, fail, days } = options;
	const today = dateInZone(options.clock, options.timeZone);
	const year = Number(today.slice(0, 4));
	const seed = retirementScenario(options.start ?? "list");
	// The estimates keep their distance from "this year", so the public demo doesn't ask for them again each January.
	const seedYear = Number(seed.today.slice(0, 4));
	let state: RetirementSnapshot = {
		...seed,
		today,
		accounts: seed.accounts
			.map((a) =>
				a.balance === undefined
					? a
					: { ...a, balance: { ...a.balance, asOf: shiftDay(a.balance.asOf, days) } },
			)
			.map((a) => shiftLines(a, monthsOn(seed.today, days))),
		estimates: seed.estimates.map((e) => ({ ...e, enteredYear: e.enteredYear - seedYear + year })),
	};
	let made = 0;
	const nextVersion = (): string => `v${String((made += 1))}`;
	const versions = new Map<string, string>(state.accounts.map((a) => [a.id, "v0"]));
	const estimateIds = new Map<string, string>(
		state.estimates.filter((e) => e.enteredYear === year).map((e) => [e.personId, `est-${e.personId}`]),
	);
	const profileVersions = new Map<string, string>(
		state.people.filter((p) => p.birthMonth !== undefined).map((p) => [p.id, "v0"]),
	);
	let assumptionsVersion = "";
	const seen = new Map<string, { readonly request: string; readonly result: RetirementWriteResult }>();

	/** The write as one press: the failure switch, the admin only, and the same answer for the same request id. */
	const write = (
		requestId: string,
		request: unknown,
		run: () => RetirementWriteResult,
	): Promise<RetirementWriteResult> => {
		const failed = fail();
		if (failed !== undefined) return failed;
		if (role !== "admin") return Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
		const asked = JSON.stringify(request);
		const again = seen.get(requestId);
		if (again !== undefined) {
			return again.request === asked
				? Promise.resolve(again.result)
				: Promise.reject(new DataSourceError(USED, { status: 409 }));
		}
		const result = run();
		if (result.result === "saved") seen.set(requestId, { request: asked, result });
		return Promise.resolve(result);
	};

	const hasPerson = (id: string): boolean => state.people.some((p) => p.id === id);
	const accountOf = (id: string): RetirementAccount | undefined => state.accounts.find((a) => a.id === id);
	const putAccount = (next: RetirementAccount): void => {
		state = { ...state, accounts: state.accounts.map((a) => (a.id === next.id ? next : a)) };
	};

	return {
		retirement: () => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const admin = role === "admin";
			const snapshot: RetirementSnapshot = admin
				? state
				: {
						...state,
						accounts: state.accounts.map((a) => {
							const rest = { ...a };
							delete rest.last4;
							delete rest.pay;
							delete rest.bankLines;
							return rest;
						}),
					};
			return Promise.resolve({
				snapshot,
				canEdit: admin,
				meta: {
					people: Object.fromEntries(state.people.map((p) => [p.id, profileVersions.get(p.id) ?? ""])),
					accounts: Object.fromEntries(state.accounts.map((a) => [a.id, versions.get(a.id) ?? ""])),
					estimates: Object.fromEntries(state.people.map((p) => [p.id, estimateIds.get(p.id) ?? ""])),
					assumptions: assumptionsVersion,
				},
			});
		},

		saveRetirementProfile: (personId, body) =>
			write(body.requestId, ["profile", personId, body], () => {
				if (!hasPerson(personId)) return gone;
				const checked = retirementProfileCheck(body, today);
				if (!checked.ok) return refused(checked.errors, checked.first);
				if ((profileVersions.get(personId) ?? "") !== body.basis) return stale;
				const { birthMonth, targetAge } = checked.value;
				state = {
					...state,
					people: state.people.map((p) =>
						p.id === personId
							? { id: p.id, name: p.name, targetAge, ...(birthMonth === null ? {} : { birthMonth }) }
							: p,
					),
				};
				profileVersions.set(personId, nextVersion());
				return saved;
			}),

		addRetirementAccount: (body) =>
			write(body.requestId, ["add", body], () => {
				if (!hasPerson(body.personId)) return gone;
				const checked = retirementAccountCheck(body.account);
				if (!checked.ok) return refused(checked.errors, checked.first);
				const balance = body.balance === undefined ? undefined : retirementBalanceCheck(body.balance, today);
				if (balance !== undefined && !balance.ok) return refused(balance.errors, balance.first);
				if (state.accounts.filter((a) => a.personId === body.personId).length >= RETIREMENT_ACCOUNTS_MAX) {
					return refused(
						{ name: `A person can have at most ${String(RETIREMENT_ACCOUNTS_MAX)} accounts.` },
						"name",
					);
				}
				const id = `ret-${body.requestId}`;
				const { last4, pay, ...fields } = checked.value;
				state = {
					...state,
					accounts: [
						...state.accounts,
						{
							id,
							personId: body.personId,
							...fields,
							...(last4 === "" ? {} : { last4 }),
							...payPart(pay),
							linked: false,
							...(balance === undefined ? {} : { balance: { ...balance.value, source: "manual" as const } }),
						},
					],
				};
				versions.set(id, nextVersion());
				return saved;
			}),

		editRetirementAccount: (id, body) =>
			write(body.requestId, ["edit", id, body], () => {
				const row = accountOf(id);
				if (row === undefined) return gone;
				if (versions.get(id) !== body.basis) return stale;
				const checked = retirementAccountCheck(body.account);
				if (!checked.ok) return refused(checked.errors, checked.first);
				const { last4, pay, ...fields } = checked.value;
				const { last4: before, pay: heldPay, deposits, bankLines, ...rest } = row;
				const same = (before ?? "") === last4;
				putAccount({
					...rest,
					...fields,
					...(last4 === "" ? {} : { last4 }),
					...payPart(pay ?? heldPay),
					// New last 4 digits name a different account: its lines and what they said go with the old one.
					...(same && deposits !== undefined ? { deposits } : {}),
					...(same && bankLines !== undefined ? { bankLines } : {}),
					linked: same && row.linked,
				});
				versions.set(id, nextVersion());
				return saved;
			}),

		removeRetirementAccount: (id, body) =>
			write(body.requestId, ["remove", id, body], () => {
				if (accountOf(id) === undefined) return gone;
				if (versions.get(id) !== body.basis) return stale;
				state = { ...state, accounts: state.accounts.filter((a) => a.id !== id) };
				versions.delete(id);
				return { result: "saved", message: "Removed." };
			}),

		saveRetirementBalance: (id, body) =>
			write(body.requestId, ["balance", id, body], () => {
				const row = accountOf(id);
				if (row === undefined) return gone;
				const checked = retirementBalanceCheck(body, today);
				if (!checked.ok) return refused(checked.errors, checked.first);
				const { asOf, cents } = checked.value;
				// The newest day is the one shown: an older balance is kept but doesn't replace it.
				if (row.balance === undefined || row.balance.asOf <= asOf) {
					putAccount({ ...row, balance: { asOf, cents, source: "manual" } });
				}
				return saved;
			}),

		saveRetirementEstimate: (body) =>
			write(body.requestId, ["estimate", body], () => {
				if (!hasPerson(body.personId)) return gone;
				const checked = retirementEstimateCheck(body);
				if (!checked.ok) return refused(checked.errors, checked.first);
				if ((estimateIds.get(body.personId) ?? "") !== body.basis) return stale;
				state = {
					...state,
					estimates: [
						...state.estimates.filter((e) => e.personId !== body.personId),
						{ personId: body.personId, enteredYear: year, ...checked.value },
					],
				};
				estimateIds.set(body.personId, nextVersion());
				return saved;
			}),

		saveRetirementAssumptions: (body) =>
			write(body.requestId, ["assumptions", body], () => {
				const checked = retirementAssumptionsCheck(body);
				if (!checked.ok) return refused(checked.errors, checked.first);
				if (assumptionsVersion !== body.basis) return stale;
				state = { ...state, assumptions: checked.value };
				assumptionsVersion = nextVersion();
				return saved;
			}),
	};
}
