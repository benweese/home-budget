/**
 * Partner's page: what the home screen shows, the "Can I spend this?" answer, and what "Add it" writes. Pure: a
 * {@link PartnerSnapshot} (plain JSON the API returns) and the current moment go in, view-model data comes out.
 * Every money rule is composed from the other core modules (the forecast, `checkCashFlow`, `checkEnvelope`,
 * `spendAnswer`, `pullStillCovers`); nothing here moves money. The page writes only what a plan says, and only
 * the Worker's own re-run of these functions on fresh data decides what is really written.
 *
 * - Names come from the snapshot's people (the admin's name is a setting, never code); a private envelope of the
 *   other person shows as "Private" with its amounts.
 * - Stale numbers (see `freshness.ts`): the check answers Ask <admin> with no pulls, envelope cards dim with
 *   "As of <day>", and Add it still logs (an accepted pull is never written).
 */

import { addDays, dateInZone, daysBetween, isIsoDate, type IsoDate } from "./dates.ts";
import {
	CLOSED_WEEK_WORDS,
	envelopeNameFor,
	envelopePeriod,
	envelopeReserve,
	isArchived,
	envelopeSummary,
	isOpenOn,
	closedMoveProblems,
	moveProblems,
	type Envelope,
	type EnvelopeMove,
	type EnvelopePart,
	type EnvelopeSummary,
} from "./envelopes.ts";
import { envelopeWeek } from "./weeks.ts";
import { newTypedEntry, type EntryStatus } from "./entries.ts";
import { buildForecast, nextPayday, type Forecast, type ForecastInput } from "./forecast.ts";
import { judgeFreshness, type Freshness, type FreshnessInput, type UpdatedAt } from "./freshness.ts";
import type { AvatarKey } from "./avatars.ts";
import type { AddedFact } from "./recently-added.ts";
import { formatDay, formatMoney, partsText, signedMoney, type MoneyPart } from "./format.ts";
import {
	needsNoteRows,
	NOTE_MAX_LENGTH,
	paymentNote,
	needsPaymentNote,
	type NeedsNoteRow,
} from "./payment-notes.ts";
import {
	checkCashFlow,
	checkEnvelope,
	envelopeCovers,
	pullStillCovers,
	spendAnswer,
	type CashFlowResult,
	type EnvelopeCheck,
	type EnvelopeWhen,
	type SpendAnswer,
} from "./spend.ts";
import { MAX_TAXED_PRICE_CENTS, priceWithTax, salesTaxRateText, type PriceBreakdown } from "./sales-tax.ts";
import { noTaxHint, noTaxLabel, TAX_PLACES, taxPlaceById, type TaxPlace } from "./sales-tax-places.ts";
import { readNoteTags, type TagVocabulary } from "./tags.ts";

/** How far back "Pick a day" goes, in days (a past week is logged where it happened). */
export const PICK_DAY_BACK_DAYS = 28;
/** How far ahead "Pick a day" goes; past what the forecast reaches the answer is Unknown. */
export const PICK_DAY_AHEAD_DAYS = 120;

/** A person in the household as the page needs them. */
export interface PartnerPerson {
	readonly id: string;
	readonly name: string;
	readonly role: "admin" | "member";
	/** One of the built-in avatar keys; null = show the person's initials. Never an image. */
	readonly avatar: AvatarKey | null;
}

/**
 * Everything Partner's page reads, as plain JSON (the API returns exactly this). `ledger` is the forecast's input
 * without its start day: the page's `today` comes from the moment it is read at.
 */
export interface PartnerSnapshot {
	/** The person using the page. */
	readonly viewerId: string;
	readonly people: readonly PartnerPerson[];
	/** The household time zone (an IANA name from settings). */
	readonly timeZone: string;
	readonly cushionCents: number;
	/** A purchase this size or bigger can't be added from the page; none = no limit. */
	readonly sanityCapCents?: number;
	/**
	 * The household's default tax place (MR-182): an id from `TAX_PLACES`, or `none` for a household that adds no sales tax, from
	 * the `sales_tax_place` Setting. None (a snapshot from before the setting) or an id nobody knows is no tax. The Worker and
	 * the demo always fill it in.
	 */
	readonly salesTaxPlace?: string;
	/**
	 * The ready-made start of the text-message link for "Text <admin>": `sms:<number>?&body=`, with the message put on the
	 * end (`smsHref`). The number is never a field of its own. None = no link (the message can still be copied).
	 */
	readonly adminSmsLink?: string;
	/** A Member gets the small shape (`MemberFreshnessFacts`): no mode, errors or last good pull. */
	readonly freshness: FreshnessInput;
	/** The envelope and owner tags a note may use. */
	readonly tagVocabulary: TagVocabulary;
	/**
	 * The entries people added through the app lately (who, when, untouched since?): what "Recently added" and Undo
	 * read. Left out when the source has none.
	 */
	readonly added?: readonly AddedFact[];
	readonly ledger: Omit<ForecastInput, "today">;
}

// ---------------------------------------------------------------------------------------------------------------
// Context

interface Context {
	readonly snapshot: PartnerSnapshot;
	readonly today: IsoDate;
	readonly viewer: PartnerPerson;
	readonly admin: PartnerPerson;
	readonly freshness: Freshness;
	/** Envelopes open today, weekly first. */
	readonly open: readonly Envelope[];
}

/**
 * The household's admin: the first person with the admin role, with the name trimmed. Partner's page and the Help pages
 * both use this, so they always name the same person.
 */
function firstAdmin(people: readonly PartnerPerson[]): PartnerPerson | undefined {
	const admin = people.find((p) => p.role === "admin");
	return admin === undefined ? undefined : { ...admin, name: admin.name.trim() };
}

function contextOf(snapshot: PartnerSnapshot, now: Date): Context {
	const viewer = snapshot.people.find((p) => p.id === snapshot.viewerId);
	if (viewer === undefined) throw new RangeError(`The snapshot has no person ${snapshot.viewerId}`);
	const admin = firstAdmin(snapshot.people);
	if (admin === undefined) throw new RangeError("The snapshot has no admin");
	const today = dateInZone(now, snapshot.timeZone);
	const envelopes = snapshot.ledger.envelopes.filter((e) => isOpenOn(e, today));
	return {
		snapshot,
		today,
		viewer,
		admin,
		freshness: judgeFreshness(snapshot.freshness, now, today, snapshot.timeZone),
		open: [
			...envelopes.filter((e) => e.cadence.kind === "weekly"),
			...envelopes.filter((e) => e.cadence.kind === "custom"),
		],
	};
}

const forecastOf = (ctx: Context): Forecast => buildForecast({ ...ctx.snapshot.ledger, today: ctx.today });

/** The envelope's name for this viewer: "Private" for another person's private envelope. */
const nameOf = (ctx: Context, envelope: Envelope): string =>
	envelopeNameFor(envelope, ctx.viewer.id) ?? "Private";

/** A fund: the one kind of envelope money in may be tagged to (MR-135). */
const isFund = (envelope: Envelope): boolean =>
	envelope.kind === "fund" && envelope.cadence.kind === "custom";

const optionOf = (ctx: Context, envelope: Envelope): EnvelopeOption => ({
	value: envelope.id,
	label: nameOf(ctx, envelope),
	...(isFund(envelope) ? { fund: true as const } : {}),
});

const isForeignPrivate = (ctx: Context, envelope: Envelope): boolean =>
	envelope.private && envelope.createdBy !== ctx.viewer.id;

/** An open envelope this viewer may use by id: never another person's private one (it reads as "not there"). */
const findUsable = (ctx: Context, id: string): Envelope | undefined =>
	ctx.open.find((e) => e.id === id && !isForeignPrivate(ctx, e));

/**
 * An envelope this viewer may use by id for a line on `day`, open or closed (MR-141): not another person's private one, not
 * archived (MR-136, as of today), and covering the day (a weekly envelope holds any day; a custom one its own dates). A closed
 * one is still offered for a day it covered, so an old line can be put back in the envelope it belonged to.
 */
