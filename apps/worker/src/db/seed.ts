/**
 * The Addams household as database rows: everything in `@home-budget/mocks`, loaded into D1. Used by the tests
 * (`seedAddams(db)` after the migrations) and by the local database (`seedSql()` → `npm run db:seed:local`).
 * Deterministic: the same rows every time. Nothing in the Worker's request path imports this file.
 */

import type { BatchItem } from "drizzle-orm/batch";
import { getTableColumns } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { DEFAULT_ROLL_CAP_DAYS, parseIsoDate } from "@home-budget/core";
import {
	accountBalances,
	accounts as mockAccounts,
	aliases as mockAliases,
	auditLines,
	bankLineWords,
	cards as mockCards,
	debtFixtures,
	taxItemFixtures,
	taxYearFixtures,
	definedTagRecords,
	entryRecords,
	envelopes as mockEnvelopes,
	jobHealth as mockJobHealth,
	moves as mockMoves,
	movementRows,
	ownerSettings,
	people as mockPeople,
	pullLog as mockPullLog,
	reconcileRuns as mockRuns,
	recurring as mockRecurring,
	retirementFixture,
	rollStates,
	SEEDED_AT,
	settings as mockSettings,
} from "@home-budget/mocks";
import type { Db } from "./index.ts";
import {
	accountRow,
	aliasRow,
	cardRow,
	entryRows,
	envelopeRows,
	movementRow,
	moveRow,
	recurringRow,
	rollStateRow,
	tagRow,
	type RecurringItem,
	type StoredEntry,
} from "./map.ts";
import * as t from "./schema.ts";
import { SETTING_KEYS } from "./settings.ts";

type Insert<T extends SQLiteTable> = T["$inferInsert"];

/** Every table's rows, in an order where each table comes after the tables it points at. */
export interface SeedRows {
	readonly people: Insert<typeof t.people>[];
	readonly settings: Insert<typeof t.settings>[];
	readonly recurring: Insert<typeof t.recurring>[];
	readonly envelopes: Insert<typeof t.envelopes>[];
	readonly envelopeWeeklyAmounts: Insert<typeof t.envelopeWeeklyAmounts>[];
	readonly envelopeMoves: Insert<typeof t.envelopeMoves>[];
	readonly entries: Insert<typeof t.entries>[];
	readonly entryParts: Insert<typeof t.entryParts>[];
	readonly rollState: Insert<typeof t.rollState>[];
	readonly aliases: Insert<typeof t.aliases>[];
	readonly moneyMovements: Insert<typeof t.moneyMovements>[];
	readonly cards: Insert<typeof t.cards>[];
	readonly tags: Insert<typeof t.tags>[];
	readonly accounts: Insert<typeof t.accounts>[];
	readonly reconcileRuns: Insert<typeof t.reconcileRuns>[];
	readonly pullLog: Insert<typeof t.pullLog>[];
	readonly jobHealth: Insert<typeof t.jobHealth>[];
	readonly auditLog: Insert<typeof t.auditLog>[];
	readonly debts: Insert<typeof t.debts>[];
	readonly taxYears: Insert<typeof t.taxYears>[];
	readonly taxItems: Insert<typeof t.taxItems>[];
	readonly retirementProfiles: Insert<typeof t.retirementProfiles>[];
	readonly retirementAccounts: Insert<typeof t.retirementAccounts>[];
	readonly retirementBalances: Insert<typeof t.retirementBalances>[];
	readonly retirementEstimates: Insert<typeof t.retirementEstimates>[];
	readonly retirementAssumptions: Insert<typeof t.retirementAssumptions>[];
	readonly retirementPay: Insert<typeof t.retirementPay>[];
}

/** The day the seeded settings take effect (Settings are effective-dated). */
export const SEED_EFFECTIVE_FROM = parseIsoDate("2026-01-01");

