/**
 * The fixed choices stored in the database. Each list is checked against the matching core type at compile time
 * (a missing member is a type error), and the same words become CHECK constraints in the migration, so the database
 * refuses anything else. A new member means a new migration; `test/db/migrations.test.ts` fails until there is one.
 */

import type {
	AccountRole,
	BankProblem,
	BobChannel,
	EntrySource,
	EntryStatus,
	EnvelopeKind,
	MovementKind,
	Shift,
	Cadence,
	ReceiptFileType,
} from "@home-budget/core";
import {
	COLLEGE_GOALS,
	DEBT_KINDS,
	RETIREMENT_ACCOUNT_KINDS,
	RETIREMENT_BALANCE_SOURCES,
	MOVEMENT_KINDS,
	TAX_FORM_KINDS,
	TAX_ITEM_STATUSES,
	TAX_RESULT_KINDS,
} from "@home-budget/core";

/** Returns the list unchanged, but only compiles when it names every member of `T`. */
export function allOf<T extends string>(): <const L extends readonly T[]>(
	list: L & ([T] extends [L[number]] ? unknown : never),
) => L {
	return (list) => list;
}

/** The values of `entries.status`. */
export const ENTRY_STATUSES = allOf<EntryStatus>()(["planned", "charged", "pending", "posted"]);
/** The values of `entries.source`. */
export const ENTRY_SOURCES = allOf<EntrySource>()(["typed", "bank"]);
/** The values of an envelope's kind. */
export const ENVELOPE_KINDS = allOf<EnvelopeKind>()(["budget", "fund"]);
/** How an envelope's periods repeat. */
export const CADENCE_KINDS = allOf<Cadence["kind"]>()(["weekly", "custom"]);
/** Which way a schedule's date moves off a day the bank is closed, if at all. */
export const SHIFTS = allOf<Shift>()(["before", "after", "none"]);
/** The accounts the app tracks. */
export const ACCOUNT_ROLES = allOf<AccountRole>()(["checking", "savings", "trust"]);
/** Why an account SimpleFIN returns isn't fine (`bank_accounts.problem`). */
export const BANK_PROBLEMS = allOf<BankProblem>()(["login", "error", "missing"]);
/** The units a recurring schedule repeats in. */
export const SCHEDULE_UNITS = allOf<"week" | "month" | "year">()(["week", "month", "year"]);

/** The movement kinds are fixed in code (core); the table holds only the words that match them. */
export { MOVEMENT_KINDS };
export type { MovementKind };

/** Where a question to Bob came from (`bob_asks.channel`). */
export const BOB_CHANNELS = allOf<BobChannel>()(["app", "discord"]);

/**
 * What a `bob_asks` line is (the table is append-only, so a question is booked in two lines): `ask` reserves a question's
 * worst-case cost before the model is called; `adjust` then books the difference to what it really cost (negative when it
 * cost less), and how many model calls were made.
 */
export const BOB_ASK_KINDS = ["ask", "adjust"] as const;
/** One of {@link BOB_ASK_KINDS}. */
export type BobAskKind = (typeof BOB_ASK_KINDS)[number];

/** What a person can do in the app (release 1.0). A person with no role has no login (a child). */
export const ROLES = ["admin", "member"] as const;
/** One of {@link ROLES}. */
export type Role = (typeof ROLES)[number];

/** What a recurring item is. Envelope placeholders are gone: the envelope reserve is computed. */
export const RECURRING_KINDS = ["fixed", "variable bill", "flex", "transfer", "income"] as const;
/** One of {@link RECURRING_KINDS}. */
export type RecurringKind = (typeof RECURRING_KINDS)[number];

/**
 * What the Recurring page's Subscription and Other kinds are stored as. The `kind` column's CHECK can't take a new value without
 * rebuilding the table (migrations never drop one), so each of the two sits on the stored kind that behaves the same and
 * `subkind` names it: a subscription is a fixed bill, an Other item is a transfer (it may go either way). Null = just the kind.
 */
export const RECURRING_SUBKINDS = ["subscription", "other"] as const;
/** One of {@link RECURRING_SUBKINDS}. */
export type RecurringSubkind = (typeof RECURRING_SUBKINDS)[number];

/** Paycheck flag on a recurring item; a mortgage paycheck also moves the lock window. */
export const PAYCHECK_FLAGS = ["paycheck", "mortgage paycheck"] as const;
/** One of {@link PAYCHECK_FLAGS}. */
export type PaycheckFlag = (typeof PAYCHECK_FLAGS)[number];

