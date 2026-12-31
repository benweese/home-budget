/**
 * Reading the household out of D1: every table the money rules need, archived rows left out, mapped to the core
 * types by `db/map.ts` (a corrupt row throws there instead of reaching a money rule). One batch of reads per
 * request; the data is household-sized, so the routes filter in memory.
 */

import { isIsoDate, parseIsoDate, type Debt } from "@home-budget/core";
import type {
	AccountRole,
	AliasRow,
	EnvelopeMove,
	IsoDate,
	MovementRow,
	OccurrenceOverride,
	PlannedCost,
} from "@home-budget/core";
import { and, asc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import {
	aliasFromRow,
	entryFromRows,
	envelopeFromRows,
	moveFromRow,
	movementFromRow,
	occurrenceOverrideFromRow,
	recurringFromRow,
	rollStateFromRow,
	type RecurringItem,
	type StoredEntry,
} from "../db/map.ts";
import type { SettingRow } from "../db/settings.ts";
import type { Envelope } from "@home-budget/core";

type Row<T extends { $inferSelect: unknown }> = T["$inferSelect"];

/** An account's bank-reported balances (the only stored balances). */
export interface AccountBalances {
	readonly role: AccountRole;
	readonly balanceCents: number | null;
	readonly availableCents: number | null;
	/** When the bank reported them (ISO moment). */
	readonly asOf: string | null;
}

/** One envelope move with its id (the core move has none). */
export interface MoveRecord {
	readonly id: string;
	readonly move: EnvelopeMove;
}

/** Everything the read routes build their answers from. */
export interface Household {
	readonly people: readonly Row<typeof t.people>[];
	readonly settingRows: readonly SettingRow[];
	/** The Christmas buyers' tags, removed buyers' too (MR-531): used on purpose, and no debt may take one. */
	readonly christmasTags: readonly string[];
	readonly recurring: readonly RecurringItem[];
	readonly envelopes: readonly Envelope[];
	/** Every envelope, archived ones too: only for deciding what a viewer may not see (see `privacy.ts`). */
	readonly everyEnvelope: readonly Envelope[];
	readonly moves: readonly MoveRecord[];
	readonly entries: readonly StoredEntry[];
	readonly movementRows: readonly MovementRow[];
	/** The Aliases table (not archived): a recurring item's usual owner comes from the alias its name fits (MR-186). */
	readonly aliases: readonly AliasRow[];
	readonly accounts: readonly AccountBalances[];
	/** The planned dates of recurring items a person changed or skipped on their own, the newest change for each date (MR-251). */
	readonly occurrenceOverrides: readonly OccurrenceOverride[];
	/** The planned costs that aren't removed (MR-430): the needs with a day go into the forecast. */
	readonly plannedCosts: readonly PlannedCost[];
	/** The active debt marked as the family loan (MR-137), as saved; none when no debt is. Its balance is the typed one: `owedToFamilyCents` adds the tagged moves. */
	readonly familyLoanDebt?: Debt;
	/** The tag of every debt that has one, paid off ones too (MR-484): a word a note may use to move that debt, and one no other tag may take. */
	readonly debtTags: readonly { readonly tag: string; readonly debtId: string }[];
}

/** Groups rows by a key, keeping their order. */
export function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
	const groups = new Map<string, T[]>();
	for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
	return groups;
}

/** What `loadHousehold` may be told. */
export interface LoadOptions {
	/**
	 * Read only the entries dated on or after this day (their parts and roll state with them), for a read that needs only a window
	 * of history (the warning flags and Insights read a few months, never the whole history). Everything else (the household's settings, recurring items, envelopes, aliases) is read whole.
	 * Left out = every entry, as every other read has it.
	 */
	readonly entriesFrom?: IsoDate;
	/**
	 * With `entriesFrom`: also read these entries (by id, at most 90: D1 allows 100 bound values in a statement) when they are older
	 * than the window, so the flags can still find a line a person marked long ago.
	 */
	readonly alsoEntryIds?: readonly string[];
}

/**
 * Reads the household for one request. `entriesFrom` bounds how far back entries are read; `alsoEntryIds` adds
 * older ones by id (90 at most).
 */