const SETTING_LABELS = new Map<string, string>(
	Object.entries({
		[SETTING_KEYS.timeZone]: "Household time zone",
		[SETTING_KEYS.cushion]: "Cushion",
		[SETTING_KEYS.escrow]: "Escrow",
		[SETTING_KEYS.hoursPerWeek]: "Hours worked in a week",
		[SETTING_KEYS.mortgageWords]: "Mortgage words",
		[SETTING_KEYS.paycheckWords]: "Paycheck words",
		[SETTING_KEYS.virtualCardOwner]: "Virtual card owner",
		[SETTING_KEYS.reconcileMode]: "Reconcile mode",
		[SETTING_KEYS.rollCapDays]: "Roll cap (business days)",
		[SETTING_KEYS.backupFundTarget]: "Backup fund target",
		[SETTING_KEYS.sanityCap]: "Optional spending limit for Add it (cents)",
		[SETTING_KEYS.adminPhone]: "Admin's phone number (for Text <admin>)",
		[SETTING_KEYS.tagAliases]: "Other spellings of note tags (JSON)",
		[SETTING_KEYS.bankVirtualCardStart]: "Virtual card line starts with",
		[SETTING_KEYS.bankVirtualCardMarker]: "Virtual card line marker",
		[SETTING_KEYS.bankDebitLeads]: "Debit line openers",
		[SETTING_KEYS.bankCardWord]: "Word before the card digits",
		[SETTING_KEYS.bankPlaceCodes]: "Place codes",
		[SETTING_KEYS.bankTransferWords]: "Transfer words",
	}),
);

function settingRows(): Insert<typeof t.settings>[] {
	const values: readonly (readonly [string, string])[] = [
		[SETTING_KEYS.timeZone, mockSettings.timeZone],
		[SETTING_KEYS.cushion, String(mockSettings.cushionCents)],
		[SETTING_KEYS.escrow, String(mockSettings.escrowCents)],
		[SETTING_KEYS.backupFundTarget, String(mockSettings.backupFundTargetCents)],
		[SETTING_KEYS.mortgageWords, JSON.stringify(mockSettings.mortgageWords)],
		[SETTING_KEYS.paycheckWords, JSON.stringify(mockSettings.paycheckWords)],
		[SETTING_KEYS.virtualCardOwner, ownerSettings.virtualCardOwner],
		// A local database never writes from a bank pull; the mock runs below still show what a live run looks like.
		[SETTING_KEYS.reconcileMode, "dry-run"],
		[SETTING_KEYS.rollCapDays, String(DEFAULT_ROLL_CAP_DAYS)],
		// $100,000.00: Add it refuses anything at or above it and tells the person to ask the admin.
		[SETTING_KEYS.sanityCap, "10000000"],
		[SETTING_KEYS.adminPhone, mockSettings.adminPhone],
		[SETTING_KEYS.tagAliases, JSON.stringify(mockSettings.tagAliases)],
		[SETTING_KEYS.bankVirtualCardStart, bankLineWords.virtualCard.start],
		[SETTING_KEYS.bankVirtualCardMarker, bankLineWords.virtualCard.marker],
		[SETTING_KEYS.bankDebitLeads, JSON.stringify(bankLineWords.debitLeads)],
		[SETTING_KEYS.bankCardWord, bankLineWords.cardWord],
		[SETTING_KEYS.bankPlaceCodes, JSON.stringify(bankLineWords.placeCodes)],
		[SETTING_KEYS.bankTransferWords, JSON.stringify(bankLineWords.transferWords)],
	];
	return values.map(([key, value]) => ({
		key,
		effectiveFrom: SEED_EFFECTIVE_FROM,
		value,
		label: SETTING_LABELS.get(key) ?? key,
	}));
}

const pad = (n: number): string => String(n).padStart(3, "0");

