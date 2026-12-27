/**
 * Merge aliases (MR-175): several rows of the Aliases table that are really one company become one name, one usual envelope and
 * one usual owner, and the rows the kept words already catch are removed (archived). Pure: the table comes in, a plan comes out,
 * and the page and the Worker use the same one, so what the page says it will do is what the write does.
 *
 * What a merge does to the rows the admin picked:
 *
 * - **Every picked row** takes the chosen name, envelope and owner. Each keeps its own Match, its Card payment flag and its notes.
 * - **One row is kept** (the admin's choice; the shortest Match by default). A picked row is **removed** when the admin asked for
 *   that and all of these hold: the kept Match's words occur whole and in order inside its own words (so the kept row catches
 *   everything it caught), its Card payment flag is the same, and reading its own words as a bank line, and every recent line it won,
 *   still gives the merged name once it is gone (a longer alias of another company, a tie or a Match that fits less would stop that).
 *   A picked row that fails any of these stays, renamed, and says why.
 * - Nothing is deleted: a removed row is archived. Entries already saved keep what they have unless the admin says "also apply to
 *   earlier entries" (MR-123), which the merge asks the same way as a single save does.
 */

import { aliasApplyPlan, type AliasApplyInput, type AliasApplyPlan } from "./aliases-apply.ts";
import {
	aliasSpellingKeys,
	MATCH_SEPARATOR,
	matchLine,
	matchPhrases,
	matchWords,
	wordsMatch,
	type AliasRow,
} from "./matching.ts";
import { canonicalKey } from "./merchants.ts";
import {
	ALIAS_MAX_MATCH_ALL,
	aliasEnvelopeProblem,
	aliasMerchantProblem,
	aliasNameClash,
	aliasOwnerProblem,
	aliasRowsInUse,
	HOUSEHOLD_CHOICE,
	NO_ENVELOPE_LABEL,
	NO_OWNER_LABEL,
	type AliasChoice,
	type AliasRecord,
	type AliasesSnapshot,
} from "./aliases-page.ts";

/** Fewest and most rows one merge takes. */
export const ALIAS_MERGE_MIN = 2;
/** Most rows one merge takes (MR-175); tidy-up groups are held to the same limit. */
export const ALIAS_MERGE_MAX = 40;

/** What the merge form holds. "" in the two dropdowns is "none" / "not set" (the same convention as the alias form). */
export interface AliasMergeInput {
	/** The picked rows, in any order. */
	readonly ids: readonly string[];
	/** The picked row whose Match stays. */
	readonly keepId: string;
	readonly merchant: string;
	readonly envelopeId: string;
	readonly owner: string;
	/**
	 * Join the other picked rows into the kept one (one alias per place, MR-200): a row whose words the kept Match already
	 * catches is removed, and a row with other words is removed after its words are added to the kept Match as more spellings.
	 * Off: every other row stays as it is (they will share a name, and the list says so).
	 */
	readonly removeCovered: boolean;
}

/** The write: the picked rows once each, the merchant trimmed, nothing for "none" / "not set". */
export interface AliasMergeRequest {
	readonly ids: readonly string[];
	readonly keepId: string;
	readonly merchant: string;
	readonly envelopeId?: string;
	readonly owner?: string;
	readonly removeCovered: boolean;
}

/** The parts of the merge form an error can sit on. */
export type AliasMergeField = "ids" | "keep" | "merchant" | "envelope" | "owner";

/** What happens to a picked row: it is the one kept, it stays under the new name, or it is removed (archived; its words may move to the kept row). */
export type AliasMergeFate = "kept" | "stays" | "removed";

/** One picked row in the merge preview. */
export interface AliasMergeRow {
	readonly id: string;
	readonly match: string;
	readonly fate: AliasMergeFate;
	/** In words: what changes on the row, or why it stays or goes. */
	readonly text: string;
}

/** A checked merge (MR-175): the table as it will be and the words saying so, shared by the preview and the write. */
export interface AliasMergePlan {
	readonly request: AliasMergeRequest;
	/** The row whose Match stays, as it will be saved. */
	readonly kept: AliasRecord;
	/** The picked rows that stay, as they will be saved (the kept row first, then the others in the table's order). */
	readonly survivors: readonly AliasRecord[];
	readonly removedIds: readonly string[];
	/** The whole table as it will be (the picked rows changed, the removed ones gone). */
	readonly table: readonly AliasRecord[];
	/** The picked rows in the table's order, each with what happens to it. */
	readonly rows: readonly AliasMergeRow[];
	/** The whole answer in one sentence: "3 aliases become Funko: 1 removed, 2 changed." */
	readonly summary: string;
	/** Rows saved with different fields (a removed row is not counted). */
	readonly changed: number;
}

