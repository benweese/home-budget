/**
 * The Envelopes page (MR-130 to MR-133): where the admin and the member both create, edit, close and reopen custom and fund
 * envelopes (MR-132); the weekly envelopes are locked for both. Pure: a
 * plain-JSON {@link EnvelopesSnapshot} comes in, the page's words and checks go out, and a good form comes back as the request to
 * send. Nothing here reads or writes a database; the Worker runs the same checks again on its own rows before it writes.
 *
 * The money numbers are not worked out here. Each row's amount, spent and left come from the envelope rules in `envelopes.ts`
 * (`envelopeSummary`), read by the Worker (or the mock) and passed in as {@link EnvelopeFacts}. This file only decides who
 * may see and change what, words the rows, and checks the form.
 *
 * Private (MR-132): the other person's private envelope reaches a member's page as a row with no name, tag, kind or dates, an
 * opaque id, and only its amount, spent and left. {@link envelopesSnapshotOf} makes that cut through a privacy port (the Worker's
 * own `privacyFor`), so no row is built from a name it may not show. The cut is the same for the admin and the member: nobody
 * but the maker reads a private envelope by name, and nobody else has a button on it.
 */

import { addDays, compareDates, isIsoDate, type IsoDate } from "./dates.ts";
import { fundSettlement, fundTally } from "./fund.ts";
import { fundGoal, type FundGoalTarget, type FundGoalView } from "./fund-goal.ts";
import { CLOSED_WEEK_WORDS, isArchived, reopenableThrough } from "./envelopes.ts";
import { envelopeWeek } from "./weeks.ts";
import { formatMoney, parseAmountText, partsText, type MoneyPart } from "./format.ts";
import type { WeeklyLater } from "./weekly-amount.ts";

/** Longest name, tag and total the page takes (the Worker enforces the same). */
export const ENVELOPE_MAX_NAME = 60;
/** The longest tag an envelope takes. */
export const ENVELOPE_MAX_TAG = 24;
/** The largest total an envelope takes, in cents. */
export const ENVELOPE_MAX_CENTS = 100_000_000;

/** The kinds a person may pick. */
export const EDITOR_KINDS = ["budget", "fund"] as const;
/** A kind of envelope the form can make. */
export type EditorKind = (typeof EDITOR_KINDS)[number];

/**
 * A fund's money as cents (MR-135): the amount it started with in savings (the form's Total), what was spent and given back (paid
 * from checking), and what has come back into checking against it. A fund's `amountCents` is its start, and its `spentCents`
 * everything that went out, so Left = Start less Spent holds for it as for any envelope.
 */
export interface FundFacts {
	readonly startCents: number;
	readonly spentCents: number;
	readonly returnedCents: number;
	readonly paidBackCents: number;
	/** The sum of the fund's corrections (MR-138): signed, taken off what is left when positive. Left out when it has none. */
	readonly adjustedCents?: number;
	/** The fund's goal (MR-320); left out when it has none. */
	readonly goal?: FundGoalTarget;
}

/** What one envelope is, before anyone's privacy is applied: the stored fields plus the numbers the envelope rules gave. */
export interface EnvelopeFacts {
	readonly id: string;
	readonly name: string;
	readonly tag: string;
	readonly kind: EditorKind;
	readonly cadence: "weekly" | "custom";
	/** A custom envelope's first and last day; none for a weekly one. */
	readonly start?: IsoDate;
	readonly end?: IsoDate;
	/** A custom envelope's total, or a weekly envelope's amount this week; none when no amount is in force. */
	readonly amountCents: number | null;
	readonly spentCents: number;
	readonly leftCents: number | null;
	readonly closedOn?: IsoDate | undefined;
	readonly private: boolean;
	/** The person id that made it. */
	readonly createdBy: string;
	readonly builtIn: boolean;
	/** How many changes the history holds for it: a save made from an older count is stale. */
	readonly version: number;
	/** A fund's three parts (MR-135); none for a budget. */
	readonly fund?: FundFacts | undefined;
	/** A weekly envelope closed for the week holding today (MR-184); left out otherwise. */
	readonly closedThisWeek?: true | undefined;
	/** A weekly envelope's next change that has not started yet (MR-183); none when nothing is waiting. */
	readonly later?: WeeklyLater | undefined;
}

