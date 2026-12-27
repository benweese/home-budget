/**
 * "Always put X in Y?": the offer that follows a fix. When the admin moves a charge to another envelope (the Ledger's edit
 * form, or Find and fix), the household may want every later charge from that merchant to go there too. This is the one pure
 * decision (offer / change / nothing, and why); the page only draws it and writes the alias through the Aliases page's own save
 * (so one alias per place, MR-200, and the admin-only rule both hold).
 *
 * - **Offer**: no alias reads the merchant, so offer one new alias (its Match is the merchant's name) with the chosen envelope.
 * - **Change**: an alias already reads it, with another envelope (or none): offer to change that alias's envelope. The row is
 *   written back whole (`aliasRowWrite`), so its Match, owner and notes stay and no second alias is made.
 * - **Nothing**: said with a `why` for tests and docs; the page says nothing at all (never nag).
 *
 * Only the admin can write aliases (the server refuses a Member), so a Member's answer is always nothing. A Private line never
 * makes a rule (alias names are household-visible), nor does an envelope an alias may not name (another person's private one).
 */

import {
	aliasFormCheck,
	aliasNameClash,
	aliasRowsInUse,
	aliasRowWrite,
	type AliasRecord,
	type AliasSaveRequest,
	type AliasesSnapshot,
} from "./aliases-page.ts";
import { matchLine } from "./matching.ts";
import { stripNoteTags } from "./tags.ts";

/** Accepts the offer of a new rule (MR-326). */
export const RULE_YES = "Yes, always";
/** Accepts changing an existing rule's envelope. */
export const RULE_CHANGE_YES = "Yes, change it";
/** Declines: only this line moves. */
export const RULE_ONCE = "Just this once";
/** The checkbox that also applies the rule to earlier entries (MR-123). */
export const RULE_APPLY_LABEL = "Also apply to earlier entries";
/** Help under that checkbox. */
export const RULE_APPLY_HINT =
	"Earlier entries it would change get the new envelope, as on the Aliases page. Off unless you tick it.";

/** Why there is no offer. */
export type RuleNothingWhy =
	| "member"
	| "no-table"
	| "private-line"
	| "not-money-out"
	| "renamed"
	| "no-name"
	| "no-change"
	| "no-envelope"
	| "private-envelope"
	| "movement"
	| "tied"
	| "same-rule"
	| "blocked";

/** What to ask after a fix (MR-326): a new rule, a changed one, or nothing and why. */
export type RuleFromFix =
	| {
			readonly kind: "offer";
			readonly merchant: string;
			readonly envelopeId: string;
			readonly envelopeLabel: string;
			readonly question: string;
			readonly yesLabel: string;
			readonly onceLabel: string;
			readonly applyLabel: string;
			readonly applyHint: string;
			readonly request: AliasSaveRequest;
	  }
	| {
			readonly kind: "change";
			readonly aliasId: string;
			readonly merchant: string;
			readonly envelopeId: string;
			readonly envelopeLabel: string;
			readonly fromLabel: string;
			readonly question: string;
			readonly yesLabel: string;
			readonly onceLabel: string;
			readonly applyLabel: string;
			readonly applyHint: string;
			readonly request: AliasSaveRequest;
	  }
	| { readonly kind: "nothing"; readonly why: RuleNothingWhy; readonly message?: string };

/** The facts of the move that decides whether to offer a rule. */
export interface RuleFromFixInput {
	readonly role: "admin" | "member";
	/** The line's name as saved (its note; `#tags` are ignored). */
	readonly merchant: string;
	/** The name was changed in the same save: the rename offer owns that, so no rule is offered. */
	readonly renamed: boolean;
	/** Where the line was ("" = none) and where it is now. */
	readonly fromEnvelopeId: string;
	readonly toEnvelopeId: string;
	readonly moneyOut: boolean;
	/** The line is Private. */
	readonly private: boolean;
	/** The Aliases table (admin only); none = it could not be read. */
	readonly table: AliasesSnapshot | undefined;
}

const nothing = (why: RuleNothingWhy, message?: string): RuleFromFix =>
	message === undefined ? { kind: "nothing", why } : { kind: "nothing", why, message };

const labelOf = (table: AliasesSnapshot, id: string | undefined): string =>
	id === undefined || id === ""
		? "no envelope"
		: (table.envelopes.find((e) => e.value === id)?.label ?? "another envelope");

/** The alias that reads this merchant: the winner of `matchLine`, else the one that has the name. Undefined = none; "tied" = unclear. */
function readingAlias(
	table: AliasesSnapshot,
	merchant: string,
): AliasRecord | "tied" | "movement" | undefined {
	const rows = aliasRowsInUse(table);
	const read = matchLine(merchant, -1, rows, table.movements, table.words);
	if (read.kind === "movement") return "movement";
	if (read.alias !== undefined) {
		if (read.tied !== undefined) return "tied";
		const won = read.alias;
		const row = table.aliases.find((a) => a.match === won.match && a.merchant === won.merchant);
		if (row !== undefined) return row;
	}
	return aliasNameClash(table.aliases, merchant);
}

