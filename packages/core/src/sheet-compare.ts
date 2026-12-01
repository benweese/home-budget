/**
 * Sheet versus app: loads a Sheet export (see `sheet-snapshot.ts`), runs the app's own view models at the export's
 * day, and lines the two sets of numbers up, one row per number. Pure: nothing here reads a file, the clock or the
 * network, and nothing writes to the Sheet. A row passes only on an exact match (cents for money, the same text for
 * dates and tones); a number that can't be worked out is "N/A", which is never a pass.
 *
 * The Sheet only knows the months that have a tab, so the app's forecast is cut off at the Sheet's last day
 * (`sheet.timelineThrough`) before the scariest day, the below-zero count and the next payday are read.
 *
 * Entries are tied to recurring items the way the Sheet does it, by name: an entry whose note names an item
 * (money in or out the same way, on the item's day or up to a week after it, nearest first) stands for that
 * occurrence, so the forecast doesn't count it twice. An occurrence no entry stands for is counted by the forecast
 * and shows up as a difference, which is the point.
 */

import { dateInZone, daysBetween, type IsoDate, type Weekday } from "./dates.ts";
import { dashboardHome, dashboardVerdict, type DashboardSnapshot } from "./dashboard.ts";
import type { Envelope, EnvelopeMove } from "./envelopes.ts";
import { envelopeWeek } from "./weeks.ts";
import {
	amountInForce,
	buildForecast,
	daysUnder,
	nextPaydayDay,
	paydayCents,
	paydayChecks,
	scariestDay,
	type Forecast,
	type ForecastEntry,
	type ForecastLine,
	type ForecastRecurring,
} from "./forecast.ts";
import { formatDay, formatMoney } from "./format.ts";
import { partnerHome } from "./partner.ts";
import { scheduledDates, type Schedule } from "./schedule.ts";
import { stripNoteTags } from "./tags.ts";
import type { SheetEntry, SheetRecurringItem, SheetSnapshot } from "./sheet-snapshot.ts";

export type CompareStatus = "PASS" | "FAIL" | "N/A";

export interface CompareRow {
	readonly id: string;
	readonly name: string;
	/** The Sheet's number, as text. */
	readonly sheet: string;
	/** The app's number, as text. */
	readonly app: string;
	/** App minus Sheet, in cents; none for dates, words and counts. */
	readonly diffCents?: number;
	readonly status: CompareStatus;
	/** The entries and items behind the number (listed under a failing row). */
	readonly behind: readonly string[];
}

export interface CompareResult {
	readonly rows: readonly CompareRow[];
	/** What the export couldn't map, then what the comparison couldn't map. */
	readonly warnings: readonly string[];
}

/** How many days after an item's day an entry may sit and still stand for it (reconcile rolls an item forward). */
export const LINK_WINDOW_DAYS = 7;

const ADMIN = "admin";
const MEMBER = "member";

function toWeekday(n: number): Weekday {
	switch (n) {
		case 0:
		case 1:
		case 2:
		case 3:
		case 4:
		case 5:
		case 6:
			return n;
		default:
			throw new RangeError(`Not a weekday: ${String(n)}`);
	}
}

function scheduleOf(item: SheetRecurringItem): Schedule {
	const s = item.schedule;
	const end = s.end === null ? {} : { end: s.end };
	if (s.unit === "week") {
		return {
			unit: "week",
			every: s.every,
			start: s.start,
			shift: s.shift,
			weekday: toWeekday(s.weekday),
			...end,
		};
	}
	return { unit: s.unit, every: s.every, start: s.start, shift: s.shift, day: s.day, ...end };
}

const normalize = (text: string): string =>
	stripNoteTags(text)
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.trim();

/** Ties entries to the recurring occurrences they stand for. Returns entry id -> the occurrence. */
function linkEntries(
	entries: readonly SheetEntry[],
	items: readonly SheetRecurringItem[],
	today: IsoDate,
	through: IsoDate,
): Map<string, { itemId: string; scheduled: IsoDate }> {
	const links = new Map<string, { itemId: string; scheduled: IsoDate }>();
	// Longest names first, so "Mortgage set-aside" is tried before a shorter name inside it.
	const ordered = [...items].sort((a, b) => b.name.length - a.name.length);
	for (const item of ordered) {
		const name = normalize(item.name);
		if (name === "") continue;
		const occurrences = scheduledDates(scheduleOf(item), today, through);
		for (const { scheduled, actual } of occurrences) {
			let best: SheetEntry | undefined;
			for (const entry of entries) {
				if (links.has(entry.id)) continue;
				if (Math.sign(entry.amountCents) !== Math.sign(item.amountCents)) continue;
				const gap = daysBetween(actual, entry.date);
				if (gap < 0 || gap > LINK_WINDOW_DAYS) continue;
				if (!normalize(entry.note).includes(name)) continue;
				if (best === undefined || daysBetween(best.date, entry.date) < 0) best = entry;
			}
			if (best !== undefined) links.set(best.id, { itemId: item.id, scheduled });
		}
	}
	return links;
}