/** What a viewer may know of one envelope. A hidden one (another person's private envelope) has no name, tag, kind or dates. */
export interface EnvelopeRecord {
	/** The real id, or an opaque one for a hidden envelope. */
	readonly id: string;
	readonly hidden: boolean;
	readonly name: string | null;
	readonly tag: string | null;
	readonly kind: EditorKind | null;
	readonly builtIn: boolean;
	readonly cadence: "weekly" | "custom";
	readonly start: IsoDate | null;
	readonly end: IsoDate | null;
	readonly amountCents: number | null;
	readonly spentCents: number;
	readonly leftCents: number | null;
	readonly closedOn: IsoDate | null;
	readonly private: boolean;
	/** The viewer made it. */
	readonly mine: boolean;
	/** The name of the person who made it. */
	readonly madeBy: string;
	readonly version: number;
	/** A fund's three parts, for a viewer who may see the envelope; null for a budget and for a hidden envelope (its kind is hidden). */
	readonly fund: FundFacts | null;
	/** A weekly envelope closed for this week (MR-184): it holds nothing back until next week. Left out otherwise. */
	readonly closedThisWeek?: true;
	/** A weekly envelope's next change that has not started yet (MR-183); left out when nothing is waiting. */
	readonly later?: WeeklyLater;
}

/**
 * A word the form may not use as a tag: another envelope's tag (`by` is its name, left out when the viewer may not see it) or a
 * word a note already gives a meaning (`word`: an owner, `none`, `private`).
 */
export interface TakenTag {
	readonly tag: string;
	readonly by?: string;
	readonly word?: true;
}

/** Everything the page reads. `taken` is what the viewer may be told about (the Worker checks against more). */
export interface EnvelopesSnapshot {
	readonly today: IsoDate;
	readonly envelopes: readonly EnvelopeRecord[];
	readonly taken: readonly TakenTag[];
}

/** The part of the Worker's `Privacy` this file needs. */
export interface EnvelopePrivacy {
	readonly hides: (envelopeId: string) => boolean;
	readonly id: (envelopeId: string) => string;
}

/** The same note-tag comparison the notes use: lower case, without `_` or `-`. */
export const normalizeEnvelopeTag = (tag: string): string => tag.toLowerCase().replace(/[_-]/g, "");

/** Builds what `viewerId` may read, in the order given. */
export function envelopesSnapshotOf(
	input: {
		readonly today: IsoDate;
		readonly viewerId: string;
		readonly people: readonly { readonly id: string; readonly name: string }[];
		readonly facts: readonly EnvelopeFacts[];
		readonly taken: readonly TakenTag[];
	},
	privacy: EnvelopePrivacy,
): EnvelopesSnapshot {
	const nameOf = (id: string): string => input.people.find((p) => p.id === id)?.name ?? "Someone";
	// An archived envelope (closed, and its closing week has passed) is in no list (MR-136); its entries keep it by name elsewhere.
	const live = input.facts.filter(
		(f) =>
			!isArchived(
				{ builtIn: f.builtIn, ...(f.closedOn === undefined ? {} : { closedOn: f.closedOn }) },
				input.today,
			),
	);
	const envelopes = live.map((f): EnvelopeRecord => {
		// Nobody but the maker reads a private envelope by name (MR-132): the admin gets the same cut as the member, from the port.
		const hidden = privacy.hides(f.id);
		const common = {
			id: hidden ? privacy.id(f.id) : f.id,
			hidden,
			builtIn: f.builtIn,
			cadence: f.cadence,
			amountCents: f.amountCents,
			spentCents: f.spentCents,
			leftCents: f.leftCents,
			closedOn: f.closedOn ?? null,
			private: f.private,
			mine: f.createdBy === input.viewerId,
			madeBy: nameOf(f.createdBy),
			version: f.version,
			...(f.closedThisWeek === true ? { closedThisWeek: true as const } : {}),
		};
		if (hidden) return { ...common, name: null, tag: null, kind: null, start: null, end: null, fund: null };
		return {
			...common,
			fund: f.fund ?? null,
			...(f.later === undefined ? {} : { later: f.later }),
			name: f.name,
			tag: f.tag,
			kind: f.kind,
			start: f.start ?? null,
			end: f.end ?? null,
		};
	});
	return { today: input.today, envelopes, taken: input.taken };
}

