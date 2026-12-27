/**
 * The merchant cleanup wizard (MR-228): the admin's step-by-step screen for the bank names that resolve to no merchant. Core's
 * cleanup list ({@link canonicalizeAll}, MR-098) says WHICH names; this module turns it into steps (one name at a time, worst
 * first, a few example lines each), says what saving a step does (ONE alias write through the Aliases page's own checks, MR-200:
 * the words become another spelling of a place that exists, or one new alias) and walks the steps (progress, back, skip). Pure:
 * the Worker reads the rows and the page keeps the position; nothing here writes. Bob's name for a group is only ever a
 * suggestion ({@link bobNameFor}).
 */

import {
	ALIAS_MAX_MATCH,
	aliasFormCheck,
	aliasNameClash,
	aliasRowsInUse,
	type AliasRecord,
	type AliasSaveRequest,
	type AliasesSnapshot,
} from "./aliases-page.ts";
import { aliasCleanupSpellings, type TidyGroup } from "./aliases-cleanup.ts";
import type { AccountRow } from "./accounts.ts";
import { addDays, type IsoDate } from "./dates.ts";
import { formatDay } from "./format.ts";
import { matchWords, wordsMatch } from "./matching.ts";
import {
	canonicalizeAll,
	canonicalKey,
	type CleanupGroup,
	type CleanupReason,
	type NameProblem,
} from "./merchants.ts";
import { stripNoteTags } from "./tags.ts";

/** Example lines shown under a name. */
export const WIZARD_EXAMPLES = 3;
/** How far back the wizard reads, in days before today. */
export const WIZARD_DAYS = 365;
/** Most lines it reads (the newest; hidden ones use up their share too). */
export const WIZARD_LINE_LIMIT = 3_000;
/** The wire's limits for the words a step carries (`cleanup-wizard-wire.ts` uses the same numbers). */
export const WIZARD_ID_MAX = 200;
/** Longest bank words or name a wizard step carries. */
export const WIZARD_TEXT_MAX = 400;
/** Longest reason given for a name the wizard can't fix. */
export const WIZARD_WHY_MAX = 1_000;
/** Longest place name offered in the wizard's picker. */
export const WIZARD_PLACE_MAX = 200;
/** Most words the suggested bank words keep: enough to name a place, short enough to catch every spelling of it. */
const MATCH_WORDS_MAX = 4;

/** One line the wizard reads: a bank-sourced entry, as its note and day. `hidden`: a line the viewer may not see at all. */
export interface WizardLine {
	readonly id: string;
	readonly date: IsoDate;
	/** The bank's words as the entry holds them (a note's `#tags` are taken out here). */
	readonly text: string;
	readonly amountCents: number;
	/** Another person's private envelope, or a charge ticked Private: the line is left out whole, never masked. */
	readonly hidden: boolean;
}

/** One sample bank line shown so the admin can tell which place a name is. */
export interface WizardExample {
	readonly date: IsoDate;
	readonly text: string;
	readonly amountCents: number;
}

/** One step: a name an alias can fix. */
export interface WizardGroup {
	/** Stable for the same name (the page's key). */
	readonly id: string;
	/** The name as first seen (the newest line's). */
	readonly name: string;
	/** The bank words the new alias would look for; the admin may edit them. */
	readonly match: string;
	readonly count: number;
	/** The newest few lines. */
	readonly examples: readonly WizardExample[];
	/** Lines not shown. */
	readonly more: number;
}

/** A name that is on the list but can't be fixed by an alias, and why, in words. */
export interface WizardElsewhere {
	readonly id: string;
	readonly name: string;
	readonly count: number;
	readonly why: string;
}

/** A place that already exists, for the "pick a place" list. */
export interface WizardMerchant {
	readonly aliasId: string;
	readonly name: string;
}

/** What the Worker answers and the page walks through. */
export interface CleanupWizardSnapshot {
	readonly groups: readonly WizardGroup[];
	readonly elsewhere: readonly WizardElsewhere[];
	readonly merchants: readonly WizardMerchant[];
	/** Lines read (hidden ones are not counted). */
	readonly looked: number;
	/** The first day the read covers: a year back, or the oldest line kept when there were more than {@link WIZARD_LINE_LIMIT}. */
	readonly since: IsoDate;
	/** More lines than the limit fell in the year: the oldest were not read. */
	readonly truncated: boolean;
}

