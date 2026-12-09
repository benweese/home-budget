/**
 * Bob's tools: pure functions from a snapshot (the one the page already reads) to facts. Every number comes from a view
 * model or rule that already exists (`partnerHome`, `partnerCheck`, `dashboardHome`, `envelopeSummary` with `fundSentence`,
 * `recurringUpcoming`, `buildForecast`); a tool only words what they return, and never adds, subtracts or rounds. A tool
 * never sees the question, so the same snapshot and call always give the same facts.
 *
 * The role is checked here as well as in the prompt, and the snapshot must be the asker's own (its viewer is the asker and
 * has the asker's role), so another person's private envelope stays masked as the asker would see it.
 */

import { compareDates, dateInZone, addDays, type IsoDate, isIsoDate } from "../dates.ts";
import { dashboardHome, type DashboardSnapshot } from "../dashboard.ts";
import { envelopeNameFor, envelopeSummary, isArchived, type Envelope } from "../envelopes.ts";
import { buildForecast, type ForecastLine } from "../forecast.ts";
import { redactLedgerFor, type LedgerSnapshot } from "../ledger.ts";
import { fundSentence, fundTally } from "../fund.ts";
import { formatDay } from "../format.ts";
import { partnerCheck, partnerHome, type PartnerCheckAnswer, type PartnerSnapshot } from "../partner.ts";
import type { RecurringSnapshot } from "../recurring-page.ts";
import { recurringUpcoming } from "../recurring-upcoming.ts";
import { bobMoney, bobSentence } from "./facts.ts";
import { bobRoleMayUse } from "./specs.ts";
import type { BobAsker, BobFact, BobFacts, BobSnapshots, BobToolCall, BobToolName } from "./types.ts";

/** The note a spend check carries: the check wants one, and nothing is ever saved from Bob's. */
const CHECK_NOTE = "Asked Bob";
/** How many bills and paydays "upcoming" lists. */
export const BOB_UPCOMING_LINES = 10;
/** How many of the biggest charges "explain_low_point" names, and how many paydays. */
export const BOB_LOW_POINT_CHARGES = 5;
export const BOB_LOW_POINT_PAYDAYS = 4;

export type BobToolResult =
	| { readonly ok: true; readonly facts: BobFacts }
	| { readonly ok: false; readonly reason: "not-allowed" | "wrong-viewer" | "no-data" | "failed" };

const wrongViewer: BobToolResult = { ok: false, reason: "wrong-viewer" };

const ok = (tool: BobToolName, facts: readonly BobFact[]): BobToolResult => ({
	ok: true,
	facts: { tool, facts },
});

const fact = (label: string, text: string, cents?: number): BobFact => ({
	label,
	text: bobSentence(text),
	...(cents === undefined ? {} : { cents }),
});

/** The stale banner as a fact, when the page would show one. */
const staleFacts = (banner: { readonly text: string } | undefined): readonly BobFact[] =>
	banner === undefined ? [] : [fact("Freshness", banner.text)];

/** The snapshot is the asker's own: its viewer is the asker, with the same role. */
function isTheirs(snapshot: PartnerSnapshot, asker: BobAsker): boolean {
	const me = snapshot.people.find((p) => p.id === snapshot.viewerId);
	return snapshot.viewerId === asker.id && me?.role === asker.role;
}

// ---------------------------------------------------------------------------------------------------------------

function resolveDay(date: string | undefined, today: IsoDate): IsoDate | undefined {
	if (date === undefined || date === "today") return today;
	if (date === "tomorrow") return addDays(today, 1);
	return isIsoDate(date) ? date : undefined;
}