// ---------------------------------------------------------------------------------------------------------------
// Words for days and states
// ---------------------------------------------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** '2026-12-01' → "Dec 1, 2026". */
export function envelopeDay(date: IsoDate): string {
	const month = MONTHS.at(Number(date.slice(5, 7)) - 1) ?? "";
	return `${month} ${String(Number(date.slice(8, 10)))}, ${date.slice(0, 4)}`;
}

/**
 * True for an open custom budget envelope with nothing left: it closes by itself (the rule is `shouldAutoClose` in
 * `envelopes.ts`). A fund never does (MR-135), and a hidden envelope's kind is not known here, so it isn't called used up.
 */
export const isUsedUp = (e: EnvelopeRecord): boolean =>
	e.cadence === "custom" &&
	!e.builtIn &&
	e.kind === "budget" &&
	e.closedOn === null &&
	e.leftCents !== null &&
	e.leftCents <= 0;

/** Whole cents as the text a field shows: 12500 → "125.00". */
export const amountText = (cents: number): string =>
	`${String(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`;

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------------------------------------------

/** One line of a row: a term and what it says. */
export interface EnvelopeFact {
	readonly term: string;
	readonly text: string;
	/** `text` in parts when it holds an amount, so the page draws the figure red or green (MR-160). */
	readonly parts?: readonly MoneyPart[];
}

/** A fact made of parts: the text is the same words. */
const factOf = (term: string, parts: readonly MoneyPart[]): EnvelopeFact => ({
	term,
	text: partsText(parts),
	parts,
});

/** What an envelope has, as money in (a total, an amount put in); never a sign. */
const hasFact = (term: string, cents: number): EnvelopeFact => factOf(term, [{ cents }]);

/**
 * What savings owes checking (a fund): money checking paid out for the fund and has not had back, so the figure wears the minus
 * ("Owed to checking −$150.00"). More paid back than paid out reads "Checking is ahead" in words, with the amount in green.
 */
function owedFact(fund: FundFacts): EnvelopeFact {
	const owed = fund.spentCents + fund.returnedCents + (fund.adjustedCents ?? 0) - fund.paidBackCents;
	if (owed < 0) return factOf("Checking is ahead by", [{ cents: -owed }]);
	return factOf("Owed to checking", [{ cents: -owed }]);
}

/** What was spent or given back: money out, so the figure wears the minus. */
const outFact = (term: string, cents: number): EnvelopeFact => factOf(term, [{ cents: -cents }]);

/** Who is looking. Both change custom and fund envelopes (MR-132); the viewer decides the words about what stays locked. */
export type EnvelopeViewer = "admin" | "member";

/** One envelope's row on the page, with what this viewer may do to it (MR-132). */
export interface EnvelopeRowView {
	readonly id: string;
	/** The name, or for another person's private envelope "<person> made a private envelope". */
	readonly title: string;
	readonly hidden: boolean;
	/** Short labels beside the title, in words: "Fund", "Private", "Closed", "Weekly". */
	readonly chips: readonly string[];
	/** Where it stands today, in a sentence. */
	readonly status: string;
	/** `status` when it says more than "Open." (a start day, used up, over, past its last day, closed); empty for a plain open envelope. A compact row shows this. */
	readonly note: string;
	/** Caution words for a row that wants a look: "Over its amount", "Past its last day". Never for a closed envelope. */
	readonly alerts: readonly string[];
	readonly facts: readonly EnvelopeFact[];
	/** The three figures a compact row leads with: Left, Spent, and the total (or what a fund started with). */
	readonly key: readonly EnvelopeFact[];
	/** The rest of `facts` (dates, a fund's given back and owed, tag, who made it), in their order. */
	readonly details: readonly EnvelopeFact[];
	readonly canEdit: boolean;
	readonly canClose: boolean;
	readonly canReopen: boolean;
	/** A fund the viewer may put money into or take a check back from (MR-135). */
	readonly canDeposit: boolean;
	readonly canReturn: boolean;
	/** A fund the viewer may correct what is left of (MR-138): the admin, on a fund they may change. */
	readonly canCorrect: boolean;
	/** Where an open fund stands against its goal (MR-320); state "none" (and no words) for anything else. */
	readonly goal: FundGoalView;
	/** A fund the viewer may set a goal on (MR-320): an open fund they may change, the admin or the member alike. */
	readonly canGoal: boolean;
	/** A fund's settlement line ("Move $12.00 from savings to checking."), once the fund is over; empty otherwise. */
	readonly settlement: string;
	/** Why there are no buttons (or why Reopen can't be used), as visible words; empty when nothing needs saying. */
	readonly reason: string;
	/** The admin's button on a weekly row (MR-184): close it for this week, or reopen it. Left out when the viewer has none. */
	readonly weekAction?: WeekAction;
}

