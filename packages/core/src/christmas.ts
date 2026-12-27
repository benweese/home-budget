/**
 * Christmas (MR-491 to MR-498): a gift list for each season (a year), what the household meant to spend by buyer and what it has spent,
 * the days left and how many gifts are bought. Pure: the rows, today and the viewer come in; nothing is written here. The Worker stores
 * what a check passes (`christmasSaveCheck`, `christmasRemoveCheck`, `christmasBudgetCheck`, `christmasCloseCheck`), and the page draws
 * `christmasPage`.
 *
 * - A **gift** has a recipient (a name the household types) and an item. Everything else is optional: web links, a planned price (its
 *   budget), a real price, a buyer (from the admin's list, `christmas-buyers.ts`), a store, a note, a fund for a Fund gift; and it is
 *   ticked bought (with its day), wrapped and sent.
 * - A buyer may have a Ledger tag (`christmas-tags.ts`): spent is then the larger of the bought
 *   gifts and the tagged lines, so a gift and its charge never count twice.
 * - **People** can be listed with no gifts yet (`christmas-lists.ts`).
 * - A season's **budget** is one amount per buyer. What was spent is the price of the purchased gifts of that buyer.
 * - **Closing** a season makes it read-only: gifts not bought are archived, bought ones stay. Nothing is ever deleted.
 */

import { compareDates, daysBetween, dateInZone, isIsoDate, parseIsoDate, type IsoDate } from "./dates.ts";
import { centsInputText, formatDay, formatMoney, formatTime, parseAmountText } from "./format.ts";
import { christmasLinkHost, christmasLinks } from "./christmas-links.ts";
import {
	buyerLabel,
	christmasBuyerBasis,
	type ChristmasBuyer,
	type ChristmasBuyerInfo,
} from "./christmas-buyers.ts";
import {
	cardEntryOf,
	christmasEntryBasis,
	planEntryOf,
	type ChristmasCard,
	type ChristmasDelivery,
	type ChristmasEntryOf,
	type ChristmasPerson,
	type ChristmasPlanItem,
} from "./christmas-entry.ts";
import { plainText, tidyChristmasText } from "./christmas-text.ts";

export { tidyChristmasText };

/** Longest recipient name on a gift. */
export const CHRISTMAS_RECIPIENT_MAX = 60;
/** Longest gift description. */
export const CHRISTMAS_ITEM_MAX = 120;
/** Longest note on a gift. */
export const CHRISTMAS_NOTE_MAX = 200;
/** Longest store name on a gift. */
export const CHRISTMAS_STORE_MAX = 60;
/** The most one gift or one budget may be: $1,000,000.00. */
export const CHRISTMAS_MAX_CENTS = 100_000_000;
/** How many gifts one season may hold (removed and archived ones not counted). */
export const CHRISTMAS_MAX_GIFTS = 300;
/** The years a season may have. */
export const CHRISTMAS_FIRST_YEAR = 2020;
/** The latest season a request may name. */
export const CHRISTMAS_LAST_YEAR = 2100;

/** Whether a value is a season year the app accepts. */
export const isChristmasYear = (value: unknown): value is number =>
	typeof value === "number" &&
	Number.isInteger(value) &&
	value >= CHRISTMAS_FIRST_YEAR &&
	value <= CHRISTMAS_LAST_YEAR;

// ---------------------------------------------------------------------------------------------------------------
// The days

/** The day Christmas falls on in `year`. */
export const christmasDay = (year: number): IsoDate => parseIsoDate(`${String(year)}-12-25`);

/** The Christmas that is next: this year's until the day is over, then next year's. Christmas Day itself is still this year's. */
export function upcomingChristmasYear(today: IsoDate): number {
	const year = Number(today.slice(0, 4));
	return compareDates(today, christmasDay(year)) <= 0 ? year : year + 1;
}

/** Whole days from `today` to the next Christmas (0 on the day). A leap day in between counts, because the days are counted on dates. */
export const daysUntilChristmas = (today: IsoDate): number =>
	daysBetween(today, christmasDay(upcomingChristmasYear(today)));

/** The same, for a moment in time on the household's clock: the only place a moment becomes a day here. */
export const daysUntilChristmasAt = (now: Date, timeZone: string): number =>
	daysUntilChristmas(dateInZone(now, timeZone));

/** The countdown line. */
export function daysUntilChristmasText(days: number): string {
	if (days === 0) return "Christmas is today";
	return days === 1 ? "1 day till Christmas" : `${String(days)} days till Christmas`;
}

// ---------------------------------------------------------------------------------------------------------------
// The rows

/** A gift as the Worker reads it. */
export interface ChristmasGift {
	readonly id: string;
	readonly year: number;
	readonly recipient: string;
	readonly item: string;
	/** Web addresses (http or https) of where to find it. */
	readonly links: readonly string[];
	/** What it is planned to cost, its budget (above 0). */
	readonly plannedCents?: number;
	/** What it really cost, once known. */
	readonly actualCents?: number;
	/** Who is buying it; none until decided. */
	readonly buyer?: ChristmasBuyer;
	readonly store?: string;
	/** The day it was bought. Present exactly when the gift is purchased. */
	readonly purchasedOn?: IsoDate;
	readonly wrapped: boolean;
	readonly sent: boolean;
	readonly note?: string;
	/** The fund envelope a Fund gift is paid from: the real id, or an opaque one when the viewer may not see that fund. */
	readonly fundId?: string;
	/** The fund's name as the viewer may read it. */
	readonly fundName?: string;
	/** Removed, or archived when the season was closed. */
	readonly archived: boolean;
}

/** What one buyer is planned to spend in a season. */
export interface ChristmasBudget {
	readonly buyer: ChristmasBuyer;
	readonly cents: number;
}

/** A fund a gift may name. */
export interface ChristmasFund {
	readonly id: string;
	readonly name: string;
}