/** A merge plan, or the errors by field and which field to focus first. */
export type AliasMergeCheck =
	| { readonly ok: true; readonly plan: AliasMergePlan }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<AliasMergeField, string>>>;
			readonly first: AliasMergeField;
	  };

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** Plain code-unit order: the same on every device, never the browser's locale. */
function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

const matchKeyOf = (match: string): string => matchWords(match).join(" ");

/** The table's order: by Match as the Aliases page lists it, then by id. */
const tableOrder = (a: AliasRecord, b: AliasRecord): number =>
	compareText(canonicalKey(a.match), canonicalKey(b.match)) || compareText(a.id, b.id);

const FIELD_ORDER: readonly AliasMergeField[] = ["ids", "keep", "merchant", "envelope", "owner"];

const firstField = (
	errors: Readonly<Partial<Record<AliasMergeField, string>>>,
): AliasMergeField | undefined => FIELD_ORDER.find((field) => Object.keys(errors).includes(field));

// ---------------------------------------------------------------------------------------------------------------
// The form's starting values
// ---------------------------------------------------------------------------------------------------------------

/** The value most rows have; a tie goes to `prefer` when it is one of them, else to the smaller text. */
function mostCommon(values: readonly string[], prefer: string): string {
	const counts = new Map<string, number>();
	for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
	const top = Math.max(0, ...counts.values());
	const leaders = [...counts].flatMap(([value, n]) => (n === top ? [value] : []));
	return leaders.includes(prefer) ? prefer : (leaders.sort(compareText).at(0) ?? prefer);
}

/** The row whose Match is the shortest (fewest words, then fewest letters, then the table's order): the one that catches the others. */
function shortestMatch(rows: readonly AliasRecord[]): AliasRecord | undefined {
	return [...rows]
		.sort(
			(a, b) =>
				matchWords(a.match).length - matchWords(b.match).length ||
				matchKeyOf(a.match).length - matchKeyOf(b.match).length ||
				tableOrder(a, b),
		)
		.at(0);
}

/** The values the merge form starts with. */
export interface AliasMergeDefaults {
	readonly keepId: string;
	readonly merchant: string;
	readonly envelopeId: string;
	readonly owner: string;
}

/**
 * What the merge form starts with for the picked rows: keep the shortest Match, name it the name most rows already have (a tie goes
 * to the shorter name), and use the envelope and owner most rows already have (a tie goes to the kept row's). Rows that aren't in
 * the table are ignored; none left gives an empty form.
 */
