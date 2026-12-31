/**
 * The writes behind the Retirement page (MR-540 to MR-550): a person's birth month and target age, their accounts and balances, the
 * yearly Social Security estimates and the assumptions. Admin only (the route calls `requireAdmin` first). Core decides what is
 * accepted (the `retirement…Check` functions, run again here; the tables' CHECKs say the same); this file persists exactly that, in one
 * `db.batch`, the way Taxes does: a guarded audit line first, then the change only while that line exists. A repeat of one press (same
 * request id) gets the first answer and writes nothing; the same id for something else, or from someone else, is a 409. A page that
 * went stale writes nothing and is told `stale`; an account removed meanwhile is `gone`. Neither is an error.
 *
 * **The audit lines are content-free.** They hold ids, kinds and days, never an amount, a name, a birth month or a last 4, and the
 * request's fingerprint covers only ids, kinds, days and the basis. Nothing is logged and nothing is deleted.
 */

import {
	RETIREMENT_ACCOUNTS_MAX,
	retirementAccountCheck,
	retirementAssumptionsCheck,
	retirementBalanceCheck,
	retirementEstimateCheck,
	retirementProfileCheck,
	type RetirementErrors,
	type RetirementField,
	type RetirementPay,
} from "@home-budget/core";
import {
	retirementWriteResultSchema,
	type RetirementAccountCreateBody,
	type RetirementAccountEditBody,
	type RetirementAccountRemoveBody,
	type RetirementAssumptionsBody,
	type RetirementBalanceBody,
	type RetirementEstimateBody,
	type RetirementProfileBody,
	type RetirementWriteResult,
} from "@home-budget/core/wire";
import { and, count, eq, isNull, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { sha256 } from "./sha256.ts";

const USED = "That request id was already used for something else. Make a new request.";
const SAVED = "Saved.";
const REMOVED = "Removed.";
const STALE = "This changed while you had the page open. Check it and try again.";
const GONE = "That isn't there any more.";
const REFUSED = "Some of what you entered needs another look.";
const HOUSEHOLD = "household";
const TABLES = sql.raw(
	"('retirement_profiles', 'retirement_accounts', 'retirement_balances', 'retirement_estimates', 'retirement_assumptions')",
);

type Table =
	| "retirement_profiles"
	| "retirement_accounts"
	| "retirement_balances"
	| "retirement_estimates"
	| "retirement_assumptions";

/** The request behind a Retirement write (Admin only). */
export interface RetirementWriter {
	readonly db: Db;
	readonly clock: Clock;
	readonly viewer: Viewer;
}

const saved = (message = SAVED): RetirementWriteResult => ({ result: "saved", message });
const stale: RetirementWriteResult = { result: "stale", message: STALE };
const gone: RetirementWriteResult = { result: "gone", message: GONE };
const refused = (errors: RetirementErrors, first: RetirementField): RetirementWriteResult => ({
	result: "refused",
	message: REFUSED,
	errors: { ...errors },
	first,
});

/** The first answer a request id got, or undefined when it has none yet. */
async function replayOf(
	w: RetirementWriter,
	requestId: string,
	hash: string,
): Promise<RetirementWriteResult | undefined> {
	const line = await w.db
		.select({ after: t.auditLog.after, actorId: t.auditLog.actorId })
		.from(t.auditLog)
		.where(
			and(
				sql`${t.auditLog.tableName} IN ${TABLES}`,
				sql`json_extract(${t.auditLog.after}, '$.requestId') = ${requestId}`,
			),
		)
		.get();
	if (line === undefined) return undefined;
	const used = new ApiError(409, "conflict", USED);
	if (line.actorId !== w.viewer.id) throw used;
	let parsed: unknown;
	try {
		parsed = line.after === null ? undefined : JSON.parse(line.after);
	} catch {
		parsed = undefined;
	}
	if (typeof parsed !== "object" || parsed === null) throw used;
	if (!("request" in parsed) || parsed.request !== hash) throw used;
	const result = retirementWriteResultSchema.safeParse("answer" in parsed ? parsed.answer : undefined);
	if (!result.success) throw used;
	return result.data;
}

const requestUnseen = (requestId: string): SQL =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name IN ${TABLES} AND json_extract(after, '$.requestId') = ${requestId})`;

interface Line {
	readonly table: Table;
	readonly recordId: string;
	readonly action: "create" | "update" | "archive";
	/** Ids, kinds and days only, never a figure or a word somebody typed. */
	readonly facts: Readonly<Record<string, string>>;
}

/**
 * One press: the audit line (written only while `when` holds and the request is new), then the statements, each of which must carry
 * `written` so it lands only with the line. Answers the first answer for a repeat, and `stale` when the line was not written.
 */
async function press(
	w: RetirementWriter,
	requestId: string,
	hash: string,
	line: Line,
	when: SQL,
	answer: RetirementWriteResult,
	statements: (written: SQL, at: string) => BatchItem<"sqlite">[],
): Promise<RetirementWriteResult> {
	const at = w.clock.now.toISOString();
	const after = JSON.stringify({ ...line.facts, requestId, request: hash, answer });
	const written = sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = ${line.table} AND record_id = ${line.recordId} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;
	const audit = w.db
		.insert(t.auditLog)
		.select(
			sql`SELECT NULL, ${at}, 'person', ${w.viewer.id}, ${line.action}, ${line.table}, ${line.recordId}, NULL, ${after}, NULL WHERE (${when}) AND ${requestUnseen(requestId)}`,
		)
		.returning({ id: t.auditLog.id });
	try {
		const [first] = await w.db.batch([audit, ...statements(written, at)]);
		if (first.length > 0) return answer;
	} catch (error) {
		const raced = await replayOf(w, requestId, hash);
		if (raced === undefined) throw error;
		return raced;
	}
	// The line wasn't written: a second copy of this press, or the row changed under us.
	return (await replayOf(w, requestId, hash)) ?? stale;
}

/** A person with a login, not archived. */
async function householdPerson(db: Db, personId: string): Promise<boolean> {
	const person = await db
		.select({ role: t.people.role })
		.from(t.people)
		.where(and(eq(t.people.id, personId), isNull(t.people.archivedAt)))
		.get();
	return person !== undefined && person.role !== null;
}

/** The account as saved, or undefined when it isn't there or was removed. */
async function liveAccount(db: Db, id: string) {
	const row = await db.select().from(t.retirementAccounts).where(eq(t.retirementAccounts.id, id)).get();
	return row === undefined || row.archivedAt !== null ? undefined : row;
}

const accountUnchanged = (id: string, basis: string): SQL =>
	sql`EXISTS (SELECT 1 FROM retirement_accounts WHERE id = ${id} AND updated_at = ${basis} AND archived_at IS NULL)`;

/** Saves a person's birth month and target age (Admin only). */
export async function saveProfile(
	w: RetirementWriter,
	personId: string,
	body: RetirementProfileBody,
): Promise<RetirementWriteResult> {
	const { requestId, basis } = body;
	const hash = await sha256(JSON.stringify(["profile", personId, basis]));
	const first = await replayOf(w, requestId, hash);
	if (first !== undefined) return first;
	if (!(await householdPerson(w.db, personId))) return gone;
	const checked = retirementProfileCheck(body, w.clock.today);
	if (!checked.ok) return refused(checked.errors, checked.first);
	const { birthMonth, targetAge } = checked.value;
	const row = await w.db
		.select({ updatedAt: t.retirementProfiles.updatedAt })
		.from(t.retirementProfiles)
		.where(eq(t.retirementProfiles.personId, personId))
		.get();
	if ((row?.updatedAt ?? "") !== basis) return stale;
	const unchanged =
		row === undefined
			? sql`NOT EXISTS (SELECT 1 FROM retirement_profiles WHERE person_id = ${personId})`
			: sql`EXISTS (SELECT 1 FROM retirement_profiles WHERE person_id = ${personId} AND updated_at = ${basis})`;
	return press(
		w,
		requestId,
		hash,
		{
			table: "retirement_profiles",
			recordId: personId,
			action: row === undefined ? "create" : "update",
			facts: {},
		},
		unchanged,
		saved(),
		(written, at) =>
			row === undefined
				? [
						w.db
							.insert(t.retirementProfiles)
							.select(sql`SELECT ${personId}, ${birthMonth}, ${targetAge}, ${at}, ${at} WHERE ${written}`),
					]
				: [
						w.db
							.update(t.retirementProfiles)
							.set({ birthMonth, targetAge, updatedAt: at })
							.where(and(eq(t.retirementProfiles.personId, personId), written)),
					],
	);
}

const payValues = (pay: RetirementPay) => ({
	ownPercentBp: pay.ownPercentBp ?? null,
	employerPercentBp: pay.employerPercentBp ?? null,
	salaryCents: pay.salaryCents ?? null,
});

/**
 * Saves an account's percents and salary (MR-593) as part of the account's press. Nothing sent leaves them; all blank clears a row that
 * is there and makes none.
 */
function payStatements(
	w: RetirementWriter,
	id: string,
	pay: RetirementPay | undefined,
	written: SQL,
	at: string,
): BatchItem<"sqlite">[] {
	if (pay === undefined) return [];
	const { ownPercentBp, employerPercentBp, salaryCents } = payValues(pay);
	const update = w.db
		.update(t.retirementPay)
		.set({ ownPercentBp, employerPercentBp, salaryCents, updatedAt: at })
		.where(and(eq(t.retirementPay.accountId, id), written));
	if (ownPercentBp === null && employerPercentBp === null && salaryCents === null) return [update];
	return [
		update,
		w.db.insert(t.retirementPay).select(
			sql`SELECT ${id}, ${ownPercentBp}, ${employerPercentBp}, ${salaryCents}, ${at}, ${at}
				WHERE ${written} AND NOT EXISTS (SELECT 1 FROM retirement_pay WHERE account_id = ${id})`,
		),
	];
}

/** Adds a retirement account, with a first balance when one was typed (Admin only). */
export async function addAccount(
	w: RetirementWriter,
	body: RetirementAccountCreateBody,
): Promise<RetirementWriteResult> {
	const { requestId, personId } = body;
	const hash = await sha256(JSON.stringify(["add", personId, body.account.kind, body.balance?.asOf ?? ""]));
	const first = await replayOf(w, requestId, hash);
	if (first !== undefined) return first;
	if (!(await householdPerson(w.db, personId))) return gone;
	const checked = retirementAccountCheck(body.account);
	if (!checked.ok) return refused(checked.errors, checked.first);
	const balance =
		body.balance === undefined ? undefined : retirementBalanceCheck(body.balance, w.clock.today);
	if (balance !== undefined && !balance.ok) return refused(balance.errors, balance.first);
	const held = await w.db
		.select({ n: count() })
		.from(t.retirementAccounts)
		.where(and(eq(t.retirementAccounts.personId, personId), isNull(t.retirementAccounts.archivedAt)))
		.get();
	if ((held?.n ?? 0) >= RETIREMENT_ACCOUNTS_MAX) {
		return refused(
			{ name: `A person can have at most ${String(RETIREMENT_ACCOUNTS_MAX)} accounts.` },
			"name",
		);
	}
	const id = `ret-${requestId}`;
	const account = checked.value;
	return press(
		w,
		requestId,
		hash,
		{
			table: "retirement_accounts",
			recordId: id,
			action: "create",
			facts: { personId, kind: account.kind },
		},
		sql`1`,
		saved(),
		(written, at) => [
			// The columns are in the table's order.
			w.db.insert(t.retirementAccounts).select(
				sql`SELECT ${id}, ${personId}, ${account.name}, ${account.kind}, ${account.ownMonthlyCents}, ${account.employerMonthlyCents},
					${account.last4 === "" ? null : account.last4}, '', ${w.viewer.id}, ${at}, ${at}, NULL WHERE ${written}`,
			),
			...payStatements(w, id, account.pay, written, at),
			...(balance === undefined
				? []
				: [
						w.db
							.insert(t.retirementBalances)
							.select(
								sql`SELECT ${`ret-bal-${requestId}`}, ${id}, ${balance.value.asOf}, ${balance.value.cents}, 'manual', ${at}, ${at} WHERE ${written}`,
							),
					]),
		],
	);
}

/** Saves changes to an account; `stale` when it changed since the page read it (Admin only). */
export async function editAccount(
	w: RetirementWriter,
	id: string,
	body: RetirementAccountEditBody,
): Promise<RetirementWriteResult> {
	const { requestId, basis } = body;
	const hash = await sha256(JSON.stringify(["edit", id, basis, body.account.kind]));
	const first = await replayOf(w, requestId, hash);
	if (first !== undefined) return first;
	const row = await liveAccount(w.db, id);
	if (row === undefined) return gone;
	if (row.updatedAt !== basis) return stale;
	const checked = retirementAccountCheck(body.account);
	if (!checked.ok) return refused(checked.errors, checked.first);
	const account = checked.value;
	const last4 = account.last4 === "" ? null : account.last4;
	return press(
		w,
		requestId,
		hash,
		{ table: "retirement_accounts", recordId: id, action: "update", facts: { kind: account.kind } },
		accountUnchanged(id, basis),
		saved(),
		(written, at) => [
			w.db
				.update(t.retirementAccounts)
				.set({
					name: account.name,
					kind: account.kind,
					ownMonthlyCents: account.ownMonthlyCents,
					employerMonthlyCents: account.employerMonthlyCents,
					last4,
					// New last 4 digits name a different account: the pull forgets the one it used before.
					...(last4 === row.last4 ? {} : { bankAccountId: "" }),
					updatedAt: at,
				})
				.where(and(eq(t.retirementAccounts.id, id), written)),
			...payStatements(w, id, account.pay, written, at),
		],
	);
}

/** Archives an account (Admin only). */
export async function removeAccount(
	w: RetirementWriter,
	id: string,
	body: RetirementAccountRemoveBody,
): Promise<RetirementWriteResult> {
	const { requestId, basis } = body;
	const hash = await sha256(JSON.stringify(["remove", id, basis]));
	const first = await replayOf(w, requestId, hash);
	if (first !== undefined) return first;
	const row = await liveAccount(w.db, id);
	if (row === undefined) return gone;
	if (row.updatedAt !== basis) return stale;
	return press(
		w,
		requestId,
		hash,
		{ table: "retirement_accounts", recordId: id, action: "archive", facts: {} },
		accountUnchanged(id, basis),
		saved(REMOVED),
		(written, at) => [
			w.db
				.update(t.retirementAccounts)
				.set({ archivedAt: at, updatedAt: at })
				.where(and(eq(t.retirementAccounts.id, id), written)),
		],
	);
}

/** A balance for a day. The same day again replaces the figure, whoever wrote it: the newest write is the one kept. */
export async function saveBalance(
	w: RetirementWriter,
	id: string,
	body: RetirementBalanceBody,
): Promise<RetirementWriteResult> {
	const { requestId } = body;
	const hash = await sha256(JSON.stringify(["balance", id, body.asOf]));
	const first = await replayOf(w, requestId, hash);
	if (first !== undefined) return first;
	if ((await liveAccount(w.db, id)) === undefined) return gone;
	const checked = retirementBalanceCheck(body, w.clock.today);
	if (!checked.ok) return refused(checked.errors, checked.first);
	const { asOf, cents } = checked.value;
	return press(
		w,
		requestId,
		hash,
		{ table: "retirement_balances", recordId: id, action: "update", facts: { asOf } },
		sql`EXISTS (SELECT 1 FROM retirement_accounts WHERE id = ${id} AND archived_at IS NULL)`,
		saved(),
		(written, at) => [
			w.db
				.update(t.retirementBalances)
				.set({ cents, source: "manual", updatedAt: at })
				.where(and(eq(t.retirementBalances.accountId, id), eq(t.retirementBalances.asOf, asOf), written)),
			w.db.insert(t.retirementBalances).select(
				sql`SELECT ${`ret-bal-${requestId}`}, ${id}, ${asOf}, ${cents}, 'manual', ${at}, ${at}
						WHERE ${written} AND NOT EXISTS (SELECT 1 FROM retirement_balances WHERE account_id = ${id} AND as_of = ${asOf})`,
			),
		],
	);
}

/** This year's estimate for a person. Entering it again keeps the old row, archived. */
export async function saveEstimate(
	w: RetirementWriter,
	body: RetirementEstimateBody,
): Promise<RetirementWriteResult> {
	const { requestId, personId, basis } = body;
	const year = Number(w.clock.today.slice(0, 4));
	const hash = await sha256(JSON.stringify(["estimate", personId, year, basis]));
	const first = await replayOf(w, requestId, hash);
	if (first !== undefined) return first;
	if (!(await householdPerson(w.db, personId))) return gone;
	const checked = retirementEstimateCheck(body);
	if (!checked.ok) return refused(checked.errors, checked.first);
	const { at62Cents, at67Cents, at70Cents } = checked.value;
	const current = await w.db
		.select({ id: t.retirementEstimates.id })
		.from(t.retirementEstimates)
		.where(
			and(
				eq(t.retirementEstimates.personId, personId),
				eq(t.retirementEstimates.enteredYear, year),
				isNull(t.retirementEstimates.archivedAt),
			),
		)
		.get();
	if ((current?.id ?? "") !== basis) return stale;
	const id = `ret-est-${requestId}`;
	const liveId = sql`(SELECT id FROM retirement_estimates WHERE person_id = ${personId} AND entered_year = ${year} AND archived_at IS NULL)`;
	return press(
		w,
		requestId,
		hash,
		{ table: "retirement_estimates", recordId: id, action: "create", facts: { personId } },
		sql`coalesce(${liveId}, '') = ${basis}`,
		saved(),
		(written, at) => [
			w.db
				.update(t.retirementEstimates)
				.set({ archivedAt: at })
				.where(and(eq(t.retirementEstimates.id, basis), written)),
			w.db
				.insert(t.retirementEstimates)
				.select(
					sql`SELECT ${id}, ${personId}, ${year}, ${at62Cents}, ${at67Cents}, ${at70Cents}, ${w.viewer.id}, ${at}, NULL WHERE ${written}`,
				),
		],
	);
}

/** Saves the household's retirement assumptions (Admin only). */
export async function saveAssumptions(
	w: RetirementWriter,
	body: RetirementAssumptionsBody,
): Promise<RetirementWriteResult> {
	const { requestId, basis } = body;
	const hash = await sha256(JSON.stringify(["assumptions", basis]));
	const first = await replayOf(w, requestId, hash);
	if (first !== undefined) return first;
	const checked = retirementAssumptionsCheck(body);
	if (!checked.ok) return refused(checked.errors, checked.first);
	const value = checked.value;
	const row = await w.db
		.select({ updatedAt: t.retirementAssumptions.updatedAt })
		.from(t.retirementAssumptions)
		.where(eq(t.retirementAssumptions.id, HOUSEHOLD))
		.get();
	if ((row?.updatedAt ?? "") !== basis) return stale;
	const unchanged =
		row === undefined
			? sql`NOT EXISTS (SELECT 1 FROM retirement_assumptions)`
			: sql`EXISTS (SELECT 1 FROM retirement_assumptions WHERE updated_at = ${basis})`;
	return press(
		w,
		requestId,
		hash,
		{
			table: "retirement_assumptions",
			recordId: HOUSEHOLD,
			action: row === undefined ? "create" : "update",
			facts: {},
		},
		unchanged,
		saved(),
		(written, at) =>
			row === undefined
				? [
						w.db
							.insert(t.retirementAssumptions)
							.select(
								sql`SELECT ${HOUSEHOLD}, ${value.growthBp}, ${value.spreadBp}, ${value.withdrawalBp}, ${value.ssLowPercent}, ${at}, ${at} WHERE ${written}`,
							),
					]
				: [
						w.db
							.update(t.retirementAssumptions)
							.set({ ...value, updatedAt: at })
							.where(and(eq(t.retirementAssumptions.id, HOUSEHOLD), written)),
					],
	);
}
