/**
 * Pure mapping between database rows and the core types (Entry, Envelope, Schedule, the matching tables…), in both
 * directions, with no database access: each pair is lossless (`test/db/map.test.ts` round-trips the whole Addams
 * household). Reading a row checks it again (dates through `parseIsoDate`), so a corrupt row throws instead of
 * flowing into the money rules. Optional core fields are absent, never `undefined` or `null`.
 */

import {
	parseIsoDate,
	type AccountRow,
	type AliasRow,
	type CardRow,
	type DefinedTag,
	type SaleEvent,
	type Entry,
	type Envelope,
	type EnvelopeMove,
	type EnvelopePart,
	type FundCorrection,
	type IsoDate,
	type MovementRow,
	type OccurrenceOverride,
	type RecurringItemKind,
	type RollState,
	type Schedule,
	type Weekday,
} from "@home-budget/core";
import type { MovementKind, PaycheckFlag } from "./enums.ts";
import type {
	accounts,
	aliases,
	cards,
	entries,
	entryParts,
	envelopeMoves,
	envelopeClosures,
	envelopeWeeklyAmounts,
	envelopes,
	fundCorrections,
	moneyMovements,
	occurrenceChanges,
	recurring,
	rollState,
	saleEvents,
	tags,
} from "./schema.ts";

type Row<T extends { $inferSelect: unknown }> = T["$inferSelect"];
type Insert<T extends { $inferInsert: unknown }> = T["$inferInsert"];

const date = (value: string): IsoDate => parseIsoDate(value);

function weekday(value: number | null): Weekday {
	if (value === 0 || value === 1 || value === 2 || value === 3 || value === 4 || value === 5 || value === 6) {
		return value;
	}
	throw new RangeError(`Not a weekday (0 = Sunday … 6 = Saturday): ${String(value)}`);
}

/** The money in a row is whole cents, or the row is corrupt. */
function cents(value: number, what: string): number {
	if (!Number.isSafeInteger(value)) throw new RangeError(`${what} must be whole cents: ${String(value)}`);
	return value;
}

// ---------------------------------------------------------------------------------------------------------------
// Recurring items and their schedules

/** A recurring item as the Worker uses it: the row's name, amount, kind and paycheck flag, and its `Schedule`. */
export interface RecurringItem {
	readonly id: string;
	readonly name: string;
	/** Negative = money out. */
	readonly amountCents: number;
	/** What the page calls it: the table's kind, or the Subscription / Other kind its `subkind` names. */
	readonly kind: RecurringItemKind;
	readonly paycheck?: PaycheckFlag;
	readonly schedule: Schedule;
	readonly archivedAt?: string;
}

type KindColumns = Pick<Insert<typeof recurring>, "kind" | "subkind">;

/**
 * A kind as the table's two columns. Subscription and Other can't be values of the `kind` column (its CHECK is fixed; see
 * migration 0014), so each is stored on the kind that behaves the same, with `subkind` naming it.
 */
export function kindColumns(kind: RecurringItemKind): KindColumns {
	if (kind === "subscription") return { kind: "fixed", subkind: "subscription" };
	if (kind === "other") return { kind: "transfer", subkind: "other" };
	return { kind, subkind: null };
}

/** The kind a row holds: what `kindColumns` wrote. */
export function kindFromColumns(row: Pick<Row<typeof recurring>, "kind" | "subkind">): RecurringItemKind {
	return row.subkind ?? row.kind;
}

type ScheduleColumns = Pick<
	Insert<typeof recurring>,
	"unit" | "every" | "weekday" | "dayOfMonth" | "lastDay" | "startDate" | "endDate" | "shift"
>;

/** A schedule as the recurring table's columns. */
export function scheduleColumns(schedule: Schedule): ScheduleColumns {
	const common = {
		every: schedule.every,
		startDate: schedule.start,
		endDate: schedule.end ?? null,
		shift: schedule.shift,
	};
	if (schedule.unit === "week") {
		return { ...common, unit: "week", weekday: schedule.weekday, dayOfMonth: null, lastDay: false };
	}
	return {
		...common,
		unit: schedule.unit,
		weekday: null,
		dayOfMonth: schedule.day === "last" ? null : schedule.day,
		lastDay: schedule.day === "last",
	};
}

/** The schedule a recurring row holds. */
export function scheduleFromRow(row: Row<typeof recurring>): Schedule {
	const common = {
		every: row.every,
		start: date(row.startDate),
		shift: row.shift,
		...(row.endDate === null ? {} : { end: date(row.endDate) }),
	};
	if (row.unit === "week") return { ...common, unit: "week", weekday: weekday(row.weekday) };
	if (row.lastDay) return { ...common, unit: row.unit, day: "last" };
	if (row.dayOfMonth === null) throw new RangeError(`Recurring ${row.id} has no day of the month`);
	return { ...common, unit: row.unit, day: row.dayOfMonth };
}

