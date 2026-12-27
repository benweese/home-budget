/**
 * The morning brief: ONE plain-words message for the household's Discord channel, built from the same Member's-view snapshots
 * the bot's commands read (`household.ts`): private envelopes masked, nothing admin-only. Nothing here does a money rule: the
 * balance, the stale warning, the cushion count and the lowest day are core's `dashboardHome`; the envelope and fund lines are
 * the ones `/envelopes` and `/funds` say (`read-commands.ts`); the lines due soon are the lines of core's own forecast
 * (`buildForecast`, the one `dashboardHome` builds) for the next few days, picked and worded, never added up. The "Week ahead"
 * line is core's `weekAhead` sentence (bills due in the next 7 days, their total and the week's lowest balance).
 *
 * Real amounts are allowed here (the household asked for this one message); the older job notices stay words and counts.
 * {@link briefText} is pure; {@link loadBrief} reads the household and never throws.
 */

import {
	addDays,
	compareDates,
	buildForecast,
	dashboardHome,
	envelopesPage,
	formatDay,
	formatMoment,
	hiddenEntryIdsOf,
	type DashboardSnapshot,
	type EnvelopeFact,
	type EnvelopeRowView,
	type EnvelopesSnapshot,
	type ForecastLine,
	type IsoDate,
	weekAhead,
} from "@home-budget/core";
import { MAX_NOTICE_CHARS } from "../notify/discord.ts";
import { echo, money } from "./format.ts";
import { dashboardView, envelopesView } from "./household.ts";
import { envelopeLine, fundLine } from "./read-commands.ts";
import type { Bindings } from "../api/env.ts";

/** How many days past today the "coming up" list reaches: today and the three days after it. */
export const BRIEF_DAYS_AHEAD = 3;

/** The brief's longest text: what a webhook post keeps (`sendText` cuts here). */
export const BRIEF_MAX_CHARS = MAX_NOTICE_CHARS;

/** One thing due soon (or overdue): a bill, a paycheck or another planned amount, on the day the bank sees it. */
export interface OpenDue {
	readonly date: IsoDate;
	readonly name: string;
	readonly amountCents: number;
	readonly paycheck: boolean;
	/** Set when a planned item's own day has passed (the forecast counts it today): the day it was due. */
	readonly wasDue?: IsoDate;
	readonly redacted?: undefined;
}

/**
 * A private planned line: its day and its amount (the household decided amounts may show), and nothing that names it. It carries no
 * name, note, tag, id or paycheck mark at all, so no later edit can leak one.
 */
export interface RedactedDue {
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly wasDue?: IsoDate;
	readonly redacted: true;
}

/** A line of the morning brief's due list, with its name or (for a private one) without. */
export type DueLine = OpenDue | RedactedDue;

/** A forecast line that is "due": a recurring item not yet an entry, or a planned entry. Charges, pending lines and reserves are not. */
function dueOf(line: ForecastLine, date: IsoDate, hidden: ReadonlySet<string>): DueLine | undefined {
	if (line.kind === "recurring") {
		return { date, name: line.name, amountCents: line.amountCents, paycheck: line.paycheck !== undefined };
	}
	if (line.kind === "entry" && line.status === "planned") {
		// Past due: the forecast puts it on today; say the day it was really due.
		const wasDue = line.pastDue ? { wasDue: line.entryDate } : {};
		// A private line is built without its note, id or paycheck mark: only the amount stays, so no name can reach the text.
		if (hidden.has(line.entryId)) return { date, amountCents: line.amountCents, redacted: true, ...wasDue };
		return {
			date,
			name: line.note,
			amountCents: line.amountCents,
			paycheck: line.paycheck !== undefined,
			...wasDue,
		};
	}
	return undefined;
}

/** What is due today and in the next {@link BRIEF_DAYS_AHEAD} days, in the forecast's own order (day by day), a private line kept in its place but redacted ({@link RedactedDue}). */
export function dueSoon(snapshot: DashboardSnapshot, today: IsoDate): DueLine[] {
	const last = addDays(today, BRIEF_DAYS_AHEAD);
	const hidden = hiddenEntryIdsOf(snapshot.ledger);
	const forecast = buildForecast({ ...snapshot.ledger, today });
	return forecast.days
		.filter((day) => compareDates(day.date, last) <= 0)
		.flatMap((day) => day.lines.flatMap((line) => dueOf(line, day.date, hidden) ?? []));
}

/** True when a fund's "Owed to checking" fact is money checking paid out and has not had back (core words it with the minus). */
function owesChecking(row: EnvelopeRowView): boolean {
	const owed: EnvelopeFact | undefined = row.facts.find((f) => f.term === "Owed to checking");
	return owed?.parts?.some((part) => typeof part !== "string" && part.cents < 0) === true;
}

/** What a redacted line says in place of the name (its amount and day are added around it): money out is a bill, money in is not. */
const redactedWords = (amountCents: number): string =>
	amountCents > 0 ? "private money in" : "a private bill";

const dueLine = (due: DueLine): string => {
	const what =
		due.redacted === true
			? `${redactedWords(due.amountCents)} ${money(due.amountCents)}`
			: `${echo(due.name)} ${money(due.amountCents)}${due.paycheck ? " (paycheck)" : ""}`;
	return due.wasDue === undefined
		? `• ${formatDay(due.date)}: ${what}`
		: `• overdue: ${what} (was due ${formatDay(due.wasDue)})`;
};

