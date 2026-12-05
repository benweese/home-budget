/**
 * The one-time check: after a load, prove nothing was lost or changed on the way from the download to the app.
 *   1. Every row of every tab is accounted for: loaded, rejected with a reason, or left out on purpose with a reason,
 *      and those add up to the rows the file has.
 *   2. What the database holds matches what the plan loaded: per kind of row, entry by entry (day, amount, owner,
 *      status, split), and the balances worked out again from the database's own rows.
 *   3. For each month tab, the end-of-day balance on every day (opening balance plus everything up to that day) is
 *      worked out from the loaded entries and compared with the balance the file shows. A difference is printed in
 *      cents with the entries behind it.
 * The result is PASS or FAIL. Pure: the database counts come in as an argument.
 */

import type { IsoDate } from "../dates.ts";
import { formatMoney } from "../format.ts";
import { monthDay, type MonthTab } from "./grid.ts";
import { isBankFileEntry } from "./history.ts";
import { unreadFillsSentence, type ImportPlan, type PlanEntry, type TabCount } from "./plan.ts";

export interface DayDifference {
	readonly tab: string;
	readonly date: IsoDate;
	readonly fileCents: number;
	readonly appCents: number;
	/** File minus app. */
	readonly differenceCents: number;
	/** What the app counted on that day (and before it, the first difference only shows that day's own). */
	readonly entries: readonly {
		readonly address: string;
		readonly cents: number;
		readonly note: string;
		readonly how: string;
	}[];
}

export interface BalanceCheck {
	readonly tab: string;
	/** Days compared. */
	readonly compared: number;
	/** Why the tab wasn't compared (no balances in the file, tab unreadable). */
	readonly notCompared?: string;
	/** Days of the month with no end-of-day balance in the file (blank, an error value, not a number), when the tab has others. */
	readonly blankDays: readonly number[];
	readonly differences: readonly DayDifference[];
}

export interface CountCheck {
	readonly tab: string;
	readonly kind: string;
	readonly inFile: number;
	readonly accounted: number;
	readonly ok: boolean;
}

/** One entry as the database holds it (what the check reads back), by the number the run gave it. */
export interface DatabaseEntry {
	/** The entry's position in the plan (the number at the end of its id). */
	readonly seq: number;
	readonly date: string;
	readonly cents: number;
	readonly owner: string;
	readonly status: string;
	/** How many envelope parts the entry has, and what they add up to (a spend's parts add up to minus the amount). */
	readonly partsCount: number;
	readonly partsCents: number;
}

/** What the database holds, by kind, for the rows this run loaded. */
export interface DatabaseCounts {
	/** Every entry of this run, one by one. */
	readonly entryRows: readonly DatabaseEntry[];
	readonly entries: number;
	/** The entries' amounts added up, in cents. */
	readonly entryCents: number;
	readonly aliases: number;
	readonly recurring: number;
	readonly cards: number;
	readonly accounts: number;
	readonly moves: number;
	readonly movements: number;
}

export interface CheckResult {
	readonly pass: boolean;
	readonly counts: readonly CountCheck[];
	readonly database: readonly {
		readonly what: string;
		readonly expected: number;
		readonly found: number;
		readonly ok: boolean;
	}[];
	readonly balances: readonly BalanceCheck[];
	/** Entries the database holds differently from the plan (or not at all), in words; empty when no database was read. */
	readonly databaseEntries: readonly string[];
	/** The balances worked out again from the database's own entries, day by day, for the tabs that have balances. */
	readonly databaseBalances: readonly BalanceCheck[];
	/** Where a month's opening balance isn't the month before's closing balance (said, not failed). */
	readonly continuity: readonly string[];
	/** Things to know about this run that don't fail it (in words). */
	readonly notes: readonly string[];
	readonly problems: readonly string[];
}

type CountKey = Exclude<keyof DatabaseCounts, "entryRows">;

const DB_KEYS: readonly CountKey[] = [
	"entries",
	"entryCents",
	"aliases",
	"recurring",
	"cards",
	"accounts",
	"moves",
	"movements",
];

const labelOf = (k: CountKey): string => {
	switch (k) {
		case "entries":
			return "entries";
		case "entryCents":
			return "cents in the entries' amounts";
		case "aliases":
			return "aliases";
		case "recurring":
			return "recurring items";
		case "cards":
			return "cards";
		case "accounts":
			return "accounts";
		case "moves":
			return "envelope moves";
		case "movements":
			return "money movements";
	}
};

const countOf = (counts: DatabaseCounts, k: CountKey): number => {
	switch (k) {
		case "entries":
			return counts.entries;
		case "entryCents":
			return counts.entryCents;
		case "aliases":
			return counts.aliases;
		case "recurring":
			return counts.recurring;
		case "cards":
			return counts.cards;
		case "accounts":
			return counts.accounts;
		case "moves":
			return counts.moves;
		case "movements":
			return counts.movements;
	}
};

