/**
 * The D1 schema (SQLite through Drizzle): the parity tables only. Conventions, in one place:
 *
 * - Money is integer cents (`*_cents`), enforced by a CHECK because SQLite would keep 12.5 in an INTEGER column.
 * - Dates are TEXT 'YYYY-MM-DD' (household calendar days); moments are ISO UTC strings.
 * - Nothing is deleted: rows carry `archived_at`. Triggers (migrations 0001 and 0002) refuse DELETE, refuse an
 *   INSERT that would REPLACE an existing row (SQLite's REPLACE deletes without firing DELETE triggers), and keep
 *   ids and keys fixed. Foreign keys use NO ACTION, never CASCADE or RESTRICT. Two tables are exceptions on purpose:
 *   `settings` and `job_health` may be replaced or upserted (see ADR 0014); `entry_parts` and `roll_state` are
 *   working data.
 * - Locks are computed, never stored: an entry has only the `confirmed` flag reconcile sets. No grid layout.
 * - Balances are computed, never stored; the only balances kept are the bank's last reported ones on `accounts`.
 * - Fixed choices are CHECKed against the lists in `enums.ts` (which the core types constrain).
 */

import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { fourDigits, isFlag, isoDate, isoTimestamp, oneOf, wholeCents } from "./checks.ts";
import {
	ACCOUNT_ROLES,
	ACTOR_KINDS,
	BALANCE_HISTORY_KINDS,
	BANK_PROBLEMS,
	BOB_ASK_KINDS,
	BOB_CHANNELS,
	CADENCE_KINDS,
	COLLEGE_GOALS,
	DEBT_KINDS,
	DEBT_PLAN_ROLLOVER_ORDERS,
	DEBT_PLAN_STATUSES,
	DEBT_STATUSES,
	ENTRY_SOURCES,
	ENTRY_STATUSES,
	ENVELOPE_KINDS,
	FLAG_DISMISSAL_KINDS,
	RECONCILE_CHANGE_KINDS,
	OCCURRENCE_CHANGE_ACTIONS,
	type OccurrenceChangeAction,
	MOVEMENT_KINDS,
	PAYCHECK_FLAGS,
	RECURRING_KINDS,
	RECURRING_SUBKINDS,
	ROLES,
	RUN_MODES,
	RUN_OUTCOMES,
	SCHEDULE_UNITS,
	SHIFTS,
	TAX_FORM_KINDS,
	TAX_ITEM_STATUSES,
	TAX_RESULT_KINDS,
	RECEIPT_STATUSES,
	RECEIPT_FILE_TYPES,
	RETIREMENT_ACCOUNT_KINDS,
	RETIREMENT_BALANCE_SOURCES,
} from "./enums.ts";
import type {
	ActorKind,
	BalanceHistoryKind,
	BobAskKind,
	FlagDismissalKind,
	MovementKind,
	PaycheckFlag,
	ReconcileChangeKind,
	ReconcileUndoRowResult,
	RecurringKind,
	RecurringSubkind,
	Role,
	RunMode,
	RunOutcome,
} from "./enums.ts";
import type {
	AccountRole,
	BobChannel,
	EntrySource,
	EntryStatus,
	EnvelopeKind,
	Shift,
} from "@home-budget/core";

const bool = (name: string) => integer(name, { mode: "boolean" });

/** A person: a login (Admin or Member) or someone the household tracks without one, such as a child. */
export const people = sqliteTable(
	"people",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		/** No role = no login. */
		role: text("role").$type<Role>(),
		/** The owner tag people type in notes (`#gomez`); unique. */
		tag: text("tag").notNull().unique(),
		/** What the login service calls this person (Access identity). Set by the owner; never in git. */
		accessSubject: text("access_subject").unique(),
		/**
		 * One of the app's built-in icon keys (`AVATAR_KEYS` in core). Empty = show initials. Not CHECKed on purpose: a key
		 * the app doesn't know is read as empty (`avatarOf`), so the list can change in code alone.
		 */
		avatar: text("avatar"),
		/**
		 * The colour this person picked for their avatar (`AVATAR_COLOURS` in core). Empty = the automatic colour. Not CHECKed on
		 * purpose, like `avatar`: a colour the app doesn't know is read as empty (`avatarColourOf`).
		 */
		avatarColour: text("avatar_colour"),
		/**
		 * The picture this person uploaded: a `data:image/jpeg|png|webp;base64,...` address of at most 10 KB decoded, written
		 * only by the Account page after core's `checkAvatarPicture`. Empty = no picture (the colour and icon show). It is
		 * read with the rest of the row on every request, so the cap is small; it is never put in a snapshot, never logged.
		 * Not CHECKed on purpose: it is read back through `checkAvatarPicture` too (`pictureOf`), so a row that was edited by
		 * hand and is no longer a good picture is shown as no picture.
		 */
		avatarPicture: text("avatar_picture"),
		/**
		 * This person's own order of the dashboard's cards (MR-120): a JSON list of card ids. Empty = the app's own order.
		 * Not CHECKed on purpose: it is read through `cleanDashboardOrder`, so an id the app no longer knows is left out
		 * and the list of cards can change in code alone.
		 */
		dashboardOrder: text("dashboard_order"),
		/**
		 * This person's own layouts of the dashboard (MR-120): JSON `{ "wide": [...], "phone": [...] }`, each a list of cards with
		 * their width, whether hidden and what they show. A mode that is missing is the app's own layout. Not CHECKed on
		 * purpose: it is read through core's `cleanDashboardLayout`, so a card or setting the app no longer knows is left out and
		 * the list of cards can change in code alone. Written one mode at a time with SQLite's JSON functions.
		 */
		dashboardLayout: text("dashboard_layout"),
		/**
		 * This person's own phone number, normalised (digits with an optional leading +, 10 to 15 digits), set by them on the
		 * Account page. Nullable. Not CHECKed on purpose: the one writer runs core's `accountPhoneCheck`. The whole number never
		 * leaves the Worker: every answer carries only its last four digits (`phoneEndOf`).
		 */
		phone: text("phone"),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("people_role", oneOf(t.role, ROLES)),
		check("people_created_at", isoTimestamp(t.createdAt)),
		check("people_archived_at", isoTimestamp(t.archivedAt)),
	],
);

/**
 * Settings, effective-dated: a change is a new row for the key with a later `effective_from`, never an edit. Money
 * keys hold whole cents as digits; list keys hold a JSON array of strings. The value in force on a day is the
 * latest row at or before it (`settingOn` in `settings.ts`).
 */
export const settings = sqliteTable(
	"settings",
	{
		key: text("key").notNull(),
		effectiveFrom: text("effective_from").notNull(),
		value: text("value").notNull(),
		label: text("label").notNull(),
		notes: text("notes").notNull().default(""),
		/**
		 * An encrypted secret (`v1.<nonce>.<ciphertext>`, see `simplefin/sealed.ts`), null when there is none. Only the
		 * `simplefin_access` row uses it (the SimpleFIN access URL); `value` stays empty there. No query reads it by accident:
		 * every other read selects `settingColumns`, and no route returns it.
		 */
		sealedValue: text("sealed_value"),
	},
	(t) => [
		primaryKey({ columns: [t.key, t.effectiveFrom] }),
		check("settings_effective_from", isoDate(t.effectiveFrom)),
	],
);

/** What every read of Settings selects: all columns except the sealed secret, which only the SimpleFIN code reads. */
export const settingColumns = {
	key: settings.key,
	effectiveFrom: settings.effectiveFrom,
	value: settings.value,
	label: settings.label,
	notes: settings.notes,
};

/** A recurring item (bill, paycheck, transfer): its schedule fields are `Schedule` from core, flattened. */
export const recurring = sqliteTable(
	"recurring",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		amountCents: integer("amount_cents").notNull(),
		kind: text("kind").$type<RecurringKind>().notNull(),
		paycheck: text("paycheck").$type<PaycheckFlag>(),
		unit: text("unit").$type<"week" | "month" | "year">().notNull(),
		every: integer("every").notNull(),
		/** Week schedules: 0 = Sunday … 6 = Saturday. */
		weekday: integer("weekday"),
		/** Month and year schedules: the day of the month; or `lastDay` for the month's last day. */
		dayOfMonth: integer("day_of_month"),
		lastDay: bool("last_day").notNull().default(false),
		startDate: text("start_date").notNull(),
		endDate: text("end_date"),
		shift: text("shift").$type<Shift>().notNull(),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
		/** Names a Subscription or Other item (migration 0014); null for the kinds the `kind` column holds itself. */
		subkind: text("subkind").$type<RecurringSubkind>(),
	},
	(t) => [
		check("recurring_amount_cents", wholeCents(t.amountCents)),
		check("recurring_kind", oneOf(t.kind, RECURRING_KINDS)),
		check(
			"recurring_subkind",
			sql`${t.subkind} IS NULL OR (${oneOf(t.subkind, RECURRING_SUBKINDS)} AND ((${t.subkind} = 'subscription' AND ${t.kind} = 'fixed') OR (${t.subkind} = 'other' AND ${t.kind} = 'transfer')))`,
		),
		check("recurring_paycheck", oneOf(t.paycheck, PAYCHECK_FLAGS)),
		check("recurring_unit", oneOf(t.unit, SCHEDULE_UNITS)),
		check("recurring_shift", oneOf(t.shift, SHIFTS)),
		check("recurring_every", sql`typeof(${t.every}) = 'integer' AND ${t.every} >= 1`),
		check(
			"recurring_day",
			sql`(${t.unit} = 'week' AND typeof(${t.weekday}) = 'integer' AND ${t.weekday} BETWEEN 0 AND 6 AND ${t.dayOfMonth} IS NULL AND ${t.lastDay} = 0)
				OR (${t.unit} IN ('month', 'year') AND ${t.weekday} IS NULL AND (
					(typeof(${t.dayOfMonth}) = 'integer' AND ${t.dayOfMonth} BETWEEN 1 AND 31 AND ${t.lastDay} = 0)
					OR (${t.dayOfMonth} IS NULL AND ${t.lastDay} = 1)))`,
		),
		check("recurring_last_day", isFlag(t.lastDay)),
		check("recurring_start_date", isoDate(t.startDate)),
		check(
			"recurring_end_date",
			sql`${isoDate(t.endDate)} AND (${t.endDate} IS NULL OR ${t.endDate} >= ${t.startDate})`,
		),
		check("recurring_created_at", isoTimestamp(t.createdAt)),
		check("recurring_archived_at", isoTimestamp(t.archivedAt)),
	],
);

/** Envelopes: budget or fund, weekly (amounts in `envelope_weekly_amounts`) or custom (one date range and amount). */
export const envelopes = sqliteTable(
	"envelopes",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		/** The tag that assigns an entry to it; unique. */
		tag: text("tag").notNull().unique(),
		kind: text("kind").$type<EnvelopeKind>().notNull(),
		cadence: text("cadence").$type<"weekly" | "custom">().notNull(),
		customStart: text("custom_start"),
		customEnd: text("custom_end"),
		customCents: integer("custom_cents"),
		/** The day it was closed; none = open. */
		closedOn: text("closed_on"),
		private: bool("private").notNull().default(false),
		/** One of the standing weekly envelopes: never closed, renamed or archived. */
		builtIn: bool("built_in").notNull().default(false),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
		/**
		 * A savings plan's goal (MR-220, ADR 0029). All null = a plain envelope (today's behaviour). A goal sits on a custom envelope:
		 * its target is what the item costs, the opening amount what was already saved, the plan amount what is set aside each
		 * period. `custom_cents` is then what is set aside so far (the opening amount plus every `plan_deposits` row), kept in step by
		 * the Worker's one write path; the forecast holds it back like any envelope.
		 */
		goalTargetCents: integer("goal_target_cents"),
		goalTargetDate: text("goal_target_date"),
		goalPlanCents: integer("goal_plan_cents"),
		goalPeriod: text("goal_period").$type<"paycheck" | "week">(),
		goalOpeningCents: integer("goal_opening_cents"),
		goalNote: text("goal_note"),
		/** 1 = a private plan: hidden from the other person entirely, the admin included (they see only what is set aside). */
		goalPrivate: bool("goal_private"),
		/**
		 * A fund's goal (MR-320): the amount to reach and, optionally, the day to reach it by. Separate from the plan columns above (a
		 * savings plan has its own). Both null = no goal; a day needs an amount; only a fund has one.
		 */
		fundTargetCents: integer("fund_target_cents"),
		fundTargetDate: text("fund_target_date"),
	},
	(t) => [
		check("envelopes_kind", oneOf(t.kind, ENVELOPE_KINDS)),
		check(
			"envelopes_goal",
			sql`${t.goalTargetCents} IS NULL OR (typeof(${t.goalTargetCents}) = 'integer' AND ${t.goalTargetCents} BETWEEN 1 AND 9007199254740991
				AND ${t.goalPlanCents} IS NOT NULL AND ${t.goalPeriod} IS NOT NULL AND ${t.goalOpeningCents} IS NOT NULL
				AND ${t.cadence} = 'custom' AND ${t.builtIn} = 0 AND ${t.goalPrivate} IS NOT NULL)`,
		),
		check(
			"envelopes_goal_parts",
			sql`${t.goalTargetCents} IS NOT NULL OR (${t.goalTargetDate} IS NULL AND ${t.goalPlanCents} IS NULL AND ${t.goalPeriod} IS NULL
				AND ${t.goalOpeningCents} IS NULL AND ${t.goalNote} IS NULL AND ${t.goalPrivate} IS NULL)`,
		),
		check(
			"envelopes_goal_values",
			sql`${isoDate(t.goalTargetDate)} AND (${t.goalPlanCents} IS NULL OR (${wholeCents(t.goalPlanCents)} AND ${t.goalPlanCents} > 0))
				AND (${t.goalOpeningCents} IS NULL OR (${wholeCents(t.goalOpeningCents)} AND ${t.goalOpeningCents} >= 0))
				AND (${t.goalPeriod} IS NULL OR ${t.goalPeriod} IN ('paycheck', 'week')) AND ${isFlag(t.goalPrivate)}`,
		),
		check(
			"envelopes_goal_private",
			sql`${t.goalPrivate} IS NULL OR ${t.goalPrivate} = 0 OR (${t.kind} = 'budget' AND ${t.private} = 1)`,
		),
		check(
			"envelopes_fund_target",
			sql`${t.fundTargetCents} IS NULL OR (typeof(${t.fundTargetCents}) = 'integer' AND ${t.fundTargetCents} BETWEEN 1 AND 9007199254740991
				AND ${t.kind} = 'fund' AND ${t.goalTargetCents} IS NULL)`,
		),
		check(
			"envelopes_fund_target_date",
			sql`${t.fundTargetDate} IS NULL OR (${t.fundTargetCents} IS NOT NULL AND ${t.fundTargetDate} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(${t.fundTargetDate}) IS ${t.fundTargetDate})`,
		),
		check("envelopes_cadence", oneOf(t.cadence, CADENCE_KINDS)),
		check(
			"envelopes_cadence_fields",
			sql`(${t.cadence} = 'weekly' AND ${t.customStart} IS NULL AND ${t.customEnd} IS NULL AND ${t.customCents} IS NULL)
				OR (${t.cadence} = 'custom' AND ${t.customStart} IS NOT NULL AND ${t.customEnd} IS NOT NULL
					AND ${wholeCents(t.customCents)} AND ${t.customCents} >= 0 AND ${t.customEnd} >= ${t.customStart})`,
		),
		check(
			"envelopes_dates",
			sql`${isoDate(t.customStart)} AND ${isoDate(t.customEnd)} AND ${isoDate(t.closedOn)}`,
		),
		check(
			"envelopes_built_in",
			sql`${t.builtIn} = 0 OR (${t.cadence} = 'weekly' AND ${t.closedOn} IS NULL AND ${t.archivedAt} IS NULL)`,
		),
		check("envelopes_flags", sql`${isFlag(t.private)} AND ${isFlag(t.builtIn)}`),
		check("envelopes_created_at", isoTimestamp(t.createdAt)),
		check("envelopes_archived_at", isoTimestamp(t.archivedAt)),
	],
);

