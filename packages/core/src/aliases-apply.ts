/**
 * "Also apply to N earlier entries?" (MR-123): what an alias would change on the entries that are already there. An alias's
 * results (the merchant, the usual envelope, the usual owner) are SAVED ON THE ENTRY when reconcile creates it or the history is
 * imported, so saving an alias changes only the entries that come after it. This is the admin's way to say "and the earlier ones
 * too", and it is a question first: the plan below says how many entries would change and shows a few, and nothing is written
 * until the admin answers.
 *
 * Pure: plain facts about the entries come in (the Worker builds them from its rows), a plan comes out. The matching is the same
 * as the alias table's, read on each entry's note (the app never stores the bank's raw text), so the
 * plan agrees with what "What this would catch" showed.
 *
 * What an alias sets on an entry, and when it leaves a field alone:
 *
 * - **Merchant:** always the alias's canonical merchant (a person never types one).
 * - **Envelope** (money out only): the alias's usual envelope, or none. Left alone when it is hand-set: a person changed the entry
 *   since the bank added it, its note carries a `#tag`, it is split across envelopes, or the envelope isn't open on the entry's day.
 * - **Owner:** the alias's usual owner, when the alias has one (an alias with no owner leaves the owner to the other rules, which
 *   need the bank line's card details, so it changes nothing). Left alone when the note carries a `#tag` or a person changed the
 *   entry: precedence is manual, then alias owner, then recurring, then card owner, then household (MR-040).
 * - **Card payment** is not stored on an entry (it only steers the owner rules while a line is read), so it applies to nothing here.
 *
 * Whole entries are left alone when they are locked (Posted and confirmed), archived (the Worker never sends those), typed by a
 * person, dated after today, a money movement, tied between two aliases, won by a longer alias, or when a person typed the note
 * (a note the bank couldn't name, which a person then filled in).
 */

import { compareDates, type IsoDate } from "./dates.ts";
import { isLocked, type EntryStatus } from "./entries.ts";
import { isOpenOn, envelopePeriod, type Envelope, type EnvelopePart } from "./envelopes.ts";
import { formatDay, signedMoney } from "./format.ts";
import { matchLine, type AliasRow } from "./matching.ts";
import { type OwnerId } from "./owners.ts";
import { noteTags, stripNoteTags } from "./tags.ts";
import {
	aliasRowsInUse,
	aliasTableWith,
	HOUSEHOLD_CHOICE,
	NO_ENVELOPE_LABEL,
	type AliasRecord,
	type AliasesSnapshot,
} from "./aliases-page.ts";

/** Most entries one answer of Yes applies. The rest wait for "Apply the rest" (a bigger batch is still one atomic write, but a bounded one). */
export const ALIAS_APPLY_CAP = 200;
/** How many of the changes the question shows. */
export const ALIAS_APPLY_SAMPLE = 5;

/** What the plan needs to know about one entry that came from the bank (the Worker builds it from the stored row). */
export interface AliasApplyEntry {
	readonly id: string;
	readonly date: IsoDate;
	/** The entry's note: the bank's words, with any `#tag` a person typed. */
	readonly note: string;
	readonly amountCents: number;
	readonly status: EntryStatus;
	readonly confirmed: boolean;
	/** The canonical merchant saved on it, if any. */
	readonly merchant?: string;
	readonly owner: OwnerId;
	/** The envelope parts in order; empty = no envelope. */
	readonly parts: readonly EnvelopePart[];
	/** Saved as a money movement. */
	readonly movementKind?: string;
	/** The pull couldn't name the line, so its note was left open for a person. */
	readonly neededNote: boolean;
	/** A person changed it since the bank added it (the audit log has a line by a person, other than an alias apply). */
	readonly handEdited: boolean;
}