/** The Envelopes page in words: open, closed and weekly envelopes (MR-130). */
export interface EnvelopesPage {
	/** Custom and fund envelopes that are open, by their first day. */
	readonly open: readonly EnvelopeRowView[];
	/** Closed ones, the latest closed first. */
	readonly closed: readonly EnvelopeRowView[];
	/** The standing weekly envelopes: shown, never changed here. */
	readonly weekly: readonly EnvelopeRowView[];
	/** The weekly card's one sentence about what is locked, for this viewer (said once above its rows). */
	readonly weeklyNote: string;
	/** "2 open, 1 closed." / "No custom or fund envelopes yet." */
	readonly countText: string;
	/** "1 needs a look." / "2 need a look." for the open envelopes with an alert; empty when none has. */
	readonly problemText: string;
	/** True when there is no custom or fund envelope at all (the empty state). */
	readonly empty: boolean;
}

/** The day a weekly envelope closed for this week opens again by itself: next week's first day (MR-184). */
export const weekOpensAgain = (today: IsoDate): IsoDate => addDays(envelopeWeek(today).end, 1);

/** What the admin may do with a weekly envelope's week (MR-184): close it for this week only, or take that back. */
export type WeekAction = "close" | "reopen";

/**
 * The button a weekly row has for this viewer: the admin closes a weekly envelope for the week holding today, and reopens it any day
 * that week. A member has none, and neither has a custom or fund envelope (those close for good, MR-130).
 */
export const weekActionOf = (e: EnvelopeRecord, viewer: EnvelopeViewer): WeekAction | undefined =>
	viewer === "admin" && e.builtIn && e.cadence === "weekly" && !e.hidden
		? e.closedThisWeek === true
			? "reopen"
			: "close"
		: undefined;

/** A weekly envelope is never closed for good, renamed or archived here. */
export const isEnvelopeLocked = (e: EnvelopeRecord): boolean => e.builtIn || e.cadence === "weekly";

/** Why a weekly envelope has no rename or close button. */
export const WEEKLY_LOCKED =
	"The weekly envelopes can't be renamed or closed for good. Only the admin can close one for the week or change its amount.";
/** Why a member has no Change amount button on a weekly row (MR-183). */
export const WEEKLY_NOT_FOR_YOU = "Only the admin changes a weekly amount.";
/** Why Reopen is refused for a used-up envelope (MR-133). */
export const NOTHING_LEFT_TO_REOPEN = "It has nothing left. Raise the total first, then reopen it.";
/** Why a closed envelope can't be reopened once its closing week has passed (MR-136). */
export const ARCHIVED_WORDS =
	"It was closed in an earlier week, so it is archived: its history stays, but it can't be reopened or changed. Make a new envelope instead.";
/** What is said when someone else's private envelope can't be changed. */
export const hiddenReason = (name: string): string => `Only ${name} can change a private envelope.`;

/**
 * What reopening needs: a closed, changeable envelope, still in the week it was closed in (after that it is archived, MR-136),
 * with something left. A fund needs nothing left: it can take more money in.
 */
export function reopenCheck(
	e: EnvelopeRecord,
	today: IsoDate,
): { readonly ok: true } | { readonly ok: false; readonly message: string } {
	if (e.hidden) return { ok: false, message: hiddenReason(e.madeBy) };
	if (isEnvelopeLocked(e)) return { ok: false, message: WEEKLY_LOCKED };
	if (e.closedOn === null) return { ok: false, message: "It is not closed." };
	if (isArchived({ builtIn: e.builtIn, closedOn: e.closedOn }, today))
		return { ok: false, message: ARCHIVED_WORDS };
	if (e.kind !== "fund" && (e.leftCents === null || e.leftCents <= 0)) {
		return { ok: false, message: NOTHING_LEFT_TO_REOPEN };
	}
	return { ok: true };
}

