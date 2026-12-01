/**
 * The one-time check: after a load, prove nothing was lost or changed on the way from the download to the app.
 *   1. Every row of every tab is accounted for: loaded, rejected with a reason, or left out on purpose with a reason,
 *      and those add up to the rows the file has.
 *   2. What the database holds matches what the plan loaded, per kind of row.
 *   3. For each month tab, the end-of-day balance on every day (opening balance plus everything up to that day) is
 *      worked out from the loaded entries and compared with the balance the file shows. A difference is printed in
 *      cents with the entries behind it.
 * The result is PASS or FAIL. Pure: the database counts come in as an argument.
 */

import type { IsoDate } from "../dates.ts";
import { formatMoney } from "../format.ts";
import { monthDay, type MonthTab } from "./grid.ts";
import { unreadFillsSentence, type ImportPlan, type TabCount } from "./plan.ts";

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

/** What the database holds, by kind, for the rows this run loaded. */
export interface DatabaseCounts {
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
	/** Where a month's opening balance isn't the month before's closing balance (said, not failed). */
	readonly continuity: readonly string[];
	/** Things to know about this run that don't fail it (in words). */
	readonly notes: readonly string[];
	readonly problems: readonly string[];
}

const DB_KEYS: readonly (keyof DatabaseCounts)[] = [
	"entries",
	"entryCents",
	"aliases",
	"recurring",
	"cards",
	"accounts",
	"moves",
	"movements",
];

const labelOf = (k: keyof DatabaseCounts): string => {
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

const countOf = (counts: DatabaseCounts, k: keyof DatabaseCounts): number => {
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

function balanceCheck(tab: MonthTab, plan: ImportPlan): BalanceCheck {
	const have = tab.eodCents.filter((c) => c !== null).length;
	if (have === 0)
		return {
			tab: tab.tab,
			compared: 0,
			notCompared: "the file holds no end-of-day balances for this month",
			blankDays: [],
			differences: [],
		};
	const perDay = new Map<number, { address: string; cents: number; note: string; how: string }[]>();
	const add = (d: number, row: { address: string; cents: number; note: string; how: string }): void => {
		perDay.set(d, [...(perDay.get(d) ?? []), row]);
	};
	for (const e of plan.entries) {
		if (e.tab === tab.tab)
			add(Number(e.date.slice(8, 10)), { address: e.address, cents: e.cents, note: e.note, how: "loaded" });
	}
	for (const p of plan.placeholders) {
		if (p.tab === tab.tab)
			add(Number(p.date.slice(8, 10)), {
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
				entries: today,
			});
		}
	});
	const blankDays = tab.eodCents.flatMap((c, i) => (c === null ? [i + 1] : []));
	return { tab: tab.tab, compared, blankDays, differences };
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

	const balances = plan.monthTabs.map((t) => balanceCheck(t, plan));
	if (plan.monthTabs.length === 0)
		problems.push("The file has no month tab that could be read, so no balance was checked.");
	else if (plan.entries.length === 0) problems.push("No entries were loaded from the month tabs.");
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
	const unreadFills = [...plan.otherFills.values()].reduce((sum, c) => sum + c, 0);
	const notes = unreadFills === 0 ? [] : [unreadFillsSentence(unreadFills, plan.otherFills.size)];
	return { pass: problems.length === 0, counts, database: dbRows, balances, continuity, notes, problems };
}