/** What the page reads: one season and who is looking. */
export interface ChristmasData {
	readonly today: IsoDate;
	readonly year: number;
	/** Every year that has a season, newest first, including the upcoming one. */
	readonly years: readonly number[];
	/** The day the season was closed; none while it is open. */
	readonly closedOn?: IsoDate;
	readonly gifts: readonly ChristmasGift[];
	/** People listed by name, with or without gifts. */
	readonly people: readonly ChristmasPerson[];
	/** The card list, the same in every year. */
	readonly cards: readonly ChristmasCard[];
	/** This season's December plans. */
	readonly plans: readonly ChristmasPlanItem[];
	readonly budgets: readonly ChristmasBudget[];
	/** The fund envelopes a Fund gift may use. */
	readonly funds: readonly ChristmasFund[];
	/** The buyer list in its own order, removed buyers included (MR-580). */
	readonly buyers: readonly ChristmasBuyerInfo[];
	/** What the Ledger's tagged lines add up to in this year, for each buyer that has a tag (MR-532). */
	readonly tagged?: Readonly<Record<string, number>>;
	readonly viewerRole: "admin" | "member";
}

/** What counts as spent for a purchased gift: its real price when known, else the planned one, else nothing. */
export const giftCostCents = (gift: ChristmasGift): number => gift.actualCents ?? gift.plannedCents ?? 0;

/** The planned price against the real one, in words; none until both are known. */
export function christmasDifference(gift: ChristmasGift): string | undefined {
	if (gift.plannedCents === undefined || gift.actualCents === undefined) return undefined;
	const under = gift.plannedCents - gift.actualCents;
	if (under === 0) return "Right on budget";
	return under < 0 ? `Over by ${formatMoney(-under)}` : `Under by ${formatMoney(under)}`;
}

/** A gift counts as bought once it has a purchase date. */
export const isPurchased = (gift: ChristmasGift): boolean => gift.purchasedOn !== undefined;

/** The gifts that count: not removed and not archived. */
export const activeGifts = (gifts: readonly ChristmasGift[]): ChristmasGift[] =>
	gifts.filter((gift) => !gift.archived);

// ---------------------------------------------------------------------------------------------------------------
// The form

/** The gift form's fields that can carry an error. */
export type ChristmasField =
	| "recipient"
	| "item"
	| "links"
	| "note"
	| "buyer"
	| "fund"
	| "store"
	| "planned"
	| "purchased"
	| "date"
	| "actual"
	| "wrapped"
	| "sent";

/** The fields in the order the form shows them: the first with a mistake gets focus. */
export const CHRISTMAS_FIELD_ORDER = [
	"recipient",
	"item",
	"links",
	"note",
	"buyer",
	"fund",
	"store",
	"planned",
	"purchased",
	"date",
	"actual",
	"wrapped",
	"sent",
] as const satisfies readonly ChristmasField[];

/** One message per gift form field that has a mistake. */
export type ChristmasErrors = Readonly<Partial<Record<ChristmasField, string>>>;

/** What was typed. `id` and `basis` are set when changing a gift. */
export interface ChristmasFormInput {
	readonly id?: string;
	readonly basis?: string;
	readonly recipient: string;
	readonly item: string;
	/** One web address a line. */
	readonly linksText: string;
	readonly plannedText: string;
	readonly buyer: ChristmasBuyer;
	readonly store: string;
	readonly wrapped: boolean;
	readonly sent: boolean;
	/** The fund envelope's id, or "" for none. */
	readonly fundId: string;
	readonly purchased: boolean;
	/** The day bought as YYYY-MM-DD, or "" (a bought gift with no day is bought today). */
	readonly date: string;
	readonly actualText: string;
	readonly note: string;
}

/** The write: a gift's fields, tidied. `id` and `basis` name the gift to change (none = a new one). */
export interface ChristmasSaveRequest {
	readonly id?: string;
	readonly basis?: string;
	readonly year: number;
	readonly recipient: string;
	readonly item: string;
	readonly links: readonly string[];
	readonly plannedCents: number | null;
	readonly actualCents: number | null;
	readonly buyer: ChristmasBuyer | null;
	readonly store: string | null;
	readonly purchasedOn: IsoDate | null;
	readonly wrapped: boolean;
	readonly sent: boolean;
	readonly note: string | null;
	readonly fundId: string | null;
}

/** The fields a save changes, as the Worker stores and compares them. */
export type ChristmasFields = Omit<ChristmasSaveRequest, "id" | "basis">;

/** The empty form for a new gift. */
export const christmasBlankForm = (): ChristmasFormInput => ({
	recipient: "",
	item: "",
	linksText: "",
	plannedText: "",
	buyer: "",
	store: "",
	wrapped: false,
	sent: false,
	fundId: "",
	purchased: false,
	date: "",
	actualText: "",
	note: "",
});

/** A stored gift as the fields a save compares, with `null` for what isn't set. */
export const christmasFieldsOf = (gift: ChristmasGift): ChristmasFields => ({
	year: gift.year,
	recipient: gift.recipient,
	item: gift.item,
	links: gift.links,
	plannedCents: gift.plannedCents ?? null,
	actualCents: gift.actualCents ?? null,
	buyer: gift.buyer ?? null,
	store: gift.store ?? null,
	purchasedOn: gift.purchasedOn ?? null,
	wrapped: gift.wrapped,
	sent: gift.sent,
	note: gift.note ?? null,
	fundId: gift.fundId ?? null,
});

/** What a page read: it changes when any field does, so a save from a page that is out of date is refused. */
export const christmasBasis = (gift: ChristmasGift): string => fieldsKey(christmasFieldsOf(gift));