interface Mapped {
	readonly snapshot: DashboardSnapshot;
	readonly warnings: string[];
}

/** The export as the app's dashboard snapshot. `openingCents` is 0 when the export has no bank balance. */
function snapshotOf(exp: SheetSnapshot): Mapped {
	const { ledger } = exp;
	const warnings: string[] = [];
	const keys = new Set(ledger.envelopes.map((e) => e.key));
	const links = linkEntries(ledger.entries, ledger.recurring, exp.today, exp.sheet.timelineThrough);

	const entries: ForecastEntry[] = ledger.entries.map((e) => {
		const parts = e.envelopeParts.filter((p) => {
			if (keys.has(p.key)) return true;
			warnings.push(`${e.id}: envelope "${p.key}" isn't in the export's envelopes; that part is left out.`);
			return false;
		});
		const link = links.get(e.id);
		return {
			id: e.id,
			date: e.date,
			amountCents: e.amountCents,
			status: e.status,
			note: e.note,
			parts: parts.map((p) => ({ envelopeId: p.key, cents: p.cents })),
			...(link === undefined ? {} : { recurring: link }),
			...(e.mortgage === null ? {} : { mortgage: e.mortgage }),
		};
	});

	const recurring: ForecastRecurring[] = ledger.recurring.map((r) => ({
		id: r.id,
		name: r.name,
		amountCents: r.amountCents,
		schedule: scheduleOf(r),
		...(r.paycheck === null ? {} : { paycheck: r.paycheck }),
		...(r.setAside ? { setAside: true } : {}),
	}));

	const envelopes: Envelope[] = ledger.envelopes.map((e) => ({
		id: e.key,
		name: e.label,
		tag: e.tag,
		kind: "budget",
		cadence: { kind: "weekly", amounts: e.weekly.map((w) => ({ from: w.from, cents: w.cents })) },
		private: false,
		createdBy: ADMIN,
		builtIn: true,
	}));

	const moves: EnvelopeMove[] = [];
	for (const m of ledger.moves) {
		if (!keys.has(m.from) || !keys.has(m.to)) {
			warnings.push(
				`A move of ${formatMoney(m.cents)} names an envelope that isn't in the export; it is left out.`,
			);
			continue;
		}
		moves.push({
			periodStart: m.periodStart,
			from: m.from,
			to: m.to,
			cents: m.cents,
			by: m.by,
			madeOn: m.madeOn,
		});
	}

	const f = ledger.freshness;
	const snapshot: DashboardSnapshot = {
		viewerId: ADMIN,
		people: [
			{ id: ADMIN, name: "Admin", role: "admin" },
			{ id: MEMBER, name: "Member", role: "member" },
		],
		timeZone: exp.timeZone,
		cushionCents: ledger.settings.cushionCents,
		sanityCapCents: ledger.settings.sanityCapCents,
		freshness: {
			mode: f.mode,
			needsReauth: f.needsReauth,
			...(f.lastLiveOkAt === null ? {} : { lastLiveOkAt: f.lastLiveOkAt }),
			...(f.lastGoodPullAt === null ? {} : { lastGoodPullAt: f.lastGoodPullAt }),
			...(f.lastFailedAt === null ? {} : { lastFailedAt: f.lastFailedAt }),
			...(f.bankDate === null ? {} : { bankDate: f.bankDate }),
		},
		tagVocabulary: {
			envelopes: ledger.tagVocabulary.envelopes.map((t) => ({ tag: t.tag, envelopeId: t.key })),
			owners: ledger.tagVocabulary.owners.map((t) => ({
				tag: t.tag,
				ownerId: t.owner === "household" ? "household" : t.owner,
			})),
		},
		ledger: {
			openingCents: ledger.bank.checkingPostedCents ?? 0,
			entries,
			recurring,
			envelopes,
			moves,
			setAside: ledger.settings.setAside.map((s) => ({ from: s.from, cents: s.cents })),
		},
		escrow: ledger.settings.escrow.map((s) => ({ from: s.from, cents: s.cents })),
		familyLoanOwed: [],
	};
	return { snapshot, warnings };
}