/** The rows the plan says it loaded, by kind. */
export function plannedCounts(plan: ImportPlan): DatabaseCounts {
	return {
		entryRows: plan.entries.map((e) => ({
			seq: e.seq,
			date: e.date,
			cents: e.cents,
			owner: e.owner,
			status: e.status,
			partsCount: e.parts.length,
			partsCents: e.parts.reduce((sum, p) => sum + p.cents, 0),
		})),
		entries: plan.entries.length,
		entryCents: plan.entries.reduce((sum, e) => sum + e.cents, 0),
		aliases: plan.aliases.length,
		recurring: plan.recurring.length,
		cards: plan.cards.length,
		accounts: plan.accounts.length,
		moves: plan.moves.length,
		movements: plan.movements.length,
	};
}

interface DayRow {
	readonly date: string;
	readonly address: string;
	readonly cents: number;
	readonly note: string;
	readonly how: string;
}

/**
 * Day by day, the opening balance plus the rows up to the day, against the balance the file shows. The plan's
 * placeholders count too: the Sheet counts them, the app works them out.
 */
function balanceCheck(tab: MonthTab, plan: ImportPlan, rows: readonly DayRow[]): BalanceCheck {
	const have = tab.eodCents.filter((c) => c !== null).length;
	if (have === 0)
		return {
			tab: tab.tab,
			compared: 0,
			notCompared: "the file holds no end-of-day balances for this month",
			blankDays: [],
			differences: [],
		};
	const perDay = new Map<number, DayRow[]>();
	const add = (d: number, row: DayRow): void => {
		perDay.set(d, [...(perDay.get(d) ?? []), row]);
	};
	const prefix = `${String(tab.year).padStart(4, "0")}-${String(tab.monthIndex + 1).padStart(2, "0")}-`;
	for (const r of rows) if (r.date.startsWith(prefix)) add(Number(r.date.slice(8, 10)), r);
	for (const p of plan.placeholders) {
		if (p.tab === tab.tab)
			add(Number(p.date.slice(8, 10)), {
				date: p.date,
				address: p.address,
				cents: p.cents,
				note: p.name,
				how: "envelope placeholder (counted by the Sheet, worked out by the app)",
			});
	}
	let running = tab.openingCents ?? 0;
	const differences: DayDifference[] = [];
	let compared = 0;
	tab.eodCents.forEach((fileCents, i) => {
		const day = i + 1;
		const today = perDay.get(day) ?? [];
		running += today.reduce((sum, r) => sum + r.cents, 0);
		if (fileCents === null) return;
		compared++;
		if (fileCents !== running) {
			differences.push({
				tab: tab.tab,
				date: monthDay(tab.year, tab.monthIndex, day),
				fileCents,
				appCents: running,
				differenceCents: fileCents - running,
				entries: today.map(({ address, cents, note, how }) => ({ address, cents, note, how })),
			});
		}
	});
	const blankDays = tab.eodCents.flatMap((c, i) => (c === null ? [i + 1] : []));
	return { tab: tab.tab, compared, blankDays, differences };
}

const planRows = (plan: ImportPlan, tab: MonthTab): DayRow[] =>
	plan.entries
		.filter((e) => e.tab === tab.tab)
		.map((e) => ({ date: e.date, address: e.address, cents: e.cents, note: e.note, how: "loaded" }));

/** The database's entries one by one against the plan's, and the rule that a split's parts add up to the amount. */
function entryDifferences(plan: ImportPlan, rows: readonly DatabaseEntry[]): string[] {
	const out: string[] = [];
	const bySeq = new Map<number, DatabaseEntry>();
	for (const r of rows) {
		if (bySeq.has(r.seq)) out.push(`the database has entry number ${String(r.seq)} twice`);
		bySeq.set(r.seq, r);
	}
	const where = (e: PlanEntry): string => `${e.tab} ${e.address}`;
	for (const e of plan.entries) {
		const r = bySeq.get(e.seq);
		if (r === undefined) {
			out.push(`${where(e)} is not in the database`);
			continue;
		}
		if (r.date !== e.date)
			out.push(`${where(e)}: the database has the day ${r.date}, the file's is ${e.date}`);
		if (r.cents !== e.cents)
			out.push(`${where(e)}: the database has ${String(r.cents)} cents, the file's is ${String(e.cents)}`);
		if (r.owner !== e.owner)
			out.push(`${where(e)}: the database has the owner "${r.owner}", the file's is "${e.owner}"`);
		if (r.status !== e.status)
			out.push(`${where(e)}: the database has the status "${r.status}", the file's is "${e.status}"`);
		const partsCents = e.parts.reduce((sum, p) => sum + p.cents, 0);
		if (r.partsCount !== e.parts.length || r.partsCents !== partsCents)
			out.push(
				`${where(e)}: the database has ${String(r.partsCount)} envelope parts adding to ${String(r.partsCents)} cents, the file's give ${String(e.parts.length)} adding to ${String(partsCents)}`,
			);
		if (r.partsCount > 0 && r.partsCents !== -r.cents)
			out.push(
				`${where(e)}: the database's envelope parts add up to ${String(r.partsCents)} cents but the amount is ${String(r.cents)}`,
			);
	}
	const known = new Set(plan.entries.map((e) => e.seq));
	for (const r of rows)
		if (!known.has(r.seq))
			out.push(`the database has an entry (number ${String(r.seq)}) the file didn't give`);
	return out;
}

