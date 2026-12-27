/**
 * Bob's tools: pure functions from a snapshot (the one the page already reads) to facts. Every number comes from a view
 * model or rule that already exists (`partnerHome`, `partnerCheck`, `dashboardHome`, `envelopeSummary` with `fundSentence`,
 * `recurringUpcoming`, `buildForecast`); a tool only words what they return, and never adds, subtracts or rounds. A tool
 * never sees the question, so the same snapshot and call always give the same facts.
 *
 * The role is checked here as well as in the prompt, and the snapshot must be the asker's own (its viewer is the asker and
 * has the asker's role), so another person's private envelope stays masked as the asker would see it. An asker the
 * snapshot has no person row for (the Discord bot asks as "the household") is a Member with no private envelopes of their
 * own, and can never be an admin by saying so.
 *
 * Every name the household typed is cleaned before a tool runs (`withCleanNames`), and no ledger line is named by its
 * note: the model never reads free text from a note.
 *
 * A new tool is one entry in `BOB_TOOL_RUNNERS` below, one spec in `BOB_TOOLS` and its name in `BOB_TOOL_NAMES`; see
 * `docs/bob.md`.
 */

import { compareDates, dateInZone, addDays, type IsoDate, isIsoDate } from "../dates.ts";
import { dashboardHome, type DashboardSnapshot } from "../dashboard.ts";
import { envelopeNameFor, envelopeSummary, isArchived, type Envelope } from "../envelopes.ts";
import { buildForecast, type ForecastLine } from "../forecast.ts";
import { fundSentence, fundTally } from "../fund.ts";
import { fundGoal } from "../fund-goal.ts";
import { formatDay } from "../format.ts";
import { subscriptionAudit, subscriptionRiseWords } from "../subscription-audit.ts";
import { salesTaxRateText } from "../sales-tax.ts";
import { taxPlaceWhere } from "../sales-tax-places.ts";
import { partnerCheck, partnerHome, type PartnerCheckAnswer, type PartnerSnapshot } from "../partner.ts";
import type { RecurringSnapshot } from "../recurring-page.ts";
import { recurringUpcoming } from "../recurring-upcoming.ts";
import type { FlagsView } from "../flags/compute.ts";
import type { InsightsView } from "../insights/types.ts";
import { bobMoney, bobName, bobSentence } from "./facts.ts";
import { explainFlagFacts, flagsFacts } from "./flags-tool.ts";
import { insightsFacts } from "./insights-tool.ts";
import { weekAhead } from "../week-ahead.ts";
import type { YearReviewView } from "../year-review/types.ts";
import { yearReviewFacts } from "./year-review-tool.ts";
import { taxesFacts } from "./tax-tool.ts";
import type { TaxesPage } from "../tax/page.ts";
import { bobRoleMayUse, type BobToolSpec } from "./specs.ts";
import type {
	BobAsker,
	BobFact,
	BobFacts,
	BobRole,
	BobSnapshots,
	BobToolCall,
	BobToolName,
} from "./types.ts";

/** The note a spend check carries: the check wants one, and nothing is ever saved from Bob's. */
const CHECK_NOTE = "Asked Bob";
/** How many bills and paydays "upcoming" lists. */
export const BOB_UPCOMING_LINES = 10;
/** How many of the biggest charges "explain_low_point" names, and how many paydays. */
export const BOB_LOW_POINT_CHARGES = 5;
/** How many paydays "explain_low_point" names. */
export const BOB_LOW_POINT_PAYDAYS = 4;

/** A tool's facts, or why it gave none. */
export type BobToolResult =
	| { readonly ok: true; readonly facts: BobFacts }
	| { readonly ok: false; readonly reason: "not-allowed" | "wrong-viewer" | "no-data" | "failed" };

const wrongViewer: BobToolResult = { ok: false, reason: "wrong-viewer" };

const ok = (tool: BobToolName, facts: readonly BobFact[]): BobToolResult => ({
	ok: true,
	facts: { tool, facts },
});

/**
 * One fact. Every household name in a sentence is already clean (`withCleanNames` cleans the snapshot before a tool runs),
 * and `factsAnswer` cleans what is shown once more.
 */
const fact = (label: string, text: string, cents?: number): BobFact => ({
	label,
	text: bobSentence(text),
	...(cents === undefined ? {} : { cents }),
});

/** A household name for a sentence; "Unnamed" when nothing is left of it. */
const named = (name: string): string => bobName(name) || "Unnamed";