/** The Addams household as rows. Pure and deterministic. */
export function addamsSeedRows(): SeedRows {
	const recurringItems: RecurringItem[] = mockRecurring.map((r, i) => ({
		id: `recurring-${pad(i + 1)}`,
		name: r.name,
		amountCents: r.amountCents,
		kind: r.kind,
		...(r.paycheck === undefined ? {} : { paycheck: r.paycheck }),
		schedule: r.schedule,
	}));
	const recurringId = (name: string): string => {
		const item = recurringItems.find((r) => r.name === name);
		if (item === undefined) throw new Error(`No recurring item named ${name}`);
		return item.id;
	};
	const envelopeParts = mockEnvelopes.map((e) => envelopeRows(e, SEEDED_AT));
	const entryParts = entryRecords.map((r): StoredEntry => ({
		id: r.id,
		date: r.date,
		amountCents: r.amountCents,
		status: r.status,
		source: r.source,
		confirmed: r.confirmed,
		...(r.previousAmountCents === undefined ? {} : { previousAmountCents: r.previousAmountCents }),
		...(r.expectedFinalCents === undefined ? {} : { expectedFinalCents: r.expectedFinalCents }),
		note: r.note,
		owner: r.owner,
		...(r.merchant === undefined ? {} : { merchant: r.merchant }),
		...(r.movementKind === undefined ? {} : { movementKind: r.movementKind }),
		...(r.recurring === undefined ? {} : { recurringId: recurringId(r.recurring) }),
		...(r.scheduledDate === undefined ? {} : { scheduledDate: r.scheduledDate }),
		...(r.postedOn === undefined ? {} : { postedOn: r.postedOn }),
		...(r.createdBy === undefined ? {} : { createdBy: r.createdBy }),
		parts: r.parts,
		createdAt: SEEDED_AT,
		updatedAt: SEEDED_AT,
	}));
	const accountId = (role: string): string => `account-${role}`;
	return {
		people: mockPeople.map((p) => ({
			id: p.id,
			name: p.name,
			role: p.role === "kid" ? null : p.role,
			tag: p.id,
			...(p.avatar === undefined ? {} : { avatar: p.avatar }),
			createdAt: SEEDED_AT,
		})),
		settings: settingRows(),
		recurring: recurringItems.map((r) => recurringRow(r, SEEDED_AT)),
		envelopes: envelopeParts.map((e) => e.envelope),
		envelopeWeeklyAmounts: envelopeParts.flatMap((e) => e.amounts),
		envelopeMoves: mockMoves.map((m, i) => moveRow(m, `move-${pad(i + 1)}`, SEEDED_AT)),
		entries: entryParts.map((e) => entryRows(e).entry),
		entryParts: entryParts.flatMap((e) => entryRows(e).parts),
		rollState: rollStates.map((r) => rollStateRow(r.entryId, { origin: r.origin })),
		aliases: mockAliases.map((a, i) => aliasRow(a, `alias-${pad(i + 1)}`, SEEDED_AT)),
		moneyMovements: movementRows.map((m, i) => movementRow(m, `movement-${pad(i + 1)}`, SEEDED_AT)),
		cards: mockCards.map((c, i) => cardRow(c, `card-${pad(i + 1)}`, SEEDED_AT)),
		tags: definedTagRecords().map((tag) => tagRow(tag, SEEDED_AT)),
		accounts: mockAccounts.map((a) => {
			const balance = accountBalances[a.role];
			return {
				...accountRow(a, accountId(a.role), SEEDED_AT),
				balanceCents: balance.balanceCents,
				availableCents: balance.availableCents,
				balanceAsOf: balance.asOf,
			};
		}),
		reconcileRuns: mockRuns.map((r) => ({
			id: r.id,
			startedAt: r.startedAt,
			finishedAt: r.finishedAt,
			mode: r.mode,
			outcome: r.outcome,
			windowFrom: r.windowFrom,
			windowTo: r.windowTo,
			today: r.today,
			matched: r.matched,
			amountDiffers: r.amountDiffers,
			missing: r.missing,
			extra: r.extra,
			pending: r.pending,
			added: r.added,
			updated: r.updated,
			balanceDiffCents: r.balanceDiffCents ?? null,
		})),
		pullLog: mockPullLog.map((p) => ({
			id: p.id,
			runId: p.runId,
			accountId: accountId(p.accountRole),
			pulledAt: p.pulledAt,
			ok: p.ok,
			itemCount: p.itemCount,
			pendingCount: p.pendingCount,
			bankUpdatedOn: p.bankUpdatedOn,
		})),
		jobHealth: [{ id: 1, ...mockJobHealth }],
		auditLog: auditLines.map((a) => ({
			at: a.at,
			actorKind: a.actor === "reconcile" ? "reconcile" : "person",
			actorId: a.actor === "reconcile" ? null : a.actor.person,
			action: a.action,
			tableName: a.table,
			recordId: a.recordId,
			before: a.before === undefined ? null : JSON.stringify(a.before),
			after: a.after === undefined ? null : JSON.stringify(a.after),
			runId: a.runId ?? null,
		})),
		debts: debtFixtures().map((debt, i) => ({
			id: debt.id,
			name: debt.name,
			kind: debt.kind,
			balanceCents: debt.balanceCents,
			balanceAsOf: debt.balanceAsOf,
			aprBp: debt.aprBp,
			minimumCents: debt.minimumCents,
			endDate: debt.endDate ?? null,
			promoDeadline: debt.promoDeadline ?? null,
			deferredInterestCents: debt.deferredInterestCents,
			status: debt.status,
			endedAt: debt.endedAt ?? null,
			recurringId: null,
			tracksFamilyLoan: debt.tracksFamilyLoan === true,
			createdBy: "gomez",
			createdAt: `2026-11-${String(i + 1).padStart(2, "0")}T15:00:00.000Z`,
			updatedAt: `2026-11-${String(i + 1).padStart(2, "0")}T15:00:00.000Z`,
		})),
		taxYears: taxYearFixtures().map((year, i) => ({
			id: year.id,
			year: year.taxYear,
			appointmentDate: year.appointmentDate ?? null,
			resultKind: year.result?.kind ?? null,
			resultCents: year.result?.cents ?? null,
			createdBy: "gomez",
			createdAt: `2026-12-${String(i + 1).padStart(2, "0")}T15:00:00.000Z`,
			updatedAt: `2026-12-${String(i + 1).padStart(2, "0")}T15:00:00.000Z`,
		})),
		taxItems: taxItemFixtures().map(({ yearId, position, item }, i) => ({
			id: item.id,
			yearId,
			formKind: item.formKind,
			label: item.label,
			holder: item.holder,
			status: item.status,
			whereItLives: item.whereItLives,
			valuesJson: item.values === undefined ? null : JSON.stringify(item.values),
			carriedFrom: item.carriedFrom,
			position,
			createdBy: "gomez",
			createdAt: `2026-12-01T15:${String(i % 60).padStart(2, "0")}:00.000Z`,
			updatedAt: `2026-12-01T15:${String(i % 60).padStart(2, "0")}:00.000Z`,
		})),
		...retirementRows(),
	};
}

