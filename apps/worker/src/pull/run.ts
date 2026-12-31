/**
 * The bank pull: read the household, ask SimpleFIN for the checking account's lines and every account's balance, run
 * core's whole reconcile (`pullReconcile`: names, matching, placement on the posted day, roll forward) and save it
 * (`persist.ts`). Called by the hourly dispatcher for the `pull` job, four times a day, in the mode Settings say.
 *
 * - **live** writes the entries, roll state and balances; **dry-run** records the run and the log and changes no money.
 *   Both keep how every account is doing (`status.ts`).
 * - Only trouble with the checking account, its connection, or trouble that names neither, stops the pull. Another
 *   connection's trouble is noted and the pull goes on; a login it needs is said by name (the run's note, the pull's line).
 * - A failed pull is still recorded (a run with its outcome, a log line per account, the job-health row), then thrown as a
 *   `PullError` so the dispatcher's record says it failed and Cloudflare's error monitoring hears about it. Nothing here
 *   logs, and no message or code carries text from the bank, the address or the credentials.
 * - The access URL is opened for this call only (`loadAccess`).
 */

import {
	dateInZone,
	pullReconcile,
	reconcileWindowStart,
	skippedBankLines,
	type BankItem,
	type IsoDate,
	type ReconcileEntry,
} from "@home-budget/core";
import { and, asc, eq, isNull } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import { loadHousehold } from "../api/load.ts";
import type { Db } from "../db/index.ts";
import { loadPersonEditedIds } from "../api/aliases-data.ts";
import { aliasFromRow, accountFromRow, cardFromRow, rollStateFromRow } from "../db/map.ts";
import * as t from "../db/schema.ts";
import { householdSettings } from "../db/settings.ts";
import { loadAccess } from "../simplefin/access.ts";
import {
	BANK_FAILURE_WORDS,
	errorTouches,
	fetchBank,
	isLoginError,
	type BankAccount,
	type BankError,
	type Fetch,
} from "../simplefin/client.ts";
import { matchAccounts, type AccountMatch } from "./accounts.ts";
import { saveDepositLines } from "./deposits.ts";
import { savePull, type HealthUpdate, type PullLogLine, type RunOutcome, type RunRecord } from "./persist.ts";
import { saveDebtBankLines } from "./debt-lines.ts";
import { pullLinkedBalances, retirementDepositHolders } from "./linked.ts";
import { saveBankAccountStatus } from "./status.ts";

/** A pull that did not work. `code` is a short fixed word (never bank text); the message is a plain sentence. */
export class PullError extends Error {
	readonly code: string;
	constructor(code: string, message: string) {
		super(message);
		this.name = "PullError";
		this.code = code;
	}
}

/** The secret a pull needs, and the network and wait that tests replace. */
export interface PullDeps {
	/** The `SETTINGS_KEY` secret, as the Worker's binding holds it. */
	readonly settingsKey: string | undefined;
	/** The network call (tests pass a fake). */
	readonly send?: Fetch;
	/** The wait before a second try after a redirect or server error (tests pass a no-op). */
	readonly pause?: (ms: number) => Promise<void>;
}

const stamp = (iso: string): string => iso.replace(/[^0-9A-Za-z]/g, "");

/** What a pull says when SimpleFIN isn't connected: nothing was asked of the bank and no run is recorded. */
export const NOT_CONNECTED_LINE = "SimpleFIN isn't connected yet: no pull.";

const NO_CHECKING = "The checking account didn't come back from SimpleFIN.";
const SAVE_FAILED = "The pull couldn't be saved, so nothing changed.";
const RECONCILE_FAILED = "The pull couldn't be worked out from the bank's answer, so nothing changed.";

/** Part of every sentence that asks for a bank login; the tick's notice is a warning when a line holds it. */
export const NEW_LOGIN_WORDS = "new login in SimpleFIN Bridge";