function canISpend(
	snapshot: PartnerSnapshot,
	call: Extract<BobToolCall, { tool: "can_i_spend" }>,
	now: Date,
): readonly BobFact[] {
	const home = partnerHome(snapshot, now);
	const day = resolveDay(call.date, home.today);
	if (day === undefined) {
		return [fact("Check", "I couldn't read that day. Say today, tomorrow or a date like 2026-12-05")];
	}
	const options = home.envelopeOptions.filter((o) => o.value !== "");
	let envelopeId: string | undefined;
	let envelopeName: string | undefined;
	if (call.envelope !== undefined) {
		const wanted = call.envelope.trim().toLowerCase();
		const found = options.find((o) => o.value === call.envelope || o.label.toLowerCase() === wanted);
		if (found === undefined) {
			const names = options.map((o) => o.label).join(", ");
			return [fact("Check", `I couldn't match that envelope. The envelopes are ${names}`)];
		}
		envelopeId = found.value;
		envelopeName = found.label;
	}
	const result = partnerCheck(
		snapshot,
		{
			amountCents: call.amountCents,
			note: CHECK_NOTE,
			date: day,
			...(envelopeId === undefined ? {} : { envelopeId }),
		},
		now,
	);
	if (!result.ok) return result.problems.map((problem) => fact("Check", `The check can't run: ${problem}`));
	return [
		fact(
			"Purchase",
			`Checking a ${bobMoney(call.amountCents)} purchase on ${formatDay(day)}${envelopeName === undefined ? "" : ` from ${envelopeName}`}`,
			call.amountCents,
		),
		fact("The check says", verdictWords(result, home.admin.name)),
		fact("Why", result.reason),
		fact("Bob", "Bob only looks things up, so nothing was added or moved"),
	];
}

/** What the check said, in words that report it and never grant it. */
function verdictWords(result: PartnerCheckAnswer, adminName: string): string {
	switch (result.answer) {
		case "yes":
			return "The check says yes";
		case "ask":
			return `The check says ask ${adminName}`;
		case "no":
			return "The check says no";
		case "pull":
			return "The check says the envelope is over, and offers to pull from another envelope";
		case "unknown":
			return "The check can't say";
	}
}

function envelopesFacts(snapshot: PartnerSnapshot, now: Date): readonly BobFact[] {
	const home = partnerHome(snapshot, now);
	const lines: BobFact[] = [
		fact(
			"Week",
			`This week runs ${formatDay(home.moveForm.week.start)} to ${formatDay(home.moveForm.week.end)}`,
		),
	];
	for (const card of [...home.envelopes.cards, ...home.envelopes.more]) {
		const through = card.cadence === "custom" ? ` (through ${formatDay(card.periodEnd)})` : "";
		if (card.status === "not set up") {
			lines.push(fact(card.name, `${card.name}${through} has no amount set. ${card.small}`));
			continue;
		}
		const cents = card.status === "over" ? -(card.overCents ?? 0) : (card.leftCents ?? 0);
		const over = card.status === "over" ? " (over its amount)" : "";
		lines.push(fact(card.name, `${card.name}${through}: ${card.big}${over}, ${card.small}`, cents));
	}
	return [...lines, ...staleFacts(home.banner)];
}

function paydayFacts(snapshot: PartnerSnapshot, now: Date): readonly BobFact[] {
	const home = partnerHome(snapshot, now);
	const pay = home.nextPayday;
	return [
		pay === undefined
			? fact("Next payday", "No payday is set up yet")
			: fact(
					"Next payday",
					`Next payday is ${formatDay(pay.date)}, with ${bobMoney(pay.cents)} coming in`,
					pay.cents,
				),
		...staleFacts(home.banner),
	];
}

function balancesFacts(snapshot: DashboardSnapshot, now: Date): readonly BobFact[] {
	const home = dashboardHome(snapshot, now);
	const { numbers } = home;
	const pay = numbers.nextPayday;
	return [
		fact("Checking today", `Checking today is ${bobMoney(numbers.checkingCents)}`, numbers.checkingCents),
		fact("In the bank", `The bank's posted balance is ${bobMoney(numbers.inBankCents)}`, numbers.inBankCents),
		fact(
			"Tightest day",
			`The tightest day coming is ${formatDay(numbers.scariest.date)}, when checking ends the day at ${bobMoney(numbers.scariest.cents)}`,
			numbers.scariest.cents,
		),
		pay === undefined
			? fact("Next payday", "No payday is set up yet")
			: fact(
					"Next payday",
					`Next payday is ${formatDay(pay.date)}, with ${bobMoney(pay.cents)} coming in${pay.checks > 1 ? ` (${String(pay.checks)} paychecks)` : ""}`,
					pay.cents,
				),
		fact("Verdict", `${home.verdict.headline}. ${home.verdict.reason}`),
		...staleFacts(home.banner),
	];
}