function leftFact(e: EnvelopeRecord): EnvelopeFact {
	if (e.leftCents === null) return { term: "Left", text: "No amount set" };
	// Closed for the week and not over (MR-184): it holds nothing back, so no "left" is promised (the status says when it opens again).
	if (e.builtIn && e.closedThisWeek === true && e.leftCents >= 0)
		return { term: "This week", text: "Closed" };
	// Always "left": a figure below zero wears the minus, and "−$12.50 over" would read as a double negative.
	return factOf("Left", [{ cents: e.leftCents }, " left"]);
}

const totalFact = (term: string, e: EnvelopeRecord): EnvelopeFact =>
	e.amountCents === null ? { term, text: "No amount set" } : hasFact(term, e.amountCents);

/** Said in words beside a negative "left" figure, so nothing rests on the sign or the colour alone. */
const OVER_WORDS = " It is over its amount.";

/** Where an envelope stands, in a sentence; `plain` when that is only "Open." (a compact row leaves a plain one unsaid). */
function statusOf(e: EnvelopeRecord, today: IsoDate): { readonly text: string; readonly plain: boolean } {
	if (e.closedOn !== null) {
		const base = `Closed on ${envelopeDay(e.closedOn)}.`;
		const text =
			e.builtIn || e.hidden
				? base
				: `${base} It can be reopened through ${envelopeDay(reopenableThrough(e.closedOn))}; after that it is archived.`;
		return { text, plain: false };
	}
	const over = isOver(e) ? OVER_WORDS : "";
	if (e.builtIn && e.closedThisWeek === true) {
		const opens = envelopeDay(weekOpensAgain(today));
		return {
			text: `${CLOSED_WEEK_WORDS}. Nothing is held back for it; it opens again on ${opens}.${over}`,
			plain: false,
		};
	}
	if (e.builtIn) return { text: `Open every week.${over}`, plain: over === "" };
	if (isUsedUp(e)) return { text: `Used up. It closes by itself.${over}`, plain: false };
	if (e.start !== null && compareDates(e.start, today) > 0)
		return { text: `Starts on ${envelopeDay(e.start)}.${over}`, plain: false };
	if (e.end !== null && compareDates(e.end, today) < 0) {
		const text =
			e.kind === "fund"
				? `Past its last day. Close it when it is settled.${over}`
				: `Past its last day. Close it to free what is left.${over}`;
		return { text, plain: false };
	}
	return { text: `Open.${over}`, plain: over === "" };
}

/** Spent past its amount: a figure below zero. */
const isOver = (e: EnvelopeRecord): boolean => e.leftCents !== null && e.leftCents < 0;

/** A custom envelope whose last day has gone by (the caller leaves out a closed one). */
const isPastEnd = (e: EnvelopeRecord, today: IsoDate): boolean =>
	!e.builtIn && e.end !== null && compareDates(e.end, today) < 0;

/** What a row wants a look at, in words (nothing for a closed envelope: it has been dealt with). */
function alertsOf(e: EnvelopeRecord, today: IsoDate): readonly string[] {
	if (e.closedOn !== null) return [];
	return [...(isOver(e) ? ["Over its amount"] : []), ...(isPastEnd(e, today) ? ["Past its last day"] : [])];
}

/** An open fund's standing against its goal (MR-320): none for a closed fund, a budget, or a fund with no goal. */
export function fundGoalOf(e: EnvelopeRecord, today: IsoDate): FundGoalView {
	const fund = e.fund;
	if (fund === null || e.hidden || e.closedOn !== null || e.name === null || e.start === null) {
		return fundGoal({ name: "", balanceCents: 0, startDay: today }, today);
	}
	const { tally } = fundTally({
		start: fund.startCents,
		spent: fund.spentCents,
		returned: fund.returnedCents,
		paidBack: fund.paidBackCents,
		...(fund.adjustedCents === undefined ? {} : { adjusted: fund.adjustedCents }),
	});
	return fundGoal({ name: e.name, balanceCents: tally, startDay: e.start, target: fund.goal }, today);
}