/** A reconcile run's mode (`reconcile_mode` in Settings; "off" never runs) and how it ended. */
export const RUN_MODES = ["live", "dry-run"] as const;
/** One of {@link RUN_MODES}. */
export type RunMode = (typeof RUN_MODES)[number];
/** How a reconcile run can end. */
export const RUN_OUTCOMES = ["ok", "error", "needs-relogin"] as const;
/** One of {@link RUN_OUTCOMES}. */
export type RunOutcome = (typeof RUN_OUTCOMES)[number];

/** Who or what wrote an audit line. */
export const ACTOR_KINDS = ["person", "reconcile", "system"] as const;
/** One of {@link ACTOR_KINDS}. */
export type ActorKind = (typeof ACTOR_KINDS)[number];

/**
 * What a row of `flag_dismissals` says about a warning flag (MR-245): a person hid it (`dismissed`, for good or until a day) or
 * showed it again (`undone`). The latest row for a flag id is its state; nothing is ever updated or deleted.
 */
export const FLAG_DISMISSAL_KINDS = ["dismissed", "undone"] as const;
/** One of {@link FLAG_DISMISSAL_KINDS}. */
export type FlagDismissalKind = (typeof FLAG_DISMISSAL_KINDS)[number];

/** What a live run did to an entry it kept a row for (`reconcile_changes`). */
export const RECONCILE_CHANGE_KINDS = ["added", "changed"] as const;
/** One of {@link RECONCILE_CHANGE_KINDS}. */
export type ReconcileChangeKind = (typeof RECONCILE_CHANGE_KINDS)[number];

/** What an undo did with one of those rows. */
export const RECONCILE_UNDO_ROW_RESULTS = ["reverted", "edited", "gone"] as const;
/** One of {@link RECONCILE_UNDO_ROW_RESULTS}. */
export type ReconcileUndoRowResult = (typeof RECONCILE_UNDO_ROW_RESULTS)[number];

/**
 * What a row of `occurrence_changes` says about one planned date of a recurring item (MR-251): `skip` takes the date out, `override`
 * changes its amount, name or day, `restore` takes the change away. The newest row for a date is the one in force.
 */
export const OCCURRENCE_CHANGE_ACTIONS = ["skip", "override", "restore"] as const;
/** One of {@link OCCURRENCE_CHANGE_ACTIONS}. */
export type OccurrenceChangeAction = (typeof OCCURRENCE_CHANGE_ACTIONS)[number];

/** The kinds of debt (`debts.kind`, MR-420): fixed in core, the table's CHECK spells out the same words. */
export { DEBT_KINDS };

/** Whether a debt is still owed (`debts.status`). A debt is never deleted: paying it off sets `paid_off` and the day. */
export const DEBT_STATUSES = ["active", "paid_off"] as const;

/** Whether a debt management plan is running (`debt_plans.status`). A plan is never deleted: ending it sets `ended` and the day. */
export const DEBT_PLAN_STATUSES = ["active", "ended"] as const;
/** Who gets the money a debt in the plan frees (core's `PlanRolloverOrder`, MR-488). */
export const DEBT_PLAN_ROLLOVER_ORDERS = ["smallest_balance", "highest_rate"] as const;
/** The tax forms a year's checklist holds (`tax_items.form_kind`, MR-444): fixed in core, the table's CHECK spells out the same words. */
export { TAX_FORM_KINDS };

/** Where a tax form stands (`tax_items.status`, MR-446): fixed in core, the table's CHECK spells out the same words. */
export { TAX_ITEM_STATUSES };

/** What a tax year's return came to (`tax_years.result_kind`, MR-454): fixed in core, the table's CHECK spells out the same words. */
export { TAX_RESULT_KINDS };

/** A kid's college goal (`college_kids.goal`, MR-560): fixed in core, the table's CHECK spells out the same words. */
export { COLLEGE_GOALS };

/** A receipt (MR-502): waiting to be checked, or checked. */
export const RECEIPT_STATUSES = ["review", "confirmed"] as const;
/** The kinds of file a receipt may keep (core's `RECEIPT_FILE_TYPES`). */
export const RECEIPT_FILE_TYPES = [
	"image/jpeg",
	"image/png",
	"application/pdf",
] as const satisfies readonly ReceiptFileType[];

/** What a retirement account is, and where a balance of it came from (MR-546, MR-547): fixed in core, the CHECKs spell out the same words. */
export { RETIREMENT_ACCOUNT_KINDS, RETIREMENT_BALANCE_SOURCES };

/** Whose balance a row of `balance_history` is (MR-642). Retirement balances have their own history. */
export const BALANCE_HISTORY_KINDS = ["account", "debt", "college"] as const;
export type BalanceHistoryKind = (typeof BALANCE_HISTORY_KINDS)[number];
