/**
 * Adding a transaction on the Lynx Ledger (MR-114): the form's limits and words, and the checks and write plan for one
 * add, charge (money out) or income (money in). Pure. The rules are Partner's and the dashboard's own (`addDraft`: an amount
 * over zero and under the cap, a note, a day in range, an envelope that covers it, tags that agree), so the two can't
 * drift; this file adds the direction, the Private tick, the locked-day refusal and the words for the form.
 *
 * Nothing here writes. The plan says what to write: Charged for today or earlier, Planned for the future; the owner is the
 * person picked, else the note's owner tag, else the person adding it; income takes only a fund (MR-135). Editing, removing
 * and changing a status are in the next layer.
 */

import { isIsoDate, type IsoDate } from "./dates.ts";
import { parseAmountText, signedMoney } from "./format.ts";
import {
	addDraft,
	incomeEnvelopeOptions,
	type AddField,
	type AddPlan,
	type AddProblem,
	type EnvelopeOption,
	type NewEntry,
} from "./partner.ts";
import { ledgerColumn, ledgerContext, shortDay, STATUS_WORDS } from "./ledger-columns.ts";
import { clampToRange, columnKeyOf } from "./ledger-days.ts";
import type { LedgerSnapshot } from "./ledger.ts";
import { HOUSEHOLD } from "./owners.ts";
import { readNoteTags } from "./tags.ts";

/** Whether a transaction takes money out or brings it in. */
export type LedgerDirection = "out" | "in";

/** One choice of direction on the add form, with its hints. */
export interface LedgerDirectionOption {
	readonly value: LedgerDirection;
	/** "Charge (money out)" / "Income (money in)". */
	readonly label: string;
	readonly amountHint: string;
	readonly noteHint: string;
	/** Whether the envelope field can be used: money out takes any envelope, money in only a fund (MR-135). */
	readonly envelopeEnabled: boolean;
}

/** One choice of who a transaction belongs to. */
export interface OwnerOption {
	/** A person's id, or the household. */
	readonly value: string;
	readonly label: string;
}

/** The label of the field that says who a transaction belongs to. */
export const OWNER_LABEL = "Whose is it?";
/** The note's owner tag and the picked person differ. */
export const OWNER_TAG_MISMATCH =
	"The note's #tag and the person you picked don't match. Change one of them so they agree.";
/** A person who can't be picked (a stale page, or a hand-made request). */
export const OWNER_UNKNOWN = "That person isn't in the household. Reload the page.";

/** Who a transaction can be given to: each person who signs in, then the household. */
export const ownerOptions = (snapshot: LedgerSnapshot): readonly OwnerOption[] => [
	...snapshot.people.map((p) => ({ value: p.id, label: p.name })),
	{ value: HOUSEHOLD, label: "Household" },
];

/** The person the note's `#tag` names, if it names one. */
export function noteOwner(snapshot: LedgerSnapshot, note: string): string | undefined {
	return readNoteTags(note, 0, snapshot.tagVocabulary).owner;
}

/** Why a picked owner can't be taken: not someone to pick, or not who the note's owner tag says. */
export function ownerProblem(
	snapshot: LedgerSnapshot,
	ownerId: string,
	note: string,
	cents: number,
): string | undefined {
	if (!ownerOptions(snapshot).some((o) => o.value === ownerId)) return OWNER_UNKNOWN;
	const tagged = readNoteTags(note, cents, snapshot.tagVocabulary).owner;
	return tagged === undefined || tagged === ownerId ? undefined : OWNER_TAG_MISMATCH;
}

/** What the Ledger's add form shows (MR-114). */
export interface LedgerAddForm {
	/** "Add a transaction". */
	readonly title: string;
	/** "Add transaction": the button reads the same for both directions. */
	readonly submitLabel: string;
	readonly today: IsoDate;
	/** The day the form opens with. */
	readonly defaultDate: IsoDate;
	/** The earliest and latest day it takes. */
	readonly pickDay: { readonly min: IsoDate; readonly max: IsoDate };
	readonly noteMaxLength: number;
	/** Charge first (the default), then Income. */
	readonly directions: readonly LedgerDirectionOption[];
	readonly envelopeOptions: readonly EnvelopeOption[];
	/** What money in may pick: "No envelope" and the funds (income is never spending; a fund takes it as a payback). */
	readonly incomeEnvelopeOptions: readonly EnvelopeOption[];
	readonly private: { readonly label: string; readonly hint: string };
	/** Who the entry belongs to unless another is picked: the person adding it. */
	readonly ownerId: string;
	readonly ownerName: string;
	/** Who else it can be for. */
	readonly ownerOptions: readonly OwnerOption[];
}

/** What the person typed. `date` is `YYYY-MM-DD` text, checked here. */
export interface LedgerAddRequest {
	readonly direction: LedgerDirection;
	readonly amountText: string;
	readonly note: string;
	readonly date: string;
	/** The picked envelope; "" or none = no envelope. Income has none. */
	readonly envelopeId?: string;
	/** The Private checkbox. */
	readonly private: boolean;
	/** Who it is for, when picked. None = the note's owner tag, else the person adding it. */
	readonly ownerId?: string;
}