/** A stored gift put back into the form, with the basis that lets a stale save be refused. */
export const christmasFormFor = (gift: ChristmasGift): ChristmasFormInput => ({
	id: gift.id,
	basis: christmasBasis(gift),
	recipient: gift.recipient,
	item: gift.item,
	linksText: gift.links.join("\n"),
	plannedText: gift.plannedCents === undefined ? "" : centsInputText(gift.plannedCents),
	buyer: gift.buyer ?? "",
	store: gift.store ?? "",
	wrapped: gift.wrapped,
	sent: gift.sent,
	fundId: gift.fundId ?? "",
	purchased: gift.purchasedOn !== undefined,
	date: gift.purchasedOn ?? "",
	actualText: gift.actualCents === undefined ? "" : centsInputText(gift.actualCents),
	note: gift.note ?? "",
});

/** A typed gift turned into a request, or the errors by field. */
export type ChristmasFormCheck =
	| { readonly ok: true; readonly request: ChristmasSaveRequest }
	| { readonly ok: false; readonly errors: ChristmasErrors; readonly first: ChristmasField };

const firstOf = (errors: ChristmasErrors): ChristmasField =>
	CHRISTMAS_FIELD_ORDER.find((field) => field in errors) ?? "recipient";

/** A typed price: above $0.00 and at most {@link CHRISTMAS_MAX_CENTS}. */
function priceOf(text: string, empty: string): { readonly cents: number } | { readonly problem: string } {
	if (text.trim() === "") return { problem: empty };
	const parsed = parseAmountText(text);
	if ("problem" in parsed) return parsed;
	if (parsed.cents <= 0) return { problem: "Enter more than $0.00." };
	if (parsed.cents > CHRISTMAS_MAX_CENTS) return { problem: "The most is $1,000,000.00." };
	return parsed;
}

/**
 * Checks the fields of a gift: the one place the rules of a gift live, run by the page on what was typed and again by the Worker on what it
 * got. Each mistake is on its own field, in the form's order.
 */
export function christmasFormCheck(
	input: ChristmasFormInput,
	year: number,
	today: IsoDate,
): ChristmasFormCheck {
	const errors: Partial<Record<ChristmasField, string>> = {};
	const recipient = plainText(input.recipient, CHRISTMAS_RECIPIENT_MAX, "Enter who the gift is for.");
	if ("problem" in recipient) errors.recipient = recipient.problem;
	const item = plainText(input.item, CHRISTMAS_ITEM_MAX, "Enter what the gift is.");
	if ("problem" in item) errors.item = item.problem;
	const links = christmasLinks(input.linksText);
	if ("problem" in links) errors.links = links.problem;
	let plannedCents: number | null = null;
	if (input.plannedText.trim() !== "") {
		const planned = priceOf(input.plannedText, "");
		if ("problem" in planned) errors.planned = planned.problem;
		else plannedCents = planned.cents;
	}
	let store: string | null = null;
	if (input.store.trim() !== "") {
		const checked = plainText(input.store, CHRISTMAS_STORE_MAX, "");
		if ("problem" in checked) errors.store = checked.problem;
		else store = checked.text;
	}
	if (input.fundId !== "" && input.buyer !== "fund") errors.fund = "Only a Fund gift is paid from a fund.";

	let purchasedOn: IsoDate | null = null;
	if (input.purchased) {
		const day = input.date.trim() === "" ? today : input.date.trim();
		if (!isIsoDate(day)) errors.date = "Pick a real day.";
		else if (compareDates(day, today) > 0) errors.date = "Pick today or an earlier day.";
		else purchasedOn = day;
	}
	let actualCents: number | null = null;
	if (input.actualText.trim() !== "") {
		if (!input.purchased) errors.actual = "Tick purchased before adding what it cost.";
		else {
			const actual = priceOf(input.actualText, "");
			if ("problem" in actual) errors.actual = actual.problem;
			else actualCents = actual.cents;
		}
	}
	let note: string | null = null;
	if (input.note.trim() !== "") {
		const checked = plainText(input.note, CHRISTMAS_NOTE_MAX, "");
		if ("problem" in checked) errors.note = checked.problem;
		else note = checked.text;
	}
	if (Object.keys(errors).length > 0) return { ok: false, errors, first: firstOf(errors) };
	if ("problem" in recipient || "problem" in item || "problem" in links || !isChristmasYear(year)) {
		return { ok: false, errors: { recipient: "Check the gift and try again." }, first: "recipient" };
	}
	return {
		ok: true,
		request: {
			...(input.id === undefined ? {} : { id: input.id }),
			...(input.basis === undefined ? {} : { basis: input.basis }),
			year,
			recipient: recipient.text,
			item: item.text,
			links: links.links,
			plannedCents,
			actualCents,
			buyer: input.buyer === "" ? null : input.buyer,
			store,
			purchasedOn,
			wrapped: input.wrapped,
			sent: input.sent,
			note,
			fundId: input.fundId === "" ? null : input.fundId,
		},
	};
}

/** Which of a gift's ticks a press changes. */
export type ChristmasTick = "bought" | "wrapped" | "sent";