/** A weekly envelope's amount in force from a period's first day (Tuesday). A change is a new row. */
export const envelopeWeeklyAmounts = sqliteTable(
	"envelope_weekly_amounts",
	{
		envelopeId: text("envelope_id")
			.notNull()
			.references(() => envelopes.id),
		effectiveFrom: text("effective_from").notNull(),
		cents: integer("cents").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.envelopeId, t.effectiveFrom] }),
		check("envelope_weekly_amounts_cents", sql`${wholeCents(t.cents)} AND ${t.cents} >= 0`),
		check("envelope_weekly_amounts_effective_from", isoDate(t.effectiveFrom)),
	],
);

/**
 * A weekly envelope closed for one week (MR-184): "we are not shopping this week". One row per envelope and week (the week's first
 * day, a Tuesday); while `reopened_at` is empty the envelope holds nothing back that week. It opens again by itself the week after, so
 * nothing ever clears a row: a reopen fills `reopened_at`, and closing the same week again clears it (the audit log keeps each press).
 * Rows are never deleted or re-keyed.
 */
export const envelopeClosures = sqliteTable(
	"envelope_closures",
	{
		envelopeId: text("envelope_id")
			.notNull()
			.references(() => envelopes.id),
		/** The first day of the week it is closed for. */
		weekStart: text("week_start").notNull(),
		closedBy: text("closed_by")
			.notNull()
			.references(() => people.id),
		closedAt: text("closed_at").notNull(),
		/** When the admin took the closure back; none while it stands. */
		reopenedAt: text("reopened_at"),
	},
	(t) => [
		primaryKey({ columns: [t.envelopeId, t.weekStart] }),
		check("envelope_closures_week_start", isoDate(t.weekStart)),
		check("envelope_closures_closed_at", isoTimestamp(t.closedAt)),
		check("envelope_closures_reopened_at", isoTimestamp(t.reopenedAt)),
	],
);

/** Money moved between two envelopes within one period. Archived, never deleted. */
export const envelopeMoves = sqliteTable(
	"envelope_moves",
	{
		id: text("id").primaryKey(),
		periodStart: text("period_start").notNull(),
		fromEnvelopeId: text("from_envelope_id")
			.notNull()
			.references(() => envelopes.id),
		toEnvelopeId: text("to_envelope_id")
			.notNull()
			.references(() => envelopes.id),
		cents: integer("cents").notNull(),
		byPersonId: text("by_person_id")
			.notNull()
			.references(() => people.id),
		madeOn: text("made_on").notNull(),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("envelope_moves_cents", sql`${wholeCents(t.cents)} AND ${t.cents} > 0`),
		check("envelope_moves_distinct", sql`${t.fromEnvelopeId} <> ${t.toEnvelopeId}`),
		check("envelope_moves_dates", sql`${isoDate(t.periodStart)} AND ${isoDate(t.madeOn)}`),
		check("envelope_moves_created_at", isoTimestamp(t.createdAt)),
		check("envelope_moves_archived_at", isoTimestamp(t.archivedAt)),
		index("envelope_moves_period").on(t.periodStart),
	],
);

/**
 * Corrections of what a fund has left (MR-138): the admin types what Left should be and the difference is kept as one dated line.
 * It is not money: nothing in checking or the Ledger moves, and no earlier movement is rewritten. `cents` is signed (taken off what
 * is left when positive, put back when negative) and never 0. Undo sets `undone_at` and `undone_by` (once); the row stays, and the
 * audit log has the create and the undo. Nothing is deleted.
 */
export const fundCorrections = sqliteTable(
	"fund_corrections",
	{
		id: text("id").primaryKey(),
		envelopeId: text("envelope_id")
			.notNull()
			.references(() => envelopes.id),
		day: text("day").notNull(),
		cents: integer("cents").notNull(),
		note: text("note").notNull(),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		undoneAt: text("undone_at"),
		undoneBy: text("undone_by").references(() => people.id),
	},
	(t) => [
		check("fund_corrections_cents", sql`${wholeCents(t.cents)} AND ${t.cents} <> 0`),
		check("fund_corrections_day", isoDate(t.day)),
		check("fund_corrections_note", sql`length(${t.note}) <= 200`),
		check("fund_corrections_created_at", isoTimestamp(t.createdAt)),
		check("fund_corrections_undone_at", isoTimestamp(t.undoneAt)),
		check("fund_corrections_undone", sql`(${t.undoneAt} IS NULL) = (${t.undoneBy} IS NULL)`),
		index("fund_corrections_envelope").on(t.envelopeId),
	],
);

/**
 * What was set aside for a savings plan, one row per amount (MR-224). The plan's envelope holds the sum (`custom_cents`); a row
 * taken back is archived, never deleted.
 */
export const planDeposits = sqliteTable(
	"plan_deposits",
	{
		id: text("id").primaryKey(),
		envelopeId: text("envelope_id")
			.notNull()
			.references(() => envelopes.id),
		day: text("day").notNull(),
		cents: integer("cents").notNull(),
		note: text("note").notNull().default(""),
		byPersonId: text("by_person_id")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("plan_deposits_cents", sql`${wholeCents(t.cents)} AND ${t.cents} > 0`),
		check("plan_deposits_day", sql`${isoDate(t.day)} AND ${t.day} IS NOT NULL`),
		check("plan_deposits_created_at", isoTimestamp(t.createdAt)),
		check("plan_deposits_archived_at", isoTimestamp(t.archivedAt)),
		index("plan_deposits_envelope").on(t.envelopeId),
	],
);

/**
 * The household's debt management plan (MR-480 to MR-483, ADR 0039): one monthly payment to an agency that splits it across the debts
 * enrolled in it (`debts.plan_id`). Edited in place with an audit line; NEVER deleted: ending it sets `status = 'ended'` and `ended_at`.
 * At most ONE plan is active (a unique partial index). `recurring_id` is the one bill that pays it (null = none); a bill belongs to one
 * plan, ever, and the Worker also checks it is not a debt's (two tables, so no index can say it).
 */
export const debtPlans = sqliteTable(
	"debt_plans",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		recurringId: text("recurring_id").references(() => recurring.id),
		status: text("status").$type<(typeof DEBT_PLAN_STATUSES)[number]>().notNull().default("active"),
		endedAt: text("ended_at"),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
		/** Who gets the money a debt in the plan frees when it is paid off (MR-488). Added by ALTER TABLE ADD, as the next one is. */
		rolloverOrder: text("rollover_order")
			.$type<(typeof DEBT_PLAN_ROLLOVER_ORDERS)[number]>()
			.notNull()
			.default("smallest_balance"),
		/** The second bill, when the agency takes money from checking twice a month (MR-508). */
		secondRecurringId: text("second_recurring_id").references(() => recurring.id),
	},
	(t) => [
		check("debt_plans_name", sql`length(${t.name}) BETWEEN 1 AND 60 AND ${t.name} = trim(${t.name})`),
		check("debt_plans_status", oneOf(t.status, DEBT_PLAN_STATUSES)),
		check("debt_plans_rollover_order", oneOf(t.rolloverOrder, DEBT_PLAN_ROLLOVER_ORDERS)),
		check(
			"debt_plans_ended_at",
			sql`${isoDate(t.endedAt)} AND ((${t.status} = 'ended') = (${t.endedAt} IS NOT NULL))`,
		),
		check("debt_plans_created_at", sql`${isoTimestamp(t.createdAt)} AND ${t.createdAt} IS NOT NULL`),
		check("debt_plans_updated_at", sql`${isoTimestamp(t.updatedAt)} AND ${t.updatedAt} IS NOT NULL`),
		uniqueIndex("debt_plans_recurring_idx").on(t.recurringId),
		uniqueIndex("debt_plans_second_recurring_idx").on(t.secondRecurringId),
		check(
			"debt_plans_second_recurring",
			sql`${t.secondRecurringId} IS NULL OR ${t.secondRecurringId} IS NOT ${t.recurringId}`,
		),
		uniqueIndex("debt_plans_one_active_idx")
			.on(t.status)
			.where(sql`${t.status} = 'active'`),
	],
);

/**
 * What the household owes (MR-420 to MR-425, ADR 0038): a card, a loan, a store deal with a deadline, a payment plan or money owed to
 * a person. Edited in place (each change has an audit line with the row before and after); NEVER deleted: paying a debt off sets
 * `status = 'paid_off'` and `ended_at`. The CHECKs mirror core's `debtCheck`, so a row the check would refuse cannot be saved by any
 * other route. `balance_as_of` is the day the balance was last entered (the plan runs from today's date on that balance).
 * `recurring_id` links the debt to the recurring item that pays it (null = none); paying the debt off ends that item.
 */
export const debts = sqliteTable(
	"debts",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		kind: text("kind").$type<(typeof DEBT_KINDS)[number]>().notNull(),
		balanceCents: integer("balance_cents").notNull(),
		balanceAsOf: text("balance_as_of").notNull(),
		/** The yearly rate in basis points (2499 = 24.99%); 0 for none. */
		aprBp: integer("apr_bp").notNull().default(0),
		minimumCents: integer("minimum_cents").notNull(),
		endDate: text("end_date"),
		promoDeadline: text("promo_deadline"),
		deferredInterestCents: integer("deferred_interest_cents").notNull().default(0),
		status: text("status").$type<(typeof DEBT_STATUSES)[number]>().notNull().default("active"),
		endedAt: text("ended_at"),
		recurringId: text("recurring_id").references(() => recurring.id),
		/** This is the family loan (MR-137): tagged money in and out move its balance. Only money owed to a person; one active at most. */
		tracksFamilyLoan: bool("tracks_family_loan").notNull().default(false),
		/** The debt management plan this debt is enrolled in (MR-480); its rate and payment are then the plan's. Null = not in a plan. */
		planId: text("plan_id").references(() => debtPlans.id),
		/** The word a Ledger note types after `#` to move this debt's balance (MR-484); null = none. Lower case letters and hyphens. */
		tag: text("tag"),
		/** The last 4 the bank pull looks for (MR-551); null = none. */
		last4: text("last4"),
		/** The bank account it was filled from before (MR-551), or "". */
		bankAccountId: text("bank_account_id").notNull().default(""),
		/** The balance was read from the bank, so tagged lines don't move it (MR-551). */
		balanceFromBank: bool("balance_from_bank").notNull().default(false),
		/** The day of the month the agency says it pays this debt (MR-509); shown only, and only for a debt in the plan. */
		agencyDay: integer("agency_day"),
		/** The payoff date the agency lists (MR-509); shown only, and only for a debt in the plan. */
		agencyPayoffDate: text("agency_payoff_date"),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		check(
			"debts_family_loan",
			sql`${t.tracksFamilyLoan} IN (0, 1) AND (${t.tracksFamilyLoan} = 0 OR ${t.kind} = 'informal')`,
		),
		uniqueIndex("debts_family_loan_idx")
			.on(t.tracksFamilyLoan)
			.where(sql`${t.tracksFamilyLoan} = 1 AND ${t.status} = 'active'`),
		// Only a card or a loan is enrolled, and an enrolled debt has no bill of its own: the plan's bill is the payment.
		check(
			"debts_plan",
			sql`${t.planId} IS NULL OR (${t.kind} IN ('revolving', 'installment') AND ${t.recurringId} IS NULL)`,
		),
		index("debts_plan_idx").on(t.planId),
		// A tag is read in notes like the tag list's names (core's `tagNameProblem`). Nobody else holds it: the index.
		check(
			"debts_tag",
			sql`${t.tag} IS NULL OR (length(${t.tag}) BETWEEN 1 AND 30 AND ${t.tag} GLOB '[a-z]*' AND ${t.tag} NOT GLOB '*[^a-z-]*' AND ${t.tag} NOT GLOB '*--*' AND ${t.tag} NOT GLOB '*-')`,
		),
		uniqueIndex("debts_tag_idx").on(t.tag),
		check("debts_last4", sql`${t.last4} IS NULL OR ${fourDigits(t.last4)}`),
		check("debts_balance_from_bank", sql`${t.balanceFromBank} IN (0, 1)`),
		check(
			"debts_agency_day",
			sql`${t.agencyDay} IS NULL OR (${t.planId} IS NOT NULL AND typeof(${t.agencyDay}) = 'integer' AND ${t.agencyDay} BETWEEN 1 AND 31)`,
		),
		check(
			"debts_agency_payoff_date",
			sql`${t.agencyPayoffDate} IS NULL OR (${t.planId} IS NOT NULL AND ${isoDate(t.agencyPayoffDate)})`,
		),
		check("debts_name", sql`length(${t.name}) BETWEEN 1 AND 60 AND ${t.name} = trim(${t.name})`),
		check("debts_kind", oneOf(t.kind, DEBT_KINDS)),
		check("debts_balance", sql`${wholeCents(t.balanceCents)} AND ${t.balanceCents} BETWEEN 0 AND 100000000`),
		check("debts_balance_as_of", sql`${isoDate(t.balanceAsOf)} AND ${t.balanceAsOf} IS NOT NULL`),
		check(
			"debts_apr",
			sql`typeof(${t.aprBp}) = 'integer' AND ${t.aprBp} BETWEEN 0 AND 10000 AND (${t.kind} <> 'informal' OR ${t.aprBp} = 0)`,
		),
		check(
			"debts_minimum",
			sql`${wholeCents(t.minimumCents)} AND ${t.minimumCents} BETWEEN 0 AND 100000000 AND (${t.kind} = 'informal' OR ${t.minimumCents} > 0)`,
		),
		check(
			"debts_end_date",
			sql`${isoDate(t.endDate)} AND (${t.endDate} IS NULL OR (${t.kind} IN ('fixed_term', 'installment', 'managed_plan') AND ${t.endDate} <= '2100-12-31')) AND (${t.kind} NOT IN ('fixed_term', 'installment') OR ${t.endDate} IS NOT NULL)`,
		),
		check(
			"debts_promo_deadline",
			sql`${isoDate(t.promoDeadline)} AND ((${t.kind} = 'promo_purchase' AND ${t.promoDeadline} IS NOT NULL AND ${t.promoDeadline} <= '2100-12-31') OR (${t.kind} <> 'promo_purchase' AND ${t.promoDeadline} IS NULL))`,
		),
		check(
			"debts_deferred_interest",
			sql`${wholeCents(t.deferredInterestCents)} AND ${t.deferredInterestCents} BETWEEN 0 AND 100000000 AND (${t.kind} = 'promo_purchase' OR ${t.deferredInterestCents} = 0)`,
		),
		check("debts_status", oneOf(t.status, DEBT_STATUSES)),
		check(
			"debts_ended_at",
			sql`${isoDate(t.endedAt)} AND ((${t.status} = 'paid_off') = (${t.endedAt} IS NOT NULL))`,
		),
		check("debts_created_at", sql`${isoTimestamp(t.createdAt)} AND ${t.createdAt} IS NOT NULL`),
		check("debts_updated_at", sql`${isoTimestamp(t.updatedAt)} AND ${t.updatedAt} IS NOT NULL`),
		// A payment rule belongs to one debt, ever.
		uniqueIndex("debts_recurring_idx").on(t.recurringId),
		index("debts_status_idx").on(t.status),
	],
);