/** The row an add writes: Partner's new entry plus the direction and who made it Private. */
export interface LedgerNewEntry extends NewEntry {
	readonly direction: LedgerDirection;
	readonly private: boolean;
	/** The person who ticked Private (the one adding it); none when not private. */
	readonly privateBy?: string;
}

/** The entry to write and the words around it. */
export interface LedgerAddPlan {
	readonly entry: LedgerNewEntry;
	/** In words, for a confirm step. */
	readonly summary: string;
	/** After the write: "Added. Gloom Coffee, -$6.40, Thu Dec 3. It is Charged (it has happened; the bank doesn't show it yet)." */
	readonly confirmation: string;
}

/** A checked add, or the problems to show on their fields. */
export type LedgerAddResult =
	| { readonly ok: true; readonly plan: LedgerAddPlan }
	| {
			readonly ok: false;
			/** Each on its own field, in the form's order: amount, note, day, envelope. */
			readonly problems: readonly AddProblem[];
			/** Focus goes here. */
			readonly firstField: AddField;
			/** "Nothing was added. Fix the 2 marked fields and try again." */
			readonly summary: string;
	  };

const FIELD_ORDER: readonly AddField[] = ["amount", "note", "day", "envelope"];

/** What income's Which envelope? field says: only a fund takes it. */
export const INCOME_ENVELOPE_HINT =
	"Only a fund takes money in. It pays back what the fund's charges took from checking, and never adds to the fund.";
/** What income's Which envelope? field reads when there is no fund to pick. */
export const INCOME_NO_ENVELOPE = "Income has no envelope.";

const HINTS = {
	out: { amount: "Dollars and cents, like 12.50.", note: "A few words, so you know what it was." },
	in: {
		amount: "Money in. Dollars and cents, like 1200.00.",
		note: 'A few words, like "Paycheck" or "Refund".',
	},
} as const;

/** The add form's limits and words for the person reading the snapshot. `defaultDate` is held inside the ledger's days. */
export function ledgerAddForm(snapshot: LedgerSnapshot, now: Date, defaultDate?: IsoDate): LedgerAddForm {
	const ctx = ledgerContext(snapshot, now);
	const { home, today, range } = ctx;
	// A locked day takes nothing, so the form opens on today instead. If today's own column is locked too, the form still
	// opens on it and `ledgerAddCheck` refuses the add in words, so falling back never writes to a locked day.
	const wanted = defaultDate === undefined ? today : clampToRange(defaultDate, range);
	const open = !ledgerColumn(ctx, columnKeyOf(wanted, range.rules)).locked;
	return {
		title: "Add a transaction",
		submitLabel: "Add transaction",
		today,
		defaultDate: open ? wanted : today,
		pickDay: home.pickDay,
		noteMaxLength: home.noteMaxLength,
		directions: [
			{
				value: "out",
				label: "Charge (money out)",
				amountHint: HINTS.out.amount,
				noteHint: HINTS.out.note,
				envelopeEnabled: true,
			},
			{
				value: "in",
				label: "Income (money in)",
				amountHint: HINTS.in.amount,
				noteHint: HINTS.in.note,
				envelopeEnabled: incomeEnvelopeOptions(home.envelopeOptions).length > 1,
			},
		],
		envelopeOptions: home.envelopeOptions,
		incomeEnvelopeOptions: incomeEnvelopeOptions(home.envelopeOptions),
		private: {
			label: "Private",
			hint: "Hides what it was from the other person. They still see the amount, the day and the envelope. Only you can undo it. Good for gifts.",
		},
		ownerId: home.viewer.id,
		ownerName: home.viewer.name,
		ownerOptions: ownerOptions(snapshot),
	};
}

/** What a locked day refuses: a transaction added to it, or one moved onto it. */
export type LockedDayVerb = "added" | "moved";

/** Why a locked day refuses a transaction: the day typed, and the locked column it falls in when that differs. */
export function lockedDayWords(day: IsoDate, key: IsoDate, verb: LockedDayVerb): string {
	const what = verb === "added" ? "added to" : "moved onto";
	return day === key
		? `${shortDay(day)} is posted and locked, so nothing can be ${what} it. Pick another day.`
		: `${shortDay(day)} falls on ${shortDay(key)}, which is posted and locked, so nothing can be ${what} it. Pick another day.`;
}

/** The fields an add and an edit share, as the person typed them. The amount is typed text, or whole cents (the bank's). */
export interface LedgerFieldsRequest {
	readonly direction: LedgerDirection;
	readonly amount: { readonly text: string } | { readonly cents: number };
	readonly note: string;
	readonly date: string;
	readonly envelopeId?: string;
	/** An edit that leaves the amount as it was: that amount is not held to the size limit again (a big bank charge stays editable). */
	readonly unchangedCents?: number;
	/** An edit that leaves the day as it was (an unlocked bank line keeps its day): that day is not held to the range again. */
	readonly unchangedDay?: string;
	/** The envelope is picked for the line's own day (an unlocked bank line's): see `AddDraftRequest.envelopeOnDay`. */
	readonly envelopeOnDay?: boolean;
}