export function aliasMergeDefaults(snapshot: AliasesSnapshot, ids: readonly string[]): AliasMergeDefaults {
	const rows = snapshot.aliases.filter((a) => ids.includes(a.id));
	const keep = shortestMatch(rows);
	if (keep === undefined) return { keepId: "", merchant: "", envelopeId: "", owner: "" };
	// Names are compared as a company would be (case, spaces and punctuation ignored); a group's shortest spelling is shown.
	const groups = new Map<string, string[]>();
	for (const row of rows)
		groups.set(canonicalKey(row.merchant), [...(groups.get(canonicalKey(row.merchant)) ?? []), row.merchant]);
	const lead = [...groups.values()].sort(
		(a, b) => b.length - a.length || (a.at(0)?.length ?? 0) - (b.at(0)?.length ?? 0),
	);
	const names = (lead.at(0) ?? []).sort((a, b) => a.length - b.length || compareText(a, b));
	return {
		keepId: keep.id,
		merchant: names.at(0) ?? keep.merchant,
		envelopeId: mostCommon(
			rows.map((r) => r.envelopeId ?? ""),
			keep.envelopeId ?? "",
		),
		owner: mostCommon(
			rows.map((r) => r.owner ?? ""),
			keep.owner ?? "",
		),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------------------------------------------

/** The label of a choice in words: `none` for no value, `gone` for one the list doesn't offer. */
export const labelOf = (
	choices: readonly AliasChoice[],
	value: string | undefined,
	none: string,
	gone: string,
): string => (value === undefined ? none : (choices.find((c) => c.value === value)?.label ?? gone));

/** What differs between a row as it is and as it will be, in words ("name Funko Pop becomes Funko, envelope ..."); empty when nothing does. */
function changesOf(snapshot: AliasesSnapshot, before: AliasRecord, after: AliasRecord): string {
	const bits: string[] = [];
	if (before.merchant !== after.merchant) bits.push(`name ${before.merchant} becomes ${after.merchant}`);
	if (before.match !== after.match) {
		const had = new Set(before.match.split(MATCH_SEPARATOR).map((t) => matchWords(t).join(" ")));
		const added = after.match
			.split(MATCH_SEPARATOR)
			.map((t) => t.trim())
			.filter((t) => !had.has(matchWords(t).join(" ")));
		bits.push(`match adds ${added.map((t) => `"${t}"`).join(", ")}`);
	}
	if (before.envelopeId !== after.envelopeId) {
		const was = labelOf(
			snapshot.envelopes,
			before.envelopeId,
			NO_ENVELOPE_LABEL,
			"An envelope that isn't offered here",
		);
		const now = labelOf(
			snapshot.envelopes,
			after.envelopeId,
			NO_ENVELOPE_LABEL,
			"An envelope that isn't offered here",
		);
		bits.push(`envelope ${was} becomes ${now}`);
	}
	if (before.owner !== after.owner) {
		const people = [HOUSEHOLD_CHOICE, ...snapshot.people];
		const was = labelOf(people, before.owner, NO_OWNER_LABEL, "Someone who isn't listed");
		const now = labelOf(people, after.owner, NO_OWNER_LABEL, "Someone who isn't listed");
		bits.push(`owner ${was} becomes ${now}`);
	}
	return bits.join(", ");
}

const sentenceOf = (bits: string): string => `${bits.charAt(0).toUpperCase()}${bits.slice(1)}.`;

/** Why a picked row that isn't removed stays. */
type StayReason = "chosen" | "card" | "reads";

const STAY_WORDS = (reason: StayReason): string => {
	switch (reason) {
		case "chosen":
			return "Stays, as you chose.";
		case "card":
			return "Stays: its Card payment setting is different.";
		case "reads":
			return "Stays: without it, another alias or a different row would read some lines differently.";
	}
};

/** One picked row of the preview: whether it is removed, kept or stays, and why, in words. */
function previewRow(
	row: AliasRecord,
	merge: {
		readonly changes: string;
		readonly keptBefore: AliasRecord;
		readonly keptAfter: AliasRecord;
		readonly removed: boolean;
		readonly brought: readonly string[];
		readonly reason: StayReason;
	},
): AliasMergeRow {
	const { changes, keptBefore } = merge;
	const base = { id: row.id, match: row.match };
	if (merge.removed) {
		// Moved when a spelling the kept Match did not catch is one of its spellings now: compared by words, never by the
		// letters of the text (a short spelling is not "moved" just because its letters sit inside a longer one).
		const keptKeys = aliasSpellingKeys(merge.keptAfter.match);
		const moved = merge.brought.filter((text) => keptKeys.includes(matchWords(text).join(" ")));
		const text =
			moved.length === 0
				? `Removed: "${keptBefore.match}" already catches these words.`
				: `Removed: its words move into the Match of "${keptBefore.match}".`;
		return { ...base, fate: "removed", text };
	}
	if (row.id === keptBefore.id) {
		const text = changes === "" ? "Kept as it is." : `Kept. ${sentenceOf(changes)}`;
		return { ...base, fate: "kept", text };
	}
	const why = STAY_WORDS(merge.reason);
	return { ...base, fate: "stays", text: changes === "" ? why : `${why} ${sentenceOf(changes)}` };
}

/** What is wrong with the merge form, by field. */
function formErrors(
	snapshot: AliasesSnapshot,
	input: AliasMergeInput,
	ids: readonly string[],
	picked: readonly AliasRecord[],
): Partial<Record<AliasMergeField, string>> {
	const errors: Partial<Record<AliasMergeField, string>> = {};
	if (ids.length < ALIAS_MERGE_MIN) errors.ids = `Pick at least ${String(ALIAS_MERGE_MIN)} aliases to merge.`;
	else if (ids.length > ALIAS_MERGE_MAX) {
		errors.ids = `Merge at most ${String(ALIAS_MERGE_MAX)} aliases at a time.`;
	} else if (picked.length !== ids.length)
		errors.ids = "One of these aliases is already gone. Read the list again.";
	if (!picked.some((a) => a.id === input.keepId))
		errors.keep = "Pick which of these aliases keeps its words.";

	const merchant = input.merchant.trim();
	const merchantWords = aliasMerchantProblem(snapshot, merchant);
	// One alias per place (MR-200): the merged name may be a picked row's, never one that is not in this merge.
	const outside =
		merchantWords === undefined
			? aliasNameClash(
					snapshot.aliases.filter((a) => !ids.includes(a.id)),
					merchant,
				)
			: undefined;
	if (merchantWords !== undefined) errors.merchant = merchantWords;
	else if (outside !== undefined) {
		errors.merchant = `There's already an alias called "${outside.merchant}" that isn't in this merge. Pick it too, or choose another name.`;
	}
	const envelopeWords = aliasEnvelopeProblem(snapshot, input.envelopeId);
	if (envelopeWords !== undefined) errors.envelope = envelopeWords;
	const ownerWords = aliasOwnerProblem(snapshot, input.owner);
	if (ownerWords !== undefined) errors.owner = ownerWords;
	return errors;
}

/**
 * Checks the merge against the table before anything is sent: at least two rows (and not too many) that are all in the table, a kept
 * row among them, a real name, and an envelope and owner the lists offer. A good merge comes back as the plan.
 */
export function aliasMergeCheck(snapshot: AliasesSnapshot, input: AliasMergeInput): AliasMergeCheck {
	const ids = [...new Set(input.ids)];
	const picked = snapshot.aliases.filter((a) => ids.includes(a.id));
	const keptBefore = picked.find((a) => a.id === input.keepId);
	const merchant = input.merchant.trim();
	const errors = formErrors(snapshot, input, ids, picked);
	const first = firstField(errors);
	if (first !== undefined || keptBefore === undefined) {
		return { ok: false, errors, first: first ?? "keep" };
	}

	// Which picked rows may go. A row goes when its Card payment flag is the same as the kept one's; the words of a row the kept
	// Match does not already catch are added to the kept Match as more spellings, so the one alias still catches them.
	const keptSpellings = matchPhrases(keptBefore.match);
	const spellingsOf = (row: AliasRecord): { readonly text: string; readonly words: string[] }[] =>
		row.match
			.split(MATCH_SEPARATOR)
			.map((text) => ({ text: text.trim(), words: matchWords(text) }))
			.filter((spelling) => spelling.words.length > 0);
	const uncovered = (row: AliasRecord): string[] =>
		spellingsOf(row)
			.filter((spelling) => !keptSpellings.some((kept) => wordsMatch(kept, spelling.words, false)))
			.map((spelling) => spelling.text);
	/** The kept row's Match once the rows in `removing` have joined it: its own spellings, then each joined row's new ones, once each. */
	const keptMatchWith = (removing: ReadonlySet<string>): string => {
		const texts = [
			...keptBefore.match
				.split(MATCH_SEPARATOR)
				.map((t) => t.trim())
				.filter((t) => t !== ""),
		];
		const seen = new Set(texts.map((t) => matchWords(t).join(" ")));
		for (const row of [...picked].sort(tableOrder)) {
			if (!removing.has(row.id)) continue;
			for (const text of uncovered(row)) {
				const key = matchWords(text).join(" ");
				if (seen.has(key)) continue;
				seen.add(key);
				texts.push(text);
			}
		}
		return texts.join(` ${MATCH_SEPARATOR} `);
	};
	const changedRow = (row: AliasRecord, match: string): AliasRecord => ({
		id: row.id,
		match,
		merchant,
		...(input.envelopeId === "" ? {} : { envelopeId: input.envelopeId }),
		...(input.owner === "" ? {} : { owner: input.owner }),
		...(row.cardPayment === undefined ? {} : { cardPayment: row.cardPayment }),
		notes: row.notes,
	});
	const afterOfWith = (removing: ReadonlySet<string>): Map<string, AliasRecord> =>
		new Map(
			picked.map((row) => [
				row.id,
				changedRow(row, row.id === keptBefore.id ? keptMatchWith(removing) : row.match),
			]),
		);
	const tableWithout = (removing: ReadonlySet<string>): AliasRecord[] => {
		const afterOf = afterOfWith(removing);
		return snapshot.aliases.flatMap((a) => (removing.has(a.id) ? [] : [afterOf.get(a.id) ?? a]));
	};

	const reasons = new Map<string, StayReason>();
	const candidates = new Set<string>();
	for (const row of picked) {
		if (row.id === keptBefore.id) continue;
		if (!input.removeCovered) reasons.set(row.id, "chosen");
		else if ((row.cardPayment === true) !== (keptBefore.cardPayment === true)) reasons.set(row.id, "card");
		else candidates.add(row.id);
	}
	// ... and the merged name still wins what they won. A row that fails stays, and the rest are checked again without it.
	const linesWon = (rows: readonly AliasRow[], text: string, cents: number) =>
		matchLine(text, cents, rows, snapshot.movements, snapshot.words);
	const beforeRows = aliasRowsInUse(snapshot);
	const wonBefore = snapshot.lines.map((line) => {
		const read = linesWon(beforeRows, line.text, line.amountCents);
		return read.kind === "merchant" && read.tied === undefined
			? beforeRows.find((r) => r === read.alias)?.id
			: undefined;
	});
	const removing = new Set(candidates);
	for (;;) {
		const table = tableWithout(removing);
		const rows = aliasRowsInUse({ ...snapshot, aliases: table });
		const group = new Set(picked.map((p) => p.id).filter((id) => !removing.has(id)));
		/** A read that ends in the merged rows, or in a money movement (which wins whatever the aliases say, before and after). */
		const stillGroup = (read: ReturnType<typeof linesWon>): boolean =>
			read.kind === "movement" ||
			(read.tied === undefined && group.has(rows.find((r) => r === read.alias)?.id ?? ""));
		const failing = [...removing].filter((id) => {
			const row = picked.find((p) => p.id === id);
			if (row === undefined) return false;
			// Its own words, read as a bank line going out and coming in.
			if (!stillGroup(linesWon(rows, row.match, -1)) || !stillGroup(linesWon(rows, row.match, 1)))
				return true;
			// Every recent line it won.
			return snapshot.lines.some(
				(line, i) => wonBefore.at(i) === id && !stillGroup(linesWon(rows, line.text, line.amountCents)),
			);
		});
		if (failing.length === 0) break;
		for (const id of failing) {
			removing.delete(id);
			reasons.set(id, "reads");
		}
	}

	const afterOf = afterOfWith(removing);
	const keptAfter = afterOf.get(keptBefore.id) ?? changedRow(keptBefore, keptBefore.match);
	if (keptAfter.match.length > ALIAS_MAX_MATCH_ALL) {
		return {
			ok: false,
			errors: {
				ids: `Their words would not fit in one Match (at most ${String(ALIAS_MAX_MATCH_ALL)} characters). Merge fewer aliases, or keep some of them.`,
			},
			first: "ids",
		};
	}
	const table = tableWithout(removing);
	const survivors = [
		keptAfter,
		...picked
			.filter((row) => row.id !== keptBefore.id && !removing.has(row.id))
			.sort(tableOrder)
			.flatMap((row) => afterOf.get(row.id) ?? []),
	];
	const rows = [...picked].sort(tableOrder).map((row) => {
		const after = afterOf.get(row.id) ?? changedRow(row, row.match);
		return previewRow(row, {
			changes: changesOf(snapshot, row, after),
			keptBefore,
			removed: removing.has(row.id),
			// The spellings the removed row brings to the kept Match.
			brought: uncovered(row),
			keptAfter,
			reason: reasons.get(row.id) ?? "chosen",
		});
	});

	const removedIds = [...removing];
	const changed = picked.filter(
		(row) => !removing.has(row.id) && changesOf(snapshot, row, afterOf.get(row.id) ?? row) !== "",
	).length;
	if (changed === 0 && removedIds.length === 0) {
		return {
			ok: false,
			errors: {
				ids: "These aliases already say the same thing, and none can be removed. There is nothing to merge.",
			},
			first: "ids",
		};
	}
	const already = ids.length - removedIds.length - changed;
	const parts = [
		...(removedIds.length > 0 ? [`${String(removedIds.length)} removed`] : []),
		...(changed > 0 ? [`${String(changed)} changed`] : []),
		...(already > 0 ? [`${String(already)} already right`] : []),
	];
	const request: AliasMergeRequest = {
		ids,
		keepId: keptBefore.id,
		merchant,
		...(input.envelopeId === "" ? {} : { envelopeId: input.envelopeId }),
		...(input.owner === "" ? {} : { owner: input.owner }),
		removeCovered: input.removeCovered,
	};
	return {
		ok: true,
		plan: {
			request,
			kept: keptAfter,
			survivors,
			removedIds,
			table,
			rows,
			summary: `${plural(ids.length, "alias", "aliases")} become${ids.length === 1 ? "s" : ""} ${merchant}: ${parts.join(", ")}.`,
			changed,
		},
	};
}

/**
 * "Also apply to N earlier entries?" for a merge (MR-123 for the group): the entries the merged rows now win (the removed rows'
 * entries included, since the kept row catches their words) that would take the new name, envelope and owner. The same plan as a
 * single alias's, read on the table as the merge leaves it, with the whole group counting as the one alias.
 */
export function aliasMergeApplyPlan(
	input: Omit<AliasApplyInput, "before" | "after" | "group"> & { readonly plan: AliasMergePlan },
): AliasApplyPlan {
	const { plan, snapshot, ...rest } = input;
	return aliasApplyPlan({
		...rest,
		snapshot: { ...snapshot, aliases: plan.table },
		after: plan.kept,
		group: plan.survivors.filter((row) => row.id !== plan.kept.id),
	});
}