/**
 * What the bank pull has read from a debt's own account (MR-620): which account, since when the app has watched it, how current the
 * bank's data is, and the last pay day a missing payment was posted to Discord for. Working data like `bank_links`: rows are updated.
 */
export const debtBankWatch = sqliteTable(
	"debt_bank_watch",
	{
		debtId: text("debt_id")
			.primaryKey()
			.notNull()
			.references(() => debts.id),
		/** The account the lines came from: a debt linked to another one starts over. */
		bankAccountId: text("bank_account_id").notNull(),
		since: text("since").notNull(),
		/** The day payment checks start: moves up when the plan's terms change or days went unread. */
		paySince: text("pay_since").notNull(),
		/** The debt's plan ("" for none) and pay day and amount when last read: a change restarts the checks. */
		planId: text("plan_id").notNull(),
		terms: text("terms").notNull(),
		through: text("through").notNull(),
		alertedDue: text("alerted_due"),
	},
	(t) => [
		check("debt_bank_watch_since", isoDate(t.since)),
		check("debt_bank_watch_pay_since", isoDate(t.paySince)),
		check("debt_bank_watch_through", isoDate(t.through)),
		check("debt_bank_watch_alerted_due", sql`${t.alertedDue} IS NULL OR ${isoDate(t.alertedDue)}`),
	],
);

/**
 * The posted lines of a debt's own account that a check reads (MR-620 to MR-622): payments, interest and fees, and for a debt in the
 * plan its purchases too. Never Ledger lines. Money paid to the debt is positive. The description is the bank's text, cleaned.
 */
export const debtBankLines = sqliteTable(
	"debt_bank_lines",
	{
		debtId: text("debt_id")
			.notNull()
			.references(() => debts.id),
		bankLineId: text("bank_line_id").notNull(),
		day: text("day").notNull(),
		amountCents: integer("amount_cents").notNull(),
		description: text("description").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.debtId, t.bankLineId] }),
		check("debt_bank_lines_day", isoDate(t.day)),
		check("debt_bank_lines_amount", wholeCents(t.amountCents)),
	],
);

/**
 * A tax year the household keeps a checklist for (MR-446, MR-447): tax year 2025 is filed in 2026. `year` is unique (one row per year,
 * so two copies of one press can only start it once). `appointment_date` is optional and is a day in the filing year. Edited in place
 * (the appointment); set aside with `archived_at` (MR-455) and never deleted, except by the guarded delete of a set-aside year more than 4 tax years old (MR-456; the trigger wants its tombstone audit line). `updated_at` is the row's `basis`: a change made since the page read it is stale.
 */
export const taxYears = sqliteTable(
	"tax_years",
	{
		id: text("id").primaryKey(),
		year: integer("year").notNull(),
		appointmentDate: text("appointment_date"),
		/** What the finished return came to (MR-454): `refund` or `owed`, with whole cents. Both NULL until the admin types it. */
		resultKind: text("result_kind"),
		resultCents: integer("result_cents"),
		archivedAt: text("archived_at"),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		check("tax_years_year", sql`typeof(${t.year}) = 'integer' AND ${t.year} BETWEEN 2000 AND 2100`),
		check("tax_years_appointment", sql`${isoDate(t.appointmentDate)}`),
		check(
			"tax_years_result",
			sql`(${t.resultKind} IS NULL AND ${t.resultCents} IS NULL) OR (${t.resultKind} IS NOT NULL AND ${oneOf(t.resultKind, TAX_RESULT_KINDS)} AND typeof(${t.resultCents}) = 'integer' AND ${t.resultCents} BETWEEN 0 AND 1000000000)`,
		),
		check("tax_years_archived_at", isoTimestamp(t.archivedAt)),
		check("tax_years_created_at", sql`${isoTimestamp(t.createdAt)} AND ${t.createdAt} IS NOT NULL`),
		check("tax_years_updated_at", sql`${isoTimestamp(t.updatedAt)} AND ${t.updatedAt} IS NOT NULL`),
		uniqueIndex("tax_years_year_idx").on(t.year),
	],
);

/**
 * One expected tax form of a year (MR-446 to MR-449): its kind, a label (the employer, bank or lender), whose it is (a person's id or
 * `household`), where it stands, a note on where the paper or file lives, and the numbers copied off it as JSON (`values_json`, null
 * until saved). The numbers are the household's own tax data: they are never written to the audit log or any log. A form can be
 * `entered` only with numbers saved, and the numbers' kind is the form's kind. Edited in place; Remove sets `archived_at`; deleted only with its set-aside year (MR-456).
 * `updated_at` is the row's `basis`. No field holds a Social Security number (core refuses text shaped like one before it gets here).
 */
export const taxItems = sqliteTable(
	"tax_items",
	{
		id: text("id").primaryKey(),
		yearId: text("year_id")
			.notNull()
			.references(() => taxYears.id),
		formKind: text("form_kind").$type<(typeof TAX_FORM_KINDS)[number]>().notNull(),
		label: text("label").notNull(),
		holder: text("holder").notNull(),
		status: text("status").$type<(typeof TAX_ITEM_STATUSES)[number]>().notNull().default("expected"),
		whereItLives: text("where_it_lives").notNull().default(""),
		valuesJson: text("values_json"),
		carriedFrom: bool("carried_from").notNull().default(false),
		/** The order the list shows (the order it was made in, last year's order kept when a year is copied). */
		position: integer("position").notNull(),
		archivedAt: text("archived_at"),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		check("tax_items_form_kind", oneOf(t.formKind, TAX_FORM_KINDS)),
		check("tax_items_label", sql`length(${t.label}) BETWEEN 1 AND 60 AND ${t.label} = trim(${t.label})`),
		check("tax_items_holder", sql`length(${t.holder}) BETWEEN 1 AND 64`),
		check("tax_items_status", oneOf(t.status, TAX_ITEM_STATUSES)),
		check("tax_items_where", sql`length(${t.whereItLives}) <= 200`),
		check(
			"tax_items_values",
			sql`(${t.valuesJson} IS NULL OR (json_valid(${t.valuesJson}) AND json_extract(${t.valuesJson}, '$.kind') IS ${t.formKind} AND length(${t.valuesJson}) <= 4000)) AND (${t.status} <> 'entered' OR ${t.valuesJson} IS NOT NULL)`,
		),
		check("tax_items_carried", sql`${t.carriedFrom} IN (0, 1)`),
		check("tax_items_position", sql`typeof(${t.position}) = 'integer' AND ${t.position} >= 0`),
		check("tax_items_archived_at", isoTimestamp(t.archivedAt)),
		check("tax_items_created_at", sql`${isoTimestamp(t.createdAt)} AND ${t.createdAt} IS NOT NULL`),
		check("tax_items_updated_at", sql`${isoTimestamp(t.updatedAt)} AND ${t.updatedAt} IS NOT NULL`),
		// One live form per kind and label in a year (core's check ignores capitals and spaces; this is the plain-text twin).
		uniqueIndex("tax_items_label_idx")
			.on(t.yearId, t.formKind, sql`lower(${t.label})`)
			.where(sql`${t.archivedAt} IS NULL`),
		index("tax_items_year_idx").on(t.yearId, t.position),
	],
);

/**
 * Entries: one amount on one day. Status Planned / Charged / Pending / Posted and source typed / bank are the
 * two fixed choices; `previous_amount_cents` is "Amount changed" (what it was before the bank's amount);
 * `expected_final_cents` is the tip-style override on a Pending entry; `confirmed` is reconcile having matched a
 * Posted entry. There is no lock column: locked = Posted + confirmed, a day locks from its entries and the bank's
 * balance, both computed; `unlocked` is the one mark an admin's unlock leaves (MR-140). Archived, never deleted.
 */
export const entries = sqliteTable(
	"entries",
	{
		id: text("id").primaryKey(),
		date: text("date").notNull(),
		amountCents: integer("amount_cents").notNull(),
		previousAmountCents: integer("previous_amount_cents"),
		expectedFinalCents: integer("expected_final_cents"),
		status: text("status").$type<EntryStatus>().notNull(),
		source: text("source").$type<EntrySource>().notNull(),
		confirmed: bool("confirmed").notNull().default(false),
		note: text("note").notNull().default(""),
		/** A person id, or the literal 'household'. Checked by the Worker (there is no household row to point at). */
		owner: text("owner").notNull(),
		/** The canonical merchant an alias gave it when it was created or imported. */
		merchant: text("merchant"),
		/** Which money movement it is, saved on the entry like an alias result. */
		movementKind: text("movement_kind").$type<MovementKind>(),
		/** The recurring item that placed it (forecast) or that reconcile matched it to. */
		recurringId: text("recurring_id").references(() => recurring.id),
		/** The day a recurring schedule said, before a shift moved it (the mortgage pot counts by this day). */
		scheduledDate: text("scheduled_date"),
		/** The day the bank posted a bank-brought or bank-posted entry; null until then. A fact for display, never a rule input. */
		postedOn: text("posted_on"),
		/** 1 = a fund's "check back": money out that goes back to the giver, not spending (MR-135). Null otherwise. Money out only. */
		fundReturn: integer("fund_return"),
		createdBy: text("created_by").references(() => people.id),
		/** The person who ticked Private on the Lynx Ledger: only they see the description. Null = not private. */
		privateBy: text("private_by").references(() => people.id),
		/** The entry once needed a note (a bare Venmo): its note stays open to edit after it locks. */
		neededNote: bool("needed_note").notNull().default(false),
		/**
		 * A note a person wrote about this line (MR-270), kept apart from `note` (the line's name, which reconcile and an alias
		 * may rewrite): nothing automatic ever writes it, and it is the only column a note press touches. Null = none.
		 */
		userNote: text("user_note"),
		/**
		 * An admin unlocked this bank-matched Posted entry (MR-140): open to edit, still the bank's line, locked again by the next
		 * bank check that matches it (or by the admin). Only ever 1 while Posted and not confirmed; every writer that moves the
		 * status, confirms it or takes the bank's amount sets it back to 0.
		 */
		unlocked: bool("unlocked").notNull().default(false),
		/**
		 * Where the household put this line among its day's lines (MR-155): 0, 1, 2 ... Null = no place (the usual order). Display
		 * only: no rule reads it. Writing it never moves `updated_at` (an Undo of an edit stays good); a line that changes day, or
		 * that a pull rolls to another day, loses it.
		 */
		sortOrder: integer("sort_order"),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("entries_date", sql`${t.date} IS NOT NULL AND ${isoDate(t.date)} AND ${isoDate(t.scheduledDate)}`),
		check("entries_posted_on", isoDate(t.postedOn)),
		check(
			"entries_fund_return",
			sql`${t.fundReturn} IS NULL OR (${t.fundReturn} = 1 AND ${t.amountCents} < 0)`,
		),
		check(
			"entries_cents",
			sql`${wholeCents(t.amountCents)} AND ${wholeCents(t.previousAmountCents)} AND ${wholeCents(t.expectedFinalCents)}`,
		),
		check("entries_status", oneOf(t.status, ENTRY_STATUSES)),
		check("entries_source", oneOf(t.source, ENTRY_SOURCES)),
		check("entries_movement_kind", oneOf(t.movementKind, MOVEMENT_KINDS)),
		check(
			"entries_confirmed",
			sql`${t.confirmed} IN (0, 1) AND (${t.confirmed} = 0 OR ${t.status} = 'posted')`,
		),
		check(
			"entries_unlocked",
			sql`${t.unlocked} IN (0, 1) AND (${t.unlocked} = 0 OR (${t.status} = 'posted' AND ${t.confirmed} = 0))`,
		),
		check(
			"entries_sort_order",
			sql`${t.sortOrder} IS NULL OR (typeof(${t.sortOrder}) = 'integer' AND ${t.sortOrder} >= 0 AND ${t.sortOrder} < 1000)`,
		),
		check("entries_owner", sql`length(${t.owner}) > 0`),
		check("entries_expected_final", sql`${t.expectedFinalCents} IS NULL OR ${t.status} = 'pending'`),
		check(
			"entries_amount_changed",
			sql`${t.previousAmountCents} IS NULL OR (${t.status} <> 'planned' AND ${t.previousAmountCents} <> ${t.amountCents})`,
		),
		check(
			"entries_timestamps",
			sql`${isoTimestamp(t.createdAt)} AND ${isoTimestamp(t.updatedAt)} AND ${isoTimestamp(t.archivedAt)}`,
		),
		index("entries_date_idx").on(t.date),
		index("entries_status_idx").on(t.status),
		index("entries_recurring_idx").on(t.recurringId),
	],
);