/** The day a fund's figures are read on: today, or its last day once that has passed; none before it starts. */
function fundDay(envelope: Envelope, today: IsoDate): IsoDate | undefined {
	if (envelope.cadence.kind !== "custom") return undefined;
	const { start, end } = envelope.cadence;
	if (compareDates(today, start) < 0) return undefined;
	return compareDates(today, end) > 0 ? end : today;
}

function fundsFacts(snapshot: PartnerSnapshot, now: Date): readonly BobFact[] {
	const today = dateInZone(now, snapshot.timeZone);
	const { entries, moves, envelopes } = snapshot.ledger;
	const lines: BobFact[] = [];
	for (const envelope of envelopes) {
		if (envelope.kind !== "fund" || isArchived(envelope, today)) continue;
		const day = fundDay(envelope, today);
		if (day === undefined) continue;
		const figures = envelopeSummary(envelope, day, today, entries, moves, envelopes)?.fund;
		if (figures === undefined) continue;
		const name = envelopeNameFor(envelope, snapshot.viewerId) ?? "Private";
		const closed = envelope.closedOn === undefined ? "" : " (closed)";
		lines.push(fact(name, `${name}${closed}: ${fundSentence(figures)}`, fundTally(figures).tally));
	}
	return lines.length === 0 ? [fact("Funds", "There are no funds right now")] : lines;
}

function upcomingFacts(snapshot: RecurringSnapshot): readonly BobFact[] {
	const upcoming = recurringUpcoming(snapshot);
	const lines = upcoming.groups.flatMap((group) => group.lines);
	const shown = lines.slice(0, BOB_UPCOMING_LINES);
	return [
		fact("Coming up", upcoming.countText),
		...shown.map((line) =>
			fact(
				line.name,
				`${line.dayText} (${line.inText}): ${line.name}, ${bobMoney(line.amountCents)}`,
				line.amountCents,
			),
		),
		...(lines.length > shown.length
			? [fact("Showing", `Showing the first ${String(BOB_UPCOMING_LINES)}, soonest first`)]
			: []),
	];
}