const PROBLEM_WORDS: Readonly<Record<NameProblem, string>> = {
	empty: "empty",
	"digits only": "only numbers",
	"joining words only": 'only joining words like "and"',
	"boilerplate only": "only the bank's own words",
	"one letter": "one letter",
};

/**
 * `text` cut to at most `max` characters at a word boundary (a single word longer than `max` is cut mid-word, since there is no
 * boundary to use). Never longer than `max`, never ends on a space.
 */
export function clipWords(text: string, max: number): string {
	if (text.length <= max) return text;
	const cut = text.slice(0, max);
	if (text.charAt(max) === " ") return cut.trimEnd();
	const space = cut.lastIndexOf(" ");
	return (space > 0 ? cut.slice(0, space) : cut).trimEnd();
}

/** A line's leading words: up to the first word that holds a digit, at most four. */
function leadingRun(text: string): string {
	const out: string[] = [];
	for (const token of text.trim().split(/\s+/)) {
		if (/\d/.test(token)) break;
		if (matchWords(token).length === 0) continue;
		out.push(token);
		if (out.length === MATCH_WORDS_MAX) break;
	}
	return out.join(" ");
}

/**
 * The bank words an alias for this name would look for: the leading words up to the first one with a digit ("GRAVESIDE GROCER
 * #12 NJ" is "GRAVESIDE GROCER", which still catches "#14"), at most four; a name that starts with a number is kept whole. Never
 * longer than an alias Match.
 */
export function cleanupMatchText(name: string): string {
	const run = leadingRun(name);
	return clipWords(run === "" ? name.trim() : run, ALIAS_MAX_MATCH);
}

/**
 * The bank words that catch every line of a name: the leading run of each line (see {@link leadingRun}), cut back to the words they
 * all start with, compared without case or punctuation, and spelled as the first (newest) line spells them. A shorter run is a
 * prefix of the longer ones only when they share their words, so this, not "the shortest run", is what catches them all. Never
 * longer than an alias Match; undefined when the lines have no words in common to lead with.
 */
export function cleanupCommonMatch(texts: readonly string[]): string | undefined {
	const runs = texts.map((t) =>
		leadingRun(t)
			.split(" ")
			.filter((w) => w !== ""),
	);
	const first = runs.at(0);
	if (first === undefined) return undefined;
	const same = (a: string, b: string): boolean => matchWords(a).join(" ") === matchWords(b).join(" ");
	// The first word where any line's run differs or ends (a missing word is "" and matches no word).
	const miss = first.findIndex((word, k) => runs.some((run) => !same(word, run.at(k) ?? "")));
	return clipWords((miss < 0 ? first : first.slice(0, miss)).join(" "), ALIAS_MAX_MATCH) || undefined;
}

/** What an alias reads as when its place is tied to an envelope the viewer may not see: never its name. */
const HIDDEN_ALIAS = "an alias (name hidden)";

/**
 * Why a name is not a step, in words. `hidden` says whether a place name (an alias's merchant) belongs to an alias tied to an
 * envelope the viewer may not see: that name is never printed, since it might say what the envelope is for.
 */
const whyElsewhere = (g: CleanupGroup, hidden: (place: string) => boolean): string => {
	if (g.reason === "ambiguous-alias") {
		return `These words fit aliases for different places (${(g.candidates ?? []).map((c) => (hidden(c) ? HIDDEN_ALIAS : c)).join(", ")}), so nothing is guessed. Merge those aliases on the Aliases page.`;
	}
	const problem = g.problem === undefined ? "suspect" : PROBLEM_WORDS[g.problem];
	if (g.resolvedTo !== undefined) {
		return hidden(g.resolvedTo)
			? `An alias (name hidden) names this with words that can't name a place (${problem}). Fix that alias on the Aliases page.`
			: `An alias names this "${g.resolvedTo}", which can't name a place (${problem}). Fix that alias on the Aliases page.`;
	}
	return `"${g.name}" is ${problem}. Give those entries a real name in the Ledger.`;
};