/** The envelope parts of an entry, in order: one row per part (a plain charge has one, a split has 2–3). */
export const entryParts = sqliteTable(
	"entry_parts",
	{
		entryId: text("entry_id")
			.notNull()
			.references(() => entries.id),
		position: integer("position").notNull(),
		envelopeId: text("envelope_id")
			.notNull()
			.references(() => envelopes.id),
		/** Cents of spending, positive. */
		cents: integer("cents").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.entryId, t.position] }),
		uniqueIndex("entry_parts_envelope").on(t.entryId, t.envelopeId),
		check("entry_parts_cents", sql`${wholeCents(t.cents)} AND ${t.cents} > 0`),
		check("entry_parts_position", sql`typeof(${t.position}) = 'integer' AND ${t.position} >= 0`),
		index("entry_parts_envelope_idx").on(t.envelopeId),
	],
);

/** Roll state per entry: the day it sat on before it first rolled, and the day its pending bank item vanished. */
export const rollState = sqliteTable(
	"roll_state",
	{
		entryId: text("entry_id")
			.primaryKey()
			.references(() => entries.id),
		origin: text("origin"),
		vanishedOn: text("vanished_on"),
	},
	(t) => [check("roll_state_dates", sql`${isoDate(t.origin)} AND ${isoDate(t.vanishedOn)}`)],
);

/**
 * The Lynx Ledger's short-lived working rows (never history): the answer a request id got, so a retry writes once, and the
 * copy an Undo needs for a few minutes after an edit or a delete. Purged by the Worker on every ledger write, so a
 * transaction deleted for good leaves nothing behind once its Undo is gone. No guard triggers, like `entry_parts`.
 */
export const ledgerWork = sqliteTable(
	"ledger_work",
	{
		/** `request:<requestId>` or `undo:<undoId>`. */
		key: text("key").primaryKey(),
		kind: text("kind").$type<"request" | "undo">().notNull(),
		actorId: text("actor_id")
			.notNull()
			.references(() => people.id),
		/** The entry it is about (no foreign key: a deleted entry is the point). */
		entryId: text("entry_id").notNull(),
		/** JSON: the answer (a request), or the entry as it was (an undo). */
		payload: text("payload").notNull(),
		/** How many audit lines the entry had right after the write: an Undo is good only while that is still true. */
		auditCount: integer("audit_count").notNull().default(0),
		createdAt: text("created_at").notNull(),
	},
	(t) => [
		check("ledger_work_kind", sql`${t.kind} IN ('request', 'undo')`),
		check("ledger_work_payload", sql`json_valid(${t.payload})`),
		check("ledger_work_at", isoTimestamp(t.createdAt)),
		index("ledger_work_at_idx").on(t.createdAt),
	],
);

/** The Aliases table: words that pick out a merchant, with its usual envelope and owner. */
export const aliases = sqliteTable(
	"aliases",
	{
		id: text("id").primaryKey(),
		match: text("match").notNull(),
		merchant: text("merchant").notNull(),
		envelopeId: text("envelope_id").references(() => envelopes.id),
		/** A person id or 'household'. */
		owner: text("owner"),
		/** A payment to a household credit card. */
		cardPayment: bool("card_payment").notNull().default(false),
		notes: text("notes").notNull().default(""),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("aliases_card_payment", isFlag(t.cardPayment)),
		check("aliases_created_at", isoTimestamp(t.createdAt)),
		check("aliases_archived_at", isoTimestamp(t.archivedAt)),
		index("aliases_match_idx").on(t.match),
	],
);

/**
 * The Money movements table: the words that mean a movement kind for money in and for money out. The kinds are
 * fixed in code (core's MOVEMENT_KINDS); only the words live here.
 */
export const moneyMovements = sqliteTable(
	"money_movements",
	{
		id: text("id").primaryKey(),
		match: text("match").notNull(),
		moneyIn: text("money_in").$type<MovementKind>(),
		moneyOut: text("money_out").$type<MovementKind>(),
		/** For an allowance: the person it's for. */
		personId: text("person_id").references(() => people.id),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("money_movements_in", oneOf(t.moneyIn, MOVEMENT_KINDS)),
		check("money_movements_out", oneOf(t.moneyOut, MOVEMENT_KINDS)),
		check("money_movements_one_side", sql`${t.moneyIn} IS NOT NULL OR ${t.moneyOut} IS NOT NULL`),
		check(
			"money_movements_person",
			sql`${t.personId} IS NULL OR ifnull(${t.moneyIn}, '') = 'allowance' OR ifnull(${t.moneyOut}, '') = 'allowance'`,
		),
		check("money_movements_created_at", isoTimestamp(t.createdAt)),
		check("money_movements_archived_at", isoTimestamp(t.archivedAt)),
	],
);

/** The Cards registry: a debit card's last 4 digits and whose it is, with inclusive dates. */
export const cards = sqliteTable(
	"cards",
	{
		id: text("id").primaryKey(),
		last4: text("last4").notNull(),
		owner: text("owner")
			.notNull()
			.references(() => people.id),
		fromDate: text("from_date"),
		toDate: text("to_date"),
		notes: text("notes").notNull().default(""),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("cards_last4", sql`${t.last4} IS NOT NULL AND ${fourDigits(t.last4)}`),
		check(
			"cards_dates",
			sql`${isoDate(t.fromDate)} AND ${isoDate(t.toDate)} AND (${t.fromDate} IS NULL OR ${t.toDate} IS NULL OR ${t.toDate} >= ${t.fromDate})`,
		),
		check("cards_created_at", isoTimestamp(t.createdAt)),
		check("cards_archived_at", isoTimestamp(t.archivedAt)),
	],
);

/**
 * The defined tag list (MR-190): a short list of tags the household chose on purpose. A tag is still written in a note as `#name`,
 * so the stored form of a tag on an entry is the note; this table gives a word a label and a note, and says it is on purpose. The
 * name is a lowercase slug, unique, and never changes (a trigger holds it); a row is archived, never deleted.
 */
export const tags = sqliteTable(
	"tags",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull().unique(),
		label: text("label").notNull(),
		note: text("note").notNull().default(""),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check(
			"tags_name",
			sql`length(${t.name}) BETWEEN 1 AND 30 AND ${t.name} GLOB '[a-z]*' AND ${t.name} NOT GLOB '*[^a-z-]*' AND ${t.name} NOT GLOB '*--*' AND ${t.name} NOT GLOB '*-'`,
		),
		check("tags_label", sql`length(trim(${t.label})) BETWEEN 1 AND 40`),
		check("tags_note", sql`length(${t.note}) <= 200`),
		check("tags_created_at", isoTimestamp(t.createdAt)),
		check("tags_archived_at", isoTimestamp(t.archivedAt)),
	],
);

/**
 * Planned costs (MR-430 to MR-435): things the household knows it will pay for. A **need** with a day feeds the forecast; a **want** gets a
 * "can we afford it?" answer. `planned_on` is a day, `event` a free-text name (a sale event's own table may link it later); a row needs one
 * of the two. `amount_cents` is the cost itself, above 0. Edited in place by the person who added it or the admin (the audit log keeps what it
 * was); removed means archived, never deleted. Its triggers are migration 0046's.
 */
export const plannedCosts = sqliteTable(
	"planned_costs",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		amountCents: integer("amount_cents").notNull(),
		kind: text("kind").$type<"need" | "want">().notNull(),
		plannedOn: text("planned_on"),
		event: text("event"),
		addedBy: text("added_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("planned_costs_name", sql`length(trim(${t.name})) BETWEEN 1 AND 200`),
		check(
			"planned_costs_amount",
			sql`${wholeCents(t.amountCents)} AND ${t.amountCents} BETWEEN 1 AND 100000000`,
		),
		check("planned_costs_kind", oneOf(t.kind, ["need", "want"])),
		check("planned_costs_day", isoDate(t.plannedOn)),
		check("planned_costs_event", sql`${t.event} IS NULL OR length(trim(${t.event})) BETWEEN 1 AND 120`),
		check("planned_costs_when", sql`${t.plannedOn} IS NOT NULL OR ${t.event} IS NOT NULL`),
		check("planned_costs_created_at", isoTimestamp(t.createdAt)),
		check("planned_costs_archived_at", isoTimestamp(t.archivedAt)),
	],
);

/**
 * Who buys Christmas gifts (MR-580, MR-581): the admin's list. Santa, Family, Fund and Secret Santa are inserted by migration 0062
 * (`created_by` null). A removed buyer is archived (`archived_at`) and can be restored; a row is never deleted or replaced. Names and
 * tags are kept unique by the write (`christmas-writes.ts`), not by an index, so a restore of swapped names can't fail half way.
 */
export const christmasBuyers = sqliteTable(
	"christmas_buyers",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		/** The Ledger tag, without the `#`. */
		tag: text("tag"),
		sortOrder: integer("sort_order").notNull(),
		createdBy: text("created_by").references(() => people.id),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("christmas_buyers_name", sql`length(trim(${t.name})) BETWEEN 1 AND 30`),
		check("christmas_buyers_tag", sql`${t.tag} IS NULL OR length(${t.tag}) BETWEEN 1 AND 60`),
		check("christmas_buyers_sort_order", sql`typeof(${t.sortOrder}) = 'integer' AND ${t.sortOrder} >= 0`),
		check("christmas_buyers_created_at", isoTimestamp(t.createdAt)),
		check("christmas_buyers_archived_at", isoTimestamp(t.archivedAt)),
	],
);

/**
 * Christmas gifts (MR-491 to MR-495): one row per gift on a season's list (`year`). `purchased_on` is set exactly when the gift is
 * bought; `actual_cents` (the real price) only then. `fund_id` is the fund envelope a Fund gift is paid from. A removed gift, and one
 * not bought when its season closed, is archived (`archived_at`), never deleted. Its triggers are migration 0060's.
 */
export const christmasGifts = sqliteTable(
	"christmas_gifts",
	{
		id: text("id").primaryKey(),
		year: integer("year").notNull(),
		recipient: text("recipient").notNull(),
		item: text("item").notNull(),
		/** A JSON array of web addresses (MR-496). */
		links: text("links").notNull().default("[]"),
		plannedCents: integer("planned_cents"),
		actualCents: integer("actual_cents"),
		buyer: text("buyer").references(() => christmasBuyers.id),
		store: text("store"),
		purchasedOn: text("purchased_on"),
		wrapped: bool("wrapped").notNull().default(false),
		sent: bool("sent").notNull().default(false),
		note: text("note"),
		fundId: text("fund_id").references(() => envelopes.id),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
		/** The receipt it was marked bought from (MR-507); means nothing once it is not bought. Last: inserts list columns by place. */
		receiptId: text("receipt_id").references(() => receipts.id),
		/** Which item of that receipt (core's `receiptLineKey`): an item is one gift. */
		receiptLine: text("receipt_line"),
	},
	(t) => [
		check("christmas_gifts_year", sql`${t.year} BETWEEN 2020 AND 2100`),
		check("christmas_gifts_recipient", sql`length(trim(${t.recipient})) BETWEEN 1 AND 60`),
		check("christmas_gifts_item", sql`length(trim(${t.item})) BETWEEN 1 AND 120`),
		check(
			"christmas_gifts_planned",
			sql`${wholeCents(t.plannedCents)} AND (${t.plannedCents} IS NULL OR ${t.plannedCents} BETWEEN 1 AND 100000000)`,
		),
		check(
			"christmas_gifts_links",
			sql`json_valid(${t.links}) AND json_type(${t.links}) = 'array' AND json_array_length(${t.links}) <= 10`,
		),
		check("christmas_gifts_store", sql`${t.store} IS NULL OR length(trim(${t.store})) BETWEEN 1 AND 60`),
		check("christmas_gifts_ticks", sql`${isFlag(t.wrapped)} AND ${isFlag(t.sent)}`),
		check(
			"christmas_gifts_actual",
			sql`${wholeCents(t.actualCents)} AND (${t.actualCents} IS NULL OR ${t.actualCents} BETWEEN 1 AND 100000000)`,
		),
		check("christmas_gifts_purchased_on", isoDate(t.purchasedOn)),
		check(
			"christmas_gifts_actual_needs_purchase",
			sql`${t.actualCents} IS NULL OR ${t.purchasedOn} IS NOT NULL`,
		),
		check("christmas_gifts_note", sql`${t.note} IS NULL OR length(trim(${t.note})) BETWEEN 1 AND 200`),
		check("christmas_gifts_fund_buyer", sql`${t.fundId} IS NULL OR ${t.buyer} IS 'fund'`),
		check("christmas_gifts_created_at", isoTimestamp(t.createdAt)),
		check("christmas_gifts_archived_at", isoTimestamp(t.archivedAt)),
		index("christmas_gifts_year_idx").on(t.year, t.id),
	],
);

