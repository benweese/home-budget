/**
 * The Reconcile page (MR-106): what the admin reads on it. Pure: a {@link ReconcileSnapshot} (plain JSON the API
 * returns) and the current moment go in; plain-words rows come out. The lists of what needs the admin are worked out
 * by the server with `reconcileLists` (MR-103); this file words them, adds the buttons each kind offers
 * (`actionsFor`), and shapes the last run, the run history (with its filter) and the bank pulls. Nothing here writes,
 * and money is only formatted (integer cents; no floats).
 *
 * - **Last run:** when, whether it was live or a dry run, whether it worked, its counts and its balance check. A dry
 *   run counts as a warning (it wrote nothing); a failed run says "The latest bank pull failed." and, under it, the reason the
 *   run saved (the app's own sentence; what the bank said stays on the server).
 * - **Needs you:** Didn't post and Drop this?, each with a reason in words, how long it has been waiting, and the buttons
 *   core says it offers. Only these count in "N items need you". **For your information:** Not at bank and Amount
 *   differs have no button, so they are listed apart and never counted ("Nothing needs you." stays reachable).
 * - **History:** every run, newest first, {@link HISTORY_PAGE} at a time (the page asks for more); the filter (all /
 *   live / dry run / failed) only narrows what is shown. Nothing is deleted. **Pulls:** one line per account per pull,
 *   for the runs shown only.
 */

import type { AccountRole } from "./accounts.ts";
import type { AvatarKey } from "./avatars.ts";
import { dateInZone, daysBetween, type IsoDate } from "./dates.ts";
import type { EntryStatus } from "./entries.ts";
import { formatDay, formatMoment, formatMoney, signedMoney } from "./format.ts";
import { updatedAtOf, type ReconcileMode } from "./freshness.ts";
import {
	actionLabel,
	actionsFor,
	reconcileItemId,
	type DidntPostItem,
	type DropAskItem,
	type NotAtBankItem,
	type ReconcileAction,
	type ReconcileItemKind,
} from "./reconcile-items.ts";
import { DROP_ASK_DAYS } from "./roll.ts";
import { undoView, type UndoOffer, type UndoView } from "./reconcile-undo.ts";
import { stripNoteTags } from "./tags.ts";

// ---------------------------------------------------------------------------------------------------------------
// The snapshot

/** How a bank run ended. */
export type RunOutcome = "ok" | "error" | "needs-relogin";

/** One reconcile run, as the history keeps it. */
export interface RunFacts {
	readonly id: string;
	/** ISO moment the run started. */
	readonly startedAt: string;
	readonly mode: "live" | "dry-run";
	readonly outcome: RunOutcome;
	readonly matched: number;
	readonly amountDiffers: number;
	/** Bank lines the record doesn't have. */
	readonly missing: number;
	/** Entries the bank doesn't show. */
	readonly extra: number;
	readonly pending: number;
	/** What a live run wrote; a dry run writes nothing. */
	readonly added: number;
	readonly updated: number;
	/** Bank minus record at the posted-through day; none while the check isn't turned on. */
	readonly balanceDiffCents: number | null;
	/**
	 * Why a failed run failed: the run's own plain sentence (the app's words, plus an HTTP status or a host name when the bridge
	 * gave one), never bank text. None for a run that worked or a failure saved without one.
	 */
	readonly error: string | null;
	/** ISO moment the admin took this run back (MR-370); none if never. */
	readonly undoneAt?: string;
}

/** One line of the pull log: one account in one pull. */
export interface PullFacts {
	readonly id: string;
	readonly runId: string;
	readonly accountRole: AccountRole;
	/** ISO moment. */
	readonly pulledAt: string;
	readonly ok: boolean;
	readonly itemCount: number;
	readonly pendingCount: number;
	/** The bank's own "updated" day for the account. */
	readonly bankUpdatedOn: IsoDate | null;
}