/** A recurring item as the row to insert. */
export function recurringRow(item: RecurringItem, createdAt: string): Insert<typeof recurring> {
	return {
		id: item.id,
		name: item.name,
		amountCents: item.amountCents,
		...kindColumns(item.kind),
		paycheck: item.paycheck ?? null,
		...scheduleColumns(item.schedule),
		createdAt,
		archivedAt: item.archivedAt ?? null,
	};
}

/** A stored recurring item as core reads it. */
export function recurringFromRow(row: Row<typeof recurring>): RecurringItem {
	return {
		id: row.id,
		name: row.name,
		amountCents: cents(row.amountCents, `Recurring ${row.id} amount`),
		kind: kindFromColumns(row),
		...(row.paycheck === null ? {} : { paycheck: row.paycheck }),
		schedule: scheduleFromRow(row),
		...(row.archivedAt === null ? {} : { archivedAt: row.archivedAt }),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Envelopes, their weekly amounts and moves

/** An envelope and its weekly amounts as the rows to insert. */
export interface EnvelopeRows {
	readonly envelope: Insert<typeof envelopes>;
	readonly amounts: Insert<typeof envelopeWeeklyAmounts>[];
}

/** An envelope as its row plus (for a weekly one) its effective-dated amounts. */
export function envelopeRows(envelope: Envelope, createdAt: string, archivedAt?: string): EnvelopeRows {
	const { cadence } = envelope;
	return {
		envelope: {
			id: envelope.id,
			name: envelope.name,
			tag: envelope.tag,
			kind: envelope.kind,
			cadence: cadence.kind,
			customStart: cadence.kind === "custom" ? cadence.start : null,
			customEnd: cadence.kind === "custom" ? cadence.end : null,
			customCents: cadence.kind === "custom" ? cadence.cents : null,
			closedOn: envelope.closedOn ?? null,
			private: envelope.private,
			builtIn: envelope.builtIn,
			createdBy: envelope.createdBy,
			createdAt,
			archivedAt: archivedAt ?? null,
		},
		amounts:
			cadence.kind === "weekly"
				? cadence.amounts.map((a) => ({ envelopeId: envelope.id, effectiveFrom: a.from, cents: a.cents }))
				: [],
	};
}

/** A correction of a fund's left (MR-138) as core reads it. */
export function fundCorrectionFromRow(row: Row<typeof fundCorrections>): FundCorrection {
	return {
		id: row.id,
		date: date(row.day),
		cents: cents(row.cents, `Correction ${row.id} amount`),
		note: row.note,
		by: row.createdBy,
	};
}

/** A correction as a row, for the seed and the tests; `undone` is the moment and the person of an Undo. */
export function fundCorrectionRow(
	correction: FundCorrection,
	envelopeId: string,
	createdAt: string,
	undone?: { readonly at: string; readonly by: string },
): Insert<typeof fundCorrections> {
	return {
		id: correction.id,
		envelopeId,
		day: correction.date,
		cents: correction.cents,
		note: correction.note,
		createdBy: correction.by,
		createdAt,
		undoneAt: undone?.at ?? null,
		undoneBy: undone?.by ?? null,
	};
}

/**
 * The envelope a row and its amounts make, with the amounts in date order. A fund's corrections that were not undone ride on it
 * (MR-138), in the order they were made; a fund with none carries no `corrections` at all.
 */
export function envelopeFromRows(
	row: Row<typeof envelopes>,
	amounts: readonly Row<typeof envelopeWeeklyAmounts>[],
	closures: readonly Row<typeof envelopeClosures>[] = [],
	corrections: readonly Row<typeof fundCorrections>[] = [],
): Envelope {
	const base = {
		id: row.id,
		name: row.name,
		tag: row.tag,
		kind: row.kind,
		private: row.private,
		createdBy: row.createdBy,
		builtIn: row.builtIn,
		...(row.closedOn === null ? {} : { closedOn: date(row.closedOn) }),
		// Holds a savings plan (MR-220): the plan closes it, never "nothing left".
		...(row.goalTargetCents === null ? {} : { plan: true as const }),
	};
	if (row.cadence === "weekly") {
		const own = amounts
			.filter((a) => a.envelopeId === row.id)
			.map((a) => ({ from: date(a.effectiveFrom), cents: cents(a.cents, `Envelope ${row.id} amount`) }))
			.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
		// The weeks it stands closed for (MR-184): a reopened one is no longer closed.
		const closedWeeks = closures
			.filter((c) => c.envelopeId === row.id && c.reopenedAt === null)
			.map((c) => date(c.weekStart));
		return {
			...base,
			cadence: { kind: "weekly", amounts: own },
			...(closedWeeks.length === 0 ? {} : { closedWeeks }),
		};
	}
	if (row.customStart === null || row.customEnd === null || row.customCents === null) {
		throw new RangeError(`Custom envelope ${row.id} is missing its dates or amount`);
	}
	const own = corrections
		.filter((c) => c.envelopeId === row.id && c.undoneAt === null)
		.map(fundCorrectionFromRow);
	return {
		...base,
		cadence: {
			kind: "custom",
			start: date(row.customStart),
			end: date(row.customEnd),
			cents: cents(row.customCents, `Envelope ${row.id} amount`),
		},
		// Only a fund reads them (MR-138); one with none carries nothing.
		...(row.kind === "fund" && own.length > 0 ? { corrections: own } : {}),
		// A fund's goal (MR-320): an amount and, when set, a day.
		...(row.kind === "fund" && row.fundTargetCents !== null
			? {
					goal: {
						cents: cents(row.fundTargetCents, `Envelope ${row.id} goal`),
						...(row.fundTargetDate === null ? {} : { date: date(row.fundTargetDate) }),
					},
				}
			: {}),
	};
}

/** An envelope move as the row to insert. */
export function moveRow(
	move: EnvelopeMove,
	id: string,
	createdAt: string,
	archivedAt?: string,
): Insert<typeof envelopeMoves> {
	return {
		id,
		periodStart: move.periodStart,
		fromEnvelopeId: move.from,
		toEnvelopeId: move.to,
		cents: move.cents,
		byPersonId: move.by,
		madeOn: move.madeOn,
		createdAt,
		archivedAt: archivedAt ?? null,
	};
}

/** A stored envelope move as core reads it. */
export function moveFromRow(row: Row<typeof envelopeMoves>): EnvelopeMove {
	return {
		periodStart: date(row.periodStart),
		from: row.fromEnvelopeId,
		to: row.toEnvelopeId,
		cents: cents(row.cents, `Move ${row.id} amount`),
		by: row.byPersonId,
		madeOn: date(row.madeOn),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Entries

/** An entry as stored: core's `Entry` plus what the record keeps around it. */
export interface StoredEntry extends Entry {
	readonly id: string;
	readonly note: string;
	/** A person id, or 'household'. */
	readonly owner: string;
	/** The tip-style expected final amount; only on a Pending entry. */
	readonly expectedFinalCents?: number;
	readonly merchant?: string;
	readonly movementKind?: MovementKind;
	readonly recurringId?: string;
	/** The day its schedule said, before a shift moved it. */
	readonly scheduledDate?: IsoDate;
	readonly createdBy?: string;
	/** The person who ticked Private on the Lynx Ledger; none = not private. */
	readonly privateBy?: string;
	/** The entry once needed a note: its note stays open after it locks. */
	readonly neededNote?: boolean;
	/** A note a person wrote about the line (MR-270); none = no note. Reconcile never writes it. */
	readonly userNote?: string;
	/** A fund's "check back": money out that goes back to the giver, not spending (MR-135). */
	readonly fundReturn?: true;
	/** Where the household put the line among its day's lines (MR-155); none = the usual order. Display only. */
	readonly sortOrder?: number;
	/** Envelope parts in order; empty = no envelope. */
	readonly parts: readonly EnvelopePart[];
	/**
	 * The day the bank pull first rolled this entry forward from (the roll state's origin, `loadHousehold` fills it
	 * in): where an unposted charge's spend counts for its envelope. Not a column of `entries`: `entryRows` ignores it.
	 */
	readonly spentOn?: IsoDate;
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly archivedAt?: string;
}

/** An entry and its envelope splits as the rows to insert. */
export interface EntryRows {
	readonly entry: Insert<typeof entries>;
	readonly parts: Insert<typeof entryParts>[];
}

/** An entry as its rows, for a write or a seed. */
export function entryRows(stored: StoredEntry): EntryRows {
	return {
		entry: {
			id: stored.id,
			date: stored.date,
			amountCents: stored.amountCents,
			previousAmountCents: stored.previousAmountCents ?? null,
			expectedFinalCents: stored.expectedFinalCents ?? null,
			status: stored.status,
			source: stored.source,
			confirmed: stored.confirmed,
			note: stored.note,
			owner: stored.owner,
			merchant: stored.merchant ?? null,
			movementKind: stored.movementKind ?? null,
			recurringId: stored.recurringId ?? null,
			scheduledDate: stored.scheduledDate ?? null,
			postedOn: stored.postedOn ?? null,
			createdBy: stored.createdBy ?? null,
			privateBy: stored.privateBy ?? null,
			neededNote: stored.neededNote ?? false,
			userNote: stored.userNote ?? null,
			unlocked: stored.unlocked === true,
			fundReturn: stored.fundReturn === true ? 1 : null,
			sortOrder: stored.sortOrder ?? null,
			createdAt: stored.createdAt,
			updatedAt: stored.updatedAt,
			archivedAt: stored.archivedAt ?? null,
		},
		parts: stored.parts.map((p, position) => ({
			entryId: stored.id,
			position,
			envelopeId: p.envelopeId,
			cents: p.cents,
		})),
	};
}

/** A stored entry with its splits, checked as it is read (a corrupt row throws). */
export function entryFromRows(
	row: Row<typeof entries>,
	partRows: readonly Row<typeof entryParts>[],
): StoredEntry {
	return {
		id: row.id,
		date: date(row.date),
		amountCents: cents(row.amountCents, `Entry ${row.id} amount`),
		status: row.status,
		source: row.source,
		confirmed: row.confirmed,
		...(row.previousAmountCents === null
			? {}
			: { previousAmountCents: cents(row.previousAmountCents, `Entry ${row.id} previous amount`) }),
		...(row.expectedFinalCents === null
			? {}
			: { expectedFinalCents: cents(row.expectedFinalCents, `Entry ${row.id} expected final`) }),
		note: row.note,
		owner: row.owner,
		...(row.merchant === null ? {} : { merchant: row.merchant }),
		...(row.movementKind === null ? {} : { movementKind: row.movementKind }),
		...(row.recurringId === null ? {} : { recurringId: row.recurringId }),
		...(row.scheduledDate === null ? {} : { scheduledDate: date(row.scheduledDate) }),
		...(row.postedOn === null ? {} : { postedOn: date(row.postedOn) }),
		...(row.createdBy === null ? {} : { createdBy: row.createdBy }),
		...(row.privateBy === null ? {} : { privateBy: row.privateBy }),
		...(row.neededNote ? { neededNote: true } : {}),
		...(row.userNote === null || row.userNote === "" ? {} : { userNote: row.userNote }),
		...(row.unlocked ? { unlocked: true as const } : {}),
		...(row.fundReturn === 1 ? { fundReturn: true as const } : {}),
		...(row.sortOrder === null ? {} : { sortOrder: row.sortOrder }),
		parts: partRows
			.filter((p) => p.entryId === row.id)
			.sort((a, b) => a.position - b.position)
			.map((p) => ({ envelopeId: p.envelopeId, cents: cents(p.cents, `Entry ${row.id} part`) })),
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		...(row.archivedAt === null ? {} : { archivedAt: row.archivedAt }),
	};
}

/** The part of a stored entry the lock, status and amount rules in core read. */
export function coreEntry(stored: StoredEntry): Entry {
	return {
		date: stored.date,
		amountCents: stored.amountCents,
		status: stored.status,
		source: stored.source,
		confirmed: stored.confirmed,
		...(stored.unlocked === true ? { unlocked: true as const } : {}),
		...(stored.previousAmountCents === undefined ? {} : { previousAmountCents: stored.previousAmountCents }),
	};
}

/** Roll state for one entry (core's `RollState` keyed by entry id). */
export function rollStateRow(entryId: string, state: RollState): Insert<typeof rollState> {
	return { entryId, origin: state.origin ?? null, vanishedOn: state.vanishedOn ?? null };
}

/** The stored roll-forward memory of one entry. */
export function rollStateFromRow(row: Row<typeof rollState>): RollState {
	return {
		...(row.origin === null ? {} : { origin: date(row.origin) }),
		...(row.vanishedOn === null ? {} : { vanishedOn: date(row.vanishedOn) }),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The matching tables: aliases, money movements, cards, accounts

/** An alias as the row to insert. */
export function aliasRow(
	alias: AliasRow,
	id: string,
	createdAt: string,
	archivedAt?: string,
): Insert<typeof aliases> {
	return {
		id,
		match: alias.match,
		merchant: alias.merchant,
		envelopeId: alias.envelopeId ?? null,
		owner: alias.owner ?? null,
		cardPayment: alias.cardPayment ?? false,
		createdAt,
		archivedAt: archivedAt ?? null,
	};
}

/** An alias as the matching rules read it: `cardPayment` is present only when true. */
export function aliasFromRow(row: Row<typeof aliases>): AliasRow {
	return {
		match: row.match,
		merchant: row.merchant,
		...(row.envelopeId === null ? {} : { envelopeId: row.envelopeId }),
		...(row.owner === null ? {} : { owner: row.owner }),
		...(row.cardPayment ? { cardPayment: true } : {}),
	};
}

/** A money-movement rule as the row to insert. */
export function movementRow(
	movement: MovementRow,
	id: string,
	createdAt: string,
	archivedAt?: string,
): Insert<typeof moneyMovements> {
	return {
		id,
		match: movement.match,
		moneyIn: movement.moneyIn ?? null,
		moneyOut: movement.moneyOut ?? null,
		personId: movement.personId ?? null,
		createdAt,
		archivedAt: archivedAt ?? null,
	};
}

/** A stored money-movement rule as core reads it. */
export function movementFromRow(row: Row<typeof moneyMovements>): MovementRow {
	return {
		match: row.match,
		...(row.moneyIn === null ? {} : { moneyIn: row.moneyIn }),
		...(row.moneyOut === null ? {} : { moneyOut: row.moneyOut }),
		...(row.personId === null ? {} : { personId: row.personId }),
	};
}

/** A card as the row to insert. */
export function cardRow(
	card: CardRow,
	id: string,
	createdAt: string,
	archivedAt?: string,
): Insert<typeof cards> {
	return {
		id,
		last4: card.last4,
		owner: card.owner,
		fromDate: card.from ?? null,
		toDate: card.to ?? null,
		createdAt,
		archivedAt: archivedAt ?? null,
	};
}

/** A defined tag as the `tags` table stores it (an archived one carries the moment it was archived). */
export function tagRow(tag: DefinedTag, createdAt: string): Insert<typeof tags> {
	return {
		id: tag.id,
		name: tag.name,
		label: tag.label,
		note: tag.note,
		createdAt,
		archivedAt: tag.archived ? createdAt : null,
	};
}

/** A stored defined tag as core reads it. */
export function tagFromRow(row: Row<typeof tags>): DefinedTag {
	return { id: row.id, name: row.name, label: row.label, note: row.note, archived: row.archivedAt !== null };
}

/** A stored card as core reads it. */
export function cardFromRow(row: Row<typeof cards>): CardRow {
	return {
		last4: row.last4,
		owner: row.owner,
		...(row.fromDate === null ? {} : { from: date(row.fromDate) }),
		...(row.toDate === null ? {} : { to: date(row.toDate) }),
	};
}

/** An account as the row to insert. */
export function accountRow(
	account: AccountRow,
	id: string,
	createdAt: string,
	archivedAt?: string,
): Insert<typeof accounts> {
	return {
		id,
		role: account.role,
		last4: account.last4,
		bankAccountId: account.bankAccountId,
		words: JSON.stringify(account.words ?? []),
		createdAt,
		archivedAt: archivedAt ?? null,
	};
}

/** An account as the transfer rules read it: `words` is present only when the list isn't empty. */
export function accountFromRow(row: Row<typeof accounts>): AccountRow {
	const parsed: unknown = JSON.parse(row.words);
	if (!Array.isArray(parsed) || !parsed.every((w): w is string => typeof w === "string")) {
		throw new RangeError(`Account ${row.id} words must be a JSON list of words`);
	}
	return {
		role: row.role,
		last4: row.last4,
		bankAccountId: row.bankAccountId,
		...(parsed.length === 0 ? {} : { words: parsed }),
	};
}

/**
 * The change in force for one planned date (MR-251): the newest `occurrence_changes` row. A `restore` is no change, so it gives none;
 * an override carries only the pieces it changes.
 */
export function occurrenceOverrideFromRow(
	row: Row<typeof occurrenceChanges>,
): OccurrenceOverride | undefined {
	if (row.action === "restore") return undefined;
	return {
		itemId: row.recurringId,
		scheduled: date(row.occurrenceDate),
		action: row.action,
		...(row.amountCents === null ? {} : { amountCents: row.amountCents }),
		...(row.name === null ? {} : { name: row.name }),
		...(row.newDate === null ? {} : { day: date(row.newDate) }),
	};
}

/** A sale event as the `sale_events` table stores it (MR-440). */
export function saleEventFromRow(row: Row<typeof saleEvents>): SaleEvent {
	return {
		id: row.id,
		name: row.name,
		tag: row.tag,
		start: date(row.startDate),
		end: date(row.endDate),
		budgetCents: row.budgetCents,
	};
}