/** A group's id: its reason and key, held to the wire's limit; two that clip to the same text are told apart by a number. */
function idOf(reason: CleanupReason, key: string, taken: ReadonlySet<string>): string {
	let id = clipWords(`${reason}|${key}`, WIZARD_ID_MAX);
	for (let n = 2; taken.has(id); n++) {
		const tail = `~${String(n)}`;
		id = `${clipWords(`${reason}|${key}`, WIZARD_ID_MAX - tail.length)}${tail}`;
	}
	return id;
}

/**
 * What the wizard reads of a household's lines: the newest {@link WIZARD_LINE_LIMIT} of those in the last {@link WIZARD_DAYS} days
 * (the day exactly that far back is in, the day before it is out; nothing after today), and where the read starts. When the year
 * held more lines than the limit, `since` is the oldest line kept and `truncated` says the older ones were not read.
 */
export function wizardWindow<L extends Pick<WizardLine, "id" | "date">>(
	lines: readonly L[],
	today: IsoDate,
): { readonly lines: L[]; readonly since: IsoDate; readonly truncated: boolean } {
	const from = addDays(today, -WIZARD_DAYS);
	const inside = lines.filter((line) => line.date >= from && line.date <= today).sort(byNewest);
	if (inside.length <= WIZARD_LINE_LIMIT) return { lines: inside, since: from, truncated: false };
	const kept = inside.slice(0, WIZARD_LINE_LIMIT);
	return { lines: kept, since: kept.at(-1)?.date ?? from, truncated: true };
}

/** The input: the table, the lines, and which envelopes' places are not offered. */
export interface CleanupWizardInput {
	/** The Aliases table as the Aliases page reads it (its recent lines are not used). */
	readonly snapshot: Omit<AliasesSnapshot, "lines" | "varying">;
	readonly lines: readonly WizardLine[];
	/** Envelopes the viewer may not see: a place tied to one is not offered by name. */
	readonly hiddenEnvelopeIds?: ReadonlySet<string>;
	readonly accounts?: readonly AccountRow[];
	readonly mortgageWords?: readonly string[];
	/** Where the read starts and whether the limit cut it short: what {@link wizardWindow} said of `lines`. */
	readonly read: { readonly since: IsoDate; readonly truncated: boolean };
}

function byNewest(a: Pick<WizardLine, "id" | "date">, b: Pick<WizardLine, "id" | "date">): number {
	return a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The wizard's steps from the household's lines: every visible line is resolved the way reconcile reads it (MR-098), the names that
 * resolve to nothing become steps (most lines first, then the one seen most recently), and the names an alias can't fix (a suspect
 * name, an alias that gives a suspect name, a tie between aliases) are listed apart, with why. A hidden line is dropped before
 * anything is counted.
 */
export function cleanupWizardSnapshot(input: CleanupWizardInput): CleanupWizardSnapshot {
	const visible = input.lines
		.filter((line) => !line.hidden)
		.map((line) => ({ ...line, text: stripNoteTags(line.text).trim() }))
		.sort(byNewest);
	const byId = new Map(visible.map((line) => [line.id, line]));
	const { snapshot } = input;
	const canon = canonicalizeAll(
		visible.map((l) => ({ id: l.id, amountCents: l.amountCents, description: l.text })),
		[],
		aliasRowsInUse({ ...snapshot, lines: [] }),
		snapshot.movements,
		{
			words: snapshot.words,
			...(input.accounts === undefined ? {} : { accounts: input.accounts }),
			...(input.mortgageWords === undefined ? {} : { mortgageWords: input.mortgageWords }),
		},
	);

	const hiddenIds = input.hiddenEnvelopeIds ?? new Set<string>();
	// A place name that belongs to an alias tied to an envelope the viewer may not see is never printed.
	const hiddenPlaces = new Set(
		snapshot.aliases
			.filter((a) => a.envelopeId !== undefined && hiddenIds.has(a.envelopeId))
			.map((a) => canonicalKey(a.merchant)),
	);
	const isHiddenPlace = (name: string): boolean => hiddenPlaces.has(canonicalKey(name));

	const groups: WizardGroup[] = [];
	const elsewhere: WizardElsewhere[] = [];
	const taken = new Set<string>();
	for (const g of canon.cleanupList) {
		const own = g.bankLineIds.flatMap((id) => byId.get(id) ?? []);
		const id = idOf(g.reason, g.key, taken);
		taken.add(id);
		if (g.reason !== "no-match") {
			elsewhere.push({
				id,
				name: clipWords(g.name, WIZARD_TEXT_MAX),
				count: g.count,
				why: clipWords(whyElsewhere(g, isHiddenPlace), WIZARD_WHY_MAX),
			});
			continue;
		}
		groups.push({
			id,
			name: clipWords(g.name, WIZARD_TEXT_MAX),
			match: cleanupCommonMatch(own.map((l) => l.text)) ?? cleanupMatchText(g.name),
			count: g.count,
			examples: own.slice(0, WIZARD_EXAMPLES).map((l) => ({
				date: l.date,
				text: clipWords(l.text, WIZARD_TEXT_MAX),
				amountCents: l.amountCents,
			})),
			more: Math.max(0, own.length - WIZARD_EXAMPLES),
		});
	}

	const seen = new Set<string>();
	const merchants: WizardMerchant[] = [];
	for (const alias of snapshot.aliases) {
		if (alias.envelopeId !== undefined && hiddenIds.has(alias.envelopeId)) continue;
		const key = canonicalKey(alias.merchant);
		if (key === "" || seen.has(key)) continue;
		seen.add(key);
		merchants.push({ aliasId: alias.id, name: clipWords(alias.merchant, WIZARD_PLACE_MAX) });
	}
	merchants.sort(byPlace);
	return {
		groups,
		elsewhere,
		merchants,
		looked: visible.length,
		since: input.read.since,
		truncated: input.read.truncated,
	};
}