/** Runs the check. `database` is what was read back from the local database after the load (omit to skip step 2). */
export function oneTimeCheck(plan: ImportPlan, database?: DatabaseCounts): CheckResult {
	const problems: string[] = [];
	const counts: CountCheck[] = plan.tabs.map((t: TabCount) => {
		const accounted = t.loaded + t.rejected + t.skipped;
		return { tab: t.tab, kind: t.kind, inFile: t.inFile, accounted, ok: accounted === t.inFile };
	});
	for (const c of counts)
		if (!c.ok)
			problems.push(
				`${c.tab}: the file has ${String(c.inFile)} rows but ${String(c.accounted)} are accounted for.`,
			);

	const planned = plannedCounts(plan);
	const dbRows: CheckResult["database"] = database
		? DB_KEYS.map((k) => {
				const expected = countOf(planned, k);
				const found = countOf(database, k);
				return { what: labelOf(k), expected, found, ok: expected === found };
			})
		: [];
	for (const r of dbRows)
		if (!r.ok)
			problems.push(
				`The database holds ${String(r.found)} for ${r.what} from this run but the file gave ${String(r.expected)}.`,
			);

	const balances = plan.monthTabs.map((t) => balanceCheck(t, plan, planRows(plan, t)));
	for (const p of plan.listProblems) problems.push(p);
	if (plan.missingSettings.length > 0)
		problems.push(
			`Settings the app needs that neither the file nor the household file gave: ${plan.missingSettings.join(", ")}.`,
		);
	for (const m of plan.missingMonths) problems.push(`No tab for ${m}, ${plan.monthRangeNote}.`);
	if (plan.monthTabs.length === 0)
		problems.push("The file has no month tab that could be read, so no balance was checked.");
	else if (plan.entries.every(isBankFileEntry)) problems.push("No entries were loaded from the month tabs.");
	for (const b of balances) {
		if (b.notCompared !== undefined)
			problems.push(
				`${b.tab}: ${b.notCompared}, so none of its balances were checked (the file may have formulas without saved values: open and re-save it).`,
			);
		if (b.blankDays.length > 0)
			problems.push(
				`${b.tab}: no end-of-day balance on ${b.blankDays.length === 1 ? "day" : "days"} ${b.blankDays.join(", ")} (blank, an error value or not a number), so ${b.blankDays.length === 1 ? "that day was" : "those days were"} not checked.`,
			);
		if (b.differences.length > 0)
			problems.push(
				`${b.tab}: ${String(b.differences.length)} day${b.differences.length === 1 ? "" : "s"} where the balance in the file isn't the balance of the loaded entries.`,
			);
	}
	for (const u of plan.unreadableTabs) problems.push(`${u.tab}: the tab couldn't be read (${u.reason}).`);

	const continuity: string[] = [];
	plan.monthTabs.forEach((t, i) => {
		const prev = plan.monthTabs[i - 1];
		if (!prev || t.openingCents === undefined) return;
		const last = prev.eodCents.at(-1);
		const adjacent = prev.year * 12 + prev.monthIndex + 1 === t.year * 12 + t.monthIndex;
		if (adjacent && last !== null && last !== undefined && last !== t.openingCents) {
			continuity.push(
				`${t.tab} opens with ${formatMoney(t.openingCents)} but ${prev.tab} closes with ${formatMoney(last)}.`,
			);
		}
	});
	const databaseEntries = database ? entryDifferences(plan, database.entryRows) : [];
	if (databaseEntries.length > 0)
		problems.push(
			`${String(databaseEntries.length)} difference${databaseEntries.length === 1 ? "" : "s"} between the entries in the database and the file's, entry by entry (the first: ${databaseEntries[0] ?? ""}).`,
		);
	const databaseBalances = database
		? plan.monthTabs.flatMap((t) => {
				// The balances belong to the Sheet's month tabs: entries the bank file added are not part of them.
				const rows: DayRow[] = database.entryRows.flatMap((r) => {
					const e = plan.entries.at(r.seq);
					if (e !== undefined && isBankFileEntry(e)) return [];
					return [
						{
							date: r.date,
							address: e?.address ?? `entry ${String(r.seq)}`,
							cents: r.cents,
							note: e?.note ?? "",
							how: "in the database",
						},
					];
				});
				const b = balanceCheck(t, plan, rows);
				return b.compared > 0 ? [b] : [];
			})
		: [];
	for (const b of databaseBalances)
		if (b.differences.length > 0)
			problems.push(
				`${b.tab}: ${String(b.differences.length)} day${b.differences.length === 1 ? "" : "s"} where the balance worked out from the entries in the database isn't the balance in the file.`,
			);
	const unreadFills = [...plan.otherFills.values()].reduce((sum, c) => sum + c, 0);
	const notes = unreadFills === 0 ? [] : [unreadFillsSentence(unreadFills, plan.otherFills.size)];
	return {
		pass: problems.length === 0,
		counts,
		database: dbRows,
		balances,
		databaseEntries,
		databaseBalances,
		continuity,
		notes,
		problems,
	};
}