export async function loadHousehold(db: Db, options: LoadOptions = {}): Promise<Household> {
	const since = options.entriesFrom;
	const also = options.alsoEntryIds ?? [];
	const inWindow = since === undefined ? undefined : gte(t.entries.date, since);
	const entryWhere =
		inWindow === undefined
			? isNull(t.entries.archivedAt)
			: and(
					isNull(t.entries.archivedAt),
					also.length === 0 ? inWindow : or(inWindow, inArray(t.entries.id, also.slice(0, 90))),
				);
	// The entries a bounded read keeps: parts and roll state are read for those alone.
	const keptEntryIds = db.select({ id: t.entries.id }).from(t.entries).where(entryWhere);
	const [
		people,
		settingRows,
		recurringRows,
		envelopeRows,
		amountRows,
		closureRows,
		moveRows,
		correctionRows,
		entryRows,
		partRows,
		movementRows,
		accountRows,
		rollRows,
		aliasRows,
		changeRows,
		plannedRows,
		familyLoanRows,
		debtTagRows,
		buyerTagRows,
	] = await db.batch([
		db.select().from(t.people).where(isNull(t.people.archivedAt)).orderBy(asc(t.people.id)),
		db.select(t.settingColumns).from(t.settings),
		db.select().from(t.recurring).where(isNull(t.recurring.archivedAt)).orderBy(asc(t.recurring.id)),
		db.select().from(t.envelopes).orderBy(asc(t.envelopes.id)),
		db.select().from(t.envelopeWeeklyAmounts),
		db.select().from(t.envelopeClosures),
		db
			.select()
			.from(t.envelopeMoves)
			.where(isNull(t.envelopeMoves.archivedAt))
			.orderBy(asc(t.envelopeMoves.id)),
		db
			.select()
			.from(t.fundCorrections)
			.where(isNull(t.fundCorrections.undoneAt))
			.orderBy(asc(t.fundCorrections.createdAt), asc(t.fundCorrections.id)),
		db.select().from(t.entries).where(entryWhere).orderBy(asc(t.entries.date), asc(t.entries.id)),
		db
			.select()
			.from(t.entryParts)
			.where(since === undefined ? undefined : inArray(t.entryParts.entryId, keptEntryIds))
			.orderBy(asc(t.entryParts.entryId), asc(t.entryParts.position)),
		db
			.select()
			.from(t.moneyMovements)
			.where(isNull(t.moneyMovements.archivedAt))
			.orderBy(asc(t.moneyMovements.id)),
		db.select().from(t.accounts).where(isNull(t.accounts.archivedAt)).orderBy(asc(t.accounts.id)),
		db
			.select()
			.from(t.rollState)
			.where(since === undefined ? undefined : inArray(t.rollState.entryId, keptEntryIds))
			.orderBy(asc(t.rollState.entryId)),
		db.select().from(t.aliases).where(isNull(t.aliases.archivedAt)).orderBy(asc(t.aliases.id)),
		// The newest change for each planned date is the one in force (a `restore` row takes it away).
		db
			.select()
			.from(t.occurrenceChanges)
			.where(
				sql`${t.occurrenceChanges.id} IN (SELECT MAX(id) FROM occurrence_changes GROUP BY recurring_id, occurrence_date)`,
			)
			.orderBy(asc(t.occurrenceChanges.id)),
		db.select().from(t.plannedCosts).where(isNull(t.plannedCosts.archivedAt)).orderBy(asc(t.plannedCosts.id)),
		db
			.select()
			.from(t.debts)
			.where(and(eq(t.debts.tracksFamilyLoan, true), eq(t.debts.status, "active")))
			.limit(1),
		db
			.select({ id: t.debts.id, tag: t.debts.tag })
			.from(t.debts)
			.where(isNotNull(t.debts.tag))
			.orderBy(asc(t.debts.id)),
		db
			.select({ tag: t.christmasBuyers.tag })
			.from(t.christmasBuyers)
			.where(isNotNull(t.christmasBuyers.tag))
			.orderBy(asc(t.christmasBuyers.sortOrder)),
	]);
	const familyLoanRow = familyLoanRows.at(0);
	const partsByEntry = groupBy(partRows, (p) => p.entryId);
	// The day each rolled entry started rolling from: an unposted charge keeps counting in the week it was spent in.
	const originByEntry = new Map(
		rollRows.flatMap((row) => {
			const { origin } = rollStateFromRow(row);
			return origin === undefined ? [] : [[row.entryId, origin] as const];
		}),
	);
	const amountsByEnvelope = groupBy(amountRows, (a) => a.envelopeId);
	const closuresByEnvelope = groupBy(closureRows, (c) => c.envelopeId);
	const every = envelopeRows.map((row) => ({
		archived: row.archivedAt !== null,
		envelope: envelopeFromRows(
			row,
			amountsByEnvelope.get(row.id) ?? [],
			closuresByEnvelope.get(row.id) ?? [],
			correctionRows,
		),
	}));
	return {
		people,
		settingRows,
		christmasTags: buyerTagRows.flatMap((r) => (r.tag === null ? [] : [r.tag])),
		recurring: recurringRows.map(recurringFromRow),
		envelopes: every.filter((e) => !e.archived).map((e) => e.envelope),
		everyEnvelope: every.map((e) => e.envelope),
		moves: moveRows.map((row) => ({ id: row.id, move: moveFromRow(row) })),
		entries: entryRows.map((row) => {
			const stored = entryFromRows(row, partsByEntry.get(row.id) ?? []);
			const origin = originByEntry.get(row.id);
			return origin === undefined ? stored : { ...stored, spentOn: origin };
		}),
		movementRows: movementRows.map(movementFromRow),
		aliases: aliasRows.map(aliasFromRow),
		occurrenceOverrides: changeRows.flatMap((row) => occurrenceOverrideFromRow(row) ?? []),
		plannedCosts: plannedRows.map(plannedCostFromRow),
		...(familyLoanRow === undefined ? {} : { familyLoanDebt: debtOfRow(familyLoanRow) }),
		debtTags: debtTagRows.flatMap((row) => (row.tag === null ? [] : [{ tag: row.tag, debtId: row.id }])),
		accounts: accountRows.map((a) => ({
			role: a.role,
			balanceCents: a.balanceCents,
			availableCents: a.availableCents,
			asOf: a.balanceAsOf,
		})),
	};
}