/**
 * A season's budget for one buyer (MR-492): set in place (the audit line keeps who changed it and when), one row per year and buyer.
 * Rows are never deleted. Its triggers are migration 0060's.
 */
export const christmasBudgets = sqliteTable(
	"christmas_budgets",
	{
		year: integer("year").notNull(),
		buyer: text("buyer")
			.notNull()
			.references(() => christmasBuyers.id),
		cents: integer("cents").notNull(),
		setBy: text("set_by")
			.notNull()
			.references(() => people.id),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.year, t.buyer] }),
		check("christmas_budgets_year", sql`${t.year} BETWEEN 2020 AND 2100`),
		check("christmas_budgets_cents", sql`${wholeCents(t.cents)} AND ${t.cents} BETWEEN 0 AND 100000000`),
		check("christmas_budgets_updated_at", isoTimestamp(t.updatedAt)),
	],
);

/**
 * A Christmas season that was closed (MR-494). A season with no row is open. A closed season stays closed: its row is never changed or
 * deleted (migration 0060's triggers).
 */
export const christmasSeasons = sqliteTable(
	"christmas_seasons",
	{
		year: integer("year").primaryKey(),
		closedOn: text("closed_on").notNull(),
		closedBy: text("closed_by")
			.notNull()
			.references(() => people.id),
		closedAt: text("closed_at").notNull(),
	},
	(t) => [
		check("christmas_seasons_year", sql`${t.year} BETWEEN 2020 AND 2100`),
		check("christmas_seasons_closed_on", sql`${t.closedOn} IS NOT NULL AND ${isoDate(t.closedOn)}`),
		check("christmas_seasons_closed_at", isoTimestamp(t.closedAt)),
	],
);

/**
 * People listed by name on a season's list, with or without gifts (MR-498). Removed ones are archived. Triggers: migration 0060's.
 */
export const christmasPeople = sqliteTable(
	"christmas_people",
	{
		id: text("id").primaryKey(),
		year: integer("year").notNull(),
		name: text("name").notNull(),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("christmas_people_year", sql`${t.year} BETWEEN 2020 AND 2100`),
		check("christmas_people_name", sql`length(trim(${t.name})) BETWEEN 1 AND 60`),
		check("christmas_people_created_at", isoTimestamp(t.createdAt)),
		check("christmas_people_archived_at", isoTimestamp(t.archivedAt)),
		index("christmas_people_year_idx").on(t.year, t.id),
	],
);

/**
 * The Christmas card list (MR-520), a standing list that is not tied to a season. `address` is personal data: it is never put in an
 * audit line or a log. `sent_year` is the last Christmas the card was sent for. Triggers: migration 0060's.
 */
export const christmasCards = sqliteTable(
	"christmas_cards",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		delivery: text("delivery").$type<"email" | "shipping">().notNull(),
		address: text("address"),
		fromBuyer: text("from_buyer").references(() => christmasBuyers.id),
		note: text("note"),
		sentYear: integer("sent_year"),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("christmas_cards_name", sql`length(trim(${t.name})) BETWEEN 1 AND 80`),
		check(
			"christmas_cards_delivery",
			sql`${t.delivery} IS NOT NULL AND ${t.delivery} IN ('email', 'shipping')`,
		),
		check(
			"christmas_cards_address",
			sql`${t.address} IS NULL OR length(trim(${t.address})) BETWEEN 1 AND 200`,
		),
		check("christmas_cards_note", sql`${t.note} IS NULL OR length(trim(${t.note})) BETWEEN 1 AND 200`),
		check("christmas_cards_sent_year", sql`${t.sentYear} IS NULL OR ${t.sentYear} BETWEEN 2020 AND 2100`),
		check("christmas_cards_created_at", isoTimestamp(t.createdAt)),
		check("christmas_cards_archived_at", isoTimestamp(t.archivedAt)),
	],
);

/** A season's December plans (MR-521): a day of December, an optional time and what. Triggers: migration 0060's. */
export const christmasPlans = sqliteTable(
	"christmas_plans",
	{
		id: text("id").primaryKey(),
		year: integer("year").notNull(),
		day: integer("day").notNull(),
		time: text("time"),
		what: text("what").notNull(),
		done: bool("done").notNull().default(false),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("christmas_plans_year", sql`${t.year} BETWEEN 2020 AND 2100`),
		check("christmas_plans_day", sql`typeof(${t.day}) = 'integer' AND ${t.day} BETWEEN 1 AND 31`),
		check(
			"christmas_plans_time",
			sql`${t.time} IS NULL OR (${t.time} GLOB '[0-2][0-9]:[0-5][0-9]' AND ${t.time} < '24')`,
		),
		check("christmas_plans_what", sql`length(trim(${t.what})) BETWEEN 1 AND 120`),
		check("christmas_plans_done", isFlag(t.done)),
		check("christmas_plans_created_at", isoTimestamp(t.createdAt)),
		check("christmas_plans_archived_at", isoTimestamp(t.archivedAt)),
		index("christmas_plans_year_idx").on(t.year, t.id),
	],
);

/**
 * Free-form reminders (MR-471 to MR-474): a line of text and a day, shared by the household. `done_at` is when someone ticked it off
 * (null while open), `notified_at` when Bob pinged Discord for it (null until then; a changed day clears it so it pings again), and
 * `archived_at` is a remove. Edited in place, never deleted; whether it is due or overdue is worked out from today, never stored. Its
 * triggers are migration 0051's.
 */
export const reminders = sqliteTable(
	"reminders",
	{
		id: text("id").primaryKey(),
		text: text("text").notNull(),
		dueOn: text("due_on").notNull(),
		doneAt: text("done_at"),
		notifiedAt: text("notified_at"),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("reminders_text", sql`length(trim(${t.text})) BETWEEN 1 AND 200`),
		check("reminders_due", sql`${t.dueOn} IS NOT NULL AND ${isoDate(t.dueOn)}`),
		check("reminders_done_at", isoTimestamp(t.doneAt)),
		check("reminders_notified_at", isoTimestamp(t.notifiedAt)),
		check("reminders_created_at", isoTimestamp(t.createdAt)),
		check("reminders_archived_at", isoTimestamp(t.archivedAt)),
	],
);

/**
 * Sale events (MR-440): a one-off sale with a first and a last day (both included), a budget in whole cents and the `#word` a note
 * writes to draw it down. Nothing about an entry changes: the event only reads the notes. The word never changes once saved (a
 * trigger holds it) and may be used again by a later event once the days don't overlap (the Worker checks that on its own rows). A
 * row is edited in place, never deleted; whether it is on, coming or closed is worked out from today, never stored.
 */
export const saleEvents = sqliteTable(
	"sale_events",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		tag: text("tag").notNull(),
		startDate: text("start_date").notNull(),
		endDate: text("end_date").notNull(),
		budgetCents: integer("budget_cents").notNull(),
		createdAt: text("created_at").notNull(),
	},
	(t) => [
		check("sale_events_name", sql`length(trim(${t.name})) BETWEEN 1 AND 40`),
		check(
			"sale_events_tag",
			sql`length(${t.tag}) BETWEEN 1 AND 30 AND ${t.tag} GLOB '[a-z]*' AND ${t.tag} NOT GLOB '*[^a-z-]*' AND ${t.tag} NOT GLOB '*--*' AND ${t.tag} NOT GLOB '*-'`,
		),
		check(
			"sale_events_dates",
			sql`${t.startDate} IS NOT NULL AND ${isoDate(t.startDate)} AND ${isoDate(t.endDate)} AND ${t.endDate} >= ${t.startDate} AND julianday(${t.endDate}) - julianday(${t.startDate}) < 60`,
		),
		check(
			"sale_events_budget",
			sql`typeof(${t.budgetCents}) = 'integer' AND ${t.budgetCents} BETWEEN 1 AND 10000000`,
		),
		check("sale_events_created_at", isoTimestamp(t.createdAt)),
	],
);

/**
 * The Accounts settings list: which connected bank account is checking, savings or the trust, by last 4. Also the
 * bank's last reported balances (the only balances stored; the forecast's balances are computed).
 */
export const accounts = sqliteTable(
	"accounts",
	{
		id: text("id").primaryKey(),
		role: text("role").$type<AccountRole>().notNull(),
		last4: text("last4").notNull(),
		/** The connected bank account (SimpleFIN account id) this row is. */
		bankAccountId: text("bank_account_id").notNull(),
		/** Words that name the account on a transfer line: a JSON array of strings. */
		words: text("words").notNull().default("[]"),
		balanceCents: integer("balance_cents"),
		availableCents: integer("available_cents"),
		/** When the bank reported them. */
		balanceAsOf: text("balance_as_of"),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("accounts_role", oneOf(t.role, ACCOUNT_ROLES)),
		check("accounts_last4", sql`${t.last4} IS NOT NULL AND ${fourDigits(t.last4)}`),
		check("accounts_words", sql`json_valid(${t.words}) AND json_type(${t.words}) = 'array'`),
		check("accounts_cents", sql`${wholeCents(t.balanceCents)} AND ${wholeCents(t.availableCents)}`),
		check(
			"accounts_timestamps",
			sql`${isoTimestamp(t.balanceAsOf)} AND ${isoTimestamp(t.createdAt)} AND ${isoTimestamp(t.archivedAt)}`,
		),
		// Each role and each last 4 is used once among the accounts still in use.
		uniqueIndex("accounts_role_active")
			.on(t.role)
			.where(sql`${t.archivedAt} IS NULL`),
		uniqueIndex("accounts_last4_active")
			.on(t.last4)
			.where(sql`${t.archivedAt} IS NULL`),
	],
);

/**
 * What each account, debt and college fund held at the end of a household day (MR-642), written by the hourly job so net worth has
 * a past. One row a day each; a later tick that day rewrites the figure. `as_of` is the day the balance itself dates from, which can
 * be long before `day`. No foreign key: `item_id` is an id in the table `kind` names. Nothing is deleted.
 */
export const balanceHistory = sqliteTable(
	"balance_history",
	{
		kind: text("kind").$type<BalanceHistoryKind>().notNull(),
		itemId: text("item_id").notNull(),
		day: text("day").notNull(),
		cents: integer("cents").notNull(),
		asOf: text("as_of").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.kind, t.itemId, t.day] }),
		check("balance_history_kind", oneOf(t.kind, BALANCE_HISTORY_KINDS)),
		check("balance_history_day", sql`${isoDate(t.day)} AND ${t.day} IS NOT NULL`),
		check("balance_history_as_of", sql`${isoDate(t.asOf)} AND ${t.asOf} IS NOT NULL`),
		check("balance_history_cents", wholeCents(t.cents)),
		check("balance_history_updated_at", sql`${isoTimestamp(t.updatedAt)} AND ${t.updatedAt} IS NOT NULL`),
	],
);

/** One reconcile run: when, in which mode, how it ended, its counts and the balance check. Read side only. */
export const reconcileRuns = sqliteTable(
	"reconcile_runs",
	{
		id: text("id").primaryKey(),
		startedAt: text("started_at").notNull(),
		finishedAt: text("finished_at"),
		mode: text("mode").$type<RunMode>().notNull(),
		outcome: text("outcome").$type<RunOutcome>().notNull(),
		/** The days it reported on (inclusive) and today when it ran. */
		windowFrom: text("window_from").notNull(),
		windowTo: text("window_to").notNull(),
		today: text("today").notNull(),
		matched: integer("matched").notNull().default(0),
		amountDiffers: integer("amount_differs").notNull().default(0),
		missing: integer("missing").notNull().default(0),
		extra: integer("extra").notNull().default(0),
		pending: integer("pending").notNull().default(0),
		/** What a live run wrote. */
		added: integer("added").notNull().default(0),
		updated: integer("updated").notNull().default(0),
		/** Bank − record at the posted-through day; none when the check couldn't run. */
		balanceDiffCents: integer("balance_diff_cents"),
		error: text("error"),
	},
	(t) => [
		check("reconcile_runs_mode", oneOf(t.mode, RUN_MODES)),
		check("reconcile_runs_outcome", oneOf(t.outcome, RUN_OUTCOMES)),
		check(
			"reconcile_runs_dates",
			sql`${isoDate(t.windowFrom)} AND ${isoDate(t.windowTo)} AND ${isoDate(t.today)}`,
		),
		check("reconcile_runs_timestamps", sql`${isoTimestamp(t.startedAt)} AND ${isoTimestamp(t.finishedAt)}`),
		check("reconcile_runs_balance", wholeCents(t.balanceDiffCents)),
		check(
			"reconcile_runs_counts",
			sql`${t.matched} >= 0 AND ${t.amountDiffers} >= 0 AND ${t.missing} >= 0 AND ${t.extra} >= 0 AND ${t.pending} >= 0 AND ${t.added} >= 0 AND ${t.updated} >= 0`,
		),
		check("reconcile_runs_dry_writes", sql`${t.mode} = 'live' OR (${t.added} = 0 AND ${t.updated} = 0)`),
		index("reconcile_runs_started_idx").on(t.startedAt),
	],
);

/** The pull log: one line per account per pull, never deleted. */
export const pullLog = sqliteTable(
	"pull_log",
	{
		id: text("id").primaryKey(),
		runId: text("run_id")
			.notNull()
			.references(() => reconcileRuns.id),
		accountId: text("account_id")
			.notNull()
			.references(() => accounts.id),
		pulledAt: text("pulled_at").notNull(),
		ok: bool("ok").notNull(),
		error: text("error"),
		itemCount: integer("item_count").notNull().default(0),
		pendingCount: integer("pending_count").notNull().default(0),
		/** The bank's own "updated" day for the account (stale check: before the previous business day). */
		bankUpdatedOn: text("bank_updated_on"),
	},
	(t) => [
		check("pull_log_ok", isFlag(t.ok)),
		check("pull_log_timestamps", isoTimestamp(t.pulledAt)),
		check("pull_log_bank_updated_on", isoDate(t.bankUpdatedOn)),
		check("pull_log_counts", sql`${t.itemCount} >= 0 AND ${t.pendingCount} >= 0`),
		index("pull_log_run_idx").on(t.runId),
	],
);

