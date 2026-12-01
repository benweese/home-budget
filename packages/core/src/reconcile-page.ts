/**
 * The Reconcile page (MR-106): what the admin reads on it. Pure: a {@link ReconcileSnapshot} (plain JSON the API
 * returns) and the current moment go in; plain-words rows come out. The lists of what needs the admin are worked out
 * by the server with `reconcileLists` (MR-103); this file words them, adds the buttons each kind offers
 * (`actionsFor`), and shapes the last run, the run history (with its filter) and the bank pulls. Nothing here writes,
 * and money is only formatted (integer cents; no floats).
 *
 * - **Last run:** when, whether it was live or a dry run, whether it worked, its counts and its balance check. A dry
 *   run counts as a warning (it wrote nothing); a failed run says only "The latest bank pull failed." (what the bank
 *   said stays on the server).
 * - **Needs you:** Didn't post, Drop this?, Not at bank and Amount differs, each with a reason in words, how long it
 *   has been waiting, and the buttons core says it offers.
 * - **History:** every run, newest first; the filter (all / live / dry run / failed) only narrows what is shown.
 *   Nothing is deleted. **Pulls:** one line per account per pull, for the runs shown.
 */

import type { AccountRole } from "./accounts.ts";
import type { AvatarKey } from "./avatars.ts";
import { dateInZone, daysBetween, type IsoDate } from "./dates.ts";
import type { EntryStatus } from "./entries.ts";
import { formatDay, formatMoment, formatMoney } from "./format.ts";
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
import { stripNoteTags } from "./tags.ts";

// ---------------------------------------------------------------------------------------------------------------
// The snapshot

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
	/** Bank minus record at the posted-through day; none when the check couldn't run. */
	readonly balanceDiffCents: number | null;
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

/** An item of the Reconcile page for an entry whose amount reconcile changed (no button). */
export interface AmountDiffersItem {
	readonly id: string;
	readonly kind: "amount-differs";
	readonly entryId: string;
	readonly actions: readonly ReconcileAction[];
	readonly entry: ReconcilePageEntry;
}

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
	readonly people: readonly ReconcilePerson[];
	readonly needsAdmin: {
		readonly amountDiffers: readonly ReconcilePageEntry[];
		readonly dropAsks: readonly (DropAskItem & { readonly entry: ReconcilePageEntry })[];
		readonly didntPost: readonly (DidntPostItem & { readonly entry: ReconcilePageEntry })[];
		readonly notAtBank: readonly (NotAtBankItem & { readonly entry: ReconcilePageEntry })[];
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The run filter

export const RUN_FILTERS = ["all", "live", "dry-run", "failed"] as const;
export type RunFilter = (typeof RUN_FILTERS)[number];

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

export const FAILED_PULL_WORDS = "The latest bank pull failed.";
export const RELOGIN_WORDS = "The bank connection needs a new login.";
export const NO_RUNS_WORDS = "No bank run has happened yet. When one does, it shows here.";
export const NOTHING_NEEDS_YOU = "Nothing needs you.";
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
			return "Pending entries that vanished from the bank a week or more ago.";
		case "not-at-bank":
			return "Entries typed as posted that no bank line matches.";
		case "amount-differs":
			return "Entries where reconcile set the bank's amount.";
	}
}

/** The order the groups show in: what has a button first. */
const KIND_ORDER = ["didnt-post", "drop-ask", "not-at-bank", "amount-differs"] as const;

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** "$12.50" for money out, "+$12.50" for money in. */
const signedMoney = (cents: number): string => `${cents > 0 ? "+" : ""}${formatMoney(Math.abs(cents))}`;

// ---------------------------------------------------------------------------------------------------------------
// The view model

export interface ActionView {
	readonly action: ReconcileAction;
	/** The button's visible words: "Still coming". */
	readonly label: string;
	/** The button's whole name, with the item: "Still coming: Gym, Mon, Nov 23". */
	readonly name: string;
	/** The button asks first (Drop this?): a second explicit choice, "Yes, drop it" / "No, keep it". */
	readonly confirm: boolean;
}

export interface ItemView {
	/** `reconcileItemId(kind, entryId)`, the id the buttons send. */
	readonly id: string;
	readonly kind: ReconcileItemKind;
	readonly kindLabel: string;
	readonly entryId: string;
	readonly dayText: string;
	/** What the entry is for (its note without #tags); "No note" when empty. */
	readonly label: string;
	/** "$12.50" or "+$12.50". */
	readonly amountText: string;
	/** Why it is here, in plain words. */
	readonly reason: string;
	/** How long it has been waiting, in plain words. */
	readonly ageText: string;
	/** Amount differs: the bank's amount and what it was. */
	readonly amounts?: { readonly nowText: string; readonly wasText: string };
	readonly addedBy?: ReconcilePerson;
	readonly actions: readonly ActionView[];
}

export interface ItemGroup {
	readonly kind: ReconcileItemKind;
	readonly heading: string;
	readonly intro: string;
	readonly items: readonly ItemView[];
}