/** One envelope as a row. A member's row has the same words, numbers and buttons as the admin's; only the weekly reason differs (MR-132). */
export function envelopeRow(e: EnvelopeRecord, today: IsoDate, viewer: EnvelopeViewer): EnvelopeRowView {
	const chips: string[] = [];
	if (e.builtIn) chips.push("Weekly");
	if (e.builtIn && e.closedThisWeek === true) chips.push(CLOSED_WEEK_WORDS);
	if (e.kind === "fund") chips.push("Fund");
	if (e.private) chips.push("Private");
	if (e.closedOn !== null) chips.push("Closed");
	const facts: EnvelopeFact[] = [];
	// The figures a compact row leads with, in the order it shows them: Left, Spent, then the total.
	let key: readonly EnvelopeFact[];
	if (e.hidden) {
		const [total, spent, left] = [
			totalFact("Total", e),
			outFact("Spent", e.spentCents),
			leftFact(e),
		] as const;
		facts.push(total, spent, left);
		key = [left, spent, total];
	} else {
		if (e.start !== null && e.end !== null) {
			facts.push({ term: "Dates", text: `${envelopeDay(e.start)} to ${envelopeDay(e.end)}` });
		}
		if (e.fund !== null) {
			// A fund: what it started with in savings, what came out of it, what is left, and what savings owes checking.
			const started = hasFact("Started with", e.fund.startCents);
			const spent = outFact("Spent", e.fund.spentCents);
			const left = leftFact(e);
			// A correction (MR-138), when the fund has had one: taken off what is left reads as money out, put back as money in.
			const corrected =
				e.fund.adjustedCents === undefined ? [] : [factOf("Corrected", [{ cents: -e.fund.adjustedCents }])];
			facts.push(
				started,
				spent,
				outFact("Given back", e.fund.returnedCents),
				...corrected,
				left,
				owedFact(e.fund),
			);
			key = [left, spent, started];
		} else {
			const total = totalFact(e.builtIn ? "This week's amount" : "Total", e);
			const spent = outFact("Spent", e.spentCents);
			const left = leftFact(e);
			facts.push(total, spent, left);
			key = [left, spent, total];
		}
		if (e.tag !== null) facts.push({ term: "Tag", text: `#${e.tag}` });
		facts.push({ term: "Made by", text: e.madeBy });
	}
	const status = statusOf(e, today);
	const weekAction = weekActionOf(e, viewer);
	// Both people change a custom or fund envelope (MR-132); the weekly (built-in) rows stay locked here, the admin's week button and
	// Change amount are their own controls (MR-183, MR-184).
	const editable = !e.hidden && !isEnvelopeLocked(e);
	const reopen = reopenCheck(e, today);
	const fund = editable && e.fund !== null;
	const over = e.end !== null && compareDates(e.end, today) < 0;
	const settlement =
		e.fund === null
			? ""
			: fundSettlement(
					{
						start: e.fund.startCents,
						spent: e.fund.spentCents,
						returned: e.fund.returnedCents,
						paidBack: e.fund.paidBackCents,
						...(e.fund.adjustedCents === undefined ? {} : { adjusted: e.fund.adjustedCents }),
					},
					over || e.closedOn !== null,
				).text;
	const reason = e.hidden
		? hiddenReason(e.madeBy)
		: isEnvelopeLocked(e)
			? WEEKLY_LOCKED
			: e.closedOn !== null && !reopen.ok
				? reopen.message
				: "";
	return {
		id: e.id,
		title: e.name ?? `${e.madeBy} made a private envelope`,
		hidden: e.hidden,
		chips,
		status: status.text,
		note: status.plain ? "" : status.text,
		alerts: alertsOf(e, today),
		facts,
		key,
		details: facts.filter((fact) => !key.includes(fact)),
		canEdit: editable,
		canClose: editable && e.closedOn === null,
		canReopen: editable && reopen.ok,
		// A fund's money (back from savings, a check back, a correction) is the admin's alone (MR-135, MR-138).
		canDeposit: fund && viewer === "admin",
		canReturn: fund && viewer === "admin" && e.leftCents !== null && e.leftCents > 0,
		canCorrect: fund && viewer === "admin",
		goal: fundGoalOf(e, today),
		canGoal: fund && e.closedOn === null,
		settlement,
		reason,
		...(weekAction === undefined ? {} : { weekAction }),
	};
}

