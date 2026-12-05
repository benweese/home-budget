/**
 * The review list printed after every import run: what in the history needs a person's eye. Nothing here is fixed
 * or guessed; each item says where it is and what looks wrong. It reuses the cleanup rules (canonical merchants:
 * what resolves to nothing, or to a suspect name such as a lone "and") and the note-tag reader (look-alike tags,
 * splits that don't add up, two owner tags on one entry).
 */

import { canonicalizeAll, type CleanupGroup } from "../merchants.ts";
import type { BankItem } from "../reconcile.ts";
import { formatMoney } from "../format.ts";
import { isBankFileEntry } from "./history.ts";
import { bankWordsOf, type HouseholdFacts, type ImportPlan, type PlanEntry } from "./plan.ts";

export interface ReviewItem {
	readonly where: string;
	readonly text: string;
}

export interface ReviewSection {
	readonly id:
		| "look-alike-tags"
		| "bad-splits"
		| "owner-tags"
		| "unknown-names"
		| "bank-lines"
		| "movements"
		| "no-note"
		| "other";
	readonly title: string;
	readonly items: readonly ReviewItem[];
}

export interface ReviewList {
	readonly sections: readonly ReviewSection[];
	readonly total: number;
	/** The cleanup groups, for anything that wants them whole. */
	readonly cleanup: readonly CleanupGroup[];
}

/** Words that suggest money moving between the household's own pots, whatever the household calls them. */
const MOVEMENT_HINTS = /\b(mortgage|mortage|savings?|trust|overdraft|loan|allowance|borrow(ed)?|transfer)\b/i;

const where = (e: PlanEntry): string => `${e.tab} ${e.address} (${e.date})`;

const say = (e: PlanEntry): string => `${formatMoney(e.cents)} "${e.note}"`;

export function reviewList(
	plan: ImportPlan,
	household: HouseholdFacts,
	bankLines: readonly BankItem[] = [],
): ReviewList {
	const lookAlikes: ReviewItem[] = [];
	const splits: ReviewItem[] = [];
	const owners: ReviewItem[] = [];
	const noNote: ReviewItem[] = [];
	const movements: ReviewItem[] = [];
	// The bank file's own entries come from the bank lines, which are reviewed below: never twice.
	const sheetEntries = plan.entries.filter((e) => !isBankFileEntry(e));
	for (const e of sheetEntries) {
		for (const l of e.tags.lookAlikes)
			lookAlikes.push({ where: where(e), text: `${say(e)}: ${l.text} looks like ${l.suggestion}` });
		for (const p of e.tags.splitProblems) splits.push({ where: where(e), text: `${say(e)}: ${p}` });
		for (const p of e.tags.ownerProblems) owners.push({ where: where(e), text: `${say(e)}: ${p}` });
		if (e.note.trim() === "") noNote.push({ where: where(e), text: `${formatMoney(e.cents)} has no note` });
		if (
			e.movementKind === undefined &&
			e.note !== "" &&
			MOVEMENT_HINTS.test(e.note) &&
			!e.resolution.resolved
		) {
			movements.push({
				where: where(e),
				text: `${say(e)} reads like money moving between pots but no Money movements row matches it`,
			});
		}
	}

	const canon = canonicalizeAll(
		bankLines.map((b) => ({ id: b.id, amountCents: b.amountCents, description: b.description })),
		// An entry that carries a recurring item's name is known by that name.
		sheetEntries
			.filter((e) => e.recurringSeq === undefined)
			.map((e) => ({ id: String(e.seq), amountCents: e.cents, note: e.note })),
		plan.aliasRows,
		plan.movements,
		{
			words: bankWordsOf(household),
			...(household.mortgageWords ? { mortgageWords: household.mortgageWords } : {}),
		},
	);
	const names: ReviewItem[] = [];
	const bank: ReviewItem[] = [];
	const reasonText = (g: CleanupGroup): string => {
		switch (g.reason) {
			case "suspect-name":
				return `"${g.name}" isn't a usable merchant name (${g.problem ?? "suspect"})${g.resolvedTo ? `; an alias gives "${g.resolvedTo}"` : ""}`;
			case "boilerplate":
				return `"${g.name}" is only the bank's own words`;
			case "ambiguous-alias":
				return `"${g.name}" fits aliases for different merchants (${(g.candidates ?? []).join(", ")})`;
			default:
				return `"${g.name}" matches no known merchant`;
		}
	};
	for (const g of canon.cleanupList) {
		const first = sheetEntries.find((e) => g.entryIds.includes(String(e.seq)));
		const loc = first ? where(first) : "bank lines";
		const item = {
			where: loc,
			text: `${reasonText(g)} (${String(g.count)} time${g.count === 1 ? "" : "s"})`,
		};
		if (g.entryIds.length > 0) names.push(item);
		if (g.bankLineIds.length > 0) bank.push({ where: "bank lines", text: item.text });
	}

	const other: ReviewItem[] = [];
	for (const [rgb, n] of plan.otherFills)
		other.push({
			where: "month tabs",
			text: `${String(n)} cell${n === 1 ? " has" : "s have"} a fill colour (${rgb}) that is neither cleared nor changed; the import ignored it`,
		});
	for (const tab of new Set(plan.threadCells.map((c) => c.tab))) {
		const cells = plan.threadCells.filter((c) => c.tab === tab);
		const shown = cells.slice(0, 10).map((c) => c.address);
		other.push({
			where: tab,
			text: `${String(cells.length)} cell${cells.length === 1 ? " holds" : "s hold"} a comment thread (${shown.join(", ")}${cells.length > shown.length ? ", …" : ""}): it was not read as the entry's note, because a thread holds other people's words. Resolve or delete it in the Sheet if you want it gone`,
		});
	}
	for (const p of plan.tagAliasProblems) other.push({ where: "household file", text: p });
	for (const r of plan.recurring)
		if (r.kindGuessed)
			other.push({
				where: `Recurring row ${String(r.row)}`,
				text: `"${r.name}" has no Kind: loaded as ${r.kind}`,
			});
	for (const u of plan.unreadableTabs) other.push({ where: u.tab, text: `couldn't be read: ${u.reason}` });

	const sections: ReviewSection[] = [
		{
			id: "look-alike-tags",
			title: "Tags that look like a known tag (kept as plain note text)",
			items: lookAlikes,
		},
		{
			id: "bad-splits",
			title: "Splits that don't work out (no envelope set; the note is kept)",
			items: splits,
		},
		{
			id: "owner-tags",
			title: "Owner tag problems, such as two owners on one entry (the owner is the household until fixed)",
			items: owners,
		},
		{ id: "unknown-names", title: "Notes that match no known merchant, or a suspect name", items: names },
		{ id: "bank-lines", title: "Bank lines that match no known merchant, or a suspect name", items: bank },
		{ id: "movements", title: "Notes that read like money movements but no row matches", items: movements },
		{ id: "no-note", title: "Amounts with no note", items: noNote },
		{ id: "other", title: "Other things to look at", items: other },
	];
	return { sections, total: sections.reduce((n, s) => n + s.items.length, 0), cleanup: canon.cleanupList };
}
