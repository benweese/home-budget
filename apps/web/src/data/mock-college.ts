/**
 * The mock of the College page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers, with the SAME core checks (`collegeKidCheck`, `collegeAssumptionsCheck`): a form that isn't good
 * comes back `refused` with core's words, a row that changed since it was read `stale`, one that isn't there `gone`. The same request
 * id answers the same and writes once; the same id for something else rejects with a 409. Both people read; a Member's write rejects
 * with a 403. It starts as `?college=list|empty|edges` says (`list` when nothing is said).
 */

import {
	COLLEGE_DEFAULTS,
	COLLEGE_MAX_KIDS,
	addDays,
	collegeAssumptionsCheck,
	collegeAssumptionsPriced,
	collegeKidCheck,
	collegeKidPriced,
	dateInZone,
	type CollegeAssumptions,
	type CollegeKid,
} from "@home-budget/core";
import {
	COLLEGE_CHECK_WORDS,
	COLLEGE_FULL_WORDS,
	COLLEGE_GONE_WORDS,
	COLLEGE_SAVED_WORDS,
	COLLEGE_STALE_WORDS,
	type CollegeAssumptionsBody,
	type CollegeAssumptionsResult,
	type CollegeKidCreateBody,
	type CollegeKidEditBody,
	type CollegeKidRemoveBody,
	type CollegeKidResult,
	type CollegeResponse,
} from "@home-budget/core/wire";
import { COLLEGE_LAST4, collegeScenario, settings, type CollegeScenario } from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";
import { monthsBetween, shiftDeposits } from "./shift-deposits.ts";

/** The College page calls of the mock data source. */
export interface MockCollege {
	college(): Promise<CollegeResponse>;
	addCollegeKid(body: CollegeKidCreateBody): Promise<CollegeKidResult>;
	editCollegeKid(id: string, body: CollegeKidEditBody): Promise<CollegeKidResult>;
	removeCollegeKid(id: string, body: CollegeKidRemoveBody): Promise<CollegeKidResult>;
	saveCollegeAssumptions(body: CollegeAssumptionsBody): Promise<CollegeAssumptionsResult>;
}

const USED = "That request id was already used for something else. Make a new request.";
const NOT_FOR_YOU =
	"Only an Admin can add, change or remove a kid on the College page, or change its assumptions.";

/** The bank's lines are the admin's only, as on the Worker (MR-594). */
const shownTo = (role: Role, kid: CollegeKid): CollegeKid => {
	if (role === "admin") return kid;
	const rest = { ...kid };
	delete rest.bankLines;
	return rest;
};