// ---------------------------------------------------------------------------------------------------------------
// Rows

const words = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

function moneyRow(
	id: string,
	name: string,
	sheet: number | null | undefined,
	app: number | null | undefined,
	behind: readonly string[],
): CompareRow {
	const s = sheet ?? null;
	const a = app ?? null;
	const show = (c: number | null): string => (c === null ? "—" : formatMoney(c));
	const status: CompareStatus = s === a ? "PASS" : "FAIL";
	return {
		id,
		name,
		sheet: show(s),
		app: show(a),
		...(s !== null && a !== null ? { diffCents: a - s } : {}),
		status,
		behind,
	};
}

function textRow(
	id: string,
	name: string,
	sheet: string,
	app: string,
	behind: readonly string[],
	status: CompareStatus = sheet === app ? "PASS" : "FAIL",
): CompareRow {
	return { id, name, sheet, app, status, behind };
}

const notComparable = (id: string, name: string, sheet: string, why: string): CompareRow =>
	textRow(id, name, sheet, why, [], "N/A");

const dayText = (date: IsoDate | null | undefined): string =>
	date === null || date === undefined ? "—" : formatDay(date);

function lineText(line: ForecastLine): string {
	if (line.kind === "entry") {
		const past = line.pastDue ? ` (dated ${line.entryDate}, not posted)` : "";
		return `entry ${line.entryId} ${formatMoney(line.amountCents)} "${line.note}" [${line.status}]${past}`;
	}
	if (line.kind === "recurring") {
		return `recurring "${line.name}" ${formatMoney(line.amountCents)} (scheduled ${line.scheduled}; no entry stands for it)`;
	}
	return `envelope reserve ${line.envelopeId} ${formatMoney(line.amountCents)} (week of ${line.periodStart})`;
}

const dayLines = (forecast: Forecast, date: IsoDate): string[] =>
	(forecast.days.find((d) => d.date === date)?.lines ?? []).map(lineText);

/** The forecast with only the days the Sheet has tabs for. */
function cutOff(forecast: Forecast, through: IsoDate): Forecast {
	const days = forecast.days.filter((d) => daysBetween(d.date, through) >= 0);
	return {
		...forecast,
		last: days.at(-1)?.date ?? forecast.today,
		days,
		balances: days.map((d) => ({ date: d.date, cents: d.endingCents })),
	};
}

/**
 * Compares a validated export with the app's numbers at `now`. Throws when `now` isn't the export's day: the
 * Sheet's numbers are only for that day.
 */
