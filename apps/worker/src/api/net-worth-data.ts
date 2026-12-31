/**
 * What the Net worth card reads (MR-640 to MR-643): today's balance of each account, debt, college fund and retirement account, and
 * what the hourly job recorded for them before. Retirement keeps its own history (`retirement_balances`), so it is read from there.
 * Every sum and sentence is core's (`netWorthView`); this file only reads rows. The mortgage trust account is never read.
 */

import {
	addDays,
	dateInZone,
	netWorthView,
	parseIsoDate,
	type IsoDate,
	type NetWorthItem,
	type NetWorthRecord,
	type NetWorthView,
} from "@home-budget/core";
import { asc, gte, inArray, min } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { debtsSnapshotFrom, loadDebtRows } from "./debts-data.ts";
import type { Clock } from "./env.ts";
import { loadHousehold } from "./load.ts";
import { checkingOpeningCents } from "./model.ts";

/** How far back the records are read: the card's twelve points and a margin. */
const RECORD_DAYS = 400;

/** Every account, debt and fund the card counts, with today's balance and its records. */
export async function loadNetWorthItems(db: Db, clock: Clock): Promise<NetWorthItem[]> {
	const { today, timeZone } = clock;
	const dayOf = (moment: string): IsoDate => dateInZone(new Date(moment), timeZone);
	const [household, debtRows, accountRows, kidRows, retirementRows, retirementBalances, historyRows] =
		await Promise.all([
			loadHousehold(db),
			loadDebtRows(db),
			db
				.select()
				.from(t.accounts)
				.where(inArray(t.accounts.role, ["checking", "savings"]))
				.orderBy(asc(t.accounts.id)),
			db.select().from(t.collegeKids).orderBy(asc(t.collegeKids.id)),
			db.select().from(t.retirementAccounts).orderBy(asc(t.retirementAccounts.id)),
			db.select().from(t.retirementBalances).orderBy(asc(t.retirementBalances.asOf)),
			db
				.select()
				.from(t.balanceHistory)
				.where(gte(t.balanceHistory.day, addDays(today, -RECORD_DAYS))),
		]);
	const records = new Map<string, NetWorthRecord[]>();
	for (const row of historyRows) {
		const key = `${row.kind}:${row.itemId}`;
		records.set(key, [
			...(records.get(key) ?? []),
			{ day: parseIsoDate(row.day), asOf: parseIsoDate(row.asOf), cents: row.cents },
		]);
	}
	const items: NetWorthItem[] = [];

	for (const role of ["checking", "savings"] as const) {
		const rows = accountRows.filter((row) => row.role === role);
		const name = role === "checking" ? "Checking" : "Savings";
		for (const row of rows) {
			const key = `account:${row.id}`;
			const active = row.archivedAt === null;
			const asOf = row.balanceAsOf === null ? today : dayOf(row.balanceAsOf);
			// Checking is what has posted by today, the figure the pages start from; savings is what the bank last said.
			const cents =
				row.balanceCents === null || !active
					? undefined
					: role === "checking"
						? checkingOpeningCents(household, today, timeZone)
						: row.balanceCents;
			items.push({
				key,
				group: role,
				name,
				from: dayOf(row.createdAt),
				...(row.archivedAt === null
					? {}
					: { ended: { day: dayOf(row.archivedAt), how: "removed" as const } }),
				...(cents === undefined ? {} : { now: { cents, asOf } }),
				records: records.get(key) ?? [],
			});
		}
		// No account set up for the role: named as missing, never counted as nothing.
		if (!rows.some((row) => row.archivedAt === null)) {
			items.push({
				key: `account:none-${role}`,
				group: role,
				name,
				from: today,
				records: [],
			});
		}
	}

	const people = new Map(household.people.map((person) => [person.id, person.name]));
	for (const row of retirementRows) {
		const mine = retirementBalances
			.filter((b) => b.accountId === row.id)
			.map((b) => ({ day: parseIsoDate(b.asOf), asOf: parseIsoDate(b.asOf), cents: b.cents }));
		const latest = mine.at(-1);
		const created = dayOf(row.createdAt);
		const first = mine.at(0)?.day;
		items.push({
			key: `retirement:${row.id}`,
			group: "retirement",
			name: `${people.get(row.personId) ?? "Someone"}'s ${row.name}`,
			// A balance typed for an earlier day counts from that day.
			from: first !== undefined && first < created ? first : created,
			...(row.archivedAt === null ? {} : { ended: { day: dayOf(row.archivedAt), how: "removed" as const } }),
			...(latest === undefined ? {} : { now: { cents: latest.cents, asOf: latest.asOf } }),
			records: mine,
		});
	}

	for (const row of kidRows) {
		const key = `college:${row.id}`;
		items.push({
			key,
			group: "college",
			name: `${row.name}'s college savings`,
			from: dayOf(row.createdAt),
			...(row.archivedAt === null ? {} : { ended: { day: dayOf(row.archivedAt), how: "removed" as const } }),
			now: { cents: row.balanceCents, asOf: parseIsoDate(row.balanceAsOf) },
			records: records.get(key) ?? [],
		});
	}

	// The live balances, tagged lines included, as the Debts page works them out.
	const live = new Map(debtsSnapshotFrom(household, debtRows, clock, 0).debts.map((debt) => [debt.id, debt]));
	for (const row of debtRows) {
		const key = `debt:${row.id}`;
		const debt = live.get(row.id);
		items.push({
			key,
			group: "debt",
			name: row.name,
			from: dayOf(row.createdAt),
			...(row.endedAt === null
				? {}
				: { ended: { day: parseIsoDate(row.endedAt), how: "paid-off" as const } }),
			...(debt === undefined || debt.status !== "active"
				? {}
				: { now: { cents: debt.balanceCents, asOf: debt.balanceAsOf } }),
			records: records.get(key) ?? [],
		});
	}
	return items;
}

/** The card: the items and the day recording started, handed to core. */
export async function loadNetWorth(db: Db, clock: Clock): Promise<NetWorthView> {
	const [items, first] = await Promise.all([
		loadNetWorthItems(db, clock),
		db
			.select({ day: min(t.balanceHistory.day) })
			.from(t.balanceHistory)
			.get(),
	]);
	const since = first?.day;
	return netWorthView({
		today: clock.today,
		items,
		...(since === null || since === undefined ? {} : { recordingSince: parseIsoDate(since) }),
	});
}