/** Builds the mock college store, seeded by the `?college=` switch. */
export function createMockCollege(options: {
	readonly role: Role;
	readonly start: CollegeScenario | undefined;
	readonly clock: Date;
	/** How far the demo's "today" is from the fixtures', so a balance's day moves with it. */
	readonly days: number;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
}): MockCollege {
	const { role, fail, days } = options;
	const today = dateInZone(options.clock, settings.timeZone);
	const fixture = collegeScenario(options.start ?? "list");
	let kids: readonly { readonly kid: CollegeKid; readonly version: number; readonly last4?: string }[] =
		fixture.kids.map((kid) => {
			// A linked kid has the digits it was linked by, as on the Worker.
			const last4 = COLLEGE_LAST4[kid.id];
			return {
				kid: shiftDeposits(
					{ ...kid, balanceAsOf: addDays(kid.balanceAsOf, days) },
					monthsBetween(fixture.today, addDays(fixture.today, days)),
				),
				version: 1,
				...(last4 === undefined ? {} : { last4 }),
			};
		});
	let assumptions: CollegeAssumptions = COLLEGE_DEFAULTS;
	let assumptionsVersion = 0;
	let made = 0;
	const basisOf = (version: number): string => `v${String(version)}`;
	const assumptionsBasis = (): string => (assumptionsVersion === 0 ? "none" : basisOf(assumptionsVersion));

	/** The answers by request id, one memory for one kind of write: a repeat of a request answers the same, another request with its id is a 409. */
	const memory = <T extends { readonly result: string }>() => {
		const seen = new Map<string, { readonly request: string; readonly result: T }>();
		/** A Member is turned away. Only a saved answer is remembered, as the Worker keeps only what it wrote. */
		return (requestId: string, request: unknown, act: () => T): Promise<T> => {
			const failed = fail();
			if (failed !== undefined) return failed;
			if (role !== "admin") return Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
			const key = JSON.stringify(request);
			const earlier = seen.get(requestId);
			if (earlier !== undefined) {
				return earlier.request === key
					? Promise.resolve(earlier.result)
					: Promise.reject(new DataSourceError(USED, { status: 409 }));
			}
			const result = act();
			if (result.result === "saved") seen.set(requestId, { request: key, result });
			return Promise.resolve(result);
		};
	};
	const kidWrite = memory<CollegeKidResult>();
	const assumptionsWrite = memory<CollegeAssumptionsResult>();

	const saved = (kidId: string): CollegeKidResult => ({
		result: "saved",
		kidId,
		message: COLLEGE_SAVED_WORDS,
	});
	/** The kid's row when `basis` is current; otherwise the answer to give. */
	const current = (id: string, basis: string) => {
		const row = kids.find((k) => k.kid.id === id);
		if (row === undefined) return { answer: { result: "gone", message: COLLEGE_GONE_WORDS } as const };
		if (basisOf(row.version) !== basis) {
			return { answer: { result: "stale", message: COLLEGE_STALE_WORDS } as const };
		}
		return { row };
	};

	return {
		college: async () => {
			const failed = fail();
			if (failed !== undefined) return failed;
			return {
				snapshot: { today, kids: kids.map((k) => shownTo(role, k.kid)), assumptions },
				canEdit: role === "admin",
				// The last 4 is the admin's only, as on the Worker.
				meta: Object.fromEntries(
					kids.map((k) => [
						k.kid.id,
						{
							basis: basisOf(k.version),
							...(role === "admin" && k.last4 !== undefined ? { last4: k.last4 } : {}),
						},
					]),
				),
				assumptionsBasis: assumptionsBasis(),
			};
		},

		addCollegeKid: (body) =>
			kidWrite(body.requestId, ["add", body.kid], () => {
				const check = collegeKidCheck(body.kid, today);
				if (!check.ok) {
					return {
						result: "refused",
						message: COLLEGE_CHECK_WORDS,
						errors: check.errors,
						first: check.first,
					};
				}
				if (kids.length >= COLLEGE_MAX_KIDS) {
					return { result: "refused", message: COLLEGE_FULL_WORDS, errors: {}, first: null };
				}
				made += 1;
				const id = `college-new-${String(made)}`;
				kids = [
					...kids,
					{
						kid: { id, ...collegeKidPriced(check.kid, undefined, today) },
						version: 1,
						...(check.last4 === undefined ? {} : { last4: check.last4 }),
					},
				];
				return saved(id);
			}),

		editCollegeKid: (id, body) =>
			kidWrite(body.requestId, ["edit", id, body.basis, body.kid], () => {
				const { row, answer } = current(id, body.basis);
				if (row === undefined) return answer;
				const check = collegeKidCheck(body.kid, today);
				if (!check.ok) {
					return {
						result: "refused",
						message: COLLEGE_CHECK_WORDS,
						errors: check.errors,
						first: check.first,
					};
				}
				// As on the Worker: a typed figure or another last 4 is no longer the bank's (MR-567).
				const bank =
					row.kid.balanceFromBank === true &&
					check.last4 === row.last4 &&
					check.kid.balanceCents === row.kid.balanceCents &&
					check.kid.balanceAsOf === row.kid.balanceAsOf;
				const priced = {
					id,
					...collegeKidPriced(check.kid, row.kid, today),
					...(bank ? { balanceFromBank: true } : {}),
					// Another last 4 is another account, so the old one's lines go with it.
					...(check.last4 === row.last4 && row.kid.deposits !== undefined
						? { deposits: row.kid.deposits }
						: {}),
					...(check.last4 === row.last4 && row.kid.bankLines !== undefined
						? { bankLines: row.kid.bankLines }
						: {}),
				};
				kids = kids.map((k) =>
					k.kid.id === id
						? {
								kid: priced,
								version: k.version + 1,
								...(check.last4 === undefined ? {} : { last4: check.last4 }),
							}
						: k,
				);
				return saved(id);
			}),

		removeCollegeKid: (id, body) =>
			kidWrite(body.requestId, ["remove", id, body.basis], () => {
				const { row, answer } = current(id, body.basis);
				if (row === undefined) return answer;
				kids = kids.filter((k) => k.kid.id !== id);
				return saved(id);
			}),

		saveCollegeAssumptions: (body) =>
			assumptionsWrite(body.requestId, ["assumptions", body.basis, body.assumptions], () => {
				if (body.basis !== assumptionsBasis()) return { result: "stale", message: COLLEGE_STALE_WORDS };
				const check = collegeAssumptionsCheck(body.assumptions);
				if (!check.ok) {
					return {
						result: "refused",
						message: COLLEGE_CHECK_WORDS,
						errors: check.errors,
						first: check.first,
					};
				}
				assumptions = collegeAssumptionsPriced(check.assumptions, assumptions, today);
				assumptionsVersion += 1;
				return { result: "saved", message: COLLEGE_SAVED_WORDS };
			}),
	};
}