const findOnDay = (ctx: Context, id: string, day: IsoDate): Envelope | undefined =>
	ctx.snapshot.ledger.envelopes.find(
		(e) =>
			e.id === id &&
			!isForeignPrivate(ctx, e) &&
			!isArchived(e, ctx.today) &&
			envelopePeriod(e, day) !== undefined,
	);

/**
 * The envelopes a line dated `day` may be put in (MR-141): the ones that covered that day and are not archived, closed or open,
 * weekly first, with "No envelope" first of all. The Ledger's picker for a line whose day can't change (a locked or unlocked bank
 * line), so an old line is offered what it could have been, not only what is open today.
 */
export function envelopeOptionsOn(
	snapshot: PartnerSnapshot,
	day: IsoDate,
	now: Date,
): readonly EnvelopeOption[] {
	const ctx = contextOf(snapshot, now);
	const usable = ctx.snapshot.ledger.envelopes.filter((e) => findOnDay(ctx, e.id, day) !== undefined);
	return [
		{ value: "", label: "No envelope" },
		...usable.filter((e) => e.cadence.kind === "weekly").map((e) => optionOf(ctx, e)),
		...usable.filter((e) => e.cadence.kind === "custom").map((e) => optionOf(ctx, e)),
	];
}

const summaryOf = (ctx: Context, envelope: Envelope, date: IsoDate): EnvelopeSummary | undefined => {
	const { entries, moves, envelopes } = ctx.snapshot.ledger;
	return envelopeSummary(envelope, date, ctx.today, entries, moves, envelopes);
};

/** A weekly envelope's week holds any date; a custom one is summed from its start. */
const summaryFor = (ctx: Context, envelope: Envelope, date: IsoDate): EnvelopeSummary | undefined =>
	summaryOf(ctx, envelope, envelope.cadence.kind === "custom" ? envelope.cadence.start : date);

// ---------------------------------------------------------------------------------------------------------------
// Text to the admin

/** "Text <admin>": the message to send, and an sms link when the admin's number is set. The app never sends. */
export interface AdminText {
	readonly label: string;
	readonly message: string;
	readonly smsHref?: string;
}

/** What a link made by {@link smsLinkFor} looks like: the page data is checked against it. */
export const SMS_LINK_START = /^sms:\+?\d{7,15}\?&body=$/;

/**
 * The start of a text-message link for a phone number (`sms:<number>?&body=`), or none when the value isn't a phone
 * number: 7 to 15 digits, a leading + allowed, spaces and punctuation ignored, no letters. The Worker makes it from
 * the Settings row, so the page data never carries the bare number.
 */
export function smsLinkFor(phone: string | undefined): string | undefined {
	// Letters (an "ext", a word) mean it isn't just a number: stripping them would run an extension into the digits.
	if (/[a-z]/i.test(phone ?? "")) return undefined;
	const digits = (phone ?? "").replace(/[^\d+]/g, "");
	return /^\+?\d{7,15}$/.test(digits) ? `sms:${digits}?&body=` : undefined;
}

/** A finished sms link: the ready-made start with the message (URL-encoded) on the end; none without a start. */
export function smsHref(link: string | undefined, message: string): string | undefined {
	return link === undefined ? undefined : `${link}${encodeURIComponent(message)}`;
}

function adminText(ctx: Context, message: string): AdminText | undefined {
	// The admin on Partner's page is asking themselves: nobody to text.
	if (ctx.viewer.id === ctx.admin.id) return undefined;
	const href = smsHref(ctx.snapshot.adminSmsLink, message);
	return { label: `Text ${ctx.admin.name}`, message, ...(href === undefined ? {} : { smsHref: href }) };
}

/** What the pages say when the household has no named admin (or the name is blank): "the admin". */
export const ADMIN_FALLBACK_NAME = "the admin";

/**
 * What the Help and Emergency pages need to know about people: who the admin is (by name, from settings), who is
 * looking, and the "Text <admin>" link. The pages' own words are fixed text; only these facts vary.
 */
export interface PartnerHelp {
	/** `known` is false when the household names no admin (or a blank one): the name is then {@link ADMIN_FALLBACK_NAME}. */
	readonly admin: { readonly id: string | undefined; readonly name: string; readonly known: boolean };
	readonly viewer: { readonly id: string; readonly name: string | undefined; readonly isAdmin: boolean };
	/** The text-message link for a Member; none for any admin (nobody to text) or when no admin is named. */
	readonly textAdmin?: AdminText;
}

/**
 * The facts for Help and Emergency. Never throws: these are the pages someone opens when things look wrong, so a
 * snapshot with no admin or an unknown viewer still answers (with "the admin", and no text link).
 */