/** A line's name for a sentence: an entry's note without its #tags, a recurring item's name, an envelope's reserve. */
function lineName(line: ForecastLine, envelopes: readonly Envelope[], viewerId: string): string {
	switch (line.kind) {
		case "entry": {
			const note = line.note
				.replace(/#[\w-]+/g, " ")
				.replace(/\s+/g, " ")
				.trim();
			return note === "" ? "A transaction" : note.slice(0, 40);
		}
		case "recurring":
			return line.name;
		case "reserve": {
			const envelope = envelopes.find((e) => e.id === line.envelopeId);
			const name = envelope === undefined ? "Private" : (envelopeNameFor(envelope, viewerId) ?? "Private");
			return `Envelope reserve for ${name}`;
		}
	}
}

/** A snapshot that carries the Ledger's per-entry facts, so another person's Private lines can be withheld. */
const isLedger = (snapshot: DashboardSnapshot): snapshot is LedgerSnapshot =>
	"entryFacts" in snapshot && Array.isArray(snapshot.entryFacts);

function lowPointFacts(given: DashboardSnapshot, now: Date): readonly BobFact[] {
	// Lines are named by their notes, so another person's Private lines are withheld again here when the facts for it are there.
	const snapshot = isLedger(given) ? redactLedgerFor(given, given.viewerId) : given;
	const home = dashboardHome(snapshot, now);
	const low = home.numbers.scariest;
	const forecast = buildForecast({ ...snapshot.ledger, today: home.today });
	const through = forecast.days.filter((day) => compareDates(day.date, low.date) <= 0);
	const lines = through.flatMap((day) => day.lines.map((line) => ({ day: day.date, line })));
	const name = (line: ForecastLine): string => lineName(line, snapshot.ledger.envelopes, snapshot.viewerId);
	const paydays = lines
		.filter(({ line }) => line.kind !== "reserve" && line.paycheck !== undefined && line.amountCents > 0)
		.slice(0, BOB_LOW_POINT_PAYDAYS);
	// The biggest charges: the most money out first, then put back in date order.
	const charges = lines
		.filter(({ line }) => line.amountCents < 0)
		.toSorted((a, b) => a.line.amountCents - b.line.amountCents)
		.slice(0, BOB_LOW_POINT_CHARGES);
	const inOrder = [...paydays, ...charges].toSorted((a, b) => compareDates(a.day, b.day));
	return [
		fact(
			"Tightest day",
			`The tightest day coming is ${formatDay(low.date)}, when checking ends the day at ${bobMoney(low.cents)}`,
			low.cents,
		),
		fact(
			"Checking today",
			`Checking today is ${bobMoney(home.numbers.checkingCents)}`,
			home.numbers.checkingCents,
		),
		fact("Verdict", `${home.verdict.headline}. ${home.verdict.reason}`),
		...inOrder.map(({ day, line }) =>
			fact(
				name(line),
				`${line.amountCents < 0 ? "Money out" : "Money in"} on ${formatDay(day)}: ${name(line)}, ${bobMoney(line.amountCents)}`,
				line.amountCents,
			),
		),
		fact("Note", "These are the paydays and the largest charges up to that day, not every line"),
		...staleFacts(home.banner),
	];
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * Runs one tool call for one asker. `not-allowed` when the asker's role may not use the tool, `wrong-viewer` when the
 * snapshot isn't the asker's own, `no-data` when the snapshot the tool reads isn't there, `failed` when the page's own
 * functions can't read the snapshot (a snapshot with no admin). Never throws.
 */
export function runBobTool(
	call: BobToolCall,
	snapshots: BobSnapshots,
	now: Date,
	asker: BobAsker,
): BobToolResult {
	if (!bobRoleMayUse(asker.role, call.tool)) return { ok: false, reason: "not-allowed" };
	try {
		return runAllowed(call, snapshots, now, asker);
	} catch {
		// A snapshot the page's own functions can't read (no admin among its people, say): Bob says so, he doesn't throw.
		return { ok: false, reason: "failed" };
	}
}

function runAllowed(call: BobToolCall, snapshots: BobSnapshots, now: Date, asker: BobAsker): BobToolResult {
	const partner = snapshots.partner ?? snapshots.dashboard;
	const dashboard = snapshots.dashboard;
	switch (call.tool) {
		case "can_i_spend":
			if (partner === undefined) return { ok: false, reason: "no-data" };
			return isTheirs(partner, asker) ? ok(call.tool, canISpend(partner, call, now)) : wrongViewer;
		case "envelopes":
			if (partner === undefined) return { ok: false, reason: "no-data" };
			return isTheirs(partner, asker) ? ok(call.tool, envelopesFacts(partner, now)) : wrongViewer;
		case "next_payday":
			if (partner === undefined) return { ok: false, reason: "no-data" };
			return isTheirs(partner, asker) ? ok(call.tool, paydayFacts(partner, now)) : wrongViewer;
		case "funds":
			if (partner === undefined) return { ok: false, reason: "no-data" };
			return isTheirs(partner, asker) ? ok(call.tool, fundsFacts(partner, now)) : wrongViewer;
		case "balances":
			if (dashboard === undefined) return { ok: false, reason: "no-data" };
			return isTheirs(dashboard, asker) ? ok(call.tool, balancesFacts(dashboard, now)) : wrongViewer;
		case "explain_low_point":
			if (dashboard === undefined) return { ok: false, reason: "no-data" };
			return isTheirs(dashboard, asker) ? ok(call.tool, lowPointFacts(dashboard, now)) : wrongViewer;
		case "upcoming":
			return snapshots.recurring === undefined
				? { ok: false, reason: "no-data" }
				: ok(call.tool, upcomingFacts(snapshots.recurring));
	}
}