const byPlace = (a: WizardMerchant, b: WizardMerchant): number =>
	a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || (a.name < b.name ? -1 : 1);

/** The same list with one place added (a new alias the admin just saved) or taken away (one that is gone); once per name, in order. */
export function wizardMerchantsAfter(
	merchants: readonly WizardMerchant[],
	change: { readonly add?: WizardMerchant; readonly remove?: string },
): WizardMerchant[] {
	const kept = merchants.filter((m) => m.aliasId !== change.remove);
	const add = change.add;
	if (add !== undefined && !kept.some((m) => canonicalKey(m.name) === canonicalKey(add.name))) {
		kept.push({ aliasId: add.aliasId, name: clipWords(add.name, WIZARD_PLACE_MAX) });
	}
	return kept.sort(byPlace);
}

// ---------------------------------------------------------------------------------------------------------------
// Walking the steps
// ---------------------------------------------------------------------------------------------------------------

/** What was decided on a step. */
export type WizardMark = { readonly kind: "skipped" } | { readonly kind: "saved"; readonly as: string };

/** Where the admin is: the step (`at === total` is the end) and what was decided. Kept in the page's memory only. */
export interface WizardState {
	readonly at: number;
	readonly marks: Readonly<Record<string, WizardMark>>;
}

/** The wizard at its first step with nothing decided. */
export const WIZARD_START: WizardState = { at: 0, marks: {} };

/** One thing the admin does to move through the steps. */
export type WizardMove =
	| { readonly kind: "back" }
	| { readonly kind: "skip" }
	| { readonly kind: "next" }
	| { readonly kind: "saved"; readonly as: string }
	| { readonly kind: "review" };

const clamp = (at: number, total: number): number => Math.min(Math.max(at, 0), total);

/** The next step after `at` that is not saved (the first pass has no marks ahead, so it is simply the next one). */
function after(snapshot: CleanupWizardSnapshot, marks: WizardState["marks"], at: number): number {
	for (let i = at + 1; i < snapshot.groups.length; i++) {
		const group = snapshot.groups.at(i);
		if (group !== undefined && marks[group.id]?.kind !== "saved") return i;
	}
	return snapshot.groups.length;
}