export function partnerHelp(snapshot: PartnerSnapshot): PartnerHelp {
	const viewer = snapshot.people.find((p) => p.id === snapshot.viewerId);
	const viewerFacts = { id: snapshot.viewerId, name: viewer?.name, isAdmin: viewer?.role === "admin" };
	const admin = firstAdmin(snapshot.people);
	if (admin === undefined || admin.name === "") {
		return { admin: { id: undefined, name: ADMIN_FALLBACK_NAME, known: false }, viewer: viewerFacts };
	}
	const { name } = admin;
	const message = `Hi ${name}, I need help with the budget app.`;
	const href = smsHref(snapshot.adminSmsLink, message);
	return {
		admin: { id: admin.id, name, known: true },
		viewer: viewerFacts,
		// The Help pages promise no Text button to any admin, so none is given (a second admin asks the first in person).
		...(viewerFacts.isAdmin
			? {}
			: { textAdmin: { label: `Text ${name}`, message, ...(href === undefined ? {} : { smsHref: href }) } }),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Home

/** One envelope's card: what is left or over, in words and cents. */
export interface EnvelopeCard {
	readonly id: string;
	/** "Private" for another person's private envelope. */
	readonly name: string;
	readonly private: boolean;
	readonly cadence: "weekly" | "custom";
	readonly periodStart: IsoDate;
	readonly periodEnd: IsoDate;
	readonly status: "left" | "over" | "not set up" | "closed";
	/** Set when a weekly envelope is closed for this week (MR-184), whether or not it is over: it holds nothing back. */
	readonly closed?: true;
	/** What's left (≥ 0); with `overCents` when over. Left out when no amount is set, and when the envelope is closed and not over. */
	readonly leftCents?: number;
	readonly overCents?: number;
	/** The amount it started with plus what was moved in or out. */
	readonly ofCents?: number;
	/** "$127.60 left", "−$20.00 left" (over: the minus says so, the page adds the word) or "Not set up" (MR-160). */
	readonly big: string;
	/** `big` in parts, so a page draws the amount red or green: `[{ cents }, " left"]`; "Closed this week" for a closed one. */
	readonly bigParts: readonly MoneyPart[];
	/** "of $245.00", or who to ask when no amount is set. */
	readonly small: string;
	/** The numbers may be out of date: dim the card (the muted colour still reads ≥ 4.5:1). */
	readonly dimmed: boolean;
}

/** One choice of the "Which envelope?" select. */
export interface EnvelopeOption {
	/** The envelope's id; "" is no envelope. */
	readonly value: string;
	readonly label: string;
	/** Set on a fund: the only envelopes money in can be tagged to (MR-135). */
	readonly fund?: true;
}

/**
 * The options money in may pick: "No envelope" and the funds. Income is never spending, so no budget envelope takes it; a fund
 * takes it as checking being paid back from savings (MR-135).
 */
export const incomeEnvelopeOptions = (options: readonly EnvelopeOption[]): readonly EnvelopeOption[] =>
	options.filter((o) => o.value === "" || o.fund === true);

/** One envelope the move form offers: a weekly envelope open today that this viewer may use. */
export interface MoveOption {
	readonly value: string;
	/** "Private" is never offered (another person's private envelope is left out), so this is always a real name. */
	readonly label: string;
	/** "$127.60 left", "−$20.00 left" or "Not set up": the card's words, so From can say what it has. */
	readonly leftText: string;
	/** What's left (≥ 0); none when no amount is set. */
	readonly leftCents?: number;
}

/** What the move form needs: the envelopes to pick from, and the week a move is made in. */
export interface MoveForm {
	/** Open weekly envelopes the viewer may use, in the cards' order. Fewer than two: nothing to move between. */
	readonly options: readonly MoveOption[];
	/** This week: a move is always for the week it is made in. */
	readonly week: { readonly start: IsoDate; readonly end: IsoDate };
}

/** One place on the page's "Where are you buying this?" list, with the words of its "No sales tax on this" box. */
export interface TaxPlaceOption {
	readonly value: string;
	/** "Lincoln, NE (7.25%)". */
	readonly label: string;
	/** "Sales tax (Lincoln, NE 7.25%)" is drawn from the answer; these two are the box under the list. */
	readonly noTaxLabel: string;
	readonly noTaxHint: string;
}

/** Everything Partner's home screen shows. */
export interface PartnerHome {
	readonly today: IsoDate;
	readonly viewer: { readonly id: string; readonly name: string; readonly isAdmin: boolean };
	readonly admin: { readonly id: string; readonly name: string };
	/** The first payday after today and what its paychecks add up to; none when no payday is set up. */
	readonly nextPayday?: { readonly date: IsoDate; readonly cents: number };
	/**
	 * Checking today: today's end-of-day balance in the forecast, the same figure as the dashboard's "Checking today" tile and
	 * the Ledger's header (MR-108). Below zero when overdrawn.
	 */
	readonly checkingCents: number;
	/** "Next payday: Fri, Dec 4 ($3,100.00)". */
	readonly paydayLine: string;
	/** `paydayLine` in parts, so a page draws the amount green. */
	readonly paydayParts: readonly MoneyPart[];
	readonly freshness: {
		readonly stale: boolean;
		readonly reasons: Freshness["reasons"];
		/** The last live run that worked (the always-on "Updated" line); none = "Not updated yet". */
		readonly updated?: UpdatedAt;
		/** Only when stale: "As of Thu, Dec 3" or "Not updated yet" (on the dimmed cards). */
		readonly asOfText?: string;
	};
	/** The stale banner, amber; none when the numbers are fresh. */
	readonly banner?: { readonly text: string };
	readonly envelopes: {
		/** The weekly cards. */
		readonly cards: readonly EnvelopeCard[];
		/** Open custom envelopes, behind an expand control. */
		readonly more: readonly EnvelopeCard[];
		/**
		 * The "Open" total (MR-054): what the forecast still holds back for the envelopes the cards show, this period's
		 * reserves added up. Every card counts, the other person's private one included (its amount is on its card;
		 * only its name is hidden), and nothing the cards don't show.
		 */
		readonly openCents: number;
		/** `openCents` as money, "$258.50". */
		readonly openText: string;
	};
	/** "No envelope" first, then every open envelope in the cards' order, except another person's private one. */
	readonly envelopeOptions: readonly EnvelopeOption[];
	/** The "Move money" form: weekly envelopes she may use (never another person's private one) and this week. */
	readonly moveForm: MoveForm;
	readonly needsNote: readonly NeedsNoteRow[];
	/** "Pick a day" limits. */
	readonly pickDay: { readonly min: IsoDate; readonly max: IsoDate };
	readonly noteMaxLength: number;
	/**
	 * The household's sales tax: the places the page offers under "Where are you buying this?", the household's default one, and
	 * whether the "No sales tax on this" box has anything to turn off (the household adds tax). No places and no default when it
	 * does not.
	 */
	readonly salesTax: {
		readonly canExempt: boolean;
		readonly defaultPlaceId: string;
		readonly places: readonly TaxPlaceOption[];
	};
	readonly textAdmin?: AdminText;
}

function cardOf(ctx: Context, envelope: Envelope, asOfText: string | undefined): EnvelopeCard | undefined {
	const summary = summaryFor(ctx, envelope, ctx.today);
	if (summary === undefined) return undefined;
	const { left, budget } = summary;
	const over = left !== undefined && left < 0;
	// Closed for the week and not over (MR-184): nothing is held back, so no "left" is promised; what was spent still shows.
	const closedOnly = summary.closed === true && !over;
	// Always "left": below zero the figure wears the minus, and "−$20.00 over" would read as a double negative.
	const bigParts: readonly MoneyPart[] = closedOnly
		? [CLOSED_WEEK_WORDS]
		: left === undefined
			? ["Not set up"]
			: [{ cents: left }, " left"];
	const of = budget === undefined ? undefined : formatMoney(budget + summary.moved);
	const small = closedOnly
		? summary.spent > 0
			? `${formatMoney(summary.spent)} spent`
			: "Nothing is held back"
		: of === undefined
			? `Ask ${ctx.admin.name} to set the weekly amount`
			: summary.closed === true
				? `of ${of}, closed this week`
				: `of ${of}`;
	return {
		id: envelope.id,
		name: nameOf(ctx, envelope),
		private: envelope.private,
		cadence: envelope.cadence.kind,
		periodStart: summary.period.start,
		periodEnd: summary.period.end,
		status: closedOnly ? "closed" : left === undefined ? "not set up" : over ? "over" : "left",
		...(summary.closed === true ? { closed: true as const } : {}),
		...(left === undefined || closedOnly ? {} : { leftCents: Math.max(left, 0) }),
		...(left === undefined || !over ? {} : { overCents: -left }),
		...(budget === undefined ? {} : { ofCents: budget + summary.moved }),
		big: partsText(bigParts),
		bigParts,
		small,
		dimmed: asOfText !== undefined,
	};
}

/**
 * The Open total: the forecast's reserve (`envelopeReserve`) for each envelope that has a card, in this period. It is
 * this period's own, so last week's leftover (it has no card) is not in it, and an over-spent envelope adds $0, never
 * less. It is the reserve itself: where the forecast places it (a weekly one on its Friday, none once that has passed)
 * doesn't change it.
 */
function openTotal(ctx: Context): number {
	let total = 0;
	for (const envelope of ctx.open) {
		const summary = summaryFor(ctx, envelope, ctx.today);
		if (summary !== undefined) total += envelopeReserve(envelope, summary, ctx.today);
	}
	return total;
}

/** Everything Partner's home screen shows, at `now`. */
export function partnerHome(snapshot: PartnerSnapshot, now: Date): PartnerHome {
	const ctx = contextOf(snapshot, now);
	const { freshness, today, admin, viewer } = ctx;
	const forecast = forecastOf(ctx);
	const pay = nextPayday(forecast);
	const asOfText = freshness.stale
		? freshness.asOf === undefined
			? "Not updated yet"
			: `As of ${formatDay(freshness.asOf)}`
		: undefined;
	const cards = ctx.open.flatMap((e) => cardOf(ctx, e, asOfText) ?? []);
	const paydayParts: readonly MoneyPart[] =
		pay === undefined
			? ["Next payday: not set up yet"]
			: [`Next payday: ${formatDay(pay.date)} (`, { cents: pay.cents }, ")"];
	const openCents = openTotal(ctx);
	const usable = new Set(ctx.open.filter((e) => !isForeignPrivate(ctx, e)).map((e) => e.id));
	return {
		today,
		viewer: { id: viewer.id, name: viewer.name, isAdmin: viewer.id === admin.id },
		admin: { id: admin.id, name: admin.name },
		...(pay === undefined ? {} : { nextPayday: pay }),
		checkingCents: forecast.days.at(0)?.endingCents ?? forecast.openingCents,
		paydayLine: partsText(paydayParts),
		paydayParts,
		freshness: {
			stale: freshness.stale,
			reasons: freshness.reasons,
			...(freshness.updated === undefined ? {} : { updated: freshness.updated }),
			...(asOfText === undefined ? {} : { asOfText }),
		},
		...(freshness.stale ? { banner: { text: staleText(ctx) } } : {}),
		envelopes: {
			cards: cards.filter((c) => c.cadence === "weekly"),
			more: cards.filter((c) => c.cadence === "custom"),
			openCents,
			openText: formatMoney(openCents),
		},
		envelopeOptions: [
			{ value: "", label: "No envelope" },
			...cards
				.filter((c) => usable.has(c.id))
				.map((c) => {
					const envelope = ctx.open.find((e) => e.id === c.id);
					return {
						value: c.id,
						label: c.name,
						...(envelope !== undefined && isFund(envelope) ? { fund: true as const } : {}),
					};
				}),
		],
		moveForm: {
			options: cards
				// A weekly envelope closed for the week holds nothing back, so there is nothing to move out of it or into it (MR-184).
				.filter((c) => c.cadence === "weekly" && usable.has(c.id) && c.closed !== true)
				.map((c) => ({
					value: c.id,
					label: c.name,
					leftText: c.big,
					...(c.leftCents === undefined ? {} : { leftCents: c.leftCents }),
				})),
			week: envelopeWeek(today),
		},
		// Venmo notes are Partner's job: the admin on this page isn't asked for them (the dashboard counts them).
		needsNote: viewer.id === admin.id ? [] : needsNoteRows(snapshot.ledger.entries, today),
		pickDay: { min: addDays(today, -PICK_DAY_BACK_DAYS), max: addDays(today, PICK_DAY_AHEAD_DAYS) },
		noteMaxLength: NOTE_MAX_LENGTH,
		salesTax: salesTaxOf(snapshot),
		...withText(adminText(ctx, `Hi ${admin.name}, I have a question about the budget.`)),
	};
}

/** The household's default tax place: the snapshot's, or none (no tax) for a snapshot with none or one nobody knows. */
const householdPlaceOf = (snapshot: PartnerSnapshot): TaxPlace | undefined =>
	taxPlaceById(snapshot.salesTaxPlace);

/** The page's tax words (see `PartnerHome.salesTax`). */
function salesTaxOf(snapshot: PartnerSnapshot): PartnerHome["salesTax"] {
	const home = householdPlaceOf(snapshot);
	if (home === undefined) return { canExempt: false, defaultPlaceId: "", places: [] };
	return {
		canExempt: true,
		defaultPlaceId: home.id,
		places: TAX_PLACES.map((place) => ({
			value: place.id,
			label: `${place.label} (${salesTaxRateText(place.rateBp)})`,
			noTaxLabel: noTaxLabel(place),
			noTaxHint: noTaxHint(place),
		})),
	};
}

/** `{ textAdmin }`, or nothing when there's nobody to text (the types here don't allow `undefined` values). */
const withText = (text: AdminText | undefined): { textAdmin?: AdminText } =>
	text === undefined ? {} : { textAdmin: text };

const staleText = (ctx: Context): string => `Numbers may be out of date — ask ${ctx.admin.name}.`;

// ---------------------------------------------------------------------------------------------------------------
// The spend check

/** What Partner typed: an amount in cents, what it is, the day, and the envelope she picked (none = no envelope). */
export interface SpendRequest {
	readonly amountCents: number;
	readonly note: string;
	/** `YYYY-MM-DD`; checked here (a real day, within "Pick a day"). */
	readonly date: string;
	readonly envelopeId?: string;
	/**
	 * "No sales tax on this" (groceries, for example). Left out or false, the household's sales tax is added to the price and the
	 * check runs on the total (MR-182). Only the spend check and Add it read it; the Ledger's and the dashboard's add forms take
	 * the amount as typed.
	 */
	readonly noTax?: boolean;
	/**
	 * Where the purchase is made: a place id from `TAX_PLACES`. Left out, the household's default place. A household that adds no
	 * tax ignores it; an id nobody knows is a problem.
	 */
	readonly placeId?: string;
}

/** The verdict of "Can I spend this?"; "pull" offers to cover the shortfall from another envelope, and declining is a yes (MR-062). */
export type AnswerKind = "yes" | "ask" | "no" | "unknown" | "pull";

/** What the answer card says besides its words (status is words + icon, never colour alone). */
export type AnswerIcon = "check" | "alert" | "cross" | "question";

/** The row "Add it" writes (money out is negative). */
export interface NewEntry {
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly note: string;
	/** Charged when dated today or earlier, Planned when later. */
	readonly status: EntryStatus;
	/** Who the entry belongs to: the creator, unless her note has an owner tag. */
	readonly ownerId: string;
	readonly createdBy: string;
	/** The envelope she picked; also in `parts`. */
	readonly envelopeId?: string;
	/** Envelope parts: the picked envelope, else what the note's tags give. None = the alias decides. */
	readonly parts: readonly EnvelopePart[];
}

/** Everything one press of Add it writes. */
export interface AddPlan {
	readonly entry: NewEntry;
	/** A pull she accepted, written as a move (by her, today). */
	readonly move?: EnvelopeMove;
	/** In words, for the confirm step: `Add $12.50 for "shoes" on Thu, Dec 3 to Shopping.` */
	readonly summary: string;
	/** The price, the sales tax and the total the entry is written at (MR-182): `entry.amountCents` is minus the total. */
	readonly price: PriceBreakdown;
}

/** An envelope that can cover a shortfall alone, and what adding would then write (MR-062). */
export interface PullOffer {
	readonly fromEnvelopeId: string;
	readonly fromName: string;
	readonly fromLeftCents: number;
	/** What would move: the shortfall. */
	readonly cents: number;
	/** "Pull from Shopping ($58.00 left)". */
	readonly label: string;
	/** Shown once she picks it: "Okay: $22.40 moves from Shopping to Groceries when you add it." */
	readonly acceptedText: string;
	readonly add: AddPlan;
}

/** What "No thanks" to a pull offer gets: Yes, since cash flow already took the overage. */
export interface DeclinedPull {
	readonly answer: "yes";
	readonly reason: string;
	readonly add: AddPlan;
}

/** How the chosen envelope stands against the purchase. */
export interface EnvelopeOutcome {
	readonly envelopeId: string;
	readonly name: string;
	/** ok: enough left. over: short. log: a past period, logged there with no check. unset: no amount in force. closed: closed for that week. */
	readonly status: "ok" | "over" | "log" | "unset" | "closed";
	readonly when: EnvelopeWhen;
	readonly periodStart: IsoDate;
	readonly leftCents?: number;
	readonly afterCents?: number;
	readonly shortfallCents?: number;
}

/** The check couldn't run: what to fix. */
export interface PartnerCheckProblem {
	readonly ok: false;
	/** Plain words, nothing to look up. */
	readonly problems: readonly string[];
}

/** The answer to "Can I spend this?", with what "Add it" would write. */
export interface PartnerCheckAnswer {
	readonly ok: true;
	readonly answer: AnswerKind;
	/** "Yes", "Ask Gomez", "No", "Unknown" or "Over the envelope". */
	readonly headline: string;
	readonly icon: AnswerIcon;
	/** In plain words. */
	readonly reason: string;
	/** The answer is Ask because the numbers may be out of date. */
	readonly stale: boolean;
	/** What was checked: the price as typed, its sales tax and the total the answer is about (MR-182). */
	readonly price: PriceBreakdown;
	/** Offers when the answer is "pull", most left first; Add it waits for a choice. */
	readonly pulls: readonly PullOffer[];
	readonly declined?: DeclinedPull;
	/** What Add it writes (absent while a pull offer waits for a choice). */
	readonly add?: AddPlan;
	/** Blocks Add it until fixed (a missing note, a bad tag split). */
	readonly addProblems: readonly string[];
	/** Doesn't block: look-alike tags. */
	readonly warnings: readonly string[];
	/** On No: "Already spent it? Log it anyway?". */
	readonly offerLogAnyway: boolean;
	readonly textAdmin?: AdminText;
	readonly envelope?: EnvelopeOutcome;
}

/** An answer, or what to fix first. */
export type PartnerCheckResult = PartnerCheckProblem | PartnerCheckAnswer;

interface Clean {
	/** What the check and the write use: the price plus its sales tax (the price itself when none is added). */
	readonly amountCents: number;
	readonly price: PriceBreakdown;
	readonly note: string;
	readonly date: IsoDate;
	readonly envelope?: Envelope;
	/** The picked envelope's numbers for the period holding the day. */
	readonly summary?: EnvelopeSummary;
}

/** The form fields a problem can sit on (the Ledger's add form puts each problem on its own field). */
export type AddField = "amount" | "note" | "day" | "envelope";

/** A problem with what was typed, in plain words, and the field it belongs to. */
export interface AddProblem {
	readonly field: AddField;
	readonly message: string;
}

/** What {@link addDraft} checks: a request whose amount may still be missing (the caller already said why). */
export interface AddDraftRequest {
	/** Whole cents, positive; none = the caller found no usable amount and has already reported it. */
	readonly amountCents: number | undefined;
	readonly note: string;
	readonly date: string;
	readonly envelopeId?: string;
	/** An amount equal to this one (an edit that leaves the amount alone) is not held to the size limit again. */
	readonly capExemptCents?: number;
	/** A day equal to this one (an edit that leaves the day alone, an unlocked bank line's) is not held to the range again. */
	readonly dayExempt?: string;
	/** The envelope is chosen for the line's own day (an unlocked bank line's, MR-141): any not-archived one that covers it, open or closed. */
	readonly envelopeOnDay?: boolean;
}

/** What a money-in line says when it is given an envelope that is not a fund. */
export const INCOME_FUND_ONLY = "Only a fund takes money in. Pick a fund, or No envelope.";

/** The note an entry must have (the check and the add form say the same words). */
export const NOTE_REQUIRED = "Add a short note first, so you know what it was.";

function clean(ctx: Context, request: AddDraftRequest): Clean | { readonly problems: AddProblem[] } {
	const problems: AddProblem[] = [];
	const found = (field: AddField, message: string): void => {
		problems.push({ field, message });
	};
	const { amountCents } = request;
	if (amountCents === undefined) {
		// The caller reported the amount; the rest is still checked.
	} else if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
		found("amount", "Enter an amount greater than zero, like 12.50.");
	} else if (
		ctx.snapshot.sanityCapCents !== undefined &&
		amountCents >= ctx.snapshot.sanityCapCents &&
		amountCents !== request.capExemptCents
	) {
		found(
			"amount",
			`That's ${formatMoney(amountCents)}, more than the ${formatMoney(ctx.snapshot.sanityCapCents)} limit for the app. Ask ${ctx.admin.name} to add it.`,
		);
	}
	const note = request.note.replace(/\s+/g, " ").trim();
	if (note.length > NOTE_MAX_LENGTH) {
		found("note", `Keep the note under ${String(NOTE_MAX_LENGTH)} characters.`);
	}
	let date: IsoDate | undefined;
	if (!isIsoDate(request.date)) {
		found("day", "Pick a valid day.");
	} else if (request.date === request.dayExempt) {
		date = request.date;
	} else if (daysBetween(request.date, addDays(ctx.today, -PICK_DAY_BACK_DAYS)) > 0) {
		found("day", "That day is too far back to add here.");
	} else if (daysBetween(addDays(ctx.today, PICK_DAY_AHEAD_DAYS), request.date) > 0) {
		found("day", "That day is too far ahead.");
	} else {
		date = request.date;
	}
	let envelope: Envelope | undefined;
	let summary: EnvelopeSummary | undefined;
	if (request.envelopeId !== undefined && request.envelopeId !== "") {
		envelope =
			request.envelopeOnDay === true && date !== undefined
				? findOnDay(ctx, request.envelopeId, date)
				: findUsable(ctx, request.envelopeId);
		if (envelope === undefined) found("envelope", "Pick one of the envelopes, or No envelope.");
		else if (date !== undefined) {
			// A weekly envelope's week holds any day; a custom one only covers its own dates.
			summary = summaryFor(ctx, envelope, date);
			const cadence = envelope.cadence;
			if (
				summary === undefined ||
				(cadence.kind === "custom" &&
					(daysBetween(cadence.start, date) < 0 || daysBetween(date, cadence.end) < 0))
			) {
				found("envelope", `${nameOf(ctx, envelope)} doesn't cover ${formatDay(date)}.`);
			}
		}
	}
	if (problems.length > 0 || date === undefined || amountCents === undefined) return { problems };
	return {
		amountCents,
		price: priceWithTax(amountCents, 0, false),
		note,
		date,
		...(envelope === undefined || summary === undefined ? {} : { envelope, summary }),
	};
}

interface TagInfo {
	readonly parts: EnvelopePart[];
	readonly ownerId: string;
	readonly problems: string[];
	readonly warnings: string[];
}

/**
 * What the note's tags say next to the envelope she picked: they must agree, and tag problems block Add it. Money in takes no
 * budget envelope, so a tag for one (and its splits) is ignored and only the owner tag is read; a fund's tag, or a fund picked,
 * counts: it is checking being paid back from savings (MR-135).
 */
function readTags(ctx: Context, c: Clean, income = false): TagInfo {
	const tags = readNoteTags(c.note, c.amountCents, ctx.snapshot.tagVocabulary);
	// Income keeps only a typed split that is all funds; anything else it ignores, as it always has.
	const fundIds = new Set(ctx.snapshot.ledger.envelopes.filter(isFund).map((e) => e.id));
	const typedFunds =
		tags.envelopeParts !== undefined &&
		tags.envelopeParts.length > 0 &&
		tags.envelopeParts.every((p) => fundIds.has(p.envelopeId))
			? tags.envelopeParts
			: undefined;
	const typed = income ? typedFunds : tags.envelopeParts;
	const problems = [
		...(income && typedFunds === undefined ? [] : tags.splitProblems),
		...tags.ownerProblems,
	].map((p) => `The note's tags: ${p}.`);
	const picked: EnvelopePart[] =
		c.envelope === undefined ? [] : [{ envelopeId: c.envelope.id, cents: c.amountCents }];
	if (c.envelope !== undefined && typed !== undefined) {
		const same = typed.length === 1 && typed.at(0)?.envelopeId === c.envelope.id;
		if (!same) problems.push("The note's #tag and the envelope you picked don't match. Use just one.");
	}
	return {
		parts: c.envelope === undefined ? (typed ?? []) : picked,
		ownerId: tags.owner ?? ctx.viewer.id,
		problems,
		warnings: tags.lookAlikes.map((l) => `${l.text} looks like ${l.suggestion}. Did you mean that?`),
	};
}

/** What the add sentence says about the tax: nothing when none is in play. */
function taxWords(price: PriceBreakdown): string {
	switch (price.kind) {
		case "taxed":
			return ` (${formatMoney(price.priceCents)} plus ${formatMoney(price.taxCents)} sales tax)`;
		case "exempt":
			return " (no sales tax)";
		case "none":
			return "";
	}
}

function planOf(
	ctx: Context,
	c: Clean,
	tags: TagInfo,
	pull?: { move: EnvelopeMove; from: string },
	income = false,
): AddPlan {
	const amountCents = income ? c.amountCents : -c.amountCents;
	const envelopeName = c.envelope === undefined ? undefined : nameOf(ctx, c.envelope);
	return {
		entry: {
			date: c.date,
			amountCents,
			note: c.note,
			status: newTypedEntry(c.date, amountCents, ctx.today).status,
			ownerId: tags.ownerId,
			createdBy: ctx.viewer.id,
			...(c.envelope === undefined ? {} : { envelopeId: c.envelope.id }),
			parts: tags.parts,
		},
		...(pull === undefined ? {} : { move: pull.move }),
		price: c.price,
		summary:
			`Add ${formatMoney(c.amountCents)}${taxWords(c.price)}${income ? " of income" : ""}${c.note === "" ? "" : ` for "${c.note}"`} on ${formatDay(c.date)}` +
			(envelopeName === undefined ? "" : `${income ? " against" : " to"} ${envelopeName}`) +
			(pull === undefined || envelopeName === undefined
				? "."
				: `, and move ${formatMoney(pull.move.cents)} from ${pull.from} to ${envelopeName}.`),
	};
}

interface Evaluated {
	readonly ctx: Context;
	readonly c: Clean;
	readonly tags: TagInfo;
	readonly cash: CashFlowResult;
	readonly answer: SpendAnswer;
	readonly envelope?: {
		readonly env: Envelope;
		readonly summary: EnvelopeSummary;
		readonly summaries: readonly EnvelopeSummary[];
		readonly check: EnvelopeCheck;
	};
}

/** The checked request and its context, or the problems that stop it being checked. */
function prepare(
	snapshot: PartnerSnapshot,
	request: SpendRequest,
	now: Date,
): { readonly ctx: Context; readonly c: Clean } | PartnerCheckProblem {
	const ctx = contextOf(snapshot, now);
	const c = clean(ctx, request);
	if ("problems" in c) return { ok: false, problems: c.problems.map((p) => p.message) };
	// The check and the write run on the price plus its sales tax (MR-182), worked out once, here.
	const tooBig: PartnerCheckProblem = {
		ok: false,
		problems: [`That is more than the app takes once tax is added. Ask ${ctx.admin.name} to add it.`],
	};
	const household = householdPlaceOf(snapshot);
	const asked = request.placeId === undefined ? undefined : taxPlaceById(request.placeId);
	if (household !== undefined && request.placeId !== undefined && asked === undefined) {
		return { ok: false, problems: ["I don't know that place. Pick one from the list."] };
	}
	const place = household === undefined ? undefined : (asked ?? household);
	const rate = place?.rateBp ?? 0;
	if (rate > 0 && c.amountCents > MAX_TAXED_PRICE_CENTS) return tooBig;
	const price = priceWithTax(c.amountCents, rate, request.noTax === true, place?.id);
	if (price.totalCents > MAX_TAXED_PRICE_CENTS) return tooBig;
	return { ctx, c: { ...c, amountCents: price.totalCents, price } };
}

/**
 * The answer for a prepared request. `pullCents` is a pull she accepted (0 = none): the envelope then covers what's
 * left plus the pull, and only the part beyond that goes through cash flow.
 */
function evaluateWith(ctx: Context, c: Clean, pullCents = 0): Evaluated {
	const { snapshot } = ctx;
	const { envelopes, moves, entries } = snapshot.ledger;
	let envelope: Evaluated["envelope"];
	if (c.envelope !== undefined && c.summary !== undefined) {
		const summary = c.summary;
		// Pulls are weekly moves: a custom envelope offers none, and another person's private envelope is never a source.
		const summaries =
			c.envelope.cadence.kind === "weekly"
				? envelopes.flatMap((e) =>
						e.cadence.kind === "weekly" && !isForeignPrivate(ctx, e)
							? (envelopeSummary(e, c.date, ctx.today, entries, moves, envelopes) ?? [])
							: [],
					)
				: [];
		envelope = {
			env: c.envelope,
			summary,
			summaries,
			check: checkEnvelope(summary, c.amountCents, ctx.today, summaries, envelopes),
		};
	}
	// Cash flow first: only the part beyond what the envelope already holds back (and an accepted pull) goes through it.
	// A fund covers nothing: its money is in savings, not held back in the forecast, so the whole purchase goes through cash flow.
	const covers =
		envelope === undefined || isFund(envelope.env)
			? 0
			: envelopeCovers(envelope.check, c.amountCents, pullCents);
	const forecast = forecastOf(ctx);
	const cash = checkCashFlow(
		c.amountCents - covers,
		c.date,
		ctx.today,
		snapshot.cushionCents,
		forecast.balances,
		forecast.mortgage,
	);
	return {
		ctx,
		c,
		tags: readTags(ctx, c),
		cash,
		answer: spendAnswer(cash, envelope?.check, ctx.freshness.stale),
		...(envelope === undefined ? {} : { envelope }),
	};
}

/**
 * Why an "ask" needs what it does: the day is already under the cushion before this purchase, and the purchase comes on top
 * (" Mon, Dec 21 is already $74.06 under the $100.00 cushion, plus $182.33 for this."). Nothing when the day is at or above it.
 */
export function underWords(cash: Extract<CashFlowResult, { status: "ask" }>, cushionCents: number): string {
	if (cash.alreadyUnder <= 0) return "";
	return ` ${formatDay(cash.needBy)} is already ${formatMoney(cash.alreadyUnder)} under the ${formatMoney(cushionCents)} cushion, plus ${formatMoney(cash.shortfall - cash.alreadyUnder)} for this.`;
}

/** A pull as a move row: only offered for this week, so the move is for the week it is made in. */
const pullMove = (ctx: Context, from: string, to: string, cents: number): EnvelopeMove => ({
	periodStart: envelopeWeek(ctx.today).start,
	from,
	to,
	cents,
	by: ctx.viewer.id,
	madeOn: ctx.today,
});

/** An envelope's name by id for this viewer (the id itself when there's no such envelope). */
const nameById = (ctx: Context, id: string): string => {
	const found = ctx.snapshot.ledger.envelopes.find((e) => e.id === id);
	return found === undefined ? id : nameOf(ctx, found);
};

const noteWords = (note: string): string => (note === "" ? "" : ` on ${note}`);

function outcomeOf(ctx: Context, e: NonNullable<Evaluated["envelope"]>): EnvelopeOutcome {
	const { check } = e;
	return {
		envelopeId: e.env.id,
		name: nameOf(ctx, e.env),
		status: check.status,
		when: check.when,
		periodStart: e.summary.period.start,
		...(check.status === "ok" || check.status === "over" ? { leftCents: check.left } : {}),
		...(check.status === "ok" ? { afterCents: check.after } : {}),
		...(check.status === "over" ? { shortfallCents: check.shortfall } : {}),
	};
}

/** The sentence about the envelope that goes with a Yes. */
function envelopeSentence(ctx: Context, e: Evaluated["envelope"]): string {
	if (e === undefined) return "";
	const name = nameOf(ctx, e.env);
	const weekly = e.env.cadence.kind === "weekly";
	const { check } = e;
	if (check.status === "ok") return `${name}: ${formatMoney(check.after)} left after this.`;
	if (check.status === "log") {
		return weekly
			? `It goes in ${name} for the week of ${formatDay(e.summary.period.start)}.`
			: `It goes in ${name}.`;
	}
	if (check.status === "closed") {
		const when = check.when === "this" ? "this week" : `the week of ${formatDay(e.summary.period.start)}`;
		return `${name} is closed ${when}, so the budget covers all of it.`;
	}
	if (check.status === "over") {
		const where = !weekly
			? ""
			: check.when === "this"
				? " this week"
				: ` the week of ${formatDay(e.summary.period.start)}`;
		return `It's ${formatMoney(check.shortfall)} more than ${name} has left${where}; the budget can cover the extra.`;
	}
	return "";
}

function yesReason(ctx: Context, cash: CashFlowResult, e: Evaluated["envelope"]): string {
	const lowest =
		cash.status === "yes" && cash.lowest !== undefined
			? `Lowest it gets is ${signedMoney(cash.lowest.cents).text} on ${formatDay(cash.lowest.date)}, checked through ${formatDay(cash.horizon)}.`
			: "";
	return [lowest, envelopeSentence(ctx, e)].filter((s) => s !== "").join(" ");
}

/** The next payday sentence for a No ("Next payday is Fri, Dec 4."), or "". */
function paydayWords(ctx: Context): string {
	const pay = nextPayday(forecastOf(ctx));
	return pay === undefined ? "" : ` Next payday is ${formatDay(pay.date)}.`;
}

function answerOf(e: Evaluated): PartnerCheckAnswer {
	const { ctx, c, tags, answer: a } = e;
	const addProblems = [...(c.note === "" ? [NOTE_REQUIRED] : []), ...tags.problems];
	const base: Omit<PartnerCheckAnswer, "answer" | "headline" | "icon" | "reason"> = {
		ok: true,
		stale: false,
		price: c.price,
		pulls: [],
		addProblems,
		warnings: tags.warnings,
		offerLogAnyway: false,
		...(e.envelope === undefined ? {} : { envelope: outcomeOf(ctx, e.envelope) }),
	};
	const plan = (): AddPlan => planOf(ctx, c, tags);
	const what = `${formatMoney(c.amountCents)}${noteWords(c.note)}`;
	switch (a.answer) {
		case "yes":
			return {
				...base,
				answer: "yes",
				headline: "Yes",
				icon: "check",
				reason: yesReason(ctx, e.cash, e.envelope),
				add: plan(),
			};
		case "no": {
			const cash = a.cash;
			const why =
				cash.status === "no" && cash.reason === "pot too small"
					? `The mortgage pot can't cover it on ${formatDay(cash.needBy)}.`
					: "It would leave the account too low while the mortgage money is locked.";
			return {
				...base,
				answer: "no",
				headline: "No",
				icon: "cross",
				reason: `Not right now. ${why}${paydayWords(ctx)}`,
				offerLogAnyway: true,
				add: plan(),
			};
		}
		case "ask": {
			if (a.reason === "stale data") {
				return {
					...base,
					answer: "ask",
					headline: `Ask ${ctx.admin.name}`,
					icon: "alert",
					reason: staleText(ctx),
					stale: true,
					add: plan(),
					...withText(adminText(ctx, `Numbers may be out of date — can I spend ${what}?`)),
				};
			}
			const cash = a.cash;
			const need =
				cash?.status === "ask"
					? `You'd need ${formatMoney(cash.shortfall)} from the mortgage pot by ${formatDay(cash.needBy)}.${underWords(cash, ctx.snapshot.cushionCents)}`
					: "";
			return {
				...base,
				answer: "ask",
				headline: `Ask ${ctx.admin.name}`,
				icon: "alert",
				reason: `${need} Ask ${ctx.admin.name} first.`.trim(),
				add: plan(),
				...withText(
					adminText(
						ctx,
						`Can I spend ${what}?` +
							(cash?.status === "ask"
								? ` It needs ${formatMoney(cash.shortfall)} from the mortgage pot by ${formatDay(cash.needBy)}.${underWords(cash, ctx.snapshot.cushionCents)}`
								: ""),
					),
				),
			};
		}
		case "unknown":
			return {
				...base,
				answer: "unknown",
				headline: "Unknown",
				icon: "question",
				reason: `The budget isn't set up that far ahead yet. Ask ${ctx.admin.name}.`,
				add: plan(),
				...withText(adminText(ctx, `Can I spend ${what} on ${formatDay(c.date)}?`)),
			};
		case "pull": {
			const over = a.envelope;
			const targetName = nameById(ctx, over.envelopeId);
			const pulls = over.pulls.flatMap((source): PullOffer[] => {
				if (source.left === undefined) return [];
				const fromName = nameById(ctx, source.envelopeId);
				const move = pullMove(ctx, source.envelopeId, over.envelopeId, over.shortfall);
				return [
					{
						fromEnvelopeId: source.envelopeId,
						fromName,
						fromLeftCents: source.left,
						cents: over.shortfall,
						label: `Pull from ${fromName} (${formatMoney(source.left)} left)`,
						acceptedText: `Okay: ${formatMoney(over.shortfall)} moves from ${fromName} to ${targetName} when you add it.`,
						add: planOf(ctx, c, tags, { move, from: fromName }),
					},
				];
			});
			return {
				...base,
				answer: "pull",
				headline: "Over the envelope",
				icon: "alert",
				reason: `${targetName} has ${formatMoney(Math.max(over.left, 0))} left, ${formatMoney(over.shortfall)} short. Pull ${formatMoney(over.shortfall)} from another envelope?`,
				pulls,
				declined: { answer: "yes", reason: yesReason(ctx, e.cash, e.envelope), add: plan() },
			};
		}
	}
}

/**
 * Check: the answer for spending `request.amountCents` on `request.date`, optionally from an envelope, with the
 * words, the offers and exactly what Add it would write. Never moves money. A request that can't be checked
 * (no amount, a bad day, an unknown envelope) comes back as plain-English problems.
 */
export function partnerCheck(
	snapshot: PartnerSnapshot,
	request: SpendRequest,
	now: Date,
): PartnerCheckResult {
	const prepared = prepare(snapshot, request, now);
	return "ok" in prepared ? prepared : answerOf(evaluateWith(prepared.ctx, prepared.c));
}

// ---------------------------------------------------------------------------------------------------------------
// Add it

/** An accepted pull: where it comes from and the most she agreed to move. */
export interface AcceptedPull {
	readonly fromEnvelopeId: string;
	readonly cents: number;
}

/** A purchase to add, with the pull that was accepted, if any. */
export interface PartnerAddRequest extends SpendRequest {
	readonly pull?: AcceptedPull;
}

/** Write it, show a changed answer instead, or show problems. */
export type PartnerAddResult =
	/** Write the plan: the entry, and the move when a pull was accepted. */
	| { readonly kind: "write"; readonly plan: AddPlan; readonly message: string }
	/** Things changed since the check: nothing is written, here is the new answer. */
	| { readonly kind: "changed"; readonly message: string; readonly check: PartnerCheckAnswer }
	| { readonly kind: "problem"; readonly problems: readonly string[] };

const ENVELOPES_CHANGED = "The envelopes changed since you checked. Here is the new answer.";
const BUDGET_CHANGED = "The budget changed since you checked. Here is the new answer.";

function written(ctx: Context, plan: AddPlan): PartnerAddResult {
	const { entry } = plan;
	const envelope = ctx.snapshot.ledger.envelopes.find((x) => x.id === entry.envelopeId);
	return {
		kind: "write",
		plan,
		message:
			`Added ${formatMoney(-entry.amountCents)}${taxWords(plan.price)} for "${entry.note}" on ${formatDay(entry.date)}` +
			(envelope === undefined ? "" : ` to ${nameOf(ctx, envelope)}`) +
			(plan.move === undefined
				? "."
				: `, and moved ${formatMoney(plan.move.cents)} from ${nameById(ctx, plan.move.from)}.`),
	};
}

/**
 * Add it. Without a pull: write the entry, whatever the answer was (after a No it's "Log it anyway", and stale
 * numbers still log). With an accepted pull: check again first. Only the part beyond what's left plus the pull goes
 * through cash flow, so a pull that covers the shortfall stands or falls on its source: the envelope must still be
 * over this week, the source must still have the shortfall alone, and the shortfall must be no more than she agreed
 * to move. Otherwise nothing is written and the new answer comes back, worded by what changed. A pull is never
 * written on stale numbers.
 */
export function partnerAdd(
	snapshot: PartnerSnapshot,
	request: PartnerAddRequest,
	now: Date,
): PartnerAddResult {
	const prepared = prepare(snapshot, request, now);
	if ("ok" in prepared) return { kind: "problem", problems: prepared.problems };
	const { ctx, c } = prepared;
	const e = evaluateWith(ctx, c);
	const answer = answerOf(e);
	if (answer.addProblems.length > 0) return { kind: "problem", problems: answer.addProblems };
	const pull = request.pull;
	// Add it with no pull is also what "No thanks" to a pull offer does: the entry alone.
	if (pull === undefined) return written(ctx, planOf(ctx, c, e.tags));
	if (!Number.isSafeInteger(pull.cents) || pull.cents <= 0) {
		return { kind: "problem", problems: ["The pull amount isn't valid. Check again."] };
	}
	if (e.envelope === undefined) return { kind: "problem", problems: ["A pull needs an envelope."] };
	if (answer.stale) {
		return {
			kind: "changed",
			message: "Numbers may be out of date, so nothing was moved or added.",
			check: answer,
		};
	}
	const { check } = e.envelope;
	// No longer over: no pull is needed, the entry goes in by itself.
	if (check.status === "ok") return written(ctx, planOf(ctx, c, e.tags));
	const source =
		check.status === "over" ? check.pulls.find((s) => s.envelopeId === pull.fromEnvelopeId) : undefined;
	const withPull = evaluateWith(ctx, c, pull.cents);
	if (
		check.status !== "over" ||
		source === undefined ||
		!pullStillCovers(source, check.shortfall) ||
		check.shortfall > pull.cents ||
		withPull.cash.status !== "yes"
	) {
		const cashFlow = answer.answer === "ask" || answer.answer === "no" || answer.answer === "unknown";
		return { kind: "changed", message: cashFlow ? BUDGET_CHANGED : ENVELOPES_CHANGED, check: answer };
	}
	const from = nameById(ctx, source.envelopeId);
	const move = pullMove(ctx, source.envelopeId, check.envelopeId, check.shortfall);
	return written(ctx, planOf(ctx, c, e.tags, { move, from }));
}

/**
 * The checks and the write plan for adding one transaction, charge (money out) or income (money in), with each problem
 * on the field it belongs to (the Ledger's add form). These are the checks of {@link partnerAdd} (an amount over zero and
 * under the cap, a note, a day in range, an envelope that covers it, tags that agree) with no spend check and no pull; the
 * charge's plan is the one `partnerAdd` writes. Income takes an envelope only when it is a fund (MR-135); its entry has no other parts. The entry's owner is the person adding it unless the note has an owner tag. A missing amount (`undefined`) is the
 * caller's to report: everything else is still checked, and there is no plan.
 */
export function addDraft(
	snapshot: PartnerSnapshot,
	request: AddDraftRequest,
	now: Date,
	income: boolean,
):
	| { readonly ok: false; readonly problems: readonly AddProblem[] }
	| { readonly ok: true; readonly plan: AddPlan } {
	const ctx = contextOf(snapshot, now);
	const c = clean(ctx, request);
	const problems: AddProblem[] = "problems" in c ? [...c.problems] : [];
	if (income && !("problems" in c) && c.envelope !== undefined && !isFund(c.envelope)) {
		problems.push({ field: "envelope", message: INCOME_FUND_ONLY });
	}
	// With a bad field the tags can't be read against its envelope; the note's own checks still can.
	const note = request.note.replace(/\s+/g, " ").trim();
	const tags = "problems" in c ? undefined : readTags(ctx, c, income);
	if (note === "") problems.push({ field: "note", message: NOTE_REQUIRED });
	for (const message of tags?.problems ?? []) problems.push({ field: "note", message });
	if ("problems" in c || problems.length > 0 || tags === undefined) return { ok: false, problems };
	return { ok: true, plan: planOf(ctx, c, tags, undefined, income) };
}

// ---------------------------------------------------------------------------------------------------------------
// Needs a note

/** Says what a payment that needed a note was for. */
export interface SaveNoteRequest {
	readonly entryId: string;
	/** The signed amount the row showed: the entry must still hold exactly this. */
	readonly amountCents: number;
	/** What the payment was for. */
	readonly text: string;
}

/** The note saved, or why not. */
export type SaveNoteResult =
	| { readonly kind: "saved"; readonly entryId: string; readonly note: string; readonly message: string }
	| { readonly kind: "problem"; readonly problems: readonly string[] };

/**
 * Saves what a Venmo payment was for: the note becomes "<App> - <what>" with the entry's tags kept. Only the
 * member adds these (Venmo is Partner's); the admin is told who does. The entry must still hold the same amount and
 * still need a note (someone may have changed it). Nothing but the note is ever written, so a payment the bank
 * has already posted and confirmed takes a note too: its amount, day and status stay as they are.
 */
export function partnerSaveNote(
	snapshot: PartnerSnapshot,
	request: SaveNoteRequest,
	now: Date,
): SaveNoteResult {
	const ctx = contextOf(snapshot, now);
	if (ctx.viewer.id === ctx.admin.id) {
		const member = snapshot.people.find((p) => p.role === "member");
		return {
			kind: "problem",
			problems: [`Venmo notes are added by ${member?.name ?? "the household's member"}.`],
		};
	}
	const entry = snapshot.ledger.entries.find((x) => x.id === request.entryId);
	const row = needsNoteRows(entry === undefined ? [] : [entry], ctx.today).at(0);
	if (entry === undefined || row === undefined || entry.amountCents !== request.amountCents) {
		return { kind: "problem", problems: ["That payment changed or already has a note. Reload the page."] };
	}
	const written = paymentNote(entry.note, request.text, snapshot.tagVocabulary);
	if ("problem" in written) return { kind: "problem", problems: [written.problem] };
	const tags = readNoteTags(written.note, Math.abs(entry.amountCents), snapshot.tagVocabulary);
	const problems = [...tags.splitProblems, ...tags.ownerProblems].map((p) => `The note's tags: ${p}.`);
	if (problems.length > 0 || needsPaymentNote(written.note)) {
		return {
			kind: "problem",
			problems: problems.length > 0 ? problems : ["Say what it was for, in a few words."],
		};
	}
	return { kind: "saved", entryId: entry.id, note: written.note, message: `Saved: ${written.note}` };
}

// ---------------------------------------------------------------------------------------------------------------
// Moving money between envelopes

/** What a move says on stale numbers (the form says it before sending; core says it again when it is sent). */
export const MOVE_STALE = "Numbers may be out of date, so nothing was moved.";

/** Money to move between two weekly envelopes this week (MR-051). */
export interface MoveRequest {
	readonly fromEnvelopeId: string;
	readonly toEnvelopeId: string;
	readonly cents: number;
}

/** The move to write, or why not. */
export type MoveResult =
	| { readonly kind: "write"; readonly move: EnvelopeMove; readonly message: string }
	| { readonly kind: "problem"; readonly problems: readonly string[] };

/**
 * Moves money between two weekly envelopes in this week: both must be open weekly envelopes she can see, the
 * move must pass the envelope rules, and the source must still have that much left. Not on stale numbers.
 */
export function partnerMove(snapshot: PartnerSnapshot, request: MoveRequest, now: Date): MoveResult {
	const ctx = contextOf(snapshot, now);
	// Like a pull, a move is never written on numbers that may be out of date.
	if (ctx.freshness.stale) return { kind: "problem", problems: [MOVE_STALE] };
	const { envelopes } = snapshot.ledger;
	const from = findUsable(ctx, request.fromEnvelopeId);
	const to = findUsable(ctx, request.toEnvelopeId);
	if (from === undefined || to === undefined) {
		return { kind: "problem", problems: ["Pick two of the envelopes."] };
	}
	const move: EnvelopeMove = {
		periodStart: envelopeWeek(ctx.today).start,
		from: from.id,
		to: to.id,
		cents: request.cents,
		by: ctx.viewer.id,
		madeOn: ctx.today,
	};
	// A weekly envelope closed for the week holds nothing back: no move into it or out of it, even from a stale tab (MR-184).
	const problems = [...moveProblems(move, envelopes), ...closedMoveProblems(move, envelopes)];
	if (problems.length > 0) return { kind: "problem", problems: problems.map(sentence) };
	const source = summaryOf(ctx, from, ctx.today);
	if (source === undefined || !pullStillCovers(source, request.cents)) {
		return { kind: "problem", problems: [`${nameOf(ctx, from)} doesn't have that much left.`] };
	}
	return {
		kind: "write",
		move,
		message: `Moved ${formatMoney(request.cents)} from ${nameOf(ctx, from)} to ${nameOf(ctx, to)}.`,
	};
}

const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