/** The field checks alone, shared by add and edit so they can't drift. */
export type LedgerFieldsResult =
	| { readonly ok: true; readonly plan: AddPlan }
	| { readonly ok: false; readonly problems: readonly AddProblem[] };

/**
 * The checks an add and an edit share (MR-114, MR-115): Partner's own (`addDraft`), the income rule, and the locked day. One
 * function, so the two forms can't drift. Problems come back one per field, in the form's order. `verb` says what a locked
 * day refuses ("added to it" or "moved onto it").
 */
export function checkLedgerFields(
	snapshot: LedgerSnapshot,
	request: LedgerFieldsRequest,
	now: Date,
	verb: LockedDayVerb,
): LedgerFieldsResult {
	const income = request.direction === "in";
	const problems: AddProblem[] = [];
	let cents: number | undefined;
	if ("text" in request.amount) {
		const amount = parseAmountText(request.amount.text);
		if ("problem" in amount) problems.push({ field: "amount", message: amount.problem });
		else cents = amount.cents;
	} else {
		cents = request.amount.cents;
	}
	const envelopeId = request.envelopeId ?? "";
	const draft = addDraft(
		snapshot,
		{
			amountCents: cents,
			note: request.note,
			date: request.date,
			...(envelopeId === "" ? {} : { envelopeId }),
			...(request.unchangedCents === undefined ? {} : { capExemptCents: request.unchangedCents }),
			...(request.unchangedDay === undefined ? {} : { dayExempt: request.unchangedDay }),
			...(request.envelopeOnDay === true ? { envelopeOnDay: true } : {}),
		},
		now,
		income,
	);
	if (!draft.ok) problems.push(...draft.problems);
	// A day in range can still be locked; a day already refused (not a day, out of range) says so once.
	if (isIsoDate(request.date) && !problems.some((p) => p.field === "day")) {
		const ctx = ledgerContext(snapshot, now);
		const key = columnKeyOf(request.date, ctx.range.rules);
		if (ledgerColumn(ctx, key).locked) {
			problems.push({ field: "day", message: lockedDayWords(request.date, key, verb) });
		}
	}
	if (!draft.ok || problems.length > 0) {
		return {
			ok: false,
			problems: FIELD_ORDER.flatMap((field) => problems.filter((p) => p.field === field)),
		};
	}
	return { ok: true, plan: draft.plan };
}

/**
 * Checks one add and plans its write (MR-114). Problems come back one per field, with words, in the form's order; a day
 * that is posted and locked (the column holding it) is refused.
 */
export function ledgerAddCheck(
	snapshot: LedgerSnapshot,
	request: LedgerAddRequest,
	now: Date,
): LedgerAddResult {
	const checked = checkLedgerFields(
		snapshot,
		{
			direction: request.direction,
			amount: { text: request.amountText },
			note: request.note,
			date: request.date,
			...(request.envelopeId === undefined ? {} : { envelopeId: request.envelopeId }),
		},
		now,
		"added",
	);
	const typed = parseAmountText(request.amountText);
	const wrongOwner =
		request.ownerId === undefined
			? undefined
			: ownerProblem(snapshot, request.ownerId, request.note, "problem" in typed ? 0 : typed.cents);
	if (!checked.ok || wrongOwner !== undefined) {
		// The owner has no field of its own to mark: what is wrong with it is said at the note, where a #tag would be.
		const problems: readonly AddProblem[] = [
			...(checked.ok ? [] : checked.problems),
			...(wrongOwner === undefined ? [] : [{ field: "note" as const, message: wrongOwner }]),
		].sort((a, b) => FIELD_ORDER.indexOf(a.field) - FIELD_ORDER.indexOf(b.field));
		const fields = new Set(problems.map((p) => p.field));
		return {
			ok: false,
			problems,
			firstField: problems.at(0)?.field ?? "amount",
			summary: `Nothing was added. Fix the ${String(fields.size)} marked ${fields.size === 1 ? "field" : "fields"} and try again.`,
		};
	}
	const { summary } = checked.plan;
	const entry = { ...checked.plan.entry, ownerId: request.ownerId ?? checked.plan.entry.ownerId };
	const status = STATUS_WORDS[entry.status];
	// Said only when it isn't the adder's own, which is what an add has always been.
	const forWhom =
		entry.ownerId === entry.createdBy
			? ""
			: `, for ${entry.ownerId === HOUSEHOLD ? "the household" : (snapshot.people.find((p) => p.id === entry.ownerId)?.name ?? "someone else")}`;
	return {
		ok: true,
		plan: {
			entry: {
				...entry,
				direction: request.direction,
				private: request.private,
				...(request.private ? { privateBy: entry.createdBy } : {}),
			},
			summary,
			confirmation:
				`Added. ${entry.note}, ${signedMoney(entry.amountCents).text}, ${shortDay(entry.date)}${forWhom}. ` +
				`It is ${status} ` +
				(entry.status === "charged"
					? "(it has happened; the bank doesn't show it yet)."
					: "(it is in the future)."),
		},
	};
}
