/**
 * The Envelopes page (MR-130 to MR-133): where the admin and the member create, edit, close and reopen custom and fund envelopes. Pure: a
 * plain-JSON {@link EnvelopesSnapshot} comes in, the page's words and checks go out, and a good form comes back as the request to
 * send. Nothing here reads or writes a database; the Worker runs the same checks again on its own rows before it writes.
 *
 * The money numbers are not worked out here. Each row's amount, spent and left come from the envelope rules in `envelopes.ts`
 * (`envelopeSummary`), read by the Worker (or the mock) and passed in as {@link EnvelopeFacts}. This file only decides who
 * may see and change what, words the rows, and checks the form.
 *
 * Private (MR-132): the other person's private envelope reaches the page as a row with no name, tag, kind or dates, an opaque
 * id, and only its amount, spent and left. {@link envelopesSnapshotOf} makes that cut through a privacy port (the Worker's own
 * `privacyFor`), so no row is built from a name it may not show.
 */

import { compareDates, isIsoDate, type IsoDate } from "./dates.ts";
import { formatMoney, parseAmountText } from "./format.ts";

/** Longest name, tag and total the page takes (the Worker enforces the same). */
export const ENVELOPE_MAX_NAME = 60;
export const ENVELOPE_MAX_TAG = 24;
export const ENVELOPE_MAX_CENTS = 100_000_000;