/** The debt a row holds. */
export function debtOfRow(row: typeof t.debts.$inferSelect): Debt {
	return {
		id: row.id,
		name: row.name,
		kind: row.kind,
		balanceCents: row.balanceCents,
		balanceAsOf: parseIsoDate(row.balanceAsOf),
		aprBp: row.aprBp,
		minimumCents: row.minimumCents,
		deferredInterestCents: row.deferredInterestCents,
		status: row.status,
		...(row.endDate === null ? {} : { endDate: parseIsoDate(row.endDate) }),
		...(row.promoDeadline === null ? {} : { promoDeadline: parseIsoDate(row.promoDeadline) }),
		...(row.endedAt === null ? {} : { endedAt: parseIsoDate(row.endedAt) }),
		...(row.tracksFamilyLoan ? { tracksFamilyLoan: true } : {}),
		...(row.planId === null ? {} : { planId: row.planId }),
		...(row.tag === null ? {} : { tag: row.tag }),
		...(row.balanceFromBank ? { balanceFromBank: true } : {}),
		...(row.agencyDay === null ? {} : { agencyDay: row.agencyDay }),
		...(row.agencyPayoffDate === null ? {} : { agencyPayoffDate: parseIsoDate(row.agencyPayoffDate) }),
	};
}

/** A stored planned cost as core reads it (a stored day or event that is empty is left out). */
export function plannedCostFromRow(row: Row<typeof t.plannedCosts>): PlannedCost {
	return {
		id: row.id,
		name: row.name,
		amountCents: row.amountCents,
		kind: row.kind,
		...(row.plannedOn !== null && isIsoDate(row.plannedOn) ? { date: row.plannedOn } : {}),
		...(row.event === null ? {} : { event: row.event }),
		addedBy: row.addedBy,
	};
}