/**
 * The snapshot with every name a sentence can carry cleaned (`bobName`): the people's, the envelopes' and the bills'. The
 * page's own functions write these names into their own words ("Groceries has $5.00 left, ..."), so cleaning them here, before
 * those functions run, is the only way a name can't bring a link, a mention or a dollar figure along with it.
 */
function withCleanNames<S extends PartnerSnapshot>(snapshot: S): S {
	return {
		...snapshot,
		people: snapshot.people.map((p) => ({ ...p, name: named(p.name) })),
		ledger: {
			...snapshot.ledger,
			envelopes: snapshot.ledger.envelopes.map((e) => ({ ...e, name: named(e.name) })),
			recurring: snapshot.ledger.recurring.map((r) => ({ ...r, name: named(r.name) })),
		},
	};
}

/** The stale banner as a fact, when the page would show one. */
const staleFacts = (banner: { readonly text: string } | undefined): readonly BobFact[] =>
	banner === undefined ? [] : [fact("Freshness", banner.text)];

/**
 * The asker as the snapshot knows them: the role is the person row's, never just the asker's word. A claimed admin with no
 * admin row is a Member (the Discord bot's "household" has no row at all); an asker with no snapshot to check keeps their
 * role (the Worker is then the one who resolved it).
 */
export function bobVerifiedAsker(asker: BobAsker, snapshot: PartnerSnapshot | undefined): BobAsker {
	if (snapshot === undefined) return asker;
	const isAdmin =
		asker.role === "admin" && snapshot.people.some((p) => p.id === asker.id && p.role === "admin");
	return asker.role === "member" || isAdmin ? asker : { ...asker, role: "member" };
}

/**
 * The snapshot is the asker's own: its viewer is the asker, and when it has a person row for them the row says the same
 * role. No row is a Member viewer with no private envelopes of their own; a claimed admin is already a Member by now.
 */