/** What an item on the page reads of its entry (the server has already masked what the viewer may not see). */
export interface ReconcilePageEntry {
	readonly id: string;
	readonly date: IsoDate;
	/** Signed cents, as stored (money out is negative). */
	readonly amountCents: number;
	/** What it was before reconcile set the bank's amount; none when it was never changed. */
	readonly previousAmountCents: number | null;
	readonly note: string;
	readonly status: EntryStatus;
	/** The person who added it through the app; none for entries from the bank or a schedule. */
	readonly createdBy: string | null;
}

/** How an account the bank connection returns is doing. */
export type BankAccountState = "ok" | "stuck" | "needs-login";

/** One account SimpleFIN has returned. An account typed by hand and never connected is never one of these. */
export interface BankAccountFacts {
	/** The app's own id, never the bank's. */
	readonly id: string;
	/** The account's name at the bank, cleaned. */
	readonly name: string;
	/** The bank connection's name; none when the bank gave none. */
	readonly institution: string | null;
	readonly last4: string | null;
	/** Signed as the bank reports it (a card's is usually negative); none when it sent none. */
	readonly balanceCents: number | null;
	/** ISO moment the bank says the balance is from. */
	readonly balanceAt: string | null;
	readonly state: BankAccountState;
	/** ISO moment it stopped updating or first asked for a login; none when ok. */
	readonly stuckSince: string | null;
}

/** Who added an item's entry. */
export interface ReconcilePerson {
	readonly id: string;
	readonly name: string;
	readonly avatar: AvatarKey | null;
}