/** Job health: one row, read by the job-health line and the stale checks. Updated by reconcile only. */
export const jobHealth = sqliteTable(
	"job_health",
	{
		id: integer("id").primaryKey(),
		lastGoodPullAt: text("last_good_pull_at"),
		/** The last LIVE run that worked: what "fresh" means (dry runs don't count). */
		lastGoodLiveRunAt: text("last_good_live_run_at"),
		lastError: text("last_error"),
		lastErrorAt: text("last_error_at"),
		needsRelogin: bool("needs_relogin").notNull().default(false),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		check("job_health_single_row", sql`${t.id} = 1`),
		check("job_health_needs_relogin", isFlag(t.needsRelogin)),
		check(
			"job_health_timestamps",
			sql`${isoTimestamp(t.lastGoodPullAt)} AND ${isoTimestamp(t.lastGoodLiveRunAt)} AND ${isoTimestamp(t.lastErrorAt)} AND ${isoTimestamp(t.updatedAt)}`,
		),
	],
);

/** The audit log: who, when, before and after, for every write. Append-only (triggers refuse UPDATE and DELETE). */
export const auditLog = sqliteTable(
	"audit_log",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		at: text("at").notNull(),
		actorKind: text("actor_kind").$type<ActorKind>().notNull(),
		actorId: text("actor_id").references(() => people.id),
		/** create, update, archive, restore, unlock, … */
		action: text("action").notNull(),
		tableName: text("table_name").notNull(),
		recordId: text("record_id").notNull(),
		/** JSON of the row before and after; none for a create / an archive's after. */
		before: text("before"),
		after: text("after"),
		runId: text("run_id").references(() => reconcileRuns.id),
	},
	(t) => [
		check("audit_log_at", isoTimestamp(t.at)),
		check("audit_log_actor_kind", oneOf(t.actorKind, ACTOR_KINDS)),
		check("audit_log_actor", sql`(${t.actorKind} = 'person') = (${t.actorId} IS NOT NULL)`),
		check(
			"audit_log_json",
			sql`(${t.before} IS NULL OR json_valid(${t.before})) AND (${t.after} IS NULL OR json_valid(${t.after}))`,
		),
		index("audit_log_record_idx").on(t.tableName, t.recordId),
		index("audit_log_at_idx").on(t.at),
		// One person's write requests in a window (`api/rate-limit.ts`): a range scan of their own lines, not of everyone's.
		index("audit_log_actor_at_idx").on(t.actorId, t.at),
	],
);

/**
 * What Bob's model spent: one line per question that reached the model, never the question or the answer (only counts).
 * The daily neuron cap and the per-asker limit read it (`src/bob/usage.ts`). Append-only (migration 0019's triggers).
 * `person_id` is text with no foreign key on purpose: a question from Discord comes from the shared household id, which
 * has no row in `people`.
 */
export const bobAsks = sqliteTable(
	"bob_asks",
	{
		id: text("id").primaryKey(),
		/** The household day the question was asked on (the cap resets with it). */
		askedOn: text("asked_on").notNull(),
		askedAt: text("asked_at").notNull(),
		personId: text("person_id"),
		channel: text("channel").$type<BobChannel>().notNull(),
		/** `ask` reserves a question's worst case before the model is called; `adjust` books the real cost against it. */
		kind: text("kind").$type<BobAskKind>().notNull(),
		/**
		 * Workers AI neurons (an estimate, rounded up; a call with no count is booked at its worst case). An `ask` is the
		 * reserved worst case; an `adjust` is what the question really cost minus that (zero or negative), so the two lines
		 * add up to the cost.
		 */
		neurons: integer("neurons").notNull(),
		/** Model calls made: 0 on an `ask` (not known yet), the real number on its `adjust`. */
		modelCalls: integer("model_calls").notNull(),
	},
	(t) => [
		check("bob_asks_asked_on", isoDate(t.askedOn)),
		check("bob_asks_asked_at", isoTimestamp(t.askedAt)),
		check("bob_asks_channel", oneOf(t.channel, BOB_CHANNELS)),
		check("bob_asks_kind", oneOf(t.kind, BOB_ASK_KINDS)),
		check(
			"bob_asks_neurons",
			sql`typeof(${t.neurons}) = 'integer' AND ${t.neurons} BETWEEN -1000000 AND 1000000 AND (${t.kind} = 'adjust' OR ${t.neurons} >= 0)`,
		),
		check("bob_asks_calls", sql`typeof(${t.modelCalls}) = 'integer' AND ${t.modelCalls} BETWEEN 0 AND 20`),
		check("bob_asks_person", sql`${t.personId} IS NULL OR length(${t.personId}) <= 64`),
		index("bob_asks_day_idx").on(t.askedOn, t.personId),
		index("bob_asks_at_idx").on(t.askedAt),
	],
);

/** The states a held proposal moves through: open, then exactly one of the other three (a pass of time makes `expired`). */
export const BOB_PROPOSAL_STATUSES = ["open", "done", "cancelled", "expired"] as const;
/** One of {@link BOB_PROPOSAL_STATUSES}. */
export type BobProposalStatus = (typeof BOB_PROPOSAL_STATUSES)[number];
/** What a held proposal would write: a savings plan, a charge, or the undo of a charge. */
export const BOB_PROPOSAL_KINDS = ["plan", "charge", "undo-charge"] as const;

/**
 * What Bob proposed and is waiting for a person to confirm (ADR 0030). Core made the `payload` (never a model); a button only ever
 * names the row's `id` (random, unguessable). A confirm flips `open` to `done` in one conditional UPDATE (so a double press or a
 * Discord retry claims it once), then runs the app's own validated write with a request id made from the row's id; the answer is
 * kept in `result` so a repeat gets it back. Several rows with one `group_id` are choices (confirming one cancels the rest). No
 * plan or store words are kept after the row is done: `text` is core's description of what was proposed, shown on the card, and
 * the row belongs to the asker alone (a private plan's name is in the asker's own row only, never in another's).
 */
export const bobProposals = sqliteTable(
	"bob_proposals",
	{
		id: text("id").primaryKey(),
		groupId: text("group_id").notNull(),
		/** The person who asked, and the only one who can confirm. */
		askerId: text("asker_id")
			.notNull()
			.references(() => people.id),
		channel: text("channel").$type<BobChannel>().notNull(),
		/** The household day it was made (the day's proposal limit counts these). */
		day: text("day").notNull(),
		kind: text("kind").$type<(typeof BOB_PROPOSAL_KINDS)[number]>().notNull(),
		/** The proposal this one takes back, when it is an Undo offer (an Undo has no Undo). */
		undoOf: text("undo_of"),
		/** Core's `BobProposalPayload` as JSON. */
		payload: text("payload").notNull(),
		label: text("label").notNull(),
		text: text("text").notNull(),
		createdAt: text("created_at").notNull(),
		expiresAt: text("expires_at").notNull(),
		status: text("status").$type<BobProposalStatus>().notNull(),
		/** The wire answer of the confirm (`BobProposalResult` as JSON), once there is one. */
		result: text("result"),
		decidedAt: text("decided_at"),
	},
	(t) => [
		check("bob_proposals_channel", oneOf(t.channel, BOB_CHANNELS)),
		check("bob_proposals_day", isoDate(t.day)),
		check("bob_proposals_kind", oneOf(t.kind, BOB_PROPOSAL_KINDS)),
		check("bob_proposals_status", oneOf(t.status, BOB_PROPOSAL_STATUSES)),
		check("bob_proposals_created_at", isoTimestamp(t.createdAt)),
		check("bob_proposals_expires_at", isoTimestamp(t.expiresAt)),
		check("bob_proposals_decided_at", sql`${t.decidedAt} IS NULL OR substr(${t.decidedAt}, 11, 1) = 'T'`),
		check("bob_proposals_open_undecided", sql`(${t.status} = 'open') = (${t.decidedAt} IS NULL)`),
		index("bob_proposals_asker_day").on(t.askerId, t.day),
		index("bob_proposals_group").on(t.groupId),
	],
);

/**
 * Warning flags a person hid or showed again (MR-245, docs/flags.md). Append-only like the other logs (migration 0032's triggers):
 * a dismissal is a `dismissed` row (`snooze_until` empty = for good, else hidden through that day), taking one back is a new
 * `undone` row, and the latest row for a flag id is its state. Household-wide: either person hiding a flag hides it for both.
 * `flag_id` is a flag's stable id (a hash, no text from the household), and is only ever written for a flag the rules raise right
 * then. `request_id` makes a press idempotent.
 */
export const flagDismissals = sqliteTable(
	"flag_dismissals",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		requestId: text("request_id").notNull(),
		flagId: text("flag_id").notNull(),
		kind: text("kind").$type<FlagDismissalKind>().notNull(),
		/** For a `dismissed` row: the last day it stays hidden; none = for good. Always none on an `undone` row. */
		snoozeUntil: text("snooze_until"),
		personId: text("person_id")
			.notNull()
			.references(() => people.id),
		at: text("at").notNull(),
	},
	(t) => [
		check("flag_dismissals_kind", oneOf(t.kind, FLAG_DISMISSAL_KINDS)),
		check("flag_dismissals_at", isoTimestamp(t.at)),
		check("flag_dismissals_snooze_until", isoDate(t.snoozeUntil)),
		check("flag_dismissals_snooze_kind", sql`${t.snoozeUntil} IS NULL OR ${t.kind} = 'dismissed'`),
		check("flag_dismissals_request", sql`length(${t.requestId}) BETWEEN 8 AND 58`),
		check("flag_dismissals_flag", sql`length(${t.flagId}) BETWEEN 10 AND 64`),
		uniqueIndex("flag_dismissals_request_idx").on(t.requestId),
		index("flag_dismissals_flag_idx").on(t.flagId, t.id),
	],
);

/**
 * The bank lines seen pending, by the bank's own id (an opaque id: no amount, date or name), and the entry each one is
 * (MR-499): a pull puts a known line back on its own entry whatever a person has changed there, and never adds again a
 * pending line whose entry a person removed (`removed_at`). `run_id` is the live pull that last paired it, so "Undo the
 * last reconcile" can forget that pairing. Working data like `roll_state`: rows are updated and deleted. No foreign key to
 * entries: a Ledger Remove deletes an entry for real.
 */
export const bankLinks = sqliteTable(
	"bank_links",
	{
		bankLineId: text("bank_line_id").primaryKey().notNull(),
		entryId: text("entry_id").notNull(),
		runId: text("run_id"),
		removedAt: text("removed_at"),
	},
	(t) => [
		check("bank_links_line", sql`length(trim(${t.bankLineId})) > 0`),
		check("bank_links_removed_at", isoTimestamp(t.removedAt)),
		index("bank_links_entry_idx").on(t.entryId),
	],
);

/**
 * How every account SimpleFIN returns is doing (MR-600): one row per account, rewritten by each pull that gets an answer, so it is
 * working data (no guards, and disconnecting deletes it). Status only: nothing is added up from it. `bank_account_id` is empty for
 * the held place of a bank that needs a login and sent no accounts; `connection_id` is empty when the bank didn't say.
 */
export const bankAccounts = sqliteTable(
	"bank_accounts",
	{
		id: text("id").primaryKey().notNull(),
		bankAccountId: text("bank_account_id").notNull(),
		connectionId: text("connection_id").notNull(),
		name: text("name").notNull(),
		institution: text("institution"),
		last4: text("last4"),
		balanceCents: integer("balance_cents"),
		balanceAt: text("balance_at"),
		problem: text("problem", { enum: BANK_PROBLEMS }),
		problemSince: text("problem_since"),
		missingSince: text("missing_since"),
		checkedAt: text("checked_at").notNull(),
	},
	(t) => [
		check("bank_accounts_name", sql`length(trim(${t.name})) > 0`),
		check("bank_accounts_last4", fourDigits(t.last4)),
		check("bank_accounts_balance", wholeCents(t.balanceCents)),
		check("bank_accounts_problem", oneOf(t.problem, BANK_PROBLEMS)),
		check("bank_accounts_problem_since", sql`(${t.problem} IS NULL) = (${t.problemSince} IS NULL)`),
		check(
			"bank_accounts_times",
			sql`${isoTimestamp(t.balanceAt)} AND ${isoTimestamp(t.problemSince)} AND ${isoTimestamp(t.missingSince)} AND ${isoTimestamp(t.checkedAt)}`,
		),
		uniqueIndex("bank_accounts_bank_unique").on(t.connectionId, t.bankAccountId),
	],
);

/**
 * What one live reconcile run wrote to one entry, kept so the admin can take the run back (docs/reconcile-page.md "Undo the last
 * run", MR-370). One row per entry a live pull added (`added`) or changed (`changed`, with the entry as it was in `before_json`,
 * and its roll state), written in the pull's own batch and only for a change that landed. `bank_line_id` is the bank's own id for
 * the line an `added` entry came from (an opaque id: no amount, date or name). `undone` is the one thing that changes, once: what
 * the undo did with the row (`reverted`, or left alone because it was `edited` since or is `gone`); a bank line whose added entry was
 * `reverted` is never added again by a pull (MR-371). Append-only otherwise (migration 0042's triggers).
 */
export const reconcileChanges = sqliteTable(
	"reconcile_changes",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		runId: text("run_id")
			.notNull()
			.references(() => reconcileRuns.id),
		// No foreign key: a Ledger Remove deletes a Planned line for real, and this log must never stop that. A missing entry is "gone".
		entryId: text("entry_id").notNull(),
		kind: text("kind").$type<ReconcileChangeKind>().notNull(),
		bankLineId: text("bank_line_id"),
		/** JSON of the entry columns a pull changes, and its roll state, as they were; only for a `changed` row. */
		beforeJson: text("before_json"),
		undone: text("undone").$type<ReconcileUndoRowResult>(),
	},
	(t) => [
		check("reconcile_changes_kind", oneOf(t.kind, RECONCILE_CHANGE_KINDS)),
		check(
			"reconcile_changes_undone",
			sql`${t.undone} IS NULL OR ${t.undone} IN ('reverted', 'edited', 'gone')`,
		),
		check(
			"reconcile_changes_shape",
			sql`(${t.kind} = 'added' AND ${t.beforeJson} IS NULL AND ${t.bankLineId} IS NOT NULL) OR (${t.kind} = 'changed' AND ${t.beforeJson} IS NOT NULL AND json_valid(${t.beforeJson}) AND ${t.bankLineId} IS NULL)`,
		),
		uniqueIndex("reconcile_changes_run_entry_idx").on(t.runId, t.entryId),
		index("reconcile_changes_entry_idx").on(t.entryId),
		index("reconcile_changes_skip_idx").on(t.kind, t.undone),
	],
);