export interface LastRunView {
	readonly id: string;
	/** "today, 3:00 AM". */
	readonly whenText: string;
	readonly dryRun: boolean;
	/** "Live run" or "Dry run". */
	readonly modeLabel: string;
	/** What happened, in words: it worked, it was a dry run, or the pull failed. */
	readonly outcomeText: string;
	readonly tone: "good" | "caution" | "bad";
	readonly icon: "check" | "alert";
	readonly counts: readonly { readonly label: string; readonly value: number }[];
	readonly balanceText: string;
}

export interface RunRow {
	readonly id: string;
	readonly whenText: string;
	readonly dryRun: boolean;
	readonly modeLabel: string;
	readonly failed: boolean;
	readonly outcomeText: string;
	/** "12 matched, 1 amount differs, ...". */
	readonly summary: string;
	readonly balanceText: string;
}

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

export interface ReconcilePageView {
	readonly mode: ReconcileMode;
	readonly modeText: string;
	/** Dry run and off are warnings: the lists below are from the last live run. */
	readonly modeWarning: boolean;
	/** No run has ever happened. */
	readonly noRuns: boolean;
	readonly noRunsText: string;
	readonly lastRun?: LastRunView;
	readonly needs: {
		readonly count: number;
		readonly text: string;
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
		/** Why the list is empty, in words; none when it has rows. */
		readonly emptyText?: string;
		readonly pulls: readonly PullRow[];
		readonly pullsEmptyText?: string;
	};
}

const balanceWords = (diffCents: number | null): string =>
	diffCents === null
		? "The balance check couldn't run."
		: diffCents === 0
			? "The bank's balance and the record match."
			: `The bank is ${formatMoney(Math.abs(diffCents))} ${diffCents > 0 ? "higher" : "lower"} than the record.`;

const outcomeWords = (outcome: RunOutcome): string =>
	outcome === "ok" ? "It worked." : outcome === "needs-relogin" ? RELOGIN_WORDS : FAILED_PULL_WORDS;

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
		amountText: signedMoney(entry.amountCents),
		reason,
		ageText,
		...(kind === "amount-differs" && entry.previousAmountCents !== null
			? {
					amounts: {
						nowText: signedMoney(entry.amountCents),
						wasText: signedMoney(entry.previousAmountCents),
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

/** The items that need the admin, grouped by kind (empty groups left out), oldest first inside a group. */
function groupsOf(snapshot: ReconcileSnapshot, today: IsoDate): ItemGroup[] {
	const { needsAdmin, people } = snapshot;
	const days = (from: IsoDate): string => plural(daysBetween(from, today), "day", "days");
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
		itemOf(
			i,
			"It is typed as posted, but no bank line matches it.",
			i.daysAgo === 0 ? "Dated today." : `Dated ${days(i.entry.date)} ago.`,
			people,
		),
	);
	const amountDiffers = needsAdmin.amountDiffers.map((entry) => {
		const was = entry.previousAmountCents;
		return itemOf(
			{ kind: "amount-differs", entryId: entry.id, entry },
			was === null
				? "Reconcile set the bank's amount."
				: `Reconcile set the bank's amount: now ${signedMoney(entry.amountCents)}, was ${signedMoney(was)}.`,
			`Dated ${days(entry.date)} ago.`,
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
	return KIND_ORDER.flatMap((kind) => {
		const items = itemsOf(kind);
		return items.length === 0 ? [] : [{ kind, heading: kindLabel(kind), intro: kindIntro(kind), items }];
	});
}

/** The page at `now`, with the history narrowed to `filter` (default: all). */
export function reconcilePage(
	snapshot: ReconcileSnapshot,
	now: Date,
	filter: RunFilter = "all",
): ReconcilePageView {
	const { timeZone, mode } = snapshot;
	const today = dateInZone(now, timeZone);
	const runs = [...snapshot.runs].sort(newestFirst);
	const newest = runs.at(0);
	const groups = groupsOf(snapshot, today);
	const count = groups.reduce((sum, g) => sum + g.items.length, 0);

	const shown = filterRuns(runs, filter);
	const shownIds = new Set(shown.map((r) => r.id));
	const pulls = snapshot.pulls
		.filter((p) => shownIds.has(p.runId))
		.sort(
			(a, b) =>
				Date.parse(b.pulledAt) - Date.parse(a.pulledAt) ||
				accountWords(a.accountRole).localeCompare(accountWords(b.accountRole)),
		);

	return {
		mode,
		modeText: modeWords(mode),
		modeWarning: mode !== "live",
		noRuns: newest === undefined,
		noRunsText: NO_RUNS_WORDS,
		...(newest === undefined ? {} : { lastRun: lastRunOf(newest, today, timeZone) }),
		needs: {
			count,
			text: count === 0 ? NOTHING_NEEDS_YOU : `${plural(count, "item needs", "items need")} you.`,
			groups,
		},
		history: {
			filter,
			filters: RUN_FILTERS.map((value) => ({
				value,
				label: runFilterLabel(value),
				count: filterRuns(runs, value).length,
			})),
			rows: shown.map((run) => ({
				id: run.id,
				whenText: formatMoment(updatedAtOf(Date.parse(run.startedAt), today, timeZone)),
				dryRun: run.mode === "dry-run",
				modeLabel: modeLabelOf(run),
				failed: runFailed(run),
				outcomeText: runFailed(run) ? outcomeWords(run.outcome) : "Worked.",
				summary: summaryOf(run),
				balanceText: balanceWords(run.balanceDiffCents),
			})),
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