/** The request a tick makes: the gift as it is, that one box set (bought dates it today; unticking it forgets the real price). */
export function christmasTickRequest(
	gift: ChristmasGift,
	tick: ChristmasTick,
	on: boolean,
	today: IsoDate,
): ChristmasSaveRequest {
	const fields = christmasFieldsOf(gift);
	return {
		id: gift.id,
		basis: christmasBasis(gift),
		...fields,
		...(tick === "bought"
			? {
					purchasedOn: on ? (gift.purchasedOn ?? today) : null,
					actualCents: on ? fields.actualCents : null,
				}
			: { [tick]: on }),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The checks the Worker runs on its own rows

/** Refuses a gift change made from an out-of-date page. */
export const CHRISTMAS_STALE_WORDS = "That gift changed since you opened the page. Reload it and try again.";
/** Refuses a change to a gift that is no longer listed. */
export const CHRISTMAS_GONE_WORDS = "That gift isn't on the list any more.";
/** Refuses any change to a closed season. */
export const CHRISTMAS_CLOSED_WORDS = "This year is closed, so its list can't be changed.";
/** Refuses a new gift once the season is full. */
export const CHRISTMAS_FULL_WORDS = `A year holds at most ${String(CHRISTMAS_MAX_GIFTS)} gifts. Remove one first.`;
/** Refuses a buyer who isn't on the list. */
export const CHRISTMAS_BUYER_WORDS = "That buyer isn't on the list. Pick another or leave it blank.";
/** Refuses a fund that isn't offered. */
export const CHRISTMAS_FUND_WORDS = "That fund isn't there. Pick another or leave it blank.";

/** What saving a gift will write. */
export type ChristmasPlan =
	| { readonly kind: "create"; readonly fields: ChristmasFields }
	| {
			readonly kind: "edit";
			readonly id: string;
			readonly before: ChristmasFields;
			readonly fields: ChristmasFields;
	  }
	| { readonly kind: "same"; readonly id: string };

/** A gift save that may be written, or why not. */
export type ChristmasSaveCheck =
	| { readonly ok: true; readonly plan: ChristmasPlan }
	| {
			readonly ok: false;
			readonly kind: "refused";
			readonly errors: ChristmasErrors;
			readonly first: ChristmasField;
	  }
	| { readonly ok: false; readonly kind: "stale" | "gone" | "closed" | "full"; readonly message: string };

/** The fields in one fixed order, so two copies compare by value whatever order their keys were built in. */
const fieldsKey = (f: ChristmasFields): string =>
	JSON.stringify([
		f.year,
		f.recipient,
		f.item,
		f.links,
		f.plannedCents,
		f.actualCents,
		f.buyer,
		f.store,
		f.purchasedOn,
		f.wrapped,
		f.sent,
		f.note,
		f.fundId,
	]);

const sameFields = (a: ChristmasFields, b: ChristmasFields): boolean => fieldsKey(a) === fieldsKey(b);

/** What a season looks like to a check: its year, whether it is closed, the gifts of that year (archived included). */
export interface ChristmasSeasonRows {
	readonly year: number;
	readonly closed: boolean;
	readonly gifts: readonly ChristmasGift[];
}

/**
 * A stored gift as the person asking reads it (a fund they may not see has another id there). A page's basis was made from that, so it is
 * checked against that; what is written is still the stored gift.
 */
export type ChristmasSeenAs = (gift: ChristmasGift) => ChristmasGift;

const asStored: ChristmasSeenAs = (gift) => gift;

/**
 * Decides a save on the Worker's own rows: the fields again (a person's page may be old or wrong), the season open, the gift there and
 * as the page read it, the list below its limit, and a fund the viewer may use (or the one the gift already has).
 */
export function christmasSaveCheck(
	season: ChristmasSeasonRows,
	fundIds: ReadonlySet<string>,
	/** The buyers on the list now (MR-581). */
	buyerIds: ReadonlySet<ChristmasBuyer>,
	request: ChristmasSaveRequest,
	today: IsoDate,
	seenAs: ChristmasSeenAs = asStored,
): ChristmasSaveCheck {
	if (request.year !== season.year) {
		return { ok: false, kind: "gone", message: CHRISTMAS_GONE_WORDS };
	}
	// Each link is one address: a space inside one would be read as two.
	if (request.links.some((link) => /\s/.test(link))) {
		const links = "Paste one web address on each line, with no spaces.";
		return { ok: false, kind: "refused", errors: { links }, first: "links" };
	}
	const checked = christmasFormCheck(
		{
			recipient: request.recipient,
			item: request.item,
			linksText: request.links.join("\n"),
			plannedText: request.plannedCents === null ? "" : centsInputText(request.plannedCents),
			buyer: request.buyer ?? "",
			store: request.store ?? "",
			wrapped: request.wrapped,
			sent: request.sent,
			fundId: request.fundId ?? "",
			purchased: request.purchasedOn !== null,
			date: request.purchasedOn ?? "",
			actualText: request.actualCents === null ? "" : centsInputText(request.actualCents),
			note: request.note ?? "",
		},
		season.year,
		today,
	);
	if (!checked.ok) return { ok: false, kind: "refused", errors: checked.errors, first: checked.first };
	const r = checked.request;
	const tidy: ChristmasFields = {
		year: season.year,
		recipient: r.recipient,
		item: r.item,
		links: r.links,
		plannedCents: r.plannedCents,
		actualCents: r.actualCents,
		buyer: r.buyer,
		store: r.store,
		purchasedOn: r.purchasedOn,
		wrapped: r.wrapped,
		sent: r.sent,
		note: r.note,
		fundId: r.fundId,
	};
	if (season.closed) return { ok: false, kind: "closed", message: CHRISTMAS_CLOSED_WORDS };
	const stored = request.id === undefined ? undefined : season.gifts.find((g) => g.id === request.id);
	if (request.id !== undefined && (stored === undefined || stored.archived)) {
		return { ok: false, kind: "gone", message: CHRISTMAS_GONE_WORDS };
	}
	// A gift keeps a removed buyer it already has; nothing else takes one.
	if (tidy.buyer !== null && !buyerIds.has(tidy.buyer) && stored?.buyer !== tidy.buyer) {
		return { ok: false, kind: "refused", errors: { buyer: CHRISTMAS_BUYER_WORDS }, first: "buyer" };
	}
	if (tidy.fundId !== null && !fundIds.has(tidy.fundId) && stored?.fundId !== tidy.fundId) {
		return { ok: false, kind: "refused", errors: { fund: CHRISTMAS_FUND_WORDS }, first: "fund" };
	}
	if (stored !== undefined) {
		if (request.basis !== christmasBasis(seenAs(stored))) {
			return { ok: false, kind: "stale", message: CHRISTMAS_STALE_WORDS };
		}
		const before = christmasFieldsOf(stored);
		if (sameFields(before, tidy)) return { ok: true, plan: { kind: "same", id: stored.id } };
		return { ok: true, plan: { kind: "edit", id: stored.id, before, fields: tidy } };
	}
	if (activeGifts(season.gifts).length >= CHRISTMAS_MAX_GIFTS) {
		return { ok: false, kind: "full", message: CHRISTMAS_FULL_WORDS };
	}
	return { ok: true, plan: { kind: "create", fields: tidy } };
}

/** A request to remove one gift, naming the version the page read. */
export interface ChristmasRemoveRequest {
	readonly id: string;
	readonly basis: string;
}

/** Whether a gift may be removed, or why not. */
export type ChristmasRemoveCheck =
	| { readonly ok: true; readonly before: ChristmasFields }
	| { readonly ok: false; readonly kind: "stale" | "gone" | "closed"; readonly message: string };

/** Removes (archives) a gift: only from an open season, only a gift that is there and as the page read it. */
export function christmasRemoveCheck(
	season: ChristmasSeasonRows,
	request: ChristmasRemoveRequest,
	seenAs: ChristmasSeenAs = asStored,
): ChristmasRemoveCheck {
	const stored = season.gifts.find((g) => g.id === request.id);
	if (stored === undefined || stored.archived) {
		return { ok: false, kind: "gone", message: CHRISTMAS_GONE_WORDS };
	}
	if (season.closed) return { ok: false, kind: "closed", message: CHRISTMAS_CLOSED_WORDS };
	if (request.basis !== christmasBasis(seenAs(stored))) {
		return { ok: false, kind: "stale", message: CHRISTMAS_STALE_WORDS };
	}
	return { ok: true, before: christmasFieldsOf(stored) };
}

// ---------------------------------------------------------------------------------------------------------------
// Budgets

/** Whether a budget may be saved, and whether it changes anything. */
export type ChristmasBudgetCheck =
	| { readonly ok: true; readonly same: boolean }
	| { readonly ok: false; readonly kind: "refused" | "closed"; readonly message: string };

/** A typed budget read as cents, or the problem to show. */
export type BudgetText = { readonly cents: number } | { readonly problem: string };

/** A budget as typed: $0.00 is allowed (nothing planned for that buyer), and a blank is not. */
export function christmasBudgetText(text: string): BudgetText {
	if (text.trim() === "") return { problem: "Enter a budget, like 300.00, or 0 for none." };
	const parsed = parseAmountText(text);
	if ("problem" in parsed) return parsed;
	if (parsed.cents > CHRISTMAS_MAX_CENTS) return { problem: "The most is $1,000,000.00." };
	return parsed;
}

/** Decides a budget write: an open season, a buyer on the list and an amount in range. `same` when it is the amount already saved. */
export function christmasBudgetCheck(
	season: Pick<ChristmasSeasonRows, "year" | "closed">,
	budgets: readonly ChristmasBudget[],
	buyerIds: ReadonlySet<ChristmasBuyer>,
	buyer: ChristmasBuyer,
	cents: number,
): ChristmasBudgetCheck {
	if (season.closed) return { ok: false, kind: "closed", message: CHRISTMAS_CLOSED_WORDS };
	if (!buyerIds.has(buyer)) return { ok: false, kind: "refused", message: CHRISTMAS_BUYER_WORDS };
	if (!Number.isSafeInteger(cents) || cents < 0 || cents > CHRISTMAS_MAX_CENTS) {
		return { ok: false, kind: "refused", message: "The budget is between $0.00 and $1,000,000.00." };
	}
	return { ok: true, same: budgets.find((b) => b.buyer === buyer)?.cents === cents };
}

// ---------------------------------------------------------------------------------------------------------------
// Closing a season

/** What closing a season will archive, or why it can't close. */
export type ChristmasCloseCheck =
	| {
			readonly ok: true;
			/** The unpurchased gifts that are archived. */
			readonly archiveIds: readonly string[];
			readonly keptCount: number;
			readonly archivedCount: number;
			readonly words: string;
	  }
	| { readonly ok: false; readonly kind: "closed"; readonly message: string };

const gifts = (n: number): string => `${String(n)} ${n === 1 ? "gift" : "gifts"}`;

/** Closing is the admin's (the route checks the role first). Purchased gifts are kept; the ones not bought are archived. */
export function christmasCloseCheck(season: ChristmasSeasonRows): ChristmasCloseCheck {
	if (season.closed) return { ok: false, kind: "closed", message: CHRISTMAS_CLOSED_WORDS };
	const live = activeGifts(season.gifts);
	const kept = live.filter(isPurchased);
	const archive = live.filter((g) => !isPurchased(g));
	return {
		ok: true,
		archiveIds: archive.map((g) => g.id),
		keptCount: kept.length,
		archivedCount: archive.length,
		words: `${String(season.year)} is wrapped up. ${gifts(kept.length)} bought kept, ${gifts(archive.length)} not bought archived.`,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// What the page shows

/** Where a buyer's spending stands against their budget; "none" without a budget. */
export type CategoryState = "none" | "under" | "on" | "over";

/** One buyer's budget line on the page. */
export interface CategoryRowView {
	readonly buyer: ChristmasBuyer;
	readonly label: string;
	/** No longer on the list: shown only where it has something recorded. */
	readonly removed: boolean;
	/** The budget; none until one is set. */
	readonly budgetCents?: number;
	/** How many gifts this buyer has. */
	readonly giftCount: number;
	/** What the planned prices of all its gifts add up to. */
	readonly plannedCents: number;
	/** What counts as spent: the larger of the bought gifts and the tagged Ledger lines. */
	readonly spentCents: number;
	/** What the purchased gifts cost. */
	readonly boughtCents: number;
	/** What the tagged Ledger lines add up to; none when the buyer has no tag. */
	readonly taggedCents?: number;
	readonly state: CategoryState;
	/** "$120.00 left of $300.00", "Over budget by $20.00 ($320.00 of $300.00)", "No budget set". */
	readonly text: string;
	/** "2 of 3 gifts bought, $80.00 planned in all." */
	readonly detailText: string;
}

/** A bar of a chart: its figure and how long to draw it, as a whole percent of the longest (never 0 for a figure above $0.00). */
export interface ChartBar<K extends string = string> {
	readonly key: K;
	readonly label: string;
	readonly cents: number;
	readonly percent: number;
}

/** The season's totals at the top of the page. */
export interface ChristmasDashboardView {
	/** Only for the Christmas that is next. */
	readonly daysUntil?: number;
	/** The planned prices of all the gifts together. */
	readonly budgetCents: number;
	/** Every buyer's spent, and the bought gifts with no buyer. */
	readonly spentCents: number;
	/** What the bought gifts cost, and what the Ledger's tagged lines add up to (none when no buyer has a tag). */
	readonly boughtCents: number;
	readonly taggedCents?: number;
	/** Budget less spent; below zero when over. */
	readonly leftCents: number;
	readonly over: boolean;
	/** "Left to spend" or "Over budget by", and the figure without its sign. */
	readonly leftLabel: string;
	readonly leftText: string;
	readonly purchasedCount: number;
	readonly wrappedCount: number;
	/** Budget against actual. */
	readonly columns: readonly ChartBar<"budget" | "actual">[];
	/** What was spent by each buyer; gifts with no buyer are a row of their own when they cost something. */
	readonly spending: readonly ChartBar[];
}

/** A gift's web link with the host to show for it. */
export interface GiftLinkView {
	readonly url: string;
	readonly host: string;
}

/** One gift as the page lists it. */
export interface GiftRowView {
	readonly id: string;
	readonly recipient: string;
	readonly item: string;
	readonly links: readonly GiftLinkView[];
	readonly buyer?: ChristmasBuyer;
	/** "Santa", or "No buyer yet". */
	readonly buyerLabel: string;
	readonly store?: string;
	readonly plannedCents?: number;
	readonly actualCents?: number;
	/** What counts if it is bought. */
	readonly costCents: number;
	/** "Over by $6.00" or "Under by $5.00", once both prices are known. */
	readonly differenceText?: string;
	readonly purchased: boolean;
	readonly wrapped: boolean;
	readonly sent: boolean;
	/** "Bought Thu, Dec 3" or "Not bought yet". */
	readonly statusText: string;
	readonly note?: string;
	readonly fundName?: string;
	readonly archived: boolean;
	/** True while the season is open and the gift is on the list. */
	readonly canChange: boolean;
	readonly form: ChristmasFormInput;
}

/** A person added by name, with what's needed to remove them. */
export interface PersonRef {
	readonly id: string;
	readonly basis: string;
}

/** Everyone's gifts grouped by who they are for. */
export interface RecipientGroupView {
	readonly recipient: string;
	readonly gifts: readonly GiftRowView[];
	/** "2 of 3 gifts bought", or "Nothing on this list yet". */
	readonly text: string;
	/** Set when the person was added by name. */
	readonly person?: PersonRef;
	/** A person added by name, with no gifts, in an open year. */
	readonly canRemovePerson: boolean;
}

/** One row of the Christmas card list. */
export interface ChristmasCardRowView {
	readonly id: string;
	readonly name: string;
	readonly delivery: ChristmasDelivery;
	/** "Email" or "Shipping". */
	readonly deliveryLabel: string;
	readonly address?: string;
	/** Who it is from, in words. */
	readonly fromLabel?: string;
	readonly note?: string;
	/** Sent for the Christmas that is next. */
	readonly sent: boolean;
	readonly entry: ChristmasEntryOf<"card">;
	readonly basis: string;
}

/** One December plan. */
export interface ChristmasPlanRowView {
	readonly id: string;
	/** "6:00 PM"; none when no time was given. */
	readonly timeText?: string;
	readonly what: string;
	readonly done: boolean;
	readonly entry: ChristmasEntryOf<"plan">;
	readonly basis: string;
}

/** The plans of one day in December. */
export interface ChristmasPlanDayView {
	readonly day: number;
	/** "Sat, Dec 12". */
	readonly label: string;
	readonly items: readonly ChristmasPlanRowView[];
}

/** A buyer in the admin's buyer list, with the version used to change it. */
export interface ChristmasBuyerRowView extends ChristmasBuyerInfo {
	readonly basis: string;
}

/** One season in the year picker. */
export interface ChristmasYearOption {
	readonly year: number;
	readonly label: string;
}

/** Everything the Christmas page draws for one season and viewer (MR-491). */
export interface ChristmasPageView {
	readonly year: number;
	readonly yearOptions: readonly ChristmasYearOption[];
	readonly closed: boolean;
	/** "Closed Sat, Dec 26. This year is read-only." */
	readonly closedText?: string;
	/** "12 days till Christmas": only for the Christmas that is next. */
	readonly daysText?: string;
	readonly purchasedCount: number;
	readonly totalCount: number;
	/** "3 of 8 gifts bought". */
	readonly progressText: string;
	readonly dashboard: ChristmasDashboardView;
	readonly categories: readonly CategoryRowView[];
	readonly groups: readonly RecipientGroupView[];
	/** The gifts removed or archived: shown apart, read-only. */
	readonly archived: readonly GiftRowView[];
	readonly empty: boolean;
	readonly emptyText: string;
	readonly full: boolean;
	readonly canEdit: boolean;
	readonly canClose: boolean;
	readonly funds: readonly ChristmasFund[];
	readonly cards: { readonly rows: readonly ChristmasCardRowView[]; readonly summary: string };
	readonly plans: {
		readonly days: readonly ChristmasPlanDayView[];
		readonly dayOptions: readonly { readonly day: number; readonly label: string }[];
	};
	/** The buyers a gift or a budget picks from, in the household's words. */
	readonly buyerOptions: readonly { readonly value: ChristmasBuyer; readonly label: string }[];
	/** What the Fund buyer is called. */
	readonly fundBuyerLabel: string;
	/** Every buyer, removed ones too, for the list the admin keeps and the words of a removed buyer still in use. */
	readonly buyers: readonly ChristmasBuyerRowView[];
	/** Only the admin changes the list. A closed year doesn't stop it: the list stands from year to year. */
	readonly canEditBuyers: boolean;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

const sum = (values: readonly number[]): number => values.reduce((total, v) => total + v, 0);

function categoryRow(
	buyer: ChristmasBuyerInfo,
	rows: readonly ChristmasGift[],
	budgetCents: number | undefined,
	taggedCents: number | undefined,
): CategoryRowView {
	const bought = rows.filter(isPurchased);
	const boughtCents = sum(bought.map(giftCostCents));
	const spentCents = Math.max(boughtCents, taggedCents ?? 0);
	const plannedCents = sum(rows.map((g) => g.plannedCents ?? 0));
	let state: CategoryState = "none";
	let text = "No budget set";
	if (budgetCents !== undefined) {
		const left = budgetCents - spentCents;
		if (left < 0) {
			state = "over";
			text = `Over budget by ${formatMoney(-left)} (${formatMoney(spentCents)} of ${formatMoney(budgetCents)})`;
		} else if (left === 0) {
			state = "on";
			text = `Right on budget: ${formatMoney(spentCents)} of ${formatMoney(budgetCents)}`;
		} else {
			state = "under";
			text = `${formatMoney(left)} left of ${formatMoney(budgetCents)}`;
		}
	}
	return {
		buyer: buyer.id,
		label: buyer.name,
		removed: buyer.archived,
		boughtCents,
		...(taggedCents === undefined ? {} : { taggedCents }),
		...(budgetCents === undefined ? {} : { budgetCents }),
		giftCount: rows.length,
		plannedCents,
		spentCents,
		state,
		text,
		detailText: `${String(bought.length)} of ${plural(rows.length, "gift", "gifts")} bought, ${formatMoney(plannedCents)} planned in all.`,
	};
}

/** Each figure as a whole percent of the largest; a figure above $0.00 never draws as nothing. */
function barsOf<K extends string>(
	rows: readonly { readonly key: K; readonly label: string; readonly cents: number }[],
): ChartBar<K>[] {
	const top = Math.max(1, ...rows.map((r) => r.cents));
	return rows.map((r) => ({
		...r,
		percent: r.cents === 0 ? 0 : Math.max(1, Math.round((r.cents * 100) / top)),
	}));
}

function dashboardOf(
	live: readonly ChristmasGift[],
	categories: readonly CategoryRowView[],
	daysUntil: number | undefined,
): ChristmasDashboardView {
	const bought = live.filter(isPurchased);
	const budgetCents = sum(live.map((g) => g.plannedCents ?? 0));
	const nobody = sum(bought.filter((g) => g.buyer === undefined).map(giftCostCents));
	const spentCents = sum(categories.map((c) => c.spentCents)) + nobody;
	const tagged = categories.flatMap((c) => (c.taggedCents === undefined ? [] : [c.taggedCents]));
	const leftCents = budgetCents - spentCents;
	return {
		...(daysUntil === undefined ? {} : { daysUntil }),
		budgetCents,
		spentCents,
		boughtCents: sum(bought.map(giftCostCents)),
		...(tagged.length === 0 ? {} : { taggedCents: sum(tagged) }),
		leftCents,
		over: leftCents < 0,
		leftLabel: leftCents < 0 ? "Over budget by" : "Left to spend",
		leftText: formatMoney(Math.abs(leftCents)),
		purchasedCount: bought.length,
		wrappedCount: live.filter((g) => g.wrapped).length,
		columns: barsOf([
			{ key: "budget", label: "Budget", cents: budgetCents },
			{ key: "actual", label: "Actual", cents: spentCents },
		]),
		spending: barsOf([
			...categories.map((c) => ({ key: c.buyer, label: c.label, cents: c.spentCents })),
			...(nobody === 0 ? [] : [{ key: "none" as const, label: "No buyer yet", cents: nobody }]),
		]),
	};
}

const lower = (text: string): string => text.toLowerCase();
const byText = (a: string, b: string): number => (lower(a) < lower(b) ? -1 : lower(a) > lower(b) ? 1 : 0);

function cardsOf(
	cards: readonly ChristmasCard[],
	upcoming: number,
	buyers: readonly ChristmasBuyerInfo[],
): ChristmasPageView["cards"] {
	const rows = cards
		.toSorted((a, b) => byText(a.name, b.name) || byText(a.id, b.id))
		.map((card): ChristmasCardRowView => {
			const entry = cardEntryOf(card, upcoming);
			return {
				id: card.id,
				name: card.name,
				delivery: card.delivery,
				deliveryLabel: card.delivery === "email" ? "Email" : "Shipping",
				...(card.address === undefined ? {} : { address: card.address }),
				...(card.fromBuyer === undefined ? {} : { fromLabel: buyerLabel(card.fromBuyer, buyers) }),
				...(card.note === undefined ? {} : { note: card.note }),
				sent: entry.sent,
				entry,
				basis: christmasEntryBasis(entry),
			};
		});
	const sent = rows.filter((r) => r.sent).length;
	return {
		rows,
		summary: `${plural(rows.length, "card", "cards")} · ${String(sent)} sent · ${String(rows.length - sent)} to send`,
	};
}

const decemberDay = (year: number, day: number): string =>
	formatDay(parseIsoDate(`${String(year)}-12-${String(day).padStart(2, "0")}`));

/** "18:00" as "6:00 PM". */
const timeText = (time: string): string => formatTime(Number(time.slice(0, 2)), Number(time.slice(3, 5)));

function plansOf(plans: readonly ChristmasPlanItem[], year: number): ChristmasPageView["plans"] {
	// A plan with no time comes after the ones that have one.
	const order = (p: ChristmasPlanItem): string => `${p.time ?? "99:99"} ${p.what.toLowerCase()} ${p.id}`;
	const days = [...new Set(plans.map((p) => p.day))].toSorted((a, b) => a - b);
	return {
		days: days.map((day) => ({
			day,
			label: decemberDay(year, day),
			items: plans
				.filter((p) => p.day === day)
				.toSorted((a, b) => byText(order(a), order(b)))
				.map((plan): ChristmasPlanRowView => {
					const entry = planEntryOf(plan);
					return {
						id: plan.id,
						...(plan.time === undefined ? {} : { timeText: timeText(plan.time) }),
						what: plan.what,
						done: plan.done,
						entry,
						basis: christmasEntryBasis(entry),
					};
				}),
		})),
		dayOptions: Array.from({ length: 31 }, (_, i) => ({ day: i + 1, label: decemberDay(year, i + 1) })),
	};
}

/** Shown while a season has no gifts. */
export const CHRISTMAS_EMPTY_WORDS =
	"Nothing under the tree yet. Add the first gift and the list will start to jingle.";

/** Everything the Christmas page shows for one season, at `data.today`. */
export function christmasPage(data: ChristmasData): ChristmasPageView {
	const { today, year } = data;
	const closed = data.closedOn !== undefined;
	const live = activeGifts(data.gifts);
	const budgetOf = (buyer: ChristmasBuyer): number | undefined =>
		data.budgets.find((b) => b.buyer === buyer)?.cents;
	// A removed buyer keeps its row in a season that has something of its own: a gift, a budget or tagged spending (MR-581).
	const categories = data.buyers.flatMap((buyer) => {
		const mine = live.filter((g) => g.buyer === buyer.id);
		const budget = budgetOf(buyer.id);
		const tagged = data.tagged?.[buyer.id];
		const used = mine.length > 0 || budget !== undefined || (tagged ?? 0) > 0;
		return buyer.archived && !used ? [] : [categoryRow(buyer, mine, budget, tagged)];
	});
	const activeBuyers = data.buyers.filter((b) => !b.archived);
	const rowOf = (gift: ChristmasGift): GiftRowView => {
		const difference = christmasDifference(gift);
		// Checked again here, so nothing but a web address is ever made a link.
		const links = gift.links.flatMap((link) => {
			const read = christmasLinks(link);
			return "problem" in read ? [] : read.links.map((url) => ({ url, host: christmasLinkHost(url) }));
		});
		return {
			id: gift.id,
			recipient: gift.recipient,
			item: gift.item,
			links,
			...(gift.buyer === undefined ? {} : { buyer: gift.buyer }),
			buyerLabel: gift.buyer === undefined ? "No buyer yet" : buyerLabel(gift.buyer, data.buyers),
			...(gift.store === undefined ? {} : { store: gift.store }),
			...(gift.plannedCents === undefined ? {} : { plannedCents: gift.plannedCents }),
			...(gift.actualCents === undefined ? {} : { actualCents: gift.actualCents }),
			costCents: giftCostCents(gift),
			...(difference === undefined ? {} : { differenceText: difference }),
			purchased: isPurchased(gift),
			wrapped: gift.wrapped,
			sent: gift.sent,
			statusText: gift.purchasedOn === undefined ? "Not bought yet" : `Bought ${formatDay(gift.purchasedOn)}`,
			...(gift.note === undefined ? {} : { note: gift.note }),
			...(gift.fundName === undefined ? {} : { fundName: gift.fundName }),
			archived: gift.archived,
			canChange: !closed && !gift.archived,
			form: christmasFormFor(gift),
		};
	};
	const keys = [
		...new Set([...live.map((g) => lower(g.recipient)), ...data.people.map((p) => lower(p.name))]),
	].toSorted();
	const groups = keys.map((key): RecipientGroupView => {
		const inGroup = live
			.filter((g) => lower(g.recipient) === key)
			.toSorted((a, b) => byText(a.item, b.item) || byText(a.id, b.id));
		const bought = inGroup.filter(isPurchased).length;
		const person = data.people.find((p) => lower(p.name) === key);
		return {
			recipient: live.find((g) => lower(g.recipient) === key)?.recipient ?? person?.name ?? key,
			gifts: inGroup.map(rowOf),
			text:
				inGroup.length === 0
					? "Nothing on this list yet"
					: `${String(bought)} of ${plural(inGroup.length, "gift", "gifts")} bought`,
			...(person === undefined
				? {}
				: { person: { id: person.id, basis: christmasEntryBasis({ list: "person", name: person.name }) } }),
			canRemovePerson: !closed && person !== undefined && inGroup.length === 0,
		};
	});
	const boughtCount = live.filter(isPurchased).length;
	const isNext = year === upcomingChristmasYear(today);
	const daysUntil = daysUntilChristmas(today);
	const full = live.length >= CHRISTMAS_MAX_GIFTS;
	return {
		year,
		yearOptions: data.years.map((y) => ({ year: y, label: String(y) })),
		closed,
		...(data.closedOn === undefined
			? {}
			: { closedText: `Closed ${formatDay(data.closedOn)}. This year is read-only.` }),
		...(isNext ? { daysText: daysUntilChristmasText(daysUntil) } : {}),
		purchasedCount: boughtCount,
		totalCount: live.length,
		progressText: `${String(boughtCount)} of ${plural(live.length, "gift", "gifts")} bought`,
		dashboard: dashboardOf(live, categories, isNext ? daysUntil : undefined),
		categories,
		groups,
		archived: data.gifts
			.filter((g) => g.archived)
			.toSorted((a, b) => byText(a.recipient, b.recipient) || byText(a.item, b.item))
			.map(rowOf),
		empty: live.length === 0 && data.people.length === 0,
		emptyText: CHRISTMAS_EMPTY_WORDS,
		full,
		canEdit: !closed,
		canClose: !closed && data.viewerRole === "admin",
		canEditBuyers: data.viewerRole === "admin",
		funds: data.funds,
		cards: cardsOf(data.cards, upcomingChristmasYear(today), data.buyers),
		plans: plansOf(data.plans, year),
		buyerOptions: activeBuyers.map((b) => ({ value: b.id, label: b.name })),
		fundBuyerLabel: buyerLabel("fund", data.buyers),
		buyers: data.buyers.map((b) => ({ ...b, basis: christmasBuyerBasis(b) })),
	};
}