export function compareSheetToApp(exp: SheetSnapshot, now: Date): CompareResult {
	const today = dateInZone(now, exp.timeZone);
	if (today !== exp.today) {
		throw new RangeError(
			`The export is for ${exp.today} but "now" is ${today} in ${exp.timeZone}. Compare on the export's own day, or export again.`,
		);
	}
	const { snapshot, warnings: mapWarnings } = snapshotOf(exp);
	const warnings = [...exp.warnings, ...mapWarnings];
	const { sheet } = exp;
	const hasOpening = exp.ledger.bank.checkingPostedCents !== null;
	const noBalance = "no bank balance in the export";

	const home = dashboardHome(snapshot, now);
	const partner = partnerHome(snapshot, now);
	const full = buildForecast({ ...snapshot.ledger, today });
	const cut = cutOff(full, sheet.timelineThrough);
	const rows: CompareRow[] = [];

	// Checking today, scariest day, verdict: all start from the bank's balance.
	const checkingBehind = [`bank posted balance ${formatMoney(full.openingCents)}`, ...dayLines(full, today)];
	if (hasOpening) {
		rows.push(
			moneyRow(
				"checking",
				"Checking today",
				sheet.checkingTodayCents,
				cut.days.at(0)?.endingCents,
				checkingBehind,
			),
		);
	} else {
		rows.push(
			notComparable("checking", "Checking today", formatMoneyOrDash(sheet.checkingTodayCents), noBalance),
		);
	}

	const low = cut.days.length === 0 ? undefined : scariestDay(cut);
	if (hasOpening) {
		const lowBehind = low === undefined ? [] : dayLines(full, low.date);
		rows.push(
			textRow(
				"scariest-date",
				"Scariest day",
				dayText(sheet.scariestDay?.date),
				dayText(low?.date),
				lowBehind,
			),
		);
		rows.push(
			moneyRow("scariest-amount", "Scariest day balance", sheet.scariestDay?.cents, low?.cents, lowBehind),
		);
		const below = daysUnder(cut, 0).length;
		rows.push(textRow("verdict", "Verdict", sheet.verdict.tone, dashboardVerdict(below).tone, []));
		rows.push(
			textRow("below-zero", "Days below zero", String(sheet.verdict.belowZeroDays), String(below), []),
		);
	} else {
		rows.push(notComparable("scariest-date", "Scariest day", dayText(sheet.scariestDay?.date), noBalance));
		rows.push(
			notComparable(
				"scariest-amount",
				"Scariest day balance",
				formatMoneyOrDash(sheet.scariestDay?.cents),
				noBalance,
			),
		);
		rows.push(notComparable("verdict", "Verdict", sheet.verdict.tone, noBalance));
		rows.push(notComparable("below-zero", "Days below zero", String(sheet.verdict.belowZeroDays), noBalance));
	}

	// Next payday.
	const pay = cut.days.length === 0 ? undefined : nextPaydayDay(cut);
	const payBehind = pay === undefined ? [] : dayLines(full, pay.date);
	rows.push(
		textRow("payday-date", "Next payday", dayText(sheet.nextPayday?.date), dayText(pay?.date), payBehind),
	);
	rows.push(
		moneyRow(
			"payday-amount",
			"Next payday pay",
			sheet.nextPayday?.cents,
			pay === undefined ? undefined : paydayCents(pay),
			payBehind,
		),
	);
	rows.push(
		textRow(
			"payday-checks",
			"Next payday checks",
			sheet.nextPayday === null ? "—" : String(sheet.nextPayday.checks),
			pay === undefined ? "—" : String(paydayChecks(pay)),
			payBehind,
		),
	);

	// Envelopes: what's left this week.
	const week = envelopeWeek(today);
	for (const env of sheet.envelopes) {
		const card = home.envelopes.cards.find((c) => c.id === env.key);
		const appLeft =
			card === undefined ? null : card.status === "over" ? -(card.overCents ?? 0) : (card.leftCents ?? null);
		const behind = exp.ledger.entries
			.filter(
				(e) =>
					e.envelopeParts.some((p) => p.key === env.key) &&
					daysBetween(week.start, e.date) >= 0 &&
					daysBetween(e.date, week.end) >= 0,
			)
			.map((e) => {
				const part = e.envelopeParts.find((p) => p.key === env.key);
				return `${e.id} ${e.date} "${e.note}" ${formatMoney(-(part?.cents ?? 0))} counted (${part?.how ?? "?"})${daysBetween(today, e.date) > 0 ? " (planned: counts on its day)" : ""}`;
			});
		rows.push(moneyRow(`envelope-${env.key}`, `${env.label} left`, env.leftCents, appLeft, behind));
	}

	// Needs a note: the app only knows Venmo.
	const venmo = sheet.needsNote.items.filter((i) => i.app === "Venmo");
	const zelle = sheet.needsNote.items.length - venmo.length;
	if (zelle > 0) {
		warnings.push(
			`${words(zelle, "Zelle payment", "Zelle payments")} on the Sheet's needs-a-note list: the app is Venmo-only, so ${zelle === 1 ? "it isn't" : "they aren't"} counted.`,
		);
	}
	const noteBehind = venmo.map((i) => `${i.id} ${i.date} ${formatMoney(i.amountCents)}`);
	rows.push(
		textRow(
			"needs-note-dashboard",
			"Needs a note (dashboard)",
			String(venmo.length),
			String(home.needsNote.count),
			noteBehind,
		),
	);
	rows.push(
		textRow(
			"needs-note-partner",
			"Needs a note (Partner's page)",
			String(venmo.length),
			String(partner.needsNote.length),
			noteBehind,
		),
	);

	// Mortgage.
	const m = home.numbers.mortgage;
	const lockedUntil =
		m.lockedUntil !== undefined && daysBetween(m.lockedUntil, sheet.timelineThrough) >= 0
			? m.lockedUntil
			: undefined;
	const potBehind = full.mortgage.entries
		.filter((e) => e.date.slice(0, 7) === today.slice(0, 7))
		.map((e) => `${e.date} ${e.kind} ${formatMoney(e.amountCents)}`);
	rows.push(moneyRow("mortgage-pot", "Mortgage pot", sheet.mortgage.potCents, m.potCents, potBehind));
	rows.push(
		textRow(
			"mortgage-locked",
			"Mortgage locked",
			sheet.mortgage.locked ? "yes" : "no",
			m.locked ? "yes" : "no",
			full.mortgage.paydays.map((p) => `mortgage payday ${p}`),
		),
	);
	rows.push(
		textRow(
			"mortgage-until",
			"Locked until",
			dayText(sheet.mortgage.lockedUntil),
			dayText(lockedUntil),
			full.mortgage.paydays.map((p) => `mortgage payday ${p}`),
		),
	);
	rows.push(
		moneyRow(
			"mortgage-target",
			"Escrow target",
			sheet.mortgage.escrowCents,
			amountInForce(snapshot.escrow, today),
			[],
		),
	);

	return { rows, warnings };
}

