/**
 * The demo's net worth (MR-640 to MR-643): today's figures are whatever the other demo pages hold, so the card agrees with Savings,
 * Debts, Retirement and College. The earlier month ends are made up from them (savings growing, debts shrinking), since the demo
 * has no hourly job to record them. Each call builds a fresh copy.
 */

import {
	addDays,
	parseIsoDate,
	type CollegeKid,
	type Debt,
	type IsoDate,
	type NetWorthBalance,
	type NetWorthInput,
	type NetWorthItem,
	type NetWorthRecord,
	type RetirementSnapshot,
} from "@home-budget/core";

/** What the demo holds today, as its other pages show it. */
export interface NetWorthDemoParts {
	readonly today: IsoDate;
	readonly checkingCents: number;
	/** Left out when the demo household has no savings account. */
	readonly savingsCents?: number;
	readonly debts: readonly Debt[];
	readonly retirement: Pick<RetirementSnapshot, "people" | "accounts">;
	readonly college: readonly CollegeKid[];
}

/** How many month ends the demo makes up. */
const MONTHS_BACK = 5;

/** The last day of each of the months before `today`'s, oldest first. */
function monthEnds(today: IsoDate): IsoDate[] {
	const ends: IsoDate[] = [];
	let day = today;
	for (let i = 0; i < MONTHS_BACK; i += 1) {
		day = addDays(parseIsoDate(`${day.slice(0, 7)}-01`), -1);
		ends.unshift(day);
	}
	return ends;
}

/** The made-up past of one thing: `percentPerMonth` less for each month back (negative for a debt, which was higher). */
function recordsFor(now: NetWorthBalance, today: IsoDate, percentPerMonth: number): NetWorthRecord[] {
	const ends = monthEnds(today);
	return ends.map((day, i) => ({
		day,
		asOf: day,
		cents: Math.round((now.cents * (100 - percentPerMonth * (ends.length - i))) / 100),
	}));
}

/** The demo's things with their made-up history. */
export function netWorthDemoInput(parts: NetWorthDemoParts): NetWorthInput {
	const { today } = parts;
	const first = monthEnds(today).at(0) ?? today;
	const nameOf = (id: string): string => parts.retirement.people.find((p) => p.id === id)?.name ?? id;
	const thing = (
		key: string,
		group: NetWorthItem["group"],
		name: string,
		now: NetWorthBalance | undefined,
		percentPerMonth: number,
	): NetWorthItem => ({
		key,
		group,
		name,
		from: first,
		...(now === undefined ? {} : { now }),
		records: now === undefined ? [] : recordsFor(now, today, percentPerMonth),
	});
	const items: NetWorthItem[] = [
		thing("account:checking", "checking", "Checking", { cents: parts.checkingCents, asOf: today }, 1),
		thing(
			"account:savings",
			"savings",
			"Savings",
			parts.savingsCents === undefined ? undefined : { cents: parts.savingsCents, asOf: today },
			3,
		),
		...parts.retirement.accounts.map((a) =>
			thing(`retirement:${a.id}`, "retirement", `${nameOf(a.personId)}'s ${a.name}`, a.balance, 2),
		),
		...parts.college.map((kid) =>
			thing(
				`college:${kid.id}`,
				"college",
				`${kid.name}'s college savings`,
				{ cents: kid.balanceCents, asOf: kid.balanceAsOf },
				2,
			),
		),
		...parts.debts.map((debt): NetWorthItem => {
			const owed = thing(
				`debt:${debt.id}`,
				"debt",
				debt.name,
				{ cents: debt.balanceCents, asOf: debt.balanceAsOf },
				-3,
			);
			if (debt.status !== "paid_off" || debt.endedAt === undefined) return owed;
			return { ...owed, ended: { day: debt.endedAt, how: "paid-off" } };
		}),
	];
	return { today, items, recordingSince: first };
}