/** Everything the Reconcile page reads, as plain JSON (the API returns exactly this; the mock builds the same). */
export interface ReconcileSnapshot {
	/** The household's time zone: moments are shown on its clock. */
	readonly timeZone: string;
	/** Settings' `reconcile_mode`. */
	readonly mode: ReconcileMode;
	/** Every run, newest first. Nothing is ever deleted. */
	readonly runs: readonly RunFacts[];
	/** One line per account per pull. */
	readonly pulls: readonly PullFacts[];
	/** Every connected account, ones that need a login first, then stuck ones, then by institution and name. */
	readonly bankAccounts: readonly BankAccountFacts[];
	readonly people: readonly ReconcilePerson[];
	/** What "Undo the last reconcile" can do right now (MR-370). Absent = nothing is known, read as nothing to undo. */
	readonly undo?: UndoOffer;
	readonly needsAdmin: {
		readonly amountDiffers: readonly ReconcilePageEntry[];
		readonly dropAsks: readonly (DropAskItem & { readonly entry: ReconcilePageEntry })[];
		readonly didntPost: readonly (DidntPostItem & { readonly entry: ReconcilePageEntry })[];
		readonly notAtBank: readonly (NotAtBankItem & { readonly entry: ReconcilePageEntry })[];
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The run filter

/** The history filter's choices. */
export const RUN_FILTERS = ["all", "live", "dry-run", "failed"] as const;
/** One of {@link RUN_FILTERS}. */
export type RunFilter = (typeof RUN_FILTERS)[number];

/** The filter's visible words. */
export function runFilterLabel(filter: RunFilter): string {
	switch (filter) {
		case "all":
			return "All runs";
		case "live":
			return "Live runs";
		case "dry-run":
			return "Dry runs";
		case "failed":
			return "Failed runs";
	}
}

/** A run that didn't work (the bank pull failed, or the bank needs a new login). */
export const runFailed = (run: Pick<RunFacts, "outcome">): boolean => run.outcome !== "ok";

/** Whether a run belongs under a filter. A failed dry run is under "Dry runs" and "Failed runs". */
export function runMatches(run: RunFacts, filter: RunFilter): boolean {
	switch (filter) {
		case "all":
			return true;
		case "live":
			return run.mode === "live";
		case "dry-run":
			return run.mode === "dry-run";
		case "failed":
			return runFailed(run);
	}
}

/** The runs a filter shows, in their order. */
export const filterRuns = (runs: readonly RunFacts[], filter: RunFilter): RunFacts[] =>
	runs.filter((run) => runMatches(run, filter));

/** Reads a filter from text (a radio's value); anything else is "all". */
export const runFilterOf = (value: string): RunFilter => RUN_FILTERS.find((f) => f === value) ?? "all";

// ---------------------------------------------------------------------------------------------------------------
// Words

/** What the household's `reconcile_mode` setting means, in plain words. */
export function modeWords(mode: ReconcileMode): string {
	switch (mode) {
		case "live":
			return "Live: each run writes what it finds.";
		case "dry-run":
			return "Dry run: runs report what they would do and write nothing.";
		case "off":
			return "Off: bank pulls aren't running.";
	}
}

/** What a failed run is said to have done. */
export const FAILED_PULL_WORDS = "The latest bank pull failed.";
/** What a run that needs a new bank login says. */
export const RELOGIN_WORDS = "The bank connection needs a new login.";
/** The empty state before the first run. */
export const NO_RUNS_WORDS = "No bank run has happened yet. When one does, it shows here.";
/** Said when no item has a button waiting. */
export const NOTHING_NEEDS_YOU = "Nothing needs you.";
/** The heading over the entries that have no button: they are for reading, and are never counted as needing the admin. */
export const INFO_HEADING = "For your information";
/** Said when the lists come from an earlier live run because the household is in dry run. */
export const DRY_RUN_NOTE = "These come from the last live run: a dry run writes nothing.";
/** How many runs the history shows before "Show more". */
export const HISTORY_PAGE = 25;
/** The question before a drop goes through: the page asks it, core words it. */
export const DROP_CONFIRM = {
	question: "Drop this? It is archived, not deleted.",
	yes: "Yes, drop it",
	no: "No, keep it",
} as const;

function accountWords(role: AccountRole): string {
	switch (role) {
		case "checking":
			return "Checking";
		case "savings":
			return "Savings";
		case "trust":
			return "Trust";
	}
}

function kindLabel(kind: ReconcileItemKind): string {
	switch (kind) {
		case "didnt-post":
			return "Didn't post";
		case "drop-ask":
			return "Drop this?";
		case "not-at-bank":
			return "Not at bank";
		case "amount-differs":
			return "Amount differs";
	}
}

function kindIntro(kind: ReconcileItemKind): string {
	switch (kind) {
		case "didnt-post":
			return "Entries that rolled forward and still haven't reached the bank.";
		case "drop-ask":
			return `Pending entries that vanished from the bank ${String(DROP_ASK_DAYS)} days ago or more.`;
		case "not-at-bank":
			return "Entries typed as posted that no bank line matches.";
		case "amount-differs":
			return "Entries where reconcile set the bank's amount.";
	}
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/**
 * How long ago an entry's day was, the one wording every list uses: "Dated today.", "Dated 3 days ago." (a day in the
 * future: "Dated in 3 days.").
 */
export function datedWords(date: IsoDate, today: IsoDate): string {
	const days = daysBetween(date, today);
	if (days === 0) return "Dated today.";
	return days > 0 ? `Dated ${plural(days, "day", "days")} ago.` : `Dated in ${plural(-days, "day", "days")}.`;
}

/** "−$12.50" for money out, "$12.50" for money in (MR-160). */
const signedText = (cents: number): string => signedMoney(cents).text;

// ---------------------------------------------------------------------------------------------------------------
// The view model

/** A button on an item. */
export interface ActionView {
	readonly action: ReconcileAction;
	/** The button's visible words: "Still coming". */
	readonly label: string;
	/** The button's whole name, with the item: "Still coming: Gym, Mon, Nov 23". */
	readonly name: string;
	/** The button asks first (Drop this?): a second explicit choice, "Yes, drop it" / "No, keep it". */
	readonly confirm: boolean;
}

/** One reconcile item in words. */
export interface ItemView {
	/** `reconcileItemId(kind, entryId)`, the id the buttons send. */
	readonly id: string;
	readonly kind: ReconcileItemKind;
	readonly kindLabel: string;
	readonly entryId: string;
	readonly dayText: string;
	/** What the entry is for (its note without #tags); "No note" when empty. */
	readonly label: string;
	/** "−$12.50" for money out, "$12.50" for money in (MR-160). */
	readonly amountText: string;
	/** The entry's signed cents: the page draws the amount red or green from it (MR-160). */
	readonly amountCents: number;
	/** Why it is here, in plain words. */
	readonly reason: string;
	/** How long it has been waiting, in plain words. */
	readonly ageText: string;
	/** Amount differs: the bank's amount and what it was. */
	readonly amounts?: {
		readonly nowText: string;
		readonly wasText: string;
		readonly nowCents: number;
		readonly wasCents: number;
	};
	readonly addedBy?: ReconcilePerson;
	readonly actions: readonly ActionView[];
}

/** Items of one kind under a heading. */
export interface ItemGroup {
	readonly kind: ReconcileItemKind;
	readonly heading: string;
	readonly intro: string;
	readonly items: readonly ItemView[];
}

/** The latest run at a glance. */
export interface LastRunView {
	readonly id: string;
	/** "today, 3:00 AM". */
	readonly whenText: string;
	readonly dryRun: boolean;
	/** "Live run" or "Dry run". */
	readonly modeLabel: string;
	/** What happened, in words: it worked, it was a dry run, or the pull failed. */
	readonly outcomeText: string;
	/** The run's saved sentence: "Why: ..." for one that failed, "Note: ..." for one that worked, or none. */
	readonly reasonText: string | null;
	readonly tone: "good" | "caution" | "bad";
	readonly icon: "check" | "alert";
	readonly counts: readonly { readonly label: string; readonly value: number }[];
	readonly balanceText: string;
}

/** One run in the history. */
export interface RunRow {
	readonly id: string;
	readonly whenText: string;
	readonly dryRun: boolean;
	readonly modeLabel: string;
	readonly failed: boolean;
	readonly outcomeText: string;
	/** The run's saved sentence, or none (as {@link LastRunView.reasonText}). */
	readonly reasonText: string | null;
	/** "12 matched, 1 amount differs, ...". */
	readonly summary: string;
	readonly balanceText: string;
	/** "Undone today, 3:10 AM." for a run the admin took back (MR-370); none otherwise. */
	readonly undoneText: string | null;
}

/** One account's bank pull within a run. */
export interface PullRow {
	readonly id: string;
	readonly runId: string;
	readonly whenText: string;
	readonly accountText: string;
	readonly failed: boolean;
	readonly resultText: string;
	readonly itemsText: string;
	readonly pendingText: string;
	readonly bankUpdatedText: string;
}

/** The admin's Reconcile page (MR-106). */
export interface ReconcilePageView {
	/** The "Undo the last reconcile" card: nothing to undo, ready (with its confirm step), or done (MR-370). */
	readonly undo: UndoView;
	readonly mode: ReconcileMode;
	readonly modeText: string;
	/** Dry run and off are warnings: the lists below are from the last live run. */
	readonly modeWarning: boolean;
	/** No run has ever happened. */
	readonly noRuns: boolean;
	readonly noRunsText: string;
	readonly lastRun?: LastRunView;
	/** What needs the admin: only entries with a button count. */
	readonly needs: {
		readonly count: number;
		readonly text: string;
		/** Said when the lists are from an earlier live run (dry run); none otherwise. */
		readonly note?: string;
		/** Only the groups that have items. */
		readonly groups: readonly ItemGroup[];
	};
	/** Entries with no button (Not at bank, Amount differs): listed to read, never counted in `needs`. */
	readonly info: {
		readonly heading: string;
		readonly count: number;
		/** Only the groups that have items. */
		readonly groups: readonly ItemGroup[];
	};
	readonly history: {
		readonly filter: RunFilter;
		readonly filters: readonly {
			readonly value: RunFilter;
			readonly label: string;
			readonly count: number;
		}[];
		readonly rows: readonly RunRow[];
		/** Runs under this filter, and how many of them `rows` holds. */
		readonly total: number;
		readonly shown: number;
		/** More runs under this filter than shown: the page offers "Show more". */
		readonly hasMore: boolean;
		/** "Showing 25 of 40 runs."; empty when there are none. */
		readonly statusText: string;
		/** Why the list is empty, in words; none when it has rows. */
		readonly emptyText?: string;
		readonly pulls: readonly PullRow[];
		readonly pullsEmptyText?: string;
	};
}

const balanceWords = (diffCents: number | null): string =>
	diffCents === null
		? "The balance check isn't turned on yet."
		: diffCents === 0
			? "The bank's balance and the record match."
			: `The bank is ${formatMoney(Math.abs(diffCents))} ${diffCents > 0 ? "higher" : "lower"} than the record.`;

const outcomeWords = (outcome: RunOutcome): string =>
	outcome === "ok" ? "It worked." : outcome === "needs-relogin" ? RELOGIN_WORDS : FAILED_PULL_WORDS;

/** The sentence a run saved: "Why: ..." for one that failed, "Note: ..." for one that worked. None when it saved none. */
const reasonOf = (run: RunFacts): string | null => {
	const error = run.error?.trim() ?? "";
	return error.length > 0 ? `${runFailed(run) ? "Why" : "Note"}: ${error}` : null;
};

const modeLabelOf = (run: RunFacts): string => (run.mode === "dry-run" ? "Dry run" : "Live run");

function summaryOf(run: RunFacts): string {
	const parts = [
		`${String(run.matched)} matched`,
		`${String(run.amountDiffers)} amount differs`,
		`${String(run.missing)} not in the record`,
		`${String(run.extra)} not at the bank`,
	];
	if (run.mode === "live") parts.push(`${String(run.added)} added`, `${String(run.updated)} changed`);
	return `${parts.join(", ")}.`;
}

/** Whether `a` is newer than `b`: by start moment, then id, so the order is steady. */
const newestFirst = (a: RunFacts, b: RunFacts): number =>
	Date.parse(b.startedAt) - Date.parse(a.startedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function lastRunOf(run: RunFacts, today: IsoDate, timeZone: string): LastRunView {
	const failed = runFailed(run);
	const dry = run.mode === "dry-run";
	return {
		id: run.id,
		whenText: formatMoment(updatedAtOf(Date.parse(run.startedAt), today, timeZone)),
		dryRun: dry,
		modeLabel: modeLabelOf(run),
		outcomeText: failed
			? outcomeWords(run.outcome)
			: dry
				? "It was a dry run: it reported what it would do and wrote nothing."
				: "It worked.",
		reasonText: reasonOf(run),
		tone: failed ? "bad" : dry ? "caution" : "good",
		icon: failed || dry ? "alert" : "check",
		counts: [
			{ label: "Matched", value: run.matched },
			{ label: "Amount differs", value: run.amountDiffers },
			{ label: "At the bank, not in the record", value: run.missing },
			{ label: "In the record, not at the bank", value: run.extra },
			{ label: "Still pending", value: run.pending },
			{ label: "Added", value: run.added },
			{ label: "Changed", value: run.updated },
		],
		balanceText: balanceWords(run.balanceDiffCents),
	};
}

function itemOf(
	base: {
		readonly kind: ReconcileItemKind;
		readonly entryId: string;
		readonly entry: ReconcilePageEntry;
	},
	reason: string,
	ageText: string,
	people: readonly ReconcilePerson[],
): ItemView {
	const { entry, kind } = base;
	const note = stripNoteTags(entry.note);
	const label = note === "" ? "No note" : note;
	const dayText = formatDay(entry.date);
	const addedBy = entry.createdBy === null ? undefined : people.find((p) => p.id === entry.createdBy);
	return {
		id: reconcileItemId(kind, entry.id),
		kind,
		kindLabel: kindLabel(kind),
		entryId: entry.id,
		dayText,
		label,
		amountText: signedText(entry.amountCents),
		amountCents: entry.amountCents,
		reason,
		ageText,
		...(kind === "amount-differs" && entry.previousAmountCents !== null
			? {
					amounts: {
						nowText: signedText(entry.amountCents),
						wasText: signedText(entry.previousAmountCents),
						nowCents: entry.amountCents,
						wasCents: entry.previousAmountCents,
					},
				}
			: {}),
		...(addedBy === undefined ? {} : { addedBy }),
		actions: actionsFor(kind).map((action) => ({
			action,
			label: actionLabel(action),
			name: `${actionLabel(action)}: ${label}, ${dayText}`,
			confirm: action === "drop",
		})),
	};
}

/** The order the groups show in inside each list. */
const NEEDS_KINDS = ["didnt-post", "drop-ask"] as const;
const INFO_KINDS = ["not-at-bank", "amount-differs"] as const;

/** The ids of the entries that need the admin (the ones with a button), in the order the page shows them. No wording. */
export function needsItemIds(snapshot: ReconcileSnapshot): string[] {
	const { didntPost, dropAsks } = snapshot.needsAdmin;
	return [
		...didntPost.map((i) => reconcileItemId("didnt-post", i.entry.id)),
		...dropAsks.map((i) => reconcileItemId("drop-ask", i.entry.id)),
	];
}

/** The items grouped by kind (empty groups left out): the ones with a button, and the ones to read. */
function groupsOf(
	snapshot: ReconcileSnapshot,
	today: IsoDate,
): { readonly needs: ItemGroup[]; readonly info: ItemGroup[] } {
	const { needsAdmin, people } = snapshot;
	const didntPost = needsAdmin.didntPost.map((i) =>
		itemOf(
			i,
			i.paycheck
				? `Money in that should have come ${formatDay(i.origin)}. A paycheck gets one business day, and it has not shown up at the bank.`
				: `It was expected ${formatDay(i.origin)} and has not shown up at the bank.`,
			`Waiting ${plural(i.businessDays, "business day", "business days")}.`,
			people,
		),
	);
	const dropAsks = needsAdmin.dropAsks.map((i) =>
		itemOf(
			i,
			`It was pending at the bank, then vanished on ${formatDay(i.vanishedOn)}.`,
			`Gone for ${plural(i.days, "day", "days")}.`,
			people,
		),
	);
	const notAtBank = needsAdmin.notAtBank.map((i) =>
		itemOf(i, "It is typed as posted, but no bank line matches it.", datedWords(i.entry.date, today), people),
	);
	const amountDiffers = needsAdmin.amountDiffers.map((entry) => {
		const was = entry.previousAmountCents;
		return itemOf(
			{ kind: "amount-differs", entryId: entry.id, entry },
			was === null
				? "Reconcile set the bank's amount."
				: `Reconcile set the bank's amount: now ${signedText(entry.amountCents)}, was ${signedText(was)}.`,
			datedWords(entry.date, today),
			people,
		);
	});
	const itemsOf = (kind: ReconcileItemKind): readonly ItemView[] => {
		switch (kind) {
			case "didnt-post":
				return didntPost;
			case "drop-ask":
				return dropAsks;
			case "not-at-bank":
				return notAtBank;
			case "amount-differs":
				return amountDiffers;
		}
	};
	const groupsFor = (kinds: readonly ReconcileItemKind[]): ItemGroup[] =>
		kinds.flatMap((kind) => {
			const items = itemsOf(kind);
			return items.length === 0 ? [] : [{ kind, heading: kindLabel(kind), intro: kindIntro(kind), items }];
		});
	return { needs: groupsFor(NEEDS_KINDS), info: groupsFor(INFO_KINDS) };
}

const countItems = (groups: readonly ItemGroup[]): number =>
	groups.reduce((sum, g) => sum + g.items.length, 0);

const accountOrder = (a: PullFacts, b: PullFacts): number =>
	Date.parse(b.pulledAt) - Date.parse(a.pulledAt) ||
	accountWords(a.accountRole).localeCompare(accountWords(b.accountRole));

/**
 * The page at `now`, with the history narrowed to `filter` (default: all) and cut to the newest `limit` runs (default
 * {@link HISTORY_PAGE}); the pulls are only those of the runs shown.
 */
export function reconcilePage(
	snapshot: ReconcileSnapshot,
	now: Date,
	filter: RunFilter = "all",
	limit: number = HISTORY_PAGE,
): ReconcilePageView {
	const { timeZone, mode } = snapshot;
	const today = dateInZone(now, timeZone);
	const runs = [...snapshot.runs].sort(newestFirst);
	const newest = runs.at(0);
	const groups = groupsOf(snapshot, today);
	const count = countItems(groups.needs);
	const infoCount = countItems(groups.info);

	const matching = filterRuns(runs, filter);
	const shown = matching.slice(0, Math.max(0, limit));
	const shownIds = new Set(shown.map((r) => r.id));
	const pulls = snapshot.pulls.filter((p) => shownIds.has(p.runId)).sort(accountOrder);

	return {
		undo: undoView(snapshot.undo, timeZone, today),
		mode,
		modeText: modeWords(mode),
		modeWarning: mode !== "live",
		noRuns: newest === undefined,
		noRunsText: NO_RUNS_WORDS,
		...(newest === undefined ? {} : { lastRun: lastRunOf(newest, today, timeZone) }),
		needs: {
			count,
			text: count === 0 ? NOTHING_NEEDS_YOU : `${plural(count, "item needs", "items need")} you.`,
			...(mode === "dry-run" && count > 0 ? { note: DRY_RUN_NOTE } : {}),
			groups: groups.needs,
		},
		info: { heading: INFO_HEADING, count: infoCount, groups: groups.info },
		history: {
			filter,
			filters: RUN_FILTERS.map((value) => ({
				value,
				label: runFilterLabel(value),
				count: value === filter ? matching.length : filterRuns(runs, value).length,
			})),
			rows: shown.map((run) => ({
				id: run.id,
				whenText: formatMoment(updatedAtOf(Date.parse(run.startedAt), today, timeZone)),
				dryRun: run.mode === "dry-run",
				modeLabel: modeLabelOf(run),
				failed: runFailed(run),
				outcomeText: runFailed(run) ? outcomeWords(run.outcome) : "Worked.",
				reasonText: reasonOf(run),
				summary: summaryOf(run),
				balanceText: balanceWords(run.balanceDiffCents),
				undoneText:
					run.undoneAt === undefined
						? null
						: `Undone ${formatMoment(updatedAtOf(Date.parse(run.undoneAt), today, timeZone))}.`,
			})),
			total: matching.length,
			shown: shown.length,
			hasMore: shown.length < matching.length,
			statusText:
				matching.length === 0 ? "" : `Showing ${String(shown.length)} of ${String(matching.length)} runs.`,
			...(shown.length === 0
				? { emptyText: runs.length === 0 ? NO_RUNS_WORDS : "No runs match this filter." }
				: {}),
			pulls: pulls.map((pull) => ({
				id: pull.id,
				runId: pull.runId,
				whenText: formatMoment(updatedAtOf(Date.parse(pull.pulledAt), today, timeZone)),
				accountText: accountWords(pull.accountRole),
				failed: !pull.ok,
				resultText: pull.ok ? "Worked" : "Failed",
				itemsText: plural(pull.itemCount, "item", "items"),
				pendingText: `${String(pull.pendingCount)} pending`,
				bankUpdatedText: pull.bankUpdatedOn === null ? "Not given" : formatDay(pull.bankUpdatedOn),
			})),
			...(pulls.length === 0 ? { pullsEmptyText: "No bank pulls in this list." } : {}),
		},
	};
}