function formatMoneyOrDash(c: number | null | undefined): string {
	return c === null || c === undefined ? "—" : formatMoney(c);
}

/** 0 only when every row passes (an N/A row proves nothing). */
export function compareExitCode(result: CompareResult): number {
	return result.rows.length > 0 && result.rows.every((r) => r.status === "PASS") ? 0 : 1;
}

const pad = (text: string, width: number): string => text + " ".repeat(Math.max(0, width - text.length));

/** The table as text: what the export couldn't map first, then one line per number, failing rows with their parts. */
export function formatCompareTable(result: CompareResult): string {
	const out: string[] = [];
	if (result.warnings.length > 0) {
		out.push("Not mapped / worth knowing:");
		for (const w of result.warnings) out.push(`  - ${w}`);
		out.push("");
	}
	const head = ["Number", "Sheet", "App", "Diff (cents)", "Result"];
	const cells = result.rows.map((r) => [
		r.name,
		r.sheet,
		r.app,
		r.diffCents === undefined ? "" : String(r.diffCents),
		r.status,
	]);
	const widths = head.map((h, i) => Math.max(h.length, ...cells.map((c) => (c.at(i) ?? "").length)));
	const line = (c: readonly string[]): string =>
		c
			.map((x, i) => pad(x, widths.at(i) ?? 0))
			.join("  ")
			.trimEnd();
	out.push(line(head), line(widths.map((w) => "-".repeat(w))));
	result.rows.forEach((r, i) => {
		out.push(line(cells.at(i) ?? []));
		if (r.status !== "PASS") for (const b of r.behind) out.push(`    behind: ${b}`);
	});
	const passed = result.rows.filter((r) => r.status === "PASS").length;
	out.push("", `${String(passed)} of ${String(result.rows.length)} numbers match.`);
	return out.join("\n");
}

// ---------------------------------------------------------------------------------------------------------------
// The command line's decisions (pure: the script supplies the facts)

export type CompareArgs =
	| { readonly ok: true; readonly path: string; readonly now?: Date }
	| { readonly ok: false; readonly problem: string };

/** `<path-to-export.json> [--now <ISO>]`. */
export function parseCompareArgs(argv: readonly string[]): CompareArgs {
	const usage = "Usage: npm run sheet:compare -- <path-to-export.json> [--now <ISO moment>]";
	let path: string | undefined;
	let now: Date | undefined;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv.at(i) ?? "";
		if (arg === "--now") {
			const value = argv.at(i + 1);
			if (value === undefined) return { ok: false, problem: `--now needs a moment. ${usage}` };
			const moment = new Date(value);
			if (Number.isNaN(moment.getTime()))
				return { ok: false, problem: `"${value}" isn't a moment like 2026-12-03T15:00:00Z. ${usage}` };
			now = moment;
			i++;
		} else if (arg.startsWith("--")) {
			return { ok: false, problem: `Unknown option ${arg}. ${usage}` };
		} else if (path === undefined) {
			path = arg;
		} else {
			return { ok: false, problem: `One export at a time. ${usage}` };
		}
	}
	if (path === undefined) return { ok: false, problem: usage };
	return { ok: true, path, ...(now === undefined ? {} : { now }) };
}

/**
 * Where an export may sit. Outside any git worktree is fine. Inside one it must be under the worktree's
 * `.private/` folder AND git must ignore it, so it can never be committed by accident.
 * @param relative The file's path from the worktree's root; null = not in a git worktree.
 * @param ignored Whether git ignores the file.
 */
export function exportPathProblem(relative: string | null, ignored: boolean): string | undefined {
	if (relative === null) return undefined;
	const inPrivate = relative.split("/").at(0) === ".private";
	if (inPrivate && ignored) return undefined;
	return inPrivate
		? "That file is in .private/ but git doesn't ignore it. Add .private/ to .gitignore first."
		: "That file is inside a git worktree. Real data stays out of every repo: move it outside, or put it under a gitignored .private/ folder.";
}