/** The kinds a person may pick. */
export const EDITOR_KINDS = ["budget", "fund"] as const;
export type EditorKind = (typeof EDITOR_KINDS)[number];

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
	const envelopes = input.facts.map((f): EnvelopeRecord => {
		const hidden = privacy.hides(f.id);
		const common = {
			id: privacy.id(f.id),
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
		};
		if (hidden) return { ...common, name: null, tag: null, kind: null, start: null, end: null };
		return {
			...common,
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

/** True for an open custom envelope with nothing left: it closes by itself (the rule is `shouldAutoClose` in `envelopes.ts`). */
export const isUsedUp = (e: EnvelopeRecord): boolean =>
	e.cadence === "custom" && !e.builtIn && e.closedOn === null && e.leftCents !== null && e.leftCents <= 0;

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
}

export interface EnvelopeRowView {
	readonly id: string;
	/** The name, or for another person's private envelope "<person> made a private envelope". */
	readonly title: string;
	readonly hidden: boolean;
	/** Short labels beside the title, in words: "Fund", "Private", "Closed", "Weekly". */
	readonly chips: readonly string[];
	/** Where it stands today, in a sentence. */
	readonly status: string;
	readonly facts: readonly EnvelopeFact[];
	readonly canEdit: boolean;
	readonly canClose: boolean;
	readonly canReopen: boolean;
	/** Why there are no buttons (or why Reopen can't be used), as visible words; empty when nothing needs saying. */
	readonly reason: string;
}

export interface EnvelopesPage {
	/** Custom and fund envelopes that are open, by their first day. */
	readonly open: readonly EnvelopeRowView[];
	/** Closed ones, the latest closed first. */
	readonly closed: readonly EnvelopeRowView[];
	/** The standing weekly envelopes: shown, never changed here. */
	readonly weekly: readonly EnvelopeRowView[];
	/** "2 open, 1 closed." / "No custom or fund envelopes yet." */
	readonly countText: string;
	/** True when there is no custom or fund envelope at all (the empty state). */
	readonly empty: boolean;
}

/** A weekly envelope is never closed, renamed or archived here. */
export const isEnvelopeLocked = (e: EnvelopeRecord): boolean => e.builtIn || e.cadence === "weekly";

export const WEEKLY_LOCKED =
	"The weekly envelopes can't be closed or renamed. Their amounts are set by the admin.";
export const NOTHING_LEFT_TO_REOPEN = "It has nothing left. Raise the total first, then reopen it.";
/** What is said when someone else's private envelope can't be changed. */
export const hiddenReason = (name: string): string => `Only ${name} can change a private envelope.`;

/** What reopening needs: a closed, changeable envelope with something left. */
export function reopenCheck(
	e: EnvelopeRecord,
): { readonly ok: true } | { readonly ok: false; readonly message: string } {
	if (e.hidden) return { ok: false, message: hiddenReason(e.madeBy) };
	if (isEnvelopeLocked(e)) return { ok: false, message: WEEKLY_LOCKED };
	if (e.closedOn === null) return { ok: false, message: "It is not closed." };
	if (e.leftCents === null || e.leftCents <= 0) return { ok: false, message: NOTHING_LEFT_TO_REOPEN };
	return { ok: true };
}

function leftText(e: EnvelopeRecord): string {
	if (e.leftCents === null) return "No amount set";
	return e.leftCents < 0 ? `${formatMoney(-e.leftCents)} over` : `${formatMoney(e.leftCents)} left`;
}

function statusOf(e: EnvelopeRecord, today: IsoDate): string {
	if (e.closedOn !== null) return `Closed on ${envelopeDay(e.closedOn)}.`;
	if (e.builtIn) return "Open every week.";
	if (isUsedUp(e)) return "Used up. It closes by itself.";
	if (e.start !== null && compareDates(e.start, today) > 0) return `Starts on ${envelopeDay(e.start)}.`;
	if (e.end !== null && compareDates(e.end, today) < 0) {
		return "Past its last day. Close it to free what is left.";
	}
	return "Open.";
}

/** One envelope as a row. */
export function envelopeRow(e: EnvelopeRecord, today: IsoDate): EnvelopeRowView {
	const chips: string[] = [];
	if (e.builtIn) chips.push("Weekly");
	if (e.kind === "fund") chips.push("Fund");
	if (e.private) chips.push("Private");
	if (e.closedOn !== null) chips.push("Closed");
	const facts: EnvelopeFact[] = [];
	if (e.hidden) {
		facts.push(
			{ term: "Total", text: e.amountCents === null ? "No amount set" : formatMoney(e.amountCents) },
			{ term: "Spent", text: formatMoney(e.spentCents) },
			{ term: "Left", text: leftText(e) },
		);
	} else {
		if (e.start !== null && e.end !== null) {
			facts.push({ term: "Dates", text: `${envelopeDay(e.start)} to ${envelopeDay(e.end)}` });
		}
		facts.push(
			{
				term: e.builtIn ? "This week's amount" : "Total",
				text: e.amountCents === null ? "No amount set" : formatMoney(e.amountCents),
			},
			{ term: "Spent", text: formatMoney(e.spentCents) },
			{ term: "Left", text: leftText(e) },
		);
		if (e.tag !== null) facts.push({ term: "Tag", text: `#${e.tag}` });
		facts.push({ term: "Made by", text: e.madeBy });
	}
	const editable = !e.hidden && !isEnvelopeLocked(e);
	const reopen = reopenCheck(e);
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
		status: statusOf(e, today),
		facts,
		canEdit: editable,
		canClose: editable && e.closedOn === null,
		canReopen: editable && reopen.ok,
		reason,
	};
}

/** The page's list, from the snapshot. */
export function envelopesPage(snapshot: EnvelopesSnapshot): EnvelopesPage {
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
		list.map((e) => envelopeRow(e, snapshot.today));
	const weekly = snapshot.envelopes.filter((e) => e.builtIn);
	return {
		open: rows(open),
		closed: rows(closed),
		weekly: rows(weekly),
		countText:
			custom.length === 0
				? "No custom or fund envelopes yet."
				: `${plural(open.length, "open envelope", "open envelopes")}, ${String(closed.length)} closed.`,
		empty: custom.length === 0,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------------------------------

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
	return {
		id: e.id,
		name: e.name ?? "",
		tag: e.tag ?? "",
		kind: e.kind ?? "budget",
		start: e.start ?? "",
		end: e.end ?? "",
		amountText: e.amountCents === null ? "" : amountText(e.amountCents),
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
	}

	const first = FIELD_ORDER.find((field) => Object.keys(errors).includes(field));
	if (first !== undefined) return { ok: false, errors, first };

	// Every field is good here: the days and the kind were checked above.
	if (startDay === undefined || endDay === undefined || !isKind(input.kind)) {
		throw new RangeError("a checked form lost a field");
	}
	const warnings: string[] = [];
	if (current !== undefined && cents < current.spentCents) {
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