/** What to offer after a charge was put in another envelope. */
export function ruleFromFix(input: RuleFromFixInput): RuleFromFix {
	const { table } = input;
	if (input.role !== "admin") return nothing("member");
	if (table === undefined) return nothing("no-table");
	if (input.private) return nothing("private-line");
	if (!input.moneyOut) return nothing("not-money-out");
	if (input.renamed) return nothing("renamed");
	const merchant = stripNoteTags(input.merchant);
	if (merchant === "") return nothing("no-name");
	if (input.toEnvelopeId === input.fromEnvelopeId) return nothing("no-change");
	if (input.toEnvelopeId === "") return nothing("no-envelope");
	const envelope = table.envelopes.find((e) => e.value === input.toEnvelopeId);
	if (envelope === undefined) return nothing("private-envelope");

	const target = readingAlias(table, merchant);
	if (target === "movement") return nothing("movement");
	if (target === "tied") return nothing("tied");
	const parts = {
		applyLabel: RULE_APPLY_LABEL,
		applyHint: RULE_APPLY_HINT,
		onceLabel: RULE_ONCE,
	};
	if (target === undefined) {
		const checked = aliasFormCheck(table, {
			match: merchant,
			merchant,
			envelopeId: envelope.value,
			owner: "",
			cardPayment: false,
			notes: "",
		});
		if (!checked.ok) return nothing("blocked", checked.errors[checked.first]);
		return {
			kind: "offer",
			merchant,
			envelopeId: envelope.value,
			envelopeLabel: envelope.label,
			question: `Always put ${merchant} in ${envelope.label}?`,
			yesLabel: RULE_YES,
			request: checked.request,
			...parts,
		};
	}
	if ((target.envelopeId ?? "") === envelope.value) return nothing("same-rule");
	const checked = aliasFormCheck(table, {
		id: target.id,
		match: target.match,
		merchant: target.merchant,
		envelopeId: envelope.value,
		owner: target.owner ?? "",
		cardPayment: target.cardPayment === true,
		notes: target.notes,
	});
	if (!checked.ok) return nothing("blocked", checked.errors[checked.first]);
	const fromLabel = labelOf(table, target.envelopeId);
	return {
		kind: "change",
		aliasId: target.id,
		merchant: target.merchant,
		envelopeId: envelope.value,
		envelopeLabel: envelope.label,
		fromLabel,
		question: `Change the rule for ${target.merchant} from ${fromLabel} to ${envelope.label}?`,
		yesLabel: RULE_CHANGE_YES,
		// The row as it is with only its envelope changed: every field it has is written back.
		request: { ...aliasRowWrite(target, { match: checked.request.match }), envelopeId: envelope.value },
		...parts,
	};
}

/**
 * Find and fix moves many lines at once: a rule is offered only when every line that changes has the one name (the same place,
 * however it is spelled) and none of them is Private. The name to offer for, or undefined.
 */
export function bulkRuleMerchant(
	lines: readonly { readonly name: string; readonly private?: boolean }[],
): string | undefined {
	const first = lines.at(0);
	if (first === undefined) return undefined;
	const key = (name: string): string =>
		stripNoteTags(name)
			.toLowerCase()
			.replace(/[^a-z0-9]/g, "");
	const name = stripNoteTags(first.name);
	if (name === "" || key(name) === "") return undefined;
	return lines.every((l) => l.private !== true && key(l.name) === key(name)) ? name : undefined;
}

/** What the offer says once answered, in words. */
export function ruleDoneWords(
	offer: Extract<RuleFromFix, { kind: "offer" | "change" }>,
	applied?: string,
): string {
	const base =
		offer.kind === "offer"
			? `Done. Later charges from ${offer.merchant} go to ${offer.envelopeLabel}.`
			: `Done. ${offer.merchant} now goes to ${offer.envelopeLabel}.`;
	return applied === undefined || applied === "" ? base : `${base} ${applied}`;
}

/** What is said after declining. */
export const ruleOnceWords = (merchant: string): string => `Okay, just this once. No rule for ${merchant}.`;

/** What ticking "Also apply to earlier entries" shows before Yes: the Aliases page's own count, in a sentence. */
export function ruleApplyWords(count: number, capWords = ""): string {
	const base =
		count === 0
			? "No earlier entries would change."
			: `${String(count)} earlier ${count === 1 ? "entry" : "entries"} would change.`;
	return capWords === "" ? base : `${base} ${capWords}`;
}
