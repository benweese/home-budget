/**
 * Demo rows for the Reconcile page on the LOCAL Worker only. The Addams seed has a live reconcile run and one amount
 * that differs, but nothing that is waiting on the Admin, so the page's groups would all read empty. These rows add one
 * or more of each: "Didn't post" (three, one of them a scheduled item, so Ended has a schedule to end), "Drop this?"
 * (one) and "Not at bank" (one). All made up (the Addams household), none with an envelope or a creator, so they stay out
 * of Partner's envelopes and "Recently added".
 *
 * Opt-in, never part of `seedSql()` or the tests' seed: `npm run db:seed:demo:local -w @home-budget/worker` appends them
 * to a database that `db:reset:local` just made; `npm run smoke:local` does both. Every statement is an
 * insert with a fixed id that only happens while that row isn't there, so applying them twice changes nothing.
 *
 * The days are the seed's: today is Thu 2026-12-03 (pin it with `X-Now` / `?now=`), and the newest live run (`run-003`)
 * started that day at 14:00 and covered 2026-11-19 to 2026-12-03.
 */

import { addamsSeedRows } from "../db/seed.ts";
import { sqlLiteral } from "../db/seed-sql.ts";

/** The seed's id for Thing's manicure (it comes from the seed's order, so ask the seed rather than count). */
export function manicureRecurringId(): string {
	const row = addamsSeedRows().recurring.find((r) => r.name === "Thing's manicure");
	if (row === undefined) throw new Error("The seed has no recurring item named Thing's manicure");
	return row.id;
}

const ADDED_AT = "2026-11-27T15:00:00.000Z";

interface DemoEntry {
	readonly id: string;
	readonly date: string;
	readonly amountCents: number;
	readonly status: "planned" | "pending" | "posted";
	readonly source: "typed" | "bank";
	readonly note: string;
	readonly merchant?: string;
	readonly recurringId?: string;
	readonly scheduledDate?: string;
	/** The day it started rolling, and (a pending bank item that vanished) the day it disappeared. */
	readonly roll?: { readonly origin?: string; readonly vanishedOn?: string };
}

const MANICURE = manicureRecurringId();

const ENTRIES: readonly DemoEntry[] = [
	{
		// Didn't post: planned for a day that has long gone by.
		id: "entry-demo-cauldron",
		date: "2026-11-25",
		amountCents: -4_500,
		status: "planned",
		source: "typed",
		note: "Cauldron repair",
		roll: { origin: "2026-11-25" },
	},
	{
		id: "entry-demo-bats",
		date: "2026-11-24",
		amountCents: -2_800,
		status: "planned",
		source: "typed",
		note: "Bat feed delivery",
		roll: { origin: "2026-11-24" },
	},
	{
		// Didn't post, and a scheduled item (Thing's manicure, every Saturday): Ended can end the schedule.
		id: "entry-demo-manicure",
		date: "2026-11-21",
		amountCents: -3_000,
		status: "planned",
		source: "typed",
		note: "Thing's manicure",
		recurringId: MANICURE,
		scheduledDate: "2026-11-21",
		roll: { origin: "2026-11-21" },
	},
	{
		// Drop this?: a pending bank item that vanished at the bank almost two weeks ago.
		id: "entry-demo-wolfsbane",
		date: "2026-11-18",
		amountCents: -3_900,
		status: "pending",
		source: "bank",
		note: "Wolfsbane Wholesale",
		merchant: "Wolfsbane Wholesale",
		roll: { origin: "2026-11-18", vanishedOn: "2026-11-20" },
	},
	{
		// Not at bank: typed in as Posted, and the last live run found no bank line for it.
		id: "entry-demo-sundial",
		date: "2026-11-27",
		amountCents: -1_800,
		status: "posted",
		source: "typed",
		note: "Sundial polish",
	},
];

/**
 * One insert that only happens while the row isn't there: the database refuses an insert over an existing key (a guard
 * trigger, `OR IGNORE` doesn't get past it), so "again" has to be a check first.
 */
const insert = (
	table: string,
	key: string,
	row: Readonly<Record<string, string | number | boolean | null>>,
): string => {
	const keyValue = Object.entries(row).find(([k]) => k === key);
	if (keyValue === undefined) throw new Error(`demo row for "${table}" has no "${key}" to check on`);
	return `INSERT INTO "${table}" (${Object.keys(row)
		.map((k) => `"${k}"`)
		.join(", ")}) SELECT ${Object.values(row)
		.map((v) => sqlLiteral(v))
		.join(", ")} WHERE NOT EXISTS (SELECT 1 FROM "${table}" WHERE "${key}" = ${sqlLiteral(keyValue[1])});`;
};

/** The demo rows as SQL, one statement per line (the shape `wrangler d1 execute --file` and D1's `exec` both read). */
export function demoReconcileSql(): string {
	const lines = ["-- Local Reconcile demo rows (see src/dev/demo-reconcile.ts)"];
	for (const e of ENTRIES) {
		lines.push(
			insert("entries", "id", {
				id: e.id,
				date: e.date,
				amount_cents: e.amountCents,
				status: e.status,
				source: e.source,
				confirmed: false,
				note: e.note,
				owner: "household",
				merchant: e.merchant ?? null,
				recurring_id: e.recurringId ?? null,
				scheduled_date: e.scheduledDate ?? null,
				created_at: ADDED_AT,
				updated_at: ADDED_AT,
			}),
		);
		if (e.roll !== undefined) {
			lines.push(
				insert("roll_state", "entry_id", {
					entry_id: e.id,
					origin: e.roll.origin ?? null,
					vanished_on: e.roll.vanishedOn ?? null,
				}),
			);
		}
	}
	return `${lines.join("\n")}\n`;
}
