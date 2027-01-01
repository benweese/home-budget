/**
 * What the Retirement page reads (MR-540 to MR-550, MR-590 to MR-593): everyone with a login, their birth month and target age, their
 * accounts with the newest balance of each and what its bank lines say has gone in, their newest Social Security estimate and the
 * assumptions. The app works the figures out from this (`retirementPage`). A member is never sent an account's last 4, its percents
 * or salary, or a bank line.
 */

import {
	accountDeposits,
	listedLines,
	parseIsoDate,
	RETIREMENT_BANK_LINES_SHOWN,
	RETIREMENT_DEFAULT_AGE,
	RETIREMENT_DEFAULT_ASSUMPTIONS,
	withPayContributions,
	type RetirementAccount,
	type RetirementSnapshot,
} from "@home-budget/core";
import type { RetirementMeta, RetirementResponse } from "@home-budget/core/wire";
import { asc, desc, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { loadDeposits } from "./deposits-data.ts";
import type { Clock, Viewer } from "./env.ts";

/** What `GET /api/retirement` answers for this viewer; a Member is never sent an account's last 4. */
export async function loadRetirementResponse(
	db: Db,
	clock: Clock,
	viewer: Viewer,
): Promise<RetirementResponse> {
	const [people, profiles, accounts, balances, estimates, assumptionRows] = await db.batch([
		db
			.select({ id: t.people.id, name: t.people.name, role: t.people.role })
			.from(t.people)
			.where(isNull(t.people.archivedAt))
			.orderBy(asc(t.people.id)),
		db.select().from(t.retirementProfiles),
		db
			.select()
			.from(t.retirementAccounts)
			.where(isNull(t.retirementAccounts.archivedAt))
			.orderBy(asc(t.retirementAccounts.createdAt), asc(t.retirementAccounts.id)),
		// Only the newest day of each account: an account keeps a row for every day a balance was typed or pulled.
		db
			.select()
			.from(t.retirementBalances)
			.where(
				sql`(${t.retirementBalances.accountId}, ${t.retirementBalances.asOf}) IN (SELECT account_id, max(as_of) FROM retirement_balances GROUP BY account_id)`,
			),
		db
			.select()
			.from(t.retirementEstimates)
			.where(isNull(t.retirementEstimates.archivedAt))
			.orderBy(desc(t.retirementEstimates.enteredYear)),
		db.select().from(t.retirementAssumptions),
	]);
	const fed = await loadDeposits(
		db,
		accounts.map((a) => ({ holderId: a.id, bankAccountId: a.bankAccountId })),
	);
	// Read for everyone, since the monthly money is worked out from it; only the Admin is sent the percents and salary.
	const payRows = await db.select().from(t.retirementPay);
	const payOf = new Map(payRows.map((row) => [row.accountId, row]));
	const household = people.filter((person) => person.role !== null);
	const year = Number(clock.today.slice(0, 4));
	const profileOf = new Map(profiles.map((p) => [p.personId, p]));
	const balanceOf = new Map(balances.map((b) => [b.accountId, b]));
	const assumptions = assumptionRows.at(0);
	const admin = viewer.role === "admin";

	const viewAccounts = accounts.map((row) => {
		const balance = balanceOf.get(row.id);
		const feed = fed.get(row.id);
		const pay = payOf.get(row.id);
		const lines = feed?.lines ?? [];
		const account: { -readonly [K in keyof RetirementAccount]: RetirementAccount[K] } = withPayContributions({
			id: row.id,
			personId: row.personId,
			name: row.name,
			kind: row.kind,
			ownMonthlyCents: row.ownMonthlyCents,
			employerMonthlyCents: row.employerMonthlyCents,
			...(admin && row.last4 !== null ? { last4: row.last4 } : {}),
			linked: row.bankAccountId !== "",
			...(feed === undefined ? {} : { deposits: accountDeposits(feed.lines, feed.coverage, clock.today) }),
			...(pay === undefined
				? {}
				: {
						pay: {
							...(pay.ownPercentBp === null ? {} : { ownPercentBp: pay.ownPercentBp }),
							...(pay.employerPercentBp === null ? {} : { employerPercentBp: pay.employerPercentBp }),
							...(pay.salaryCents === null ? {} : { salaryCents: pay.salaryCents }),
						},
					}),
			...(admin && lines.length > 0
				? {
						bankLines: listedLines(lines, RETIREMENT_BANK_LINES_SHOWN),
					}
				: {}),
			...(balance === undefined
				? {}
				: { balance: { asOf: parseIsoDate(balance.asOf), cents: balance.cents, source: balance.source } }),
		});
		if (!admin) delete account.pay;
		return account;
	});
	const snapshot: RetirementSnapshot = {
		today: clock.today,
		people: household.map((person) => {
			const profile = profileOf.get(person.id);
			return {
				id: person.id,
				name: person.name,
				...(profile?.birthMonth == null ? {} : { birthMonth: profile.birthMonth }),
				targetAge: profile?.targetAge ?? RETIREMENT_DEFAULT_AGE,
			};
		}),
		accounts: viewAccounts,
		estimates: household.flatMap((person) => {
			const newest = estimates.find((e) => e.personId === person.id);
			return newest === undefined
				? []
				: [
						{
							personId: newest.personId,
							enteredYear: newest.enteredYear,
							at62Cents: newest.at62Cents,
							at67Cents: newest.at67Cents,
							at70Cents: newest.at70Cents,
						},
					];
		}),
		assumptions:
			assumptions === undefined
				? RETIREMENT_DEFAULT_ASSUMPTIONS
				: {
						growthBp: assumptions.growthBp,
						spreadBp: assumptions.spreadBp,
						withdrawalBp: assumptions.withdrawalBp,
						ssLowPercent: assumptions.ssLowPercent,
					},
	};
	const meta: RetirementMeta = {
		people: Object.fromEntries(household.map((p) => [p.id, profileOf.get(p.id)?.updatedAt ?? ""])),
		accounts: Object.fromEntries(accounts.map((a) => [a.id, a.updatedAt])),
		estimates: Object.fromEntries(
			household.map((p) => [
				p.id,
				estimates.find((e) => e.personId === p.id && e.enteredYear === year)?.id ?? "",
			]),
		),
		assumptions: assumptions?.updatedAt ?? "",
	};
	return { snapshot, meta, canEdit: admin };
}
