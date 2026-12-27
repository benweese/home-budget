/**
 * The admin's change history (MR-371, the "Activity" list on the Reconcile page): the audit log and the reconcile runs, in plain
 * words. Pure: the Worker reads the rows and calls {@link classifyAuditLine}; this file says which area a line belongs to, what it
 * is called, and how the page words it. A line says who, what and when, and nothing more: no amounts, no merchant, note, envelope
 * or setting value, no id. The audit log's own before and after text is never sent to the page.
 *
 * - **Areas** group the tables a line can be about, so the admin can filter (Reconcile, Ledger lines, Rules, Envelopes and plans,
 *   Settings and bank, Accounts and people, Other). A table this file doesn't know is "Other", never dropped.
 * - **Left out:** the hourly jobs' own slot lines, the Ledger's working rows, and the lines a reconcile run writes for each entry
 *   (the run itself is one line that says how many it added and changed).
 */

import { dateInZone, type IsoDate } from "./dates.ts";
import { formatMoment } from "./format.ts";
import { updatedAtOf } from "./freshness.ts";

/** The areas the change history (MR-371) sorts lines into. */
export const AUDIT_AREAS = [
	"reconcile",
	"lines",
	"rules",
	"envelopes",
	"settings",
	"accounts",
	"other",
] as const;
/** One area of the change history. */
export type AuditArea = (typeof AUDIT_AREAS)[number];

/** The history's filter choices: everything, or one area. */
export const AUDIT_FILTERS = ["all", ...AUDIT_AREAS] as const;
/** The picked history filter. */
export type AuditFilter = (typeof AUDIT_FILTERS)[number];

/** The words for each filter and area. */
export const AUDIT_AREA_LABELS: Readonly<Record<AuditFilter, string>> = {
	all: "Everything",
	reconcile: "Reconcile",
	lines: "Ledger lines",
	rules: "Names and rules",
	envelopes: "Envelopes and plans",
	settings: "Settings and bank",
	accounts: "Accounts and people",
	other: "Other",
};

/** Reads a filter from untrusted text (a control's value or a query); anything unknown shows everything. */
export const auditFilterOf = (value: string): AuditFilter => AUDIT_FILTERS.find((f) => f === value) ?? "all";

/** What a history line can say happened. */
export const AUDIT_VERBS = [
	"added",
	"changed",
	"removed",
	"brought-back",
	"unlocked",
	"deleted",
	"closed",
	"reopened",
	"connected",
	"disconnected",
	"undid",
	"pressed",
	"ran",
	"failed",
] as const;
/** One thing a history line says happened. */
export type AuditVerb = (typeof AUDIT_VERBS)[number];

/** What a history line can be about: kinds of thing only, never a name or amount. */
export const AUDIT_NOUNS = [
	"line",
	"alias",
	"recurring",
	"card",
	"tag",
	"movement",
	"setting",
	"envelope",
	"weekly-amount",
	"envelope-move",
	"fund-correction",
	"closure",
	"plan-deposit",
	"account",
	"person",
	"flag",
	"bob",
	"waiting-item",
	"reconcile-run",
	"bank",
	"pull-now",
	"something",
] as const;
/** The kind of thing a history line is about. */
export type AuditNoun = (typeof AUDIT_NOUNS)[number];

/** Each table the audit log names: its area and what a line about it is called. */
const TABLE_FACTS: Readonly<Record<string, { readonly area: AuditArea; readonly noun: AuditNoun }>> = {
	entries: { area: "lines", noun: "line" },
	entry_parts: { area: "lines", noun: "line" },
	aliases: { area: "rules", noun: "alias" },
	recurring: { area: "rules", noun: "recurring" },
	cards: { area: "rules", noun: "card" },
	tags: { area: "rules", noun: "tag" },
	money_movements: { area: "rules", noun: "movement" },
	settings: { area: "settings", noun: "setting" },
	envelopes: { area: "envelopes", noun: "envelope" },
	envelope_weekly_amounts: { area: "envelopes", noun: "weekly-amount" },
	envelope_moves: { area: "envelopes", noun: "envelope-move" },
	envelope_closures: { area: "envelopes", noun: "closure" },
	fund_corrections: { area: "envelopes", noun: "fund-correction" },
	plan_deposits: { area: "envelopes", noun: "plan-deposit" },
	accounts: { area: "accounts", noun: "account" },
	people: { area: "accounts", noun: "person" },
	flag_dismissals: { area: "other", noun: "flag" },
	bob: { area: "other", noun: "bob" },
	roll_state: { area: "reconcile", noun: "waiting-item" },
	reconcile_runs: { area: "reconcile", noun: "reconcile-run" },
	manual_pull: { area: "reconcile", noun: "pull-now" },
};