function isTheirs(snapshot: PartnerSnapshot, asker: BobAsker): boolean {
	if (snapshot.viewerId !== asker.id) return false;
	const me = snapshot.people.find((p) => p.id === asker.id);
	return me === undefined || me.role === asker.role;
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
			...(call.tax === "none" ? { noTax: true } : {}),
			...(call.place === undefined ? {} : { placeId: call.place }),
		},
		now,
	);
	if (!result.ok) return result.problems.map((problem) => fact("Check", `The check can't run: ${problem}`));
	const { price } = result;
	const purchase = bobMoney(call.amountCents);
	// The place is named only when it isn't the household's usual one.
	const where = taxPlaceWhere(price, snapshot.salesTaxPlace);
	// The check ran on the total (MR-182): say the price, the tax and the total, or that no sales tax was added.
	const withTax =
		price.kind === "taxed"
			? `a ${purchase} purchase plus ${bobMoney(price.taxCents)} sales tax (${salesTaxRateText(price.rateBp)})${where}, ${bobMoney(price.totalCents)} in all,`
			: price.kind === "exempt"
				? `a ${purchase} purchase with no sales tax${where}`
				: `a ${purchase} purchase`;
	return [
		fact(
			"Purchase",
			`Checking ${withTax} on ${formatDay(day)}${envelopeName === undefined ? "" : ` from ${envelopeName}`}`,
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
	// Another person's private envelope shows its amounts only, as the Envelopes page and the Discord bot show it: no dates.
	const hidden = new Set(
		snapshot.ledger.envelopes
			.filter((e) => envelopeNameFor(e, snapshot.viewerId) === undefined)
			.map((e) => e.id),
	);
	for (const card of [...home.envelopes.cards, ...home.envelopes.more]) {
		const name = card.name;
		const through =
			card.cadence === "custom" && !hidden.has(card.id) ? ` (through ${formatDay(card.periodEnd)})` : "";
		if (card.status === "not set up") {
			lines.push(fact(name, `${name}${through} has no amount set. ${card.small}`));
			continue;
		}
		const over = card.status === "over" ? " (over its amount)" : "";
		const text = `${name}${through}: ${card.big}${over}, ${card.small}`;
		// A weekly envelope closed for the week holds nothing back: its fact carries no figure, so none can be read as spendable (MR-184).
		if (card.status === "closed") {
			lines.push(fact(name, text));
			continue;
		}
		lines.push(fact(name, text, card.status === "over" ? -(card.overCents ?? 0) : (card.leftCents ?? 0)));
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
		const viewerName = envelopeNameFor(envelope, snapshot.viewerId);
		const name = viewerName ?? "Private";
		const closed = envelope.closedOn === undefined ? "" : " (closed)";
		const tally = fundTally(figures).tally;
		// A goal (MR-320) is told for an open fund: where it stands against the amount and the day, then what to set aside.
		// Another person's private fund shows its amounts only, no dates (as the Envelopes page shows it): its goal is left out.
		const goal =
			viewerName === undefined ||
			envelope.goal === undefined ||
			envelope.closedOn !== undefined ||
			envelope.cadence.kind !== "custom"
				? undefined
				: fundGoal(
						{
							name,
							balanceCents: tally,
							startDay: envelope.cadence.start,
							target: envelope.goal,
						},
						today,
					);
		const goalText =
			goal === undefined ? "" : ` Goal: ${[goal.short, goal.pace].filter((t) => t !== "").join(" ")}`;
		lines.push(fact(name, `${name}${closed}: ${fundSentence(figures)}${goalText}`, tally));
	}
	return lines.length === 0 ? [fact("Funds", "There are no funds right now")] : lines;
}

/**
 * The household's subscriptions for Bob, from core's `subscriptionAudit` (the Recurring page's own rule for a month and a year, and
 * its rows as the amount history): the count and cost, each running subscription, and the ones that went up in the last 12 months.
 * Recurring items carry no Private mark, so none is hidden here; core's `hiddenIds` is there for when they do.
 */
function subscriptionsFacts(snapshot: RecurringSnapshot): readonly BobFact[] {
	const audit = subscriptionAudit(snapshot);
	const shown = audit.lines.slice(0, BOB_UPCOMING_LINES);
	const rises = audit.rises.slice(0, BOB_UPCOMING_LINES);
	const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;
	return [
		fact("Subscriptions", audit.sentence, -audit.monthlyCents),
		...shown.map((line) =>
			fact(
				bobName(line.name),
				`${bobName(line.name)}: ${bobMoney(-line.amountCents)} ${line.cadenceText}, about ${bobMoney(-line.monthlyCents)} a month`,
				-line.monthlyCents,
			),
		),
		...(audit.lines.length > shown.length
			? [fact("Showing", `Showing the ${String(shown.length)} biggest of ${String(audit.lines.length)}`)]
			: []),
		...(audit.lines.length === 0 ? [] : [fact("Went up", audit.risesSentence)]),
		...rises.map((rise) =>
			fact(bobName(rise.name), subscriptionRiseWords({ ...rise, name: bobName(rise.name) }), rise.diffCents),
		),
		...(audit.endedCount === 0
			? []
			: [
					fact(
						"Ended",
						`${plural(audit.endedCount, "ended subscription is", "ended subscriptions are")} not counted`,
					),
				]),
		...(audit.startsLaterCount === 0
			? []
			: [
					fact(
						"Starting later",
						`${plural(audit.startsLaterCount, "subscription starts", "subscriptions start")} later and is not counted yet`,
					),
				]),
	];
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

/**
 * The week's bills for Bob, from core's `weekAhead` (the forecast's own lines and balances; nothing is added here). A planned
 * entry is never named by its note (free text, maybe Private): it is "A planned bill"; a private bill is "A private bill"; a
 * recurring item keeps its (cleaned) name. A private bill's amount and day show, as in the morning brief.
 */
function weekAheadFacts(snapshot: PartnerSnapshot, now: Date): readonly BobFact[] {
	const week = weekAhead(snapshot, now);
	const lines = week.billDays.flatMap((day) => day.bills);
	const shown = lines.slice(0, BOB_UPCOMING_LINES);
	const home = partnerHome(snapshot, now);
	const nameOf = (bill: (typeof lines)[number]): string =>
		bill.private ? "A private bill" : bill.source === "entry" ? "A planned bill" : (bill.name ?? "A bill");
	return [
		fact("Week ahead", week.sentence, week.totalCents),
		...shown.map((bill) =>
			fact(
				nameOf(bill),
				`${formatDay(bill.date)}: ${nameOf(bill)}, ${bobMoney(bill.amountCents)}${bill.wasDue === undefined ? "" : ` (was due ${formatDay(bill.wasDue)})`}`,
				bill.amountCents,
			),
		),
		...(lines.length > shown.length
			? [fact("Showing", `Showing the first ${String(BOB_UPCOMING_LINES)}, soonest first`)]
			: []),
		...staleFacts(home.banner),
	];
}

/**
 * A line's name for a sentence. An entry is never named by its note (free text the household typed, which another person
 * may have marked Private, and which no model should read): it is "A paycheck" or "A transaction". A recurring item keeps
 * its name and an envelope's reserve its envelope's, both cleaned.
 */
function lineName(line: ForecastLine, envelopes: readonly Envelope[], viewerId: string): string {
	switch (line.kind) {
		case "entry":
			return line.paycheck === undefined ? "A transaction" : "A paycheck";
		case "recurring":
			return line.name;
		// A planned cost's name is free text the household typed, so Bob never reads it either.
		case "planned-cost":
			return "A planned cost";
		case "reserve": {
			const envelope = envelopes.find((e) => e.id === line.envelopeId);
			const name = envelope === undefined ? "Private" : (envelopeNameFor(envelope, viewerId) ?? "Private");
			return `Envelope reserve for ${name}`;
		}
	}
}

function lowPointFacts(snapshot: DashboardSnapshot, now: Date): readonly BobFact[] {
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

/** What a tool reads: the snapshot its spec says (`need`), and the call. Returns its facts. */
export type BobRunner =
	| {
			readonly need: "partner";
			readonly run: (snapshot: PartnerSnapshot, call: BobToolCall, now: Date) => readonly BobFact[];
	  }
	| {
			readonly need: "dashboard";
			readonly run: (snapshot: DashboardSnapshot, call: BobToolCall, now: Date) => readonly BobFact[];
	  }
	| {
			readonly need: "recurring";
			readonly run: (snapshot: RecurringSnapshot, call: BobToolCall, now: Date) => readonly BobFact[];
	  }
	| {
			readonly need: "insights";
			readonly run: (view: InsightsView, call: BobToolCall, now: Date) => readonly BobFact[];
	  }
	| {
			readonly need: "flags";
			readonly run: (view: FlagsView, call: BobToolCall, now: Date) => readonly BobFact[];
	  }
	| {
			readonly need: "year_review";
			readonly run: (view: YearReviewView, call: BobToolCall, now: Date) => readonly BobFact[];
	  }
	| {
			readonly need: "taxes";
			readonly run: (page: TaxesPage, call: BobToolCall, now: Date) => readonly BobFact[];
	  };

/**
 * The tools' runners, one entry each: the snapshot it reads (it must match the tool's spec in `BOB_TOOLS`; a test checks)
 * and its facts function. `runBobTool` looks a call up here, so a new tool needs no new branch. The record is keyed by
 * `BobToolName`, so a name with no runner doesn't compile.
 */
export const BOB_TOOL_RUNNERS: { readonly [Name in BobToolName]: BobRunner } = {
	can_i_spend: {
		need: "partner",
		run: (snapshot, call, now) => (call.tool === "can_i_spend" ? canISpend(snapshot, call, now) : []),
	},
	envelopes: { need: "partner", run: (snapshot, _call, now) => envelopesFacts(snapshot, now) },
	next_payday: { need: "partner", run: (snapshot, _call, now) => paydayFacts(snapshot, now) },
	funds: { need: "partner", run: (snapshot, _call, now) => fundsFacts(snapshot, now) },
	week_ahead: { need: "partner", run: (snapshot, _call, now) => weekAheadFacts(snapshot, now) },
	balances: { need: "dashboard", run: (snapshot, _call, now) => balancesFacts(snapshot, now) },
	explain_low_point: { need: "dashboard", run: (snapshot, _call, now) => lowPointFacts(snapshot, now) },
	// `upcoming` reads the Recurring page's snapshot, which carries no viewer: nothing here can check whose it is. It is
	// admin-only (the role gate above), and the caller (the Worker) builds it for the admin as the page does.
	upcoming: { need: "recurring", run: (snapshot) => upcomingFacts(snapshot) },
	// The Insights and Flags views carry no viewer of their own: the Worker wraps each with the id it was built for, and
	// `runAllowed` checks that id against the asker. Both only word what the view holds (`insights-tool.ts`, `flags-tool.ts`).
	insights: { need: "insights", run: (view) => insightsFacts(view) },
	flags: { need: "flags", run: (view) => flagsFacts(view) },
	explain_flag: {
		need: "flags",
		run: (view, call) => (call.tool === "explain_flag" ? explainFlagFacts(view, call) : []),
	},
	subscriptions: { need: "recurring", run: (snapshot) => subscriptionsFacts(snapshot) },
	// The year in review carries no viewer of its own: the Worker wraps it with the id it was built for, and `runAllowed` checks that id
	// against the asker. It only words what the view holds (`year-review-tool.ts`).
	year_review: {
		need: "year_review",
		run: (view, call) => (call.tool === "year_review" ? yearReviewFacts(view, call) : []),
	},
	// The Taxes page carries no viewer of its own either: wrapped with the id it was built for and checked like the year in review. It
	// words only what the page holds, never a number from a form (`tax-tool.ts`).
	taxes: { need: "taxes", run: (page, call) => (call.tool === "taxes" ? taxesFacts(page, call) : []) },
};

/**
 * Runs one tool call for one asker. `not-allowed` when the asker's role may not use the tool (the role is the snapshot's
 * person row's, never just the asker's word: see `bobVerifiedAsker`), `wrong-viewer` when the snapshot isn't the asker's
 * own, `no-data` when the snapshot the tool reads isn't there, `failed` when the page's own functions can't read the
 * snapshot (a snapshot with no admin). Never throws.
 */
export function runBobTool(
	call: BobToolCall,
	snapshots: BobSnapshots,
	now: Date,
	asker: BobAsker,
	catalog?: readonly BobToolSpec[],
): BobToolResult {
	const role: BobRole = bobVerifiedAsker(asker, snapshots.partner ?? snapshots.dashboard).role;
	if (!bobRoleMayUse(role, call.tool, catalog)) return { ok: false, reason: "not-allowed" };
	try {
		return runAllowed(call, snapshots, now, asker);
	} catch {
		// A snapshot the page's own functions can't read (no admin among its people, say): Bob says so, he doesn't throw.
		return { ok: false, reason: "failed" };
	}
}

/**
 * The snapshot with a Member row for its viewer when the people hold none (the page's own functions read the viewer from the
 * people). The row is a Member with no private envelopes of their own, whatever role was claimed.
 */
function withViewerRow<S extends PartnerSnapshot>(snapshot: S, asker: BobAsker): S {
	if (snapshot.people.some((p) => p.id === snapshot.viewerId)) return snapshot;
	const row = { id: snapshot.viewerId, name: asker.name, role: "member" as const, avatar: null };
	return { ...snapshot, people: [...snapshot.people, row] };
}

/** The Recurring snapshot with its bills' names cleaned (see `withCleanNames`). */
const withCleanItems = (snapshot: RecurringSnapshot): RecurringSnapshot => ({
	...snapshot,
	items: snapshot.items.map((item) => ({ ...item, name: named(item.name) })),
});

function runAllowed(call: BobToolCall, snapshots: BobSnapshots, now: Date, asker: BobAsker): BobToolResult {
	const runner = BOB_TOOL_RUNNERS[call.tool];
	switch (runner.need) {
		case "partner": {
			const snapshot = snapshots.partner ?? snapshots.dashboard;
			if (snapshot === undefined) return { ok: false, reason: "no-data" };
			if (!isTheirs(snapshot, asker)) return wrongViewer;
			return ok(call.tool, runner.run(withViewerRow(withCleanNames(snapshot), asker), call, now));
		}
		case "dashboard": {
			const snapshot = snapshots.dashboard;
			if (snapshot === undefined) return { ok: false, reason: "no-data" };
			if (!isTheirs(snapshot, asker)) return wrongViewer;
			return ok(call.tool, runner.run(withViewerRow(withCleanNames(snapshot), asker), call, now));
		}
		case "recurring": {
			const snapshot = snapshots.recurring;
			return snapshot === undefined
				? { ok: false, reason: "no-data" }
				: ok(call.tool, runner.run(withCleanItems(snapshot), call, now));
		}
		case "insights": {
			const viewed = snapshots.insights;
			if (viewed === undefined) return { ok: false, reason: "no-data" };
			return viewed.viewerId === asker.id ? ok(call.tool, runner.run(viewed.view, call, now)) : wrongViewer;
		}
		case "flags": {
			const viewed = snapshots.flags;
			if (viewed === undefined) return { ok: false, reason: "no-data" };
			return viewed.viewerId === asker.id ? ok(call.tool, runner.run(viewed.view, call, now)) : wrongViewer;
		}
		case "year_review": {
			const viewed = snapshots.yearReview;
			if (viewed === undefined) return { ok: false, reason: "no-data" };
			return viewed.viewerId === asker.id ? ok(call.tool, runner.run(viewed.view, call, now)) : wrongViewer;
		}
		case "taxes": {
			const viewed = snapshots.taxes;
			if (viewed === undefined) return { ok: false, reason: "no-data" };
			// Whatever the Worker handed over, the worksheet (the admin's box values) is dropped here too: Bob never holds one.
			return viewed.viewerId === asker.id
				? ok(call.tool, runner.run({ ...viewed.view, worksheet: null }, call, now))
				: wrongViewer;
		}
	}
}