/**
 * One row for a run the admin took back: who, when, what the undo did, and the request id that makes a press idempotent.
 * A run is undone once (`run_id` is the key). Append-only (migration 0042's triggers).
 */
export const reconcileUndos = sqliteTable(
	"reconcile_undos",
	{
		runId: text("run_id")
			.primaryKey()
			.references(() => reconcileRuns.id),
		requestId: text("request_id").notNull(),
		personId: text("person_id")
			.notNull()
			.references(() => people.id),
		at: text("at").notNull(),
		reverted: integer("reverted").notNull(),
		leftAlone: integer("left_alone").notNull(),
	},
	(t) => [
		check("reconcile_undos_at", isoTimestamp(t.at)),
		check("reconcile_undos_counts", sql`${t.reverted} >= 0 AND ${t.leftAlone} >= 0`),
		check("reconcile_undos_request", sql`length(${t.requestId}) BETWEEN 8 AND 58`),
		uniqueIndex("reconcile_undos_request_idx").on(t.requestId),
	],
);

/**
 * A Member's request that the admin update the recurring amount behind a price that went up (MR-282, docs/flags.md). Append-only like
 * the other logs (migration 0040's triggers) and never changes the Recurring page: the admin still presses Yes or No. One row per flag
 * id at most (a unique index), so a second press, by anyone, asks nothing new. `flag_id` is a flag's stable id (a hash, no text from the
 * household) and is only written for a price-up flag the rules raise right then. `request_id` makes a press idempotent.
 */
export const flagAsks = sqliteTable(
	"flag_asks",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		requestId: text("request_id").notNull(),
		flagId: text("flag_id").notNull(),
		askedBy: text("asked_by")
			.notNull()
			.references(() => people.id),
		at: text("at").notNull(),
	},
	(t) => [
		check("flag_asks_at", isoTimestamp(t.at)),
		check("flag_asks_request", sql`length(${t.requestId}) BETWEEN 8 AND 58`),
		check("flag_asks_flag", sql`length(${t.flagId}) BETWEEN 10 AND 64`),
		uniqueIndex("flag_asks_request_idx").on(t.requestId),
		uniqueIndex("flag_asks_flag_idx").on(t.flagId),
	],
);

/**
 * "Look at this later" marks on Lynx Ledger lines (MR-248 to MR-250, docs/flags.md). Append-only like the other logs (migration 0037's
 * triggers): putting a mark on is a row with `marked` = 1, taking it off a new row with `marked` = 0, and the newest row for an entry
 * says which. Household-wide: either person marks or clears a line for both. A mark's own row id is what its flag's id is made from,
 * so a new mark after one was taken off is a new flag. `entry_id` is deliberately not a foreign key: a Ledger Remove really deletes a
 * Planned or Charged line, and a log is never deleted (the mark simply raises no flag while its line is gone). It never changes the entry.
 */
export const entryFlagMarks = sqliteTable(
	"entry_flag_marks",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		requestId: text("request_id").notNull(),
		entryId: text("entry_id").notNull(),
		marked: bool("marked").notNull(),
		markedBy: text("marked_by")
			.notNull()
			.references(() => people.id),
		requestedAt: text("requested_at").notNull(),
	},
	(t) => [
		check("entry_flag_marks_marked", isFlag(t.marked)),
		check("entry_flag_marks_requested_at", isoTimestamp(t.requestedAt)),
		check("entry_flag_marks_request", sql`length(${t.requestId}) BETWEEN 8 AND 58`),
		check("entry_flag_marks_entry", sql`length(${t.entryId}) BETWEEN 1 AND 64`),
		uniqueIndex("entry_flag_marks_request_idx").on(t.requestId),
		index("entry_flag_marks_entry_idx").on(t.entryId, t.id),
	],
);

/**
 * One planned date of a recurring item, changed or skipped on its own (MR-251 to MR-253). Append-only like the other logs
 * (migration 0038's triggers): a change is a row, Put it back is a `restore` row, and the newest row for an (item, schedule day) says
 * what is in force. The recurring rule is never touched. `occurrence_date` is the schedule's own day (before the shift), the day an entry's
 * `scheduled_date` names. `amount_cents` is signed like the item's, `name` the line's words and `new_date` the day it falls on instead;
 * a `skip` and a `restore` carry none of them, an `override` at least one. Who and when are the row's own columns.
 */
export const occurrenceChanges = sqliteTable(
	"occurrence_changes",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		requestId: text("request_id").notNull(),
		recurringId: text("recurring_id")
			.notNull()
			.references(() => recurring.id),
		occurrenceDate: text("occurrence_date").notNull(),
		action: text("action").$type<OccurrenceChangeAction>().notNull(),
		amountCents: integer("amount_cents"),
		name: text("name"),
		newDate: text("new_date"),
		changedBy: text("changed_by")
			.notNull()
			.references(() => people.id),
		changedAt: text("changed_at").notNull(),
	},
	(t) => [
		check("occurrence_changes_action", oneOf(t.action, OCCURRENCE_CHANGE_ACTIONS)),
		check(
			"occurrence_changes_occurrence_date",
			sql`${t.occurrenceDate} IS NOT NULL AND ${isoDate(t.occurrenceDate)}`,
		),
		check("occurrence_changes_new_date", isoDate(t.newDate)),
		check("occurrence_changes_amount", wholeCents(t.amountCents)),
		check(
			"occurrence_changes_shape",
			sql`CASE ${t.action}
				WHEN 'override' THEN (${t.amountCents} IS NOT NULL OR ${t.name} IS NOT NULL OR ${t.newDate} IS NOT NULL) AND ${t.amountCents} IS NOT 0
				ELSE ${t.amountCents} IS NULL AND ${t.name} IS NULL AND ${t.newDate} IS NULL END`,
		),
		check("occurrence_changes_name", sql`${t.name} IS NULL OR length(${t.name}) BETWEEN 1 AND 100`),
		check("occurrence_changes_changed_at", isoTimestamp(t.changedAt)),
		check("occurrence_changes_request", sql`length(${t.requestId}) BETWEEN 8 AND 58`),
		uniqueIndex("occurrence_changes_request_idx").on(t.requestId),
		index("occurrence_changes_occurrence_idx").on(t.recurringId, t.occurrenceDate, t.id),
	],
);

/**
 * Receipts (MR-502 to MR-506): a photo or PDF kept in the private bucket (`file_key`), or one typed in by hand, with its store, day,
 * total, tax and lines. `review` = read or waiting to be read, not yet checked; only `confirmed` ones count. `lines` is a JSON list of
 * `{ description, cents }` (signed whole cents). `entry_id` is the Ledger charge that paid it. It is deliberately NOT a foreign key: the
 * Ledger may remove an unposted charge, and a receipt must never stop that (a charge that is gone reads as "not attached").
 * Edited in place with a content-free audit line; `updated_at` is a save's `basis`. Removed = `archived_at`; never deleted.
 */
export const receipts = sqliteTable(
	"receipts",
	{
		id: text("id").primaryKey(),
		status: text("status").$type<(typeof RECEIPT_STATUSES)[number]>().notNull().default("review"),
		store: text("store"),
		receiptNumber: text("receipt_number"),
		boughtOn: text("bought_on"),
		totalCents: integer("total_cents"),
		taxCents: integer("tax_cents"),
		lines: text("lines").notNull().default("[]"),
		entryId: text("entry_id"),
		fileKey: text("file_key"),
		fileType: text("file_type").$type<(typeof RECEIPT_FILE_TYPES)[number]>(),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check("receipts_status", oneOf(t.status, RECEIPT_STATUSES)),
		check(
			"receipts_confirmed_whole",
			sql`${t.status} <> 'confirmed' OR (${t.store} IS NOT NULL AND ${t.boughtOn} IS NOT NULL AND ${t.totalCents} IS NOT NULL)`,
		),
		check("receipts_store", sql`${t.store} IS NULL OR length(${t.store}) BETWEEN 1 AND 60`),
		check("receipts_number", sql`${t.receiptNumber} IS NULL OR length(${t.receiptNumber}) BETWEEN 1 AND 60`),
		check("receipts_bought_on", isoDate(t.boughtOn)),
		check(
			"receipts_total",
			sql`${t.totalCents} IS NULL OR (typeof(${t.totalCents}) = 'integer' AND ${t.totalCents} BETWEEN -100000000 AND 100000000 AND ${t.totalCents} <> 0)`,
		),
		check(
			"receipts_tax",
			sql`${t.taxCents} IS NULL OR (typeof(${t.taxCents}) = 'integer' AND ${t.taxCents} BETWEEN -100000000 AND 100000000)`,
		),
		check(
			"receipts_lines",
			sql`json_valid(${t.lines}) AND json_type(${t.lines}) IS 'array' AND length(${t.lines}) <= 40000`,
		),
		check(
			"receipts_file",
			sql`(${t.fileKey} IS NULL) = (${t.fileType} IS NULL) AND (${t.fileType} IS NULL OR ${oneOf(t.fileType, RECEIPT_FILE_TYPES)})`,
		),
		check("receipts_created_at", sql`${isoTimestamp(t.createdAt)} AND ${t.createdAt} IS NOT NULL`),
		check("receipts_updated_at", sql`${isoTimestamp(t.updatedAt)} AND ${t.updatedAt} IS NOT NULL`),
		check("receipts_archived_at", isoTimestamp(t.archivedAt)),
		index("receipts_entry_idx").on(t.entryId),
	],
);

// ---------------------------------------------------------------------------------------------------------------
// Retirement (MR-540 to MR-550, ADR 0051). Balances, birth months and estimates are private household data: D1 only.

/** A person's birth month (never the day) and the age they mean to retire at. No row = neither entered. */
export const retirementProfiles = sqliteTable(
	"retirement_profiles",
	{
		personId: text("person_id")
			.primaryKey()
			.references(() => people.id),
		birthMonth: text("birth_month"),
		targetAge: integer("target_age").notNull().default(65),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		check(
			"retirement_profiles_birth_month",
			sql`${t.birthMonth} IS NULL OR (${t.birthMonth} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' AND substr(${t.birthMonth}, 6, 2) BETWEEN '01' AND '12')`,
		),
		check(
			"retirement_profiles_target_age",
			sql`typeof(${t.targetAge}) = 'integer' AND ${t.targetAge} BETWEEN 55 AND 70`,
		),
		check("retirement_profiles_created_at", sql`${isoTimestamp(t.createdAt)} AND ${t.createdAt} IS NOT NULL`),
		check("retirement_profiles_updated_at", sql`${isoTimestamp(t.updatedAt)} AND ${t.updatedAt} IS NOT NULL`),
	],
);

/** A 401(k), 403(b) or IRA. Removing one archives it; its balances stay. */
export const retirementAccounts = sqliteTable(
	"retirement_accounts",
	{
		id: text("id").primaryKey(),
		personId: text("person_id")
			.notNull()
			.references(() => people.id),
		name: text("name").notNull(),
		kind: text("kind").$type<(typeof RETIREMENT_ACCOUNT_KINDS)[number]>().notNull(),
		ownMonthlyCents: integer("own_monthly_cents").notNull().default(0),
		employerMonthlyCents: integer("employer_monthly_cents").notNull().default(0),
		/** The last 4 digits the bank's name for it holds, for the pull (MR-549). */
		last4: text("last4"),
		/** The bank account the pull last filled it from; "" for none. */
		bankAccountId: text("bank_account_id").notNull().default(""),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check(
			"retirement_accounts_name",
			sql`length(${t.name}) BETWEEN 1 AND 60 AND ${t.name} = trim(${t.name})`,
		),
		check("retirement_accounts_kind", oneOf(t.kind, RETIREMENT_ACCOUNT_KINDS)),
		check(
			"retirement_accounts_own",
			sql`${wholeCents(t.ownMonthlyCents)} AND ${t.ownMonthlyCents} BETWEEN 0 AND 1000000`,
		),
		check(
			"retirement_accounts_employer",
			sql`${wholeCents(t.employerMonthlyCents)} AND ${t.employerMonthlyCents} BETWEEN 0 AND 1000000 AND (${t.kind} <> 'ira' OR ${t.employerMonthlyCents} = 0)`,
		),
		check("retirement_accounts_last4", fourDigits(t.last4)),
		check("retirement_accounts_created_at", sql`${isoTimestamp(t.createdAt)} AND ${t.createdAt} IS NOT NULL`),
		check("retirement_accounts_updated_at", sql`${isoTimestamp(t.updatedAt)} AND ${t.updatedAt} IS NOT NULL`),
		check("retirement_accounts_archived_at", isoTimestamp(t.archivedAt)),
		index("retirement_accounts_person_idx").on(t.personId),
	],
);

/** What an account held on a day, typed or from the bank. One a day; a second write that day replaces the figure. */
export const retirementBalances = sqliteTable(
	"retirement_balances",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id")
			.notNull()
			.references(() => retirementAccounts.id),
		asOf: text("as_of").notNull(),
		cents: integer("cents").notNull(),
		source: text("source").$type<(typeof RETIREMENT_BALANCE_SOURCES)[number]>().notNull(),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		check("retirement_balances_as_of", sql`${isoDate(t.asOf)} AND ${t.asOf} IS NOT NULL`),
		check("retirement_balances_cents", sql`${wholeCents(t.cents)} AND ${t.cents} BETWEEN 0 AND 1000000000`),
		check("retirement_balances_source", oneOf(t.source, RETIREMENT_BALANCE_SOURCES)),
		check("retirement_balances_created_at", sql`${isoTimestamp(t.createdAt)} AND ${t.createdAt} IS NOT NULL`),
		check("retirement_balances_updated_at", sql`${isoTimestamp(t.updatedAt)} AND ${t.updatedAt} IS NOT NULL`),
		uniqueIndex("retirement_balances_day_idx").on(t.accountId, t.asOf),
	],
);