/** Tables whose lines are bookkeeping, not changes: never listed. */
export const HIDDEN_AUDIT_TABLES: readonly string[] = ["scheduled_job", "ledger_work"];

/** The tables an area lists (the Worker filters on them). "other" is every table not named here, so it has none. */
export function auditTablesOf(area: AuditFilter): readonly string[] {
	if (area === "all" || area === "other") return [];
	return Object.entries(TABLE_FACTS)
		.filter(([, facts]) => facts.area === area)
		.map(([table]) => table);
}

/** Every table this file names (the Worker lists everything else under "Other"). */
export const KNOWN_AUDIT_TABLES: readonly string[] = Object.keys(TABLE_FACTS);

const ACTION_VERBS: Readonly<Record<string, AuditVerb>> = {
	create: "added",
	update: "changed",
	archive: "removed",
	restore: "brought-back",
	unlock: "unlocked",
	delete: "deleted",
	close: "closed",
	reopen: "reopened",
	connect: "connected",
	disconnect: "disconnected",
	undo: "undid",
	"pull-now": "pressed",
};

/** Where one audit line belongs and how it is worded. */
export interface AuditClass {
	readonly area: AuditArea;
	readonly verb: AuditVerb;
	readonly noun: AuditNoun;
}

/**
 * What an audit line is about, from its table and action alone; undefined for bookkeeping that is never listed. An unknown table is
 * "Other: changed something"; an unknown action reads as "changed".
 */
export function classifyAuditLine(table: string, action: string): AuditClass | undefined {
	if (HIDDEN_AUDIT_TABLES.includes(table)) return undefined;
	/* eslint-disable security/detect-object-injection -- reads from fixed tables, guarded by hasOwn */
	const facts = Object.hasOwn(TABLE_FACTS, table) ? TABLE_FACTS[table] : undefined;
	const verb = Object.hasOwn(ACTION_VERBS, action) ? ACTION_VERBS[action] : undefined;
	/* eslint-enable security/detect-object-injection */
	// A table or action that isn't listed reads as "something" / "changed".
	return { area: facts?.area ?? "other", verb: verb ?? "changed", noun: facts?.noun ?? "something" };
}

// ---------------------------------------------------------------------------------------------------------------
// The page

/** One line of the history, as the Worker sends it. `actor` is a person's id, or none for the app itself. */
export interface AuditLineFacts {
	/** Unique and steady: `audit-12` or `run-...`. */
	readonly id: string;
	/** ISO moment. */
	readonly at: string;
	readonly actor: string | null;
	readonly area: AuditArea;
	readonly verb: AuditVerb;
	readonly noun: AuditNoun;
	/** A run's counts (added, changed), or an undo's (taken back, left alone). Only on those lines. */
	readonly counts?: readonly [number, number];
}

/** One page of history lines as the Worker sends it, and whether there are more. */
export interface AuditHistoryPage {
	readonly lines: readonly AuditLineFacts[];
	/** How many lines match the filter. */
	readonly total: number;
	readonly hasMore: boolean;
}

/** How many lines the history shows at first and adds each time more are asked for. */
export const AUDIT_PAGE = 25;

const NOUN_PHRASES: Readonly<Record<AuditNoun, string>> = {
	line: "a ledger line",
	alias: "a merchant name rule",
	recurring: "a recurring item",
	card: "a card",
	tag: "a tag",
	movement: "a money movement",
	setting: "a setting",
	envelope: "an envelope",
	"weekly-amount": "an envelope's weekly amount",
	"envelope-move": "money between envelopes",
	"fund-correction": "a fund's balance",
	closure: "an envelope's closing",
	"plan-deposit": "a set-aside for a savings plan",
	account: "an account",
	person: "a profile",
	flag: "a warning flag",
	bob: "a suggestion from Bob",
	"waiting-item": "an item that was waiting",
	"reconcile-run": "a reconcile run",
	bank: "the bank connection",
	"pull-now": "Pull now",
	something: "something",
};

const VERB_WORDS: Readonly<Record<AuditVerb, string>> = {
	added: "added",
	changed: "changed",
	removed: "removed",
	"brought-back": "brought back",
	unlocked: "unlocked",
	deleted: "deleted",
	closed: "closed",
	reopened: "reopened",
	connected: "connected",
	disconnected: "disconnected",
	undid: "undid",
	pressed: "pressed",
	ran: "ran",
	failed: "failed",
};