interface Section {
	readonly title: string;
	readonly rows: readonly string[];
}

/** `text` cut to at most `units` UTF-16 units, never in the middle of a character made of two halves (an emoji). */
function cutTo(text: string, units: number): string {
	let kept = "";
	for (const character of text) {
		if (kept.length + character.length > units) break;
		kept += character;
	}
	return kept;
}

/**
 * The lines laid out and cut to `max` characters: a section's rows are dropped from the end of its list ("…and N more") starting
 * with the section that shows the most, so a long list never hides a short one. The head always stays.
 */
export function layout(head: readonly string[], sections: readonly Section[], max: number): string {
	let shown = sections.map((s) => s.rows.length);
	const text = (): string =>
		[
			...head,
			...sections.flatMap((s, i) => {
				const count = shown.at(i) ?? 0;
				if (s.rows.length === 0) return [];
				return [
					s.title,
					...s.rows.slice(0, count),
					...(count < s.rows.length ? [`…and ${String(s.rows.length - count)} more`] : []),
				];
			}),
		].join("\n");
	for (;;) {
		const out = text();
		if (out.length <= max) return out;
		// Take a row off the longest shown list (the later section on a tie).
		let at = -1;
		for (let i = 0; i < shown.length; i++)
			if ((shown.at(i) ?? 0) > 0 && (at < 0 || (shown.at(i) ?? 0) >= (shown.at(at) ?? 0))) at = i;
		if (at < 0) return `${cutTo(out, max - 1)}…`;
		shown = shown.map((n, i) => (i === at ? n - 1 : n));
	}
}

/**
 * The brief's text at `now`, from the dashboard's snapshot and (when it could be read) the Envelopes page's. Skips every
 * section with nothing to say; with nothing but the balance, that line alone. Never longer than {@link BRIEF_MAX_CHARS}.
 */
export function briefText(
	dashboard: DashboardSnapshot,
	envelopes: EnvelopesSnapshot | undefined,
	now: Date,
	max: number = BRIEF_MAX_CHARS,
): string {
	const home = dashboardHome(dashboard, now);
	const week = weekAhead(dashboard, now);
	const { numbers, freshness, verdict } = home;
	const updated =
		freshness.updated === undefined ? "Not updated yet" : `Updated ${formatMoment(freshness.updated)}`;
	const head = [
		`Good morning. Today is ${formatDay(home.today)}.`,
		`Checking today: ${money(numbers.checkingCents)}. ${updated}.`,
		// The Partner page's own stale warning, when it would show one.
		...(home.banner === undefined ? [] : [home.banner.text]),
		// Nothing to judge yet (no live bank read, no paycheck set up): the cushion count would only be a fact, so say nothing.
		...(verdict.noVerdict === undefined && verdict.underCushionDays > 0
			? [
					`Heads up: ${verdict.reason}` +
						(verdict.belowZeroDays > 0
							? ""
							: ` Lowest is ${money(numbers.scariest.cents)} on ${formatDay(numbers.scariest.date)}.`),
				]
			: []),
		// The week's bills in one line (core's `weekAhead`: the same forecast, a private bill's name never in it). Nothing due: nothing said.
		...(week.count === 0 ? [] : [`Week ahead: ${week.sentence}`]),
	];
	const due = dueSoon(dashboard, home.today).map(dueLine);
	// Another person's private envelope is listed as "Private" with its amounts, as the app shows it: never its name.
	const over = [...home.envelopes.cards, ...home.envelopes.more].filter((c) => c.status === "over");
	const owing =
		envelopes === undefined
			? []
			: (() => {
					const page = envelopesPage(envelopes, "member");
					// Only a fund's row has an "Owed to checking" fact (and another person's private one has no facts but its amounts).
					return [...page.open, ...page.closed].filter(owesChecking);
				})();
	return layout(
		head,
		[
			{
				title: `Coming up (and overdue) through ${formatDay(addDays(home.today, BRIEF_DAYS_AHEAD))}:`,
				rows: due,
			},
			{ title: "Envelopes over their amount:", rows: over.map(envelopeLine) },
			{ title: "Funds that owe checking:", rows: owing.map(fundLine) },
		],
		max,
	);
}

/**
 * The brief for `now`, or none when the numbers can't be read (the bank hasn't reported yet, a database that won't answer): no
 * brief is better than a wrong one. The Envelopes page failing only leaves the funds out. Never throws.
 */
export async function loadBrief(
	env: Bindings,
	now: Date,
	views: {
		readonly dashboard: typeof dashboardView;
		readonly envelopes: typeof envelopesView;
	} = { dashboard: dashboardView, envelopes: envelopesView },
): Promise<string | undefined> {
	try {
		const dashboard = await views.dashboard(env, now);
		let envelopes: EnvelopesSnapshot | undefined;
		try {
			envelopes = await views.envelopes(env, now);
		} catch {
			envelopes = undefined;
		}
		return briefText(dashboard, envelopes, now);
	} catch {
		return undefined;
	}
}