/** One press: the state after it. Skip and Save mark the step they leave. */
export function wizardMove(
	snapshot: CleanupWizardSnapshot,
	state: WizardState,
	move: WizardMove,
): WizardState {
	const total = snapshot.groups.length;
	const at = clamp(state.at, total);
	const here = snapshot.groups.at(at);
	switch (move.kind) {
		case "back":
			return { ...state, at: clamp(at - 1, total) };
		case "next":
			return { ...state, at: after(snapshot, state.marks, at) };
		case "skip":
			if (here === undefined) return { ...state, at };
			return {
				at: after(snapshot, state.marks, at),
				marks: { ...state.marks, [here.id]: { kind: "skipped" } },
			};
		case "saved":
			if (here === undefined) return { ...state, at };
			return {
				at: after(snapshot, state.marks, at),
				marks: { ...state.marks, [here.id]: { kind: "saved", as: move.as } },
			};
		case "review": {
			const first = snapshot.groups.findIndex((g) => state.marks[g.id]?.kind === "skipped");
			return first < 0 ? { ...state, at: total } : { ...state, at: first };
		}
	}
}

/** What the wizard shows now: a step, the finished summary, or nothing to do. */
export interface WizardView {
	readonly kind: "empty" | "step" | "done";
	readonly total: number;
	/** 1-based, on a step. */
	readonly position?: number;
	/** "3 of 12", on a step. */
	readonly progress?: string;
	readonly group?: WizardGroup;
	readonly status?: "open" | "skipped" | "saved";
	readonly savedAs?: string;
	readonly canBack: boolean;
	readonly saveLabel: string;
	readonly savedCount: number;
	readonly skippedCount: number;
	readonly canReview: boolean;
	readonly summary: string;
	readonly emptyTitle: string;
	readonly emptyText: string;
	/** How far back the read went, in one sentence (shown on every state, the empty one too). */
	readonly readNote: string;
	readonly elsewhere: readonly WizardElsewhere[];
	/** "2 names this wizard can't fix", or "" when there are none. */
	readonly elsewhereTitle: string;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

function summaryOf(saved: number, skipped: number): string {
	if (saved > 0 && skipped > 0)
		return `You named ${plural(saved, "place", "places")} and skipped ${String(skipped)}.`;
	if (saved > 0) return `You named ${plural(saved, "place", "places")}.`;
	if (skipped > 0) return `You skipped ${String(skipped)}.`;
	return "Nothing was changed.";
}

/** "Tue, Dec 15, 2025": the day with its year, since a read reaches back a year. */
const withYear = (day: IsoDate): string => `${formatDay(day)}, ${day.slice(0, 4)}`;

/** One sentence on how far back the read went, so "nothing to clean up" is never taken to cover more than it read. */
export function wizardReadNote(snapshot: Pick<CleanupWizardSnapshot, "since" | "truncated">): string {
	return snapshot.truncated
		? `Read the newest ${String(WIZARD_LINE_LIMIT)} lines, back to ${withYear(snapshot.since)}. Older lines are not checked.`
		: `Read the lines back to ${withYear(snapshot.since)}. Older lines are not checked.`;
}

/** What the screen shows for a state: the step, its progress and buttons, or the end, or the empty page. */
export function cleanupWizardView(snapshot: CleanupWizardSnapshot, state: WizardState): WizardView {
	const total = snapshot.groups.length;
	const at = clamp(state.at, total);
	const marks = snapshot.groups.flatMap((g) => state.marks[g.id] ?? []);
	const savedCount = marks.filter((m) => m.kind === "saved").length;
	const skippedCount = marks.filter((m) => m.kind === "skipped").length;
	const elsewhere = snapshot.elsewhere;
	const common = {
		total,
		savedCount,
		skippedCount,
		canReview: skippedCount > 0,
		summary: summaryOf(savedCount, skippedCount),
		readNote: wizardReadNote(snapshot),
		elsewhere,
		elsewhereTitle:
			elsewhere.length === 0 ? "" : `${plural(elsewhere.length, "name", "names")} this wizard can't fix`,
	};
	if (total === 0) {
		const none = elsewhere.length === 0;
		return {
			...common,
			kind: "empty",
			canBack: false,
			saveLabel: "Save and next",
			emptyTitle: none ? "Nothing to clean up" : "Nothing to name here",
			emptyText: none
				? snapshot.truncated
					? "Every bank name in the lines it read already reads as a place. Older lines were not read."
					: "Every bank name in your recent entries already reads as a place. New names can show up after the next bank pull."
				: "No name here can be fixed with an alias. The ones below need a different fix.",
		};
	}
	const gone = { emptyTitle: "", emptyText: "" };
	const group = snapshot.groups.at(at);
	if (group === undefined) {
		return { ...common, ...gone, kind: "done", canBack: true, saveLabel: "Save and finish" };
	}
	const mark = state.marks[group.id];
	return {
		...common,
		...gone,
		kind: "step",
		position: at + 1,
		progress: `${String(at + 1)} of ${String(total)}`,
		group,
		status: mark === undefined ? "open" : mark.kind,
		...(mark?.kind === "saved" ? { savedAs: mark.as } : {}),
		canBack: at > 0,
		saveLabel: at === total - 1 ? "Save and finish" : "Save and next",
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Saving a step
// ---------------------------------------------------------------------------------------------------------------

/** What the admin picked: a place that exists, or a new (short, common) name. */
export type WizardChoice =
	{ readonly kind: "existing"; readonly aliasId: string } | { readonly kind: "new"; readonly name: string };

/** The single alias write a step makes, or which choice to fix. */
export type WizardPlan =
	| {
			readonly ok: true;
			/** The ONE alias write: the same request the Aliases page's Save sends. */
			readonly request: AliasSaveRequest;
			/** True when it makes a new alias. */
			readonly created: boolean;
			/** The place's name, as it will read. */
			readonly merchant: string;
			/** Said when the typed name turned out to be a place that exists. */
			readonly note?: string;
	  }
	| { readonly ok: false; readonly field: "choice" | "name" | "match"; readonly reason: string };

/**
 * What Save does for a step, or why it can't: ONE alias write, checked by the Aliases page's own rules on the table as it is
 * (`snapshot`, read fresh). A place that exists gets the words as one more spelling (its envelope, owner and notes stay); a
 * typed name that is already a place does the same; any other name makes one new alias with no envelope and no owner.
 */
export function cleanupWizardPlan(
	snapshot: AliasesSnapshot,
	group: Pick<WizardGroup, "match">,
	choice: WizardChoice,
): WizardPlan {
	const match = group.match.replace(/\s+/g, " ").trim();
	if (match === "") return { ok: false, field: "match", reason: "Type the bank words to look for." };
	if (match.includes("|")) {
		return { ok: false, field: "match", reason: "Use one set of words here: take out the | mark." };
	}
	let target: AliasRecord | undefined;
	let note: string | undefined;
	if (choice.kind === "existing") {
		target = snapshot.aliases.find((a) => a.id === choice.aliasId);
		if (target === undefined) return { ok: false, field: "choice", reason: "Pick a place from the list." };
	} else {
		const name = choice.name.replace(/\s+/g, " ").trim();
		if (name === "") return { ok: false, field: "name", reason: "Type a name for this place." };
		target = aliasNameClash(snapshot.aliases, name);
		if (target === undefined) {
			const checked = aliasFormCheck(snapshot, {
				match,
				merchant: name,
				envelopeId: "",
				owner: "",
				cardPayment: false,
				notes: "",
			});
			if (!checked.ok) {
				const field = checked.first === "match" ? "match" : "name";
				return { ok: false, field, reason: checked.errors[checked.first] ?? "That can't be saved." };
			}
			return { ok: true, request: checked.request, created: true, merchant: checked.request.merchant };
		}
		note = `There is already a place called "${target.merchant}": these words are added to it.`;
	}
	const plan = aliasCleanupSpellings(snapshot, {
		aliasId: target.id,
		name: target.merchant,
		bankNames: [match],
	});
	if (!plan.ok) return { ok: false, field: "match", reason: plan.reason };
	if (plan.save === undefined) {
		return {
			ok: false,
			field: choice.kind === "existing" ? "choice" : "name",
			reason: `${target.merchant} already catches those words. Pick another place, or skip this one.`,
		};
	}
	return {
		ok: true,
		request: plan.save.request,
		created: false,
		merchant: target.merchant,
		...(note === undefined ? {} : { note }),
	};
}

/**
 * Bob's name for a step, when a proposal from the tidy-up covers it: the first proposal whose bank names hold the step's words.
 * Only a suggestion: the page shows it as a chip the admin may use, never fills or saves it.
 */
export function bobNameFor(
	group: Pick<WizardGroup, "match">,
	proposals: readonly TidyGroup[],
): string | undefined {
	const wanted = matchWords(group.match);
	return proposals.find((p) => p.bankNames.some((bank) => wordsMatch(wanted, matchWords(bank), false)))?.name;
}