const lines = (n: number): string => `${String(n)} ${n === 1 ? "line" : "lines"}`;

/** What happened, without who: "added a ledger line.", "ran and added 3 lines and changed 2 lines.". */
export function auditWhat(line: Pick<AuditLineFacts, "verb" | "noun" | "counts">): string {
	const { verb, noun, counts } = line;
	if (noun === "reconcile-run") {
		const [a, b] = counts ?? [0, 0];
		if (verb === "failed") return "tried to pull the bank and it failed.";
		if (verb === "undid") {
			return `undid the last reconcile: ${lines(a)} taken back${b > 0 ? `, ${lines(b)} left alone` : ""}.`;
		}
		const parts = [a > 0 ? `added ${lines(a)}` : "", b > 0 ? `changed ${lines(b)}` : ""].filter(
			(p) => p !== "",
		);
		return parts.length === 0 ? "ran." : `ran and ${parts.join(" and ")}.`;
	}
	if (noun === "pull-now") return "pressed Pull now.";
	/* eslint-disable security/detect-object-injection -- verb and noun are typed enums, looked up in fixed tables */
	if (noun === "bank") return `${VERB_WORDS[verb]} the bank.`;
	if (noun === "something") return `${VERB_WORDS[verb]} something.`;
	return `${VERB_WORDS[verb]} ${NOUN_PHRASES[noun]}.`;
	/* eslint-enable security/detect-object-injection */
}

/** One history line as the page shows it. */
export interface AuditRow {
	readonly id: string;
	/** "today, 3:00 AM". */
	readonly whenText: string;
	/** A person's id, or none: the app itself ("Reconcile"). */
	readonly actor: string | null;
	/** Said instead of a name when `actor` is none. */
	readonly actorLabel: string;
	readonly what: string;
	readonly areaLabel: string;
}

/** The Activity list on the Reconcile page, ready to draw. */
export interface AuditHistoryView {
	readonly filter: AuditFilter;
	readonly filters: readonly { readonly value: AuditFilter; readonly label: string }[];
	readonly rows: readonly AuditRow[];
	readonly statusText: string;
	readonly hasMore: boolean;
	readonly emptyText: string;
}

/** Shown when there is no history at all. */
export const AUDIT_EMPTY_WORDS = "Nothing has been changed here yet.";
/** Shown when the picked area has no history. */
export const AUDIT_EMPTY_FILTERED_WORDS = "Nothing in this area has been changed yet.";

/** The history as the page shows it: each line in words on the household's clock, and "Showing 25 of 60 changes.". */
export function auditHistoryView(
	page: AuditHistoryPage | undefined,
	filter: AuditFilter,
	now: Date,
	timeZone: string,
): AuditHistoryView {
	const today: IsoDate = dateInZone(now, timeZone);
	const list = page?.lines ?? [];
	return {
		filter,
		/* eslint-disable security/detect-object-injection -- AUDIT_AREA_LABELS has one entry for every filter and area */
		filters: AUDIT_FILTERS.map((value) => ({ value, label: AUDIT_AREA_LABELS[value] })),
		rows: list.map((line) => ({
			id: line.id,
			whenText: formatMoment(updatedAtOf(Date.parse(line.at), today, timeZone)),
			actor: line.actor,
			actorLabel: line.area === "reconcile" ? "Reconcile" : "The app",
			what: auditWhat(line),
			areaLabel: AUDIT_AREA_LABELS[line.area],
		})),
		/* eslint-enable security/detect-object-injection */
		statusText:
			page === undefined || list.length === 0
				? ""
				: `Showing ${String(list.length)} of ${String(page.total)} ${page.total === 1 ? "change" : "changes"}.`,
		hasMore: page?.hasMore ?? false,
		emptyText: filter === "all" ? AUDIT_EMPTY_WORDS : AUDIT_EMPTY_FILTERED_WORDS,
	};
}

/** One page of already-listed lines (newest first) under a filter: what the Worker does in SQL, for the mock and the tests. */
export function pageAuditLines(
	all: readonly AuditLineFacts[],
	area: AuditFilter,
	skip: number,
): AuditHistoryPage {
	const matching = all.filter((line) => area === "all" || line.area === area);
	return {
		lines: matching.slice(skip, skip + AUDIT_PAGE),
		total: matching.length,
		hasMore: matching.length > skip + AUDIT_PAGE,
	};
}