/** A workplace plan's percents and salary (MR-593): typed to look at, and nothing is worked out from them. */
export const retirementPay = sqliteTable(
	"retirement_pay",
	{
		accountId: text("account_id")
			.primaryKey()
			.references(() => retirementAccounts.id),
		ownPercentBp: integer("own_percent_bp"),
		employerPercentBp: integer("employer_percent_bp"),
		salaryCents: integer("salary_cents"),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		check(
			"retirement_pay_own",
			sql`${t.ownPercentBp} IS NULL OR (typeof(${t.ownPercentBp}) = 'integer' AND ${t.ownPercentBp} BETWEEN 0 AND 10000)`,
		),
		check(
			"retirement_pay_employer",
			sql`${t.employerPercentBp} IS NULL OR (typeof(${t.employerPercentBp}) = 'integer' AND ${t.employerPercentBp} BETWEEN 0 AND 10000)`,
		),
		check(
			"retirement_pay_salary",
			sql`${t.salaryCents} IS NULL OR (${wholeCents(t.salaryCents)} AND ${t.salaryCents} BETWEEN 0 AND 1000000000)`,
		),
		check("retirement_pay_created_at", sql`${isoTimestamp(t.createdAt)} AND ${t.createdAt} IS NOT NULL`),
		check("retirement_pay_updated_at", sql`${isoTimestamp(t.updatedAt)} AND ${t.updatedAt} IS NOT NULL`),
	],
);

// Savings accounts' bank lines (MR-590, MR-591). `holder_id` is the row of ours the bank account fills (a retirement account, and
// any other savings row that reads deposits later), so it names no table.

/** The days one holder's bank account has been seen without a gap. */
export const depositFeeds = sqliteTable(
	"deposit_feeds",
	{
		holderId: text("holder_id").notNull(),
		bankAccountId: text("bank_account_id").notNull(),
		sinceDay: text("since_day").notNull(),
		throughDay: text("through_day").notNull(),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.holderId, t.bankAccountId] }),
		check("deposit_feeds_since", sql`${isoDate(t.sinceDay)} AND ${t.sinceDay} IS NOT NULL`),
		check("deposit_feeds_through", sql`${isoDate(t.throughDay)} AND ${t.throughDay} IS NOT NULL`),
		check("deposit_feeds_order", sql`${t.sinceDay} <= ${t.throughDay}`),
		check("deposit_feeds_created_at", sql`${isoTimestamp(t.createdAt)} AND ${t.createdAt} IS NOT NULL`),
		check("deposit_feeds_updated_at", sql`${isoTimestamp(t.updatedAt)} AND ${t.updatedAt} IS NOT NULL`),
	],
);

/** A posted line of a holder's bank account, kept as first seen. Which lines are deposits is worked out when read. */
export const depositLines = sqliteTable(
	"deposit_lines",
	{
		holderId: text("holder_id").notNull(),
		bankLineId: text("bank_line_id").notNull(),
		bankAccountId: text("bank_account_id").notNull(),
		postedOn: text("posted_on").notNull(),
		cents: integer("cents").notNull(),
		description: text("description").notNull(),
		createdAt: text("created_at").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.holderId, t.bankLineId] }),
		check("deposit_lines_posted_on", sql`${isoDate(t.postedOn)} AND ${t.postedOn} IS NOT NULL`),
		check("deposit_lines_cents", wholeCents(t.cents)),
		check("deposit_lines_description", sql`length(${t.description}) <= 200`),
		check("deposit_lines_created_at", sql`${isoTimestamp(t.createdAt)} AND ${t.createdAt} IS NOT NULL`),
		index("deposit_lines_day_idx").on(t.holderId, t.postedOn),
	],
);

/** A year's Social Security estimate for a person. Entering it again archives the old row, so what was typed stays. */
export const retirementEstimates = sqliteTable(
	"retirement_estimates",
	{
		id: text("id").primaryKey(),
		personId: text("person_id")
			.notNull()
			.references(() => people.id),
		enteredYear: integer("entered_year").notNull(),
		at62Cents: integer("at62_cents").notNull(),
		at67Cents: integer("at67_cents").notNull(),
		at70Cents: integer("at70_cents").notNull(),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		archivedAt: text("archived_at"),
	},
	(t) => [
		check(
			"retirement_estimates_year",
			sql`typeof(${t.enteredYear}) = 'integer' AND ${t.enteredYear} BETWEEN 2000 AND 2200`,
		),
		check(
			"retirement_estimates_at62",
			sql`${wholeCents(t.at62Cents)} AND ${t.at62Cents} BETWEEN 0 AND 2000000`,
		),
		check(
			"retirement_estimates_at67",
			sql`${wholeCents(t.at67Cents)} AND ${t.at67Cents} BETWEEN ${t.at62Cents} AND 2000000`,
		),
		check(
			"retirement_estimates_at70",
			sql`${wholeCents(t.at70Cents)} AND ${t.at70Cents} BETWEEN ${t.at67Cents} AND 2000000`,
		),
		check(
			"retirement_estimates_created_at",
			sql`${isoTimestamp(t.createdAt)} AND ${t.createdAt} IS NOT NULL`,
		),
		check("retirement_estimates_archived_at", isoTimestamp(t.archivedAt)),
		uniqueIndex("retirement_estimates_year_idx")
			.on(t.personId, t.enteredYear)
			.where(sql`${t.archivedAt} IS NULL`),
	],
);

/** The household's projection assumptions: one row. No row = the defaults in core. */
export const retirementAssumptions = sqliteTable(
	"retirement_assumptions",
	{
		id: text("id").primaryKey(),
		growthBp: integer("growth_bp").notNull(),
		spreadBp: integer("spread_bp").notNull(),
		withdrawalBp: integer("withdrawal_bp").notNull(),
		ssLowPercent: integer("ss_low_percent").notNull(),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		check("retirement_assumptions_id", sql`${t.id} = 'household'`),
		check(
			"retirement_assumptions_growth",
			sql`typeof(${t.growthBp}) = 'integer' AND ${t.growthBp} BETWEEN 0 AND 1200`,
		),
		check(
			"retirement_assumptions_spread",
			sql`typeof(${t.spreadBp}) = 'integer' AND ${t.spreadBp} BETWEEN 0 AND 500`,
		),
		check(
			"retirement_assumptions_withdrawal",
			sql`typeof(${t.withdrawalBp}) = 'integer' AND ${t.withdrawalBp} BETWEEN 100 AND 1000`,
		),
		check(
			"retirement_assumptions_ss_low",
			sql`typeof(${t.ssLowPercent}) = 'integer' AND ${t.ssLowPercent} BETWEEN 0 AND 100`,
		),
		check(
			"retirement_assumptions_created_at",
			sql`${isoTimestamp(t.createdAt)} AND ${t.createdAt} IS NOT NULL`,
		),
		check(
			"retirement_assumptions_updated_at",
			sql`${isoTimestamp(t.updatedAt)} AND ${t.updatedAt} IS NOT NULL`,
		),
	],
);

/**
 * A kid on the College page (MR-560 to MR-566): a typed name and a birth month and year, never a day. Edited in place
 * (`updated_at` is its basis); removing sets `archived_at`, and rows are never deleted (migration 0066's triggers).
 */
export const collegeKids = sqliteTable(
	"college_kids",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		birthYear: integer("birth_year").notNull(),
		birthMonth: integer("birth_month").notNull(),
		goal: text("goal").$type<(typeof COLLEGE_GOALS)[number]>().notNull(),
		/** The fall college starts, typed over the one the birth month gives; null = not typed. */
		startYear: integer("start_year"),
		balanceCents: integer("balance_cents").notNull(),
		balanceAsOf: text("balance_as_of").notNull(),
		monthlyCents: integer("monthly_cents").notNull(),
		/** A school year's cost, typed over the household's; null = not typed. */
		yearCostCents: integer("year_cost_cents"),
		/** The school year (the fall it starts) that cost is the price for; there whenever the cost is. */
		yearCostPriceYear: integer("year_cost_price_year"),
		createdBy: text("created_by")
			.notNull()
			.references(() => people.id),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
		archivedAt: text("archived_at"),
		/** The last 4 the bank pull looks for (MR-567); null = none. */
		last4: text("last4"),
		/** The bank account it was filled from before (MR-567), or "". */
		bankAccountId: text("bank_account_id").notNull().default(""),
		/** The balance was read from the bank (MR-567). */
		balanceFromBank: bool("balance_from_bank").notNull().default(false),
	},
	(t) => [
		check("college_kids_name", sql`length(${t.name}) BETWEEN 1 AND 40 AND ${t.name} = trim(${t.name})`),
		check(
			"college_kids_birth",
			sql`typeof(${t.birthYear}) = 'integer' AND ${t.birthYear} BETWEEN 1900 AND 2200 AND typeof(${t.birthMonth}) = 'integer' AND ${t.birthMonth} BETWEEN 1 AND 12`,
		),
		check("college_kids_goal", oneOf(t.goal, COLLEGE_GOALS)),
		check(
			"college_kids_start_year",
			sql`${t.startYear} IS NULL OR (typeof(${t.startYear}) = 'integer' AND ${t.startYear} BETWEEN 1900 AND 2300)`,
		),
		check(
			"college_kids_balance",
			sql`${wholeCents(t.balanceCents)} AND ${t.balanceCents} BETWEEN 0 AND 1000000000`,
		),
		check("college_kids_balance_as_of", sql`${isoDate(t.balanceAsOf)} AND ${t.balanceAsOf} IS NOT NULL`),
		check(
			"college_kids_monthly",
			sql`${wholeCents(t.monthlyCents)} AND ${t.monthlyCents} BETWEEN 0 AND 10000000`,
		),
		check(
			"college_kids_year_cost",
			sql`${wholeCents(t.yearCostCents)} AND (${t.yearCostCents} IS NULL OR ${t.yearCostCents} BETWEEN 100 AND 50000000)`,
		),
		check(
			"college_kids_year_cost_price_year",
			sql`(${t.yearCostPriceYear} IS NULL) = (${t.yearCostCents} IS NULL) AND (${t.yearCostPriceYear} IS NULL OR (typeof(${t.yearCostPriceYear}) = 'integer' AND ${t.yearCostPriceYear} BETWEEN 2000 AND 2300))`,
		),
		check("college_kids_created_at", isoTimestamp(t.createdAt)),
		check("college_kids_updated_at", isoTimestamp(t.updatedAt)),
		check("college_kids_archived_at", isoTimestamp(t.archivedAt)),
		check("college_kids_last4", sql`${t.last4} IS NULL OR ${fourDigits(t.last4)}`),
		check("college_kids_balance_from_bank", sql`${t.balanceFromBank} IN (0, 1)`),
	],
);

/** The household's college assumptions (MR-566): at most one row, set in place; without it the starting numbers apply. */
export const collegeAssumptions = sqliteTable(
	"college_assumptions",
	{
		id: text("id").primaryKey(),
		growthBp: integer("growth_bp").notNull(),
		costIncreaseBp: integer("cost_increase_bp").notNull(),
		fourYearCents: integer("four_year_cents").notNull(),
		twoYearCents: integer("two_year_cents").notNull(),
		/** The school year (the fall it starts) each cost is the price for. */
		fourYearPriceYear: integer("four_year_price_year").notNull(),
		twoYearPriceYear: integer("two_year_price_year").notNull(),
		setBy: text("set_by")
			.notNull()
			.references(() => people.id),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		check("college_assumptions_id", sql`${t.id} = 'household'`),
		check(
			"college_assumptions_rates",
			sql`typeof(${t.growthBp}) = 'integer' AND ${t.growthBp} BETWEEN 0 AND 1500 AND typeof(${t.costIncreaseBp}) = 'integer' AND ${t.costIncreaseBp} BETWEEN 0 AND 1500`,
		),
		check(
			"college_assumptions_costs",
			sql`${wholeCents(t.fourYearCents)} AND ${t.fourYearCents} BETWEEN 100 AND 50000000 AND ${wholeCents(t.twoYearCents)} AND ${t.twoYearCents} BETWEEN 100 AND 50000000`,
		),
		check(
			"college_assumptions_price_years",
			sql`typeof(${t.fourYearPriceYear}) = 'integer' AND ${t.fourYearPriceYear} BETWEEN 2000 AND 2300 AND typeof(${t.twoYearPriceYear}) = 'integer' AND ${t.twoYearPriceYear} BETWEEN 2000 AND 2300`,
		),
		check("college_assumptions_updated_at", isoTimestamp(t.updatedAt)),
	],
);

/** Every table, in an order where each table comes after the tables it points at (insert order for a seed). */
export const TABLES = [
	people,
	settings,
	recurring,
	envelopes,
	envelopeWeeklyAmounts,
	envelopeClosures,
	envelopeMoves,
	fundCorrections,
	planDeposits,
	entries,
	entryParts,
	rollState,
	bankLinks,
	bankAccounts,
	ledgerWork,
	aliases,
	moneyMovements,
	cards,
	tags,
	saleEvents,
	reminders,
	plannedCosts,
	christmasSeasons,
	christmasBuyers,
	christmasBudgets,
	christmasGifts,
	christmasPeople,
	christmasCards,
	christmasPlans,
	accounts,
	reconcileRuns,
	pullLog,
	reconcileChanges,
	reconcileUndos,
	jobHealth,
	auditLog,
	bobAsks,
	bobProposals,
	flagDismissals,
	flagAsks,
	entryFlagMarks,
	occurrenceChanges,
	debtPlans,
	debts,
	debtBankWatch,
	debtBankLines,
	taxYears,
	taxItems,
	receipts,
	retirementProfiles,
	retirementAccounts,
	retirementBalances,
	retirementEstimates,
	retirementAssumptions,
	collegeKids,
	collegeAssumptions,
	retirementPay,
	depositFeeds,
	depositLines,
	balanceHistory,
] as const;