/** The demo household's retirement savings (the Addams, made up), as rows. */
function retirementRows(): Pick<
	SeedRows,
	| "retirementProfiles"
	| "retirementAccounts"
	| "retirementBalances"
	| "retirementEstimates"
	| "retirementAssumptions"
	| "retirementPay"
> {
	const fixture = retirementFixture();
	const at = "2026-12-01T16:00:00.000Z";
	return {
		retirementProfiles: fixture.people.map((person) => ({
			personId: person.id,
			birthMonth: person.birthMonth ?? null,
			targetAge: person.targetAge,
			createdAt: at,
			updatedAt: at,
		})),
		retirementAccounts: fixture.accounts.map((account) => ({
			id: account.id,
			personId: account.personId,
			name: account.name,
			kind: account.kind,
			// A workplace plan stores no monthly figure: it is worked out from its pay (MR-593).
			ownMonthlyCents: account.kind === "workplace" ? 0 : account.ownMonthlyCents,
			employerMonthlyCents: account.kind === "workplace" ? 0 : account.employerMonthlyCents,
			last4: account.last4 ?? null,
			createdBy: "gomez",
			createdAt: at,
			updatedAt: at,
		})),
		retirementBalances: fixture.accounts.flatMap((account) =>
			account.balance === undefined
				? []
				: [
						{
							id: `${account.id}-bal`,
							accountId: account.id,
							asOf: account.balance.asOf,
							cents: account.balance.cents,
							source: account.balance.source,
							createdAt: at,
							updatedAt: at,
						},
					],
		),
		retirementEstimates: fixture.estimates.map((estimate) => ({
			id: `ret-est-${estimate.personId}`,
			personId: estimate.personId,
			enteredYear: estimate.enteredYear,
			at62Cents: estimate.at62Cents,
			at67Cents: estimate.at67Cents,
			at70Cents: estimate.at70Cents,
			createdBy: "gomez",
			createdAt: at,
		})),
		retirementAssumptions: [{ id: "household", ...fixture.assumptions, createdAt: at, updatedAt: at }],
		retirementPay: fixture.accounts.flatMap(({ id, pay }) =>
			pay === undefined
				? []
				: [
						{
							accountId: id,
							ownPercentBp: pay.ownPercentBp ?? null,
							employerPercentBp: pay.employerPercentBp ?? null,
							salaryCents: pay.salaryCents ?? null,
							createdAt: at,
							updatedAt: at,
						},
					],
		),
	};
}