export interface AliasApplyInput {
	/** The table as saved, with the envelopes and people an alias may name, the movements and the bank words. */
	readonly snapshot: Pick<AliasesSnapshot, "aliases" | "envelopes" | "people" | "movements" | "words">;
	/** The alias as it is saved now; none for a new one. */
	readonly before?: AliasRecord;
	/** The alias as it would be after the save (a new one has any id: it is only used to tell it from the others). */
	readonly after: AliasRecord;
	readonly today: IsoDate;
	/** Every envelope with its dates, to see whether an envelope is open on an entry's day. */
	readonly envelopes: readonly Envelope[];
	readonly entries: readonly AliasApplyEntry[];
	/** Ask even when the edit changed nothing an entry keeps ("Apply the rest"). */
	readonly again?: boolean;
	/** Most entries to apply at once; default {@link ALIAS_APPLY_CAP}. */
	readonly cap?: number;
	/**
	 * A merge (MR-175): the other rows that now say the same thing as `after` (same name, envelope and owner; ids that are in the
	 * snapshot's table). An entry any of them fits and one of them wins is `after`'s, so a line the removed rows used to win is
	 * not counted as "kept by a longer alias" when a row of the same group has it.
	 */
	readonly group?: readonly AliasRecord[];
}

/** One entry the alias would change, with what it would become. */
export interface AliasApplyChange {
	readonly entryId: string;
	readonly date: IsoDate;
	readonly amountCents: number;
	/** The merchant to save, when it differs from the one saved. */
	readonly merchant?: string;
	/** The envelope to save (`null` = none), when it differs. */
	readonly envelopeId?: string | null;
	/** The owner to save, when it differs. */
	readonly owner?: OwnerId;
	/** The change in words: "Tue, Dec 1: Graveside Grocer #12, −$84.12. Merchant becomes ...". */
	readonly text: string;
}

/** How many entries the alias matched but left alone, and why. */
export interface AliasApplyHeld {
	readonly locked: number;
	/** Another, longer alias has these entries. */
	readonly longer: number;
	/** Two aliases for different merchants tie, so nothing is guessed. */
	readonly tie: number;
	/** A money movement. */
	readonly movement: number;
	/** At least one field kept because a person set it. */
	readonly handSet: number;
	/** The envelope isn't open on the entry's day. */
	readonly envelopeClosed: number;
}