/** Who needs signing in to again, by the connections' names (`unnamed` for one without), or undefined when nobody does. */
function loginSentence(errors: readonly BankError[], unnamed: string): string | undefined {
	const names = [...new Set(errors.filter(isLoginError).map((e) => e.connectionName ?? unnamed))];
	if (names.length === 0) return undefined;
	// Three names at most, so the saved sentence stays short.
	const shown = names.slice(0, 3);
	if (names.length > 3) shown.push(`${String(names.length - 3)} more`);
	const who =
		shown.length === 1 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.slice(-1).join("")}`;
	return `${who} ${names.length === 1 ? "needs a" : "need a"} ${NEW_LOGIN_WORDS}.`;
}

/** Said after the pull's own line when the account status couldn't be saved: the pull itself was. */
export const STATUS_NOT_UPDATED = " Account status wasn't updated.";

/** Said after the pull's own line when the step for linked balances or deposits failed: the pull itself was saved. */
export const LINKED_NOT_UPDATED = " Retirement, debt and college balances or deposits weren't all updated.";

const NO_COUNTS = { matched: 0, amountDiffers: 0, missing: 0, extra: 0, pending: 0 } as const;

const ACCESS_WORDS = {
	"key-missing":
		"The encryption key (SETTINGS_KEY) isn't set up, so the saved bank connection can't be opened.",
	"key-invalid":
		"The encryption key (SETTINGS_KEY) isn't a usable key, so the saved bank connection can't be opened.",
	unreadable:
		"The saved bank connection can't be opened with this key. Connect again with a new setup token.",
} as const;

const dayOf = (moment: string | null | undefined, timeZone: string): IsoDate | undefined =>
	moment === null || moment === undefined ? undefined : dateInZone(new Date(moment), timeZone);

/**
 * One pull at `now`. Returns one plain line (counts only) for the job's record. Throws `PullError` after saving a failure.
 */
export async function runPull(db: Db, mode: "live" | "dry-run", now: Date, deps: PullDeps): Promise<string> {
	const at = now.toISOString();
	const household = await loadHousehold(db);
	const { today, timeZone } = clockAt(now, false, household.settingRows);
	const settings = householdSettings(household.settingRows, today);
	const [aliasRows, cardRows, accountRows, rollRows, healthRows, undoneAdds, linkRows] = await db.batch([
		db.select().from(t.aliases).where(isNull(t.aliases.archivedAt)).orderBy(asc(t.aliases.id)),
		db.select().from(t.cards).where(isNull(t.cards.archivedAt)).orderBy(asc(t.cards.id)),
		db.select().from(t.accounts).where(isNull(t.accounts.archivedAt)).orderBy(asc(t.accounts.id)),
		db.select().from(t.rollState).orderBy(asc(t.rollState.entryId)),
		db.select().from(t.jobHealth),
		// The bank lines whose added entry an undo took back: this pull leaves them out (MR-371).
		db
			.select({
				kind: t.reconcileChanges.kind,
				undone: t.reconcileChanges.undone,
				bankLineId: t.reconcileChanges.bankLineId,
			})
			.from(t.reconcileChanges)
			.where(and(eq(t.reconcileChanges.kind, "added"), eq(t.reconcileChanges.undone, "reverted"))),
		// Which entry each bank line was last pending as, and the ones a person removed (MR-499).
		db.select().from(t.bankLinks),
	]);
	const lastGoodLive = dayOf(healthRows.at(0)?.lastGoodLiveRunAt, timeZone);
	const from = reconcileWindowStart(today, lastGoodLive);
	const runId = `run-${stamp(at)}`;
	// `error` is why a run failed, or a note on one that worked (a login to renew).
	const record = (outcome: RunOutcome, error?: string): RunRecord => ({
		id: runId,
		now: at,
		mode,
		outcome,
		windowFrom: from,
		windowTo: today,
		today,
		counts: NO_COUNTS,
		added: 0,
		updated: 0,
		...(error === undefined ? {} : { error }),
	});
	const failLog = (code: string): PullLogLine[] =>
		accountRows.map((a) => ({ accountId: a.id, ok: false, error: code, itemCount: 0, pendingCount: 0 }));
	/** Saves a failed pull, then throws. */
	const fail = async (
		outcome: RunOutcome,
		code: string,
		message: string,
		relogin?: boolean,
	): Promise<never> => {
		const health: HealthUpdate = { lastError: message, ...(relogin === true ? { needsRelogin: true } : {}) };
		await savePull(db, { run: record(outcome, message), log: failLog(code), health });
		throw new PullError(code, message);
	};

	const access = await loadAccess(db, deps.settingsKey);
	if (!access.ok) {
		if (access.reason === "not-connected") return NOT_CONNECTED_LINE;
		return fail("error", access.reason, ACCESS_WORDS[access.reason]);
	}
	const bank = await fetchBank(access.access, { from, to: today }, timeZone, {
		...(deps.send === undefined ? {} : { send: deps.send }),
		...(deps.pause === undefined ? {} : { pause: deps.pause }),
	});
	if (!bank.ok) {
		const relogin = bank.reason === "revoked";
		const words =
			bank.detail === undefined
				? BANK_FAILURE_WORDS[bank.reason]
				: `${BANK_FAILURE_WORDS[bank.reason]} (${bank.detail})`;
		return fail(relogin ? "needs-relogin" : "error", bank.reason, words, relogin);
	}
	const matches = matchAccounts(
		accountRows.map((a) => ({ id: a.id, role: a.role, last4: a.last4, bankAccountId: a.bankAccountId })),
		bank.accounts,
		{ answerHasErrors: bank.errors.length > 0 },
	);
	// Kept first, in both modes and even when checking then stops the pull: it says which account is in trouble (MR-600).
	let status = "";
	try {
		await saveBankAccountStatus(db, bank, matches, at);
	} catch {
		status = STATUS_NOT_UPDATED;
	}
	const checking = matches.find((m) => m.row.role === "checking");
	// With no checking account to judge them against, every error might be its own.
	const about =
		checking?.bank === undefined
			? bank.errors
			: bank.errors.filter((e) => checking.bank !== undefined && errorTouches(e, checking.bank));
	if (about.some(isLoginError)) {
		const who =
			loginSentence(bank.errors, "A bank connection") ?? `The bank connection needs a ${NEW_LOGIN_WORDS}.`;
		// Without checking in the answer, the login named may or may not be its own: say both facts.
		const missing = checking?.bank === undefined ? `${NO_CHECKING} ` : "";
		return fail("needs-relogin", "needs-relogin", `${missing}${who}`, true);
	}
	if (checking?.bank === undefined) {
		return fail("error", "no-checking", NO_CHECKING);
	}

	// An error the bank reports for the checking account or its connection (or none in particular) means these lines may be
	// partial: reconciling them could roll or vanish entries wrongly and would move the window past what was missed. Stop, and
	// try the next slot.
	if (about.length > 0) {
		return fail(
			"error",
			"bank-error",
			"The bank reported a problem with the checking account, so nothing was reconciled.",
		);
	}

	const lines = (account: BankAccount): BankItem[] =>
		account.transactions.map((tx) => ({
			id: tx.id,
			amountCents: tx.amountCents,
			description: tx.description,
			pending: tx.pending,
			...(tx.posted === undefined ? {} : { posted: tx.posted }),
		}));
	// Where a failure after the bank's answer happened: working the answer out, or saving it. They get their own codes.
	let stage: "reconcile" | "save" = "reconcile";
	try {
		const stored = new Map(household.entries.map((e) => [e.id, e]));
		const entries: readonly ReconcileEntry[] = household.entries;
		const accountList = accountRows.map((a) => {
			const rebind = matches.find((m) => m.row.id === a.id)?.rebind;
			return accountFromRow(rebind === undefined ? a : { ...a, bankAccountId: rebind });
		});
		// Who a person typed or has changed: with no card on the bank line, its owner is left alone (MR-186).
		const personEdited = await loadPersonEditedIds(db);
		const oldRoll = new Map(rollRows.map((r) => [r.entryId, rollStateFromRow(r)]));
		const result = pullReconcile({
			bankItems: lines(checking.bank),
			skippedBankLines: skippedBankLines(undoneAdds),
			bankLinks: linkRows.map((l) => ({
				bankLineId: l.bankLineId,
				entryId: l.entryId,
				removed: l.removedAt !== null,
			})),
			entries,
			aliases: aliasRows.map(aliasFromRow),
			movements: household.movementRows,
			words: settings.bankLineWords,
			accounts: accountList,
			cards: cardRows.map(cardFromRow),
			mortgageWords: settings.mortgageWords,
			paycheckWords: settings.paycheckWords,
			virtualCardOwner: settings.virtualCardOwner,
			// Who each entry belongs to, so a bank line can give it the owner of the card used (MR-186).
			entryOwners: new Map(
				household.entries.map((e) => [
					e.id,
					{ owner: e.owner, madeByPerson: e.createdBy !== undefined || personEdited.has(e.id) },
				]),
			),
			today,
			windowFrom: from,
			rollState: oldRoll,
			rollCapDays: settings.rollCapDays,
		});

		const log: PullLogLine[] = matches.map((m: AccountMatch): PullLogLine => {
			if (m.bank === undefined) {
				return { accountId: m.row.id, ok: false, error: "not-returned", itemCount: 0, pendingCount: 0 };
			}
			const found = m.bank;
			const bankError = bank.errors.find((e) => errorTouches(e, found));
			return {
				accountId: m.row.id,
				ok: bankError === undefined,
				...(bankError === undefined ? {} : { error: bankError.code }),
				itemCount: m.bank.transactions.length,
				pendingCount: m.bank.transactions.filter((tx) => tx.pending).length,
				...(m.bank.balanceDate === undefined ? {} : { bankUpdatedOn: m.bank.balanceDate }),
			};
		});
		const touched = new Set([
			...result.updates.map((u) => u.before.id),
			...result.moves.map((m) => m.entryId),
		]);
		const login = loginSentence(bank.errors, "A bank connection");
		const codes = [...new Set(bank.errors.filter((e) => !isLoginError(e)).map((e) => e.code))];
		const noticed = [
			...(login === undefined ? [] : [login]),
			...(codes.length === 0 ? [] : [`The bank reported: ${codes.join(", ")}.`]),
		].join(" ");
		const run: RunRecord = {
			...record("ok", login === undefined ? undefined : `${login} Checking was pulled as usual.`),
			windowFrom: result.window.from,
			windowTo: result.window.to,
			counts: result.counts,
			added: result.adds.length,
			// The changes the plan wants, not the ones that landed: a change that lost a race to a person's edit is counted here
			// and skipped by `savePull` (its `changed` is the true number, used in the line this pull returns).
			updated: touched.size,
		};
		const health: HealthUpdate = {
			lastGoodPullAt: at,
			...(mode === "live" ? { lastGoodLiveRunAt: at } : {}),
			lastError: noticed === "" ? null : noticed,
			needsRelogin: false,
		};
		stage = "save";
		const saved = await savePull(db, {
			run,
			log,
			health,
			...(mode === "live"
				? {
						live: {
							adds: result.adds,
							updates: result.updates,
							moves: result.moves,
							stored,
							oldRollState: oldRoll,
							nextRollState: result.nextRollState,
							links: result.links,
							// A login that needs renewing has only an old balance to give: keep the one already saved.
							accounts: matches.filter(({ bank: found }) => {
								return (
									found === undefined || !bank.errors.some((e) => isLoginError(e) && errorTouches(e, found))
								);
							}),
						},
					}
				: {}),
		});
		const c = result.counts;
		const done =
			mode === "live"
				? `Pulled the bank (live): ${String(c.matched)} matched, ${String(saved.added)} added, ${String(saved.changed)} changed, ${String(c.pending)} pending.`
				: `Pulled the bank (dry-run, nothing written): ${String(c.matched)} matched, ${String(c.missing)} would be added, ${String(touched.size)} would change.`;
		// The pull is saved. Retirement, debt and college balances come after, on their own: a failure here is said in words and changes nothing else.
		let linked = "";
		if (mode === "live") {
			const answer = {
				accounts: bank.accounts,
				claimed: new Set(matches.flatMap((m) => (m.bank === undefined ? [] : [m.bank.id]))),
				errored: new Set(
					bank.accounts.filter((a) => bank.errors.some((e) => errorTouches(e, a))).map((a) => a.id),
				),
				at,
			};
			try {
				await pullLinkedBalances(db, { ...answer, today });
			} catch {
				linked = LINKED_NOT_UPDATED;
			}
			// After the balances, which link an account, so its lines are read the same pull. A try of their own.
			try {
				await saveDepositLines(db, {
					...answer,
					holders: await retirementDepositHolders(db),
					from,
					to: today,
				});
			} catch {
				linked = LINKED_NOT_UPDATED;
			}
			try {
				await saveDebtBankLines(db, { ...answer, from, today });
			} catch {
				linked = LINKED_NOT_UPDATED;
			}
		}
		const refused =
			result.skipped.length > 0
				? ` ${String(result.skipped.length)} change(s) refused by the entry rules.`
				: "";
		return `${done}${refused}${linked}${status}${login === undefined ? "" : ` ${login}`}`;
	} catch (error) {
		// Anything that goes wrong after the bank answered (the rules, or a database that refuses the batch, which rolls back
		// whole) is still saved as a failed run, so the Reconcile page and the health row say so; then it is thrown.
		if (error instanceof PullError) throw error;
		const code = stage === "save" ? "save-failed" : "reconcile-failed";
		const words = stage === "save" ? SAVE_FAILED : RECONCILE_FAILED;
		try {
			await savePull(db, { run: record("error", words), log: failLog(code), health: { lastError: words } });
		} catch {
			// The failure record couldn't be saved either: the dispatcher's own line still says the pull failed.
		}
		throw new PullError(code, words);
	}
}