/** D1 allows 100 bound values per statement; stay under it. */
const MAX_BOUND_VALUES = 90;

/** One table's seed rows, written either as Drizzle statements or as SQL text. */
export interface SeedTable {
	readonly table: SQLiteTable;
	readonly rows: readonly Record<string, unknown>[];
	/** INSERT statements for a database handle, split so none binds more than D1 allows. */
	readonly statements: (db: Db) => BatchItem<"sqlite">[];
}

function seedTable<T extends SQLiteTable & { $inferInsert: Record<string, unknown> }>(
	table: T,
	rows: Insert<T>[],
): SeedTable {
	const perStatement = Math.max(1, Math.floor(MAX_BOUND_VALUES / Object.keys(getTableColumns(table)).length));
	return {
		table,
		rows,
		statements: (db) => {
			const statements: BatchItem<"sqlite">[] = [];
			for (let i = 0; i < rows.length; i += perStatement) {
				statements.push(db.insert(table).values(rows.slice(i, i + perStatement)));
			}
			return statements;
		},
	};
}

/** Every table's rows with the table, parents first: the one place the insert order lives. */
export function seedTables(rows: SeedRows = addamsSeedRows()): SeedTable[] {
	return [
		seedTable(t.people, rows.people),
		seedTable(t.settings, rows.settings),
		seedTable(t.recurring, rows.recurring),
		seedTable(t.envelopes, rows.envelopes),
		seedTable(t.envelopeWeeklyAmounts, rows.envelopeWeeklyAmounts),
		seedTable(t.envelopeMoves, rows.envelopeMoves),
		seedTable(t.entries, rows.entries),
		seedTable(t.entryParts, rows.entryParts),
		seedTable(t.rollState, rows.rollState),
		seedTable(t.aliases, rows.aliases),
		seedTable(t.moneyMovements, rows.moneyMovements),
		seedTable(t.cards, rows.cards),
		seedTable(t.tags, rows.tags),
		seedTable(t.accounts, rows.accounts),
		seedTable(t.reconcileRuns, rows.reconcileRuns),
		seedTable(t.pullLog, rows.pullLog),
		seedTable(t.jobHealth, rows.jobHealth),
		seedTable(t.auditLog, rows.auditLog),
		seedTable(t.debts, rows.debts),
		seedTable(t.taxYears, rows.taxYears),
		seedTable(t.taxItems, rows.taxItems),
		seedTable(t.retirementProfiles, rows.retirementProfiles),
		seedTable(t.retirementAccounts, rows.retirementAccounts),
		seedTable(t.retirementBalances, rows.retirementBalances),
		seedTable(t.retirementEstimates, rows.retirementEstimates),
		seedTable(t.retirementAssumptions, rows.retirementAssumptions),
		seedTable(t.retirementPay, rows.retirementPay),
	];
}

/** Loads the Addams household into an empty, migrated database in one atomic batch. */
export async function seedAddams(db: Db): Promise<void> {
	const [first, ...rest] = seedTables().flatMap((table) => table.statements(db));
	if (first === undefined) return;
	await db.batch([first, ...rest]);
}