export interface AliasApplyPlan {
	/** What would change, newest first, at most the cap. */
	readonly changes: readonly AliasApplyChange[];
	/** N: how many entries are in `changes`. */
	readonly count: number;
	/** Every entry that would change, even those past the cap. */
	readonly total: number;
	/** `total - count`: what "Apply the rest" would still do. */
	readonly rest: number;
	/** "Also apply to 12 earlier entries?", or "" when nothing would change. */
	readonly question: string;
	/** The first few changes in words (`ALIAS_APPLY_SAMPLE`). */
	readonly sample: readonly string[];
	/** "And 7 more." when the sample is not all of them, else "". */
	readonly sampleMore: string;
	/** What was matched and left alone, as sentences ("2 locked entries keep what the bank confirmed."). */
	readonly heldWords: readonly string[];
	readonly held: AliasApplyHeld;
	/** Said when the cap holds some back: "Only the newest 200 are applied now. 35 more wait for Apply the rest." */
	readonly capWords: string;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;
const entriesOf = (n: number): string => plural(n, "entry", "entries");

/** True when the edit changes something an entry keeps: the words it catches, the merchant, the envelope or the owner. */
export function aliasEditChangesEntries(before: AliasRecord | undefined, after: AliasRecord): boolean {
	if (before === undefined) return true;
	return (
		before.match !== after.match ||
		before.merchant !== after.merchant ||
		before.envelopeId !== after.envelopeId ||
		before.owner !== after.owner
	);
}

const EMPTY_HELD: AliasApplyHeld = {
	locked: 0,
	longer: 0,
	tie: 0,
	movement: 0,
	handSet: 0,
	envelopeClosed: 0,
};

/** The question's words; "" when there is nothing to ask. */
export function aliasApplyQuestion(count: number): string {
	return count === 0 ? "" : `Also apply to ${String(count)} earlier ${count === 1 ? "entry" : "entries"}?`;
}

/** The sentences for what was matched and left alone. */
export function aliasApplyHeldWords(held: AliasApplyHeld): string[] {
	const out: string[] = [];
	if (held.handSet > 0) {
		out.push(`${entriesOf(held.handSet)} keep${held.handSet === 1 ? "s" : ""} what a person set by hand.`);
	}
	if (held.locked > 0) {
		out.push(
			`${plural(held.locked, "locked entry", "locked entries")} keep${held.locked === 1 ? "s" : ""} what the bank confirmed.`,
		);
	}
	if (held.longer > 0) {
		out.push(`${plural(held.longer, "entry is", "entries are")} kept by a longer alias.`);
	}
	if (held.tie > 0) {
		out.push(`${plural(held.tie, "entry ties", "entries tie")} with another alias, so nothing is guessed.`);
	}
	if (held.movement > 0) {
		out.push(
			`${plural(held.movement, "entry is a money movement", "entries are money movements")}, which no alias changes.`,
		);
	}
	if (held.envelopeClosed > 0) {
		out.push(
			`${plural(held.envelopeClosed, "entry keeps its envelope", "entries keep their envelope")}: the new one isn't open that day.`,
		);
	}
	return out;
}

/** What the admin is told once the write is done: "12 applied." / "10 applied, 2 changed meanwhile and were skipped." */
export function aliasApplyResultWords(applied: number, skipped: number, rest: number): string {
	const first =
		skipped > 0
			? `${String(applied)} applied, ${String(skipped)} changed meanwhile and ${skipped === 1 ? "was" : "were"} skipped.`
			: `Applied to ${entriesOf(applied)}.`;
	return rest > 0 ? `${first} ${plural(rest, "more entry is", "more entries are")} still waiting.` : first;
}

function envelopeCovers(envelopes: readonly Envelope[], id: string, date: IsoDate): boolean {
	const envelope = envelopes.find((e) => e.id === id);
	return envelope !== undefined && isOpenOn(envelope, date) && envelopePeriod(envelope, date) !== undefined;
}

/** Plain code-unit order of two entries: the newest first, then by id. */
function newestFirst(a: AliasApplyEntry, b: AliasApplyEntry): number {
	return compareDates(b.date, a.date) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Which earlier entries an alias would change once it is saved, and how. An entry is considered when the alias's words fit its
 * note after the edit; it changes when the alias is the one that wins it now (the same `matchLine` as everywhere) and
 * any field the alias sets differs from what is saved and is not hand-set. Locked entries, entries dated after today and the
 * rest named in the file's header are never changed; the ones that matched but were left alone are counted in `held`.
 */
export function aliasApplyPlan(input: AliasApplyInput): AliasApplyPlan {
	const { snapshot, before, after, today, envelopes } = input;
	const cap = input.cap ?? ALIAS_APPLY_CAP;
	const nothing: AliasApplyPlan = {
		changes: [],
		count: 0,
		total: 0,
		rest: 0,
		question: "",
		sample: [],
		sampleMore: "",
		heldWords: [],
		held: EMPTY_HELD,
		capWords: "",
	};
	if (input.again !== true && !aliasEditChangesEntries(before, after)) return nothing;

	const full: AliasesSnapshot = { ...snapshot, aliases: snapshot.aliases, lines: [] };
	const inUse = aliasRowsInUse(full);
	const table = aliasTableWith({ ...full, aliases: inUse }, after);
	const draft = table.find((row) => row.id === after.id) ?? after;
	const words = snapshot.words;
	const envelopeLabel = (id: string | null | undefined): string =>
		id === null || id === undefined
			? NO_ENVELOPE_LABEL
			: (snapshot.envelopes.find((e) => e.value === id)?.label ?? "A closed envelope");
	const ownerLabel = (id: OwnerId): string =>
		[HOUSEHOLD_CHOICE, ...snapshot.people].find((p) => p.value === id)?.label ?? "Someone else";

	const fits = (row: AliasRow | undefined, text: string, cents: number): boolean => {
		if (row === undefined) return false;
		const alone = matchLine(text, cents, [row], [], words);
		return alone.kind === "merchant" && alone.alias !== undefined;
	};
	// The rows that count as the alias: itself and, for a merge, the rest of its group (as they are in the table).
	const groupIds = new Set((input.group ?? []).map((row) => row.id));
	const members = table.filter((row) => row === draft || groupIds.has(row.id));

	const held = { locked: 0, longer: 0, tie: 0, movement: 0, handSet: 0, envelopeClosed: 0 };
	const changes: AliasApplyChange[] = [];
	for (const entry of [...input.entries].sort(newestFirst)) {
		if (compareDates(entry.date, today) > 0) continue;
		const text = stripNoteTags(entry.note);
		if (!members.some((member) => fits(member, text, entry.amountCents))) continue;
		if (entry.movementKind !== undefined) {
			held.movement += 1;
			continue;
		}
		const read = matchLine(text, entry.amountCents, table, snapshot.movements, words);
		if (read.kind === "movement") {
			held.movement += 1;
			continue;
		}
		if (read.tied !== undefined) {
			held.tie += 1;
			continue;
		}
		if (!members.some((member) => member === read.alias)) {
			// The words fit this alias (checked above), yet another alias wins the line: a longer one.
			held.longer += 1;
			continue;
		}
		if (
			isLocked({
				date: entry.date,
				amountCents: entry.amountCents,
				status: entry.status,
				source: "bank",
				confirmed: entry.confirmed,
			})
		) {
			held.locked += 1;
			continue;
		}
		// A note a person filled in is theirs: it is not the bank's words, so the alias doesn't name it.
		if (entry.neededNote && entry.handEdited) {
			held.handSet += 1;
			continue;
		}

		const tagged = noteTags(entry.note).length > 0;
		let kept = false;
		let closed = false;
		const bits: string[] = [];
		let merchant: string | undefined;
		let owner: OwnerId | undefined;
		let envelopeId: string | null | undefined;

		if (entry.merchant !== draft.merchant) {
			merchant = draft.merchant;
			bits.push(`Merchant becomes ${draft.merchant}.`);
		}
		if (draft.owner !== undefined && entry.owner !== draft.owner) {
			if (tagged || entry.handEdited) kept = true;
			else {
				owner = draft.owner;
				bits.push(`Owner becomes ${ownerLabel(draft.owner)} (was ${ownerLabel(entry.owner)}).`);
			}
		}
		if (entry.amountCents < 0) {
			const split = entry.parts.length > 1;
			const current = entry.parts.length === 1 ? entry.parts.at(0)?.envelopeId : undefined;
			if (split) kept = true;
			else if (draft.envelopeId !== current) {
				if (tagged || entry.handEdited) kept = true;
				else if (draft.envelopeId !== undefined && !envelopeCovers(envelopes, draft.envelopeId, entry.date)) {
					closed = true;
				} else {
					envelopeId = draft.envelopeId ?? null;
					bits.push(`Envelope becomes ${envelopeLabel(envelopeId)} (was ${envelopeLabel(current)}).`);
				}
			}
		}
		if (kept) held.handSet += 1;
		if (closed) held.envelopeClosed += 1;
		if (bits.length === 0) continue;
		const name = text === "" ? "An entry" : text;
		changes.push({
			entryId: entry.id,
			date: entry.date,
			amountCents: entry.amountCents,
			...(merchant === undefined ? {} : { merchant }),
			...(envelopeId === undefined ? {} : { envelopeId }),
			...(owner === undefined ? {} : { owner }),
			text: `${formatDay(entry.date)}: ${name}, ${signedMoney(entry.amountCents).text}. ${bits.join(" ")}`,
		});
	}

	const total = changes.length;
	const shown = changes.slice(0, cap);
	const sample = shown.slice(0, ALIAS_APPLY_SAMPLE).map((c) => c.text);
	const rest = total - shown.length;
	return {
		changes: shown,
		count: shown.length,
		total,
		rest,
		question: aliasApplyQuestion(shown.length),
		sample,
		sampleMore: shown.length > sample.length ? `And ${String(shown.length - sample.length)} more.` : "",
		heldWords: aliasApplyHeldWords(held),
		held,
		capWords:
			rest > 0
				? `Only the newest ${String(shown.length)} are applied now. ${String(rest)} more wait for "Apply the rest".`
				: "",
	};
}