/** The page's list, from the snapshot, for the admin or the member (both change custom and fund envelopes). */
export function envelopesPage(snapshot: EnvelopesSnapshot, viewer: EnvelopeViewer): EnvelopesPage {
	const custom = snapshot.envelopes.filter((e) => !e.builtIn);
	const byDay = (a: EnvelopeRecord, b: EnvelopeRecord): number =>
		compareDates(a.start ?? snapshot.today, b.start ?? snapshot.today) ||
		(a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
	const open = custom.filter((e) => e.closedOn === null).sort(byDay);
	const closed = custom
		.filter((e) => e.closedOn !== null)
		.sort(
			(a, b) =>
				compareDates(b.closedOn ?? snapshot.today, a.closedOn ?? snapshot.today) ||
				(a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
		);
	const rows = (list: readonly EnvelopeRecord[]): EnvelopeRowView[] =>
		list.map((e) => envelopeRow(e, snapshot.today, viewer));
	const weekly = snapshot.envelopes.filter((e) => e.builtIn);
	const looks = open.filter((e) => alertsOf(e, snapshot.today).length > 0).length;
	return {
		open: rows(open),
		closed: rows(closed),
		weekly: rows(weekly),
		weeklyNote: WEEKLY_LOCKED,
		countText:
			custom.length === 0
				? "No custom or fund envelopes yet."
				: `${plural(open.length, "open envelope", "open envelopes")}, ${String(closed.length)} closed.`,
		problemText: looks === 0 ? "" : `${String(looks)} ${looks === 1 ? "needs" : "need"} a look.`,
		empty: custom.length === 0,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------------------------------

/** A field of the envelope form, so a mistake can be shown on it. */
export type EnvelopeFormField = "name" | "tag" | "kind" | "start" | "end" | "amount" | "private";

/** What is typed and picked. `id` is set when editing an envelope. The days are text from a date field ("" = none yet). */
export interface EnvelopeFormInput {
	readonly id?: string;
	readonly name: string;
	readonly tag: string;
	readonly kind: string;
	readonly start: string;
	readonly end: string;
	readonly amountText: string;
	readonly private: boolean;
}

/** The write: the fields as checked. `id` names the envelope to change (none = a new one). */
export interface EnvelopeSaveRequest {
	readonly id?: string;
	readonly name: string;
	readonly tag: string;
	readonly kind: EditorKind;
	readonly start: IsoDate;
	readonly end: IsoDate;
	readonly cents: number;
	readonly private: boolean;
}

/** A form that is ready to send (with warnings that don't block), or what to fix. */
export type EnvelopeFormCheck =
	| { readonly ok: true; readonly request: EnvelopeSaveRequest; readonly warnings: readonly string[] }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<EnvelopeFormField, string>>>;
			/** The first field to fix, in the order the form shows them. */
			readonly first: EnvelopeFormField;
	  };

/** What the check knows besides the form: the day, the tags that can't be used, and (when editing) the envelope as it is. */
export interface EnvelopeFormFacts {
	readonly today: IsoDate;
	readonly taken: readonly TakenTag[];
	readonly current?: EnvelopeRecord;
}

const FIELD_ORDER = [
	"name",
	"tag",
	"kind",
	"start",
	"end",
	"amount",
	"private",
] as const satisfies readonly EnvelopeFormField[];

const TAG_SHAPE = /^[a-z][a-z_-]*$/i;

/** The tag a name suggests: its letters in lower case, cut to the longest tag. "Family reunion" gives "familyreunion". */
export function suggestEnvelopeTag(name: string): string {
	return name
		.toLowerCase()
		.replace(/[^a-z]/g, "")
		.slice(0, ENVELOPE_MAX_TAG);
}

const isKind = (value: string): value is EditorKind => EDITOR_KINDS.some((k) => k === value);

/** Starting values for a new envelope: the first day is today. */
export const blankEnvelopeForm = (today: IsoDate): EnvelopeFormInput => ({
	name: "",
	tag: "",
	kind: "budget",
	start: today,
	end: "",
	amountText: "",
	private: false,
});

/** The form's values for an envelope the viewer may change. */
export function formFromRecord(e: EnvelopeRecord): EnvelopeFormInput {
	// A fund's Total is the amount it started with in savings.
	const total = e.fund?.startCents ?? e.amountCents;
	return {
		id: e.id,
		name: e.name ?? "",
		tag: e.tag ?? "",
		kind: e.kind ?? "budget",
		start: e.start ?? "",
		end: e.end ?? "",
		amountText: total === null ? "" : amountText(total),
		private: e.private,
	};
}

/** The tag problem in words, or undefined when the tag may be used. Shared by the form and the Worker (which knows more tags). */
function tagProblem(tag: string, taken: readonly TakenTag[]): string | undefined {
	if (tag === "") return "Enter a tag: the short word you type after # in a note to use this envelope.";
	if (!TAG_SHAPE.test(tag)) return "Use letters only (a dash or underscore is fine), starting with a letter.";
	if (tag.length > ENVELOPE_MAX_TAG)
		return `Keep the tag to ${String(ENVELOPE_MAX_TAG)} characters or fewer.`;
	const same = taken.find((t) => normalizeEnvelopeTag(t.tag) === normalizeEnvelopeTag(tag));
	if (same === undefined) return undefined;
	if (same.by !== undefined) return `"${same.by}" already uses that tag. Pick another.`;
	return same.word === true
		? "A note already gives that word a meaning. Pick another."
		: "That tag is already taken. Pick another.";
}

/**
 * Checks the form before anything is sent: each mistake on its own field (a name or tag that is missing, too long or taken, a
 * day that isn't one, an end before the start, an amount that isn't more than $0 in whole cents, and who may change what).
 * A good form comes back as the request to send. The Worker runs this again with every tag it knows.
 */
export function envelopeFormCheck(facts: EnvelopeFormFacts, input: EnvelopeFormInput): EnvelopeFormCheck {
	const errors: Partial<Record<EnvelopeFormField, string>> = {};
	const { current } = facts;
	const name = input.name.trim();
	const tag = input.tag.trim().replace(/^#/, "");

	if (name === "") errors.name = "Enter a name.";
	else if (name.length > ENVELOPE_MAX_NAME) {
		errors.name = `Keep the name to ${String(ENVELOPE_MAX_NAME)} characters or fewer.`;
	}

	if (current === undefined) {
		const problem = tagProblem(tag, facts.taken);
		if (problem !== undefined) errors.tag = problem;
	} else if (tag !== current.tag) {
		errors.tag = "The tag can't change once the envelope is made. Notes already use it.";
	}

	if (!isKind(input.kind)) errors.kind = "Pick budget or fund.";

	const startDay = isIsoDate(input.start) ? input.start : undefined;
	const endDay = isIsoDate(input.end) ? input.end : undefined;
	if (startDay === undefined) errors.start = input.start === "" ? "Pick the first day." : "Pick a real day.";
	if (endDay === undefined) errors.end = input.end === "" ? "Pick the last day." : "Pick a real day.";
	else if (startDay !== undefined && compareDates(endDay, startDay) < 0) {
		errors.end = "The last day can't be before the first day.";
	}

	const amount = parseAmountText(input.amountText);
	let cents = 0;
	if ("problem" in amount) errors.amount = amount.problem;
	else if (amount.cents <= 0) errors.amount = "Enter a total more than $0.";
	else if (amount.cents > ENVELOPE_MAX_CENTS) {
		errors.amount = `Keep the total to ${formatMoney(ENVELOPE_MAX_CENTS)} or less.`;
	} else cents = amount.cents;

	if (current !== undefined && input.private !== current.private && !current.mine) {
		errors.private = `Only ${current.madeBy} can change whether this envelope is private.`;
	} else if (input.kind === "fund" && input.private) {
		errors.private = "A fund can't be private. Everyone sees it.";
	}

	const first = FIELD_ORDER.find((field) => Object.keys(errors).includes(field));
	if (first !== undefined) return { ok: false, errors, first };

	// Every field is good here: the days and the kind were checked above.
	if (startDay === undefined || endDay === undefined || !isKind(input.kind)) {
		throw new RangeError("a checked form lost a field");
	}
	const warnings: string[] = [];
	if (current !== undefined && current.fund === null && cents < current.spentCents) {
		warnings.push(
			`${formatMoney(current.spentCents)} is already spent, which is more than this total. It will show as over and close by itself.`,
		);
	}
	const request: EnvelopeSaveRequest = {
		...(input.id === undefined ? {} : { id: input.id }),
		name,
		tag,
		kind: input.kind,
		start: startDay,
		end: endDay,
		cents,
		private: input.private,
	};
	return { ok: true, request, warnings };
}

/** The tags a form check knows from a snapshot: what the viewer may be told. */
export const takenTagsOf = (snapshot: EnvelopesSnapshot): readonly TakenTag[] => snapshot.taken;

/** The tag check on its own, for the Worker's wider list. */
export const envelopeTagProblem = tagProblem;
