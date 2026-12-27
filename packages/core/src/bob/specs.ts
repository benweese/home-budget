/**
 * The tool catalog: what each tool is for, who may use it and which snapshot it reads. The model is told only the tools its
 * asker's role may use (`toolsForRole`), and the tools check the role again when they run.
 */

import { FLAG_RULES } from "../flags/types.ts";
import { TAX_PLACES } from "../sales-tax-places.ts";
import { BOB_TAX_TOPICS, BOB_YEAR_TOPICS, type BobNeed, type BobRole, type BobToolName } from "./types.ts";

/** One tool: what the model is told about it, who may use it and what it reads. */
export interface BobToolSpec {
	readonly name: BobToolName;
	/** One line for the model: what the tool tells. */
	readonly summary: string;
	/** The arguments, for the model; none when the tool takes none. */
	readonly args?: string;
	readonly roles: readonly BobRole[];
	/** The smallest snapshot that serves the tool. */
	readonly need: BobNeed;
	/** False when the tool's own words are the answer: the model never rewrites them (a verdict is never reworded). */
	readonly explain: boolean;
}

/** Every tool is for both people today (the owner's rule: "let her have all the Bob questions"); a tool that must stay the admin's says `["admin"]`. */
const BOTH = ["admin", "member"] as const satisfies readonly BobRole[];

/** The catalog of every tool Bob can run. */
export const BOB_TOOLS: readonly BobToolSpec[] = [
	{
		name: "can_i_spend",
		summary:
			"Runs the app's own spend check for a purchase and reports what it says (yes, ask, no). Bob never decides.",
		args: `"amount": the dollars in the question as written, like "12.50" (required); "envelope": an envelope name, only if the question names one; "date": "today", "tomorrow" or YYYY-MM-DD, only if the question says when; "tax": "none", only if the question says there is no sales tax on it; "place": one of ${TAX_PLACES.map((p) => p.id).join(", ")}, only if the question says where it is bought (in Omaha, at Sioux Falls)`,
		roles: BOTH,
		need: "partner",
		explain: false,
	},
	{
		name: "envelopes",
		summary: "What is left in each envelope this week, and in each open custom envelope.",
		roles: BOTH,
		need: "partner",
		explain: true,
	},
	{
		name: "next_payday",
		summary: "The next payday and what it brings in.",
		roles: BOTH,
		need: "partner",
		explain: true,
	},
	{
		name: "balances",
		summary: "Checking today, the tightest day coming, the next payday and the verdict.",
		roles: BOTH,
		need: "dashboard",
		explain: true,
	},
	{
		name: "funds",
		summary:
			"Each fund's balance, what savings owes checking for it and, when it has a goal, whether it is on track.",
		roles: BOTH,
		need: "partner",
		explain: true,
	},
	{
		name: "subscriptions",
		summary:
			"The running subscriptions, what they cost a month and a year, and which went up in the last 12 months.",
		roles: BOTH,
		need: "recurring",
		explain: true,
	},
	{
		name: "upcoming",
		summary: "The bills and paydays coming in the next 30 days.",
		roles: BOTH,
		need: "recurring",
		explain: true,
	},
	{
		name: "week_ahead",
		summary:
			"The bills due in the next 7 days (today and six more), what they come to, the day each falls on and the lowest balance of the week.",
		roles: BOTH,
		need: "partner",
		explain: true,
	},
	{
		name: "explain_low_point",
		summary: "Why the tightest day is as low as it is: the paydays and the biggest charges before it.",
		roles: BOTH,
		need: "dashboard",
		explain: true,
	},
	{
		name: "insights",
		summary:
			"Where the money is going: this month against last month, the envelopes and stores that took the most, and the months in a row (the dashboard's Insights).",
		roles: BOTH,
		need: "insights",
		// Store names come from the household's own bank lines, so these words are the answer and no model reads them.
		explain: false,
	},
	{
		name: "flags",
		summary: "The warning flags that are open now, highest first, each with its day and why.",
		roles: BOTH,
		need: "flags",
		explain: false,
	},
	{
		name: "explain_flag",
		summary:
			"Why a warning flag is raised: which rule fired, the numbers it compared, and what would clear it. Says the highest flag unless a day or a kind is named.",
		args: `"date": "today", "yesterday", YYYY-MM-DD or MM-DD, only if the question names a day; "rule": one of ${FLAG_RULES.join(", ")}, only if the question says which kind of flag`,
		roles: BOTH,
		need: "flags",
		explain: false,
	},
	{
		name: "year_review",
		summary:
			"The year in review (the Year in review page and dashboard card): what was spent this year, the true hourly cost, the leak finder, subscriptions over a year, the runway, paycheck drift, envelope honesty, the best and worst weeks and what the funds saved.",
		args: `"insight": one of ${BOB_YEAR_TOPICS.join(", ")}, only if the question names one; left out it is the year in a few lines`,
		roles: BOTH,
		need: "year_review",
		// Each sentence is made by core from the household's own figures (store names come from bank lines), so no model rewords them.
		explain: false,
	},
	{
		name: "taxes",
		summary:
			"The Taxes page: how this year's tax forms are coming along, which forms are still missing, what the return came to (a refund or an amount owed) and the tax reminders. Never the numbers on a form.",
		args: `"topic": one of ${BOB_TAX_TOPICS.join(", ")}, only if the question names one; left out it is the year in a few lines`,
		roles: BOTH,
		need: "taxes",
		// A form's name is typed by the household (an employer, a lender), so no model rewords these sentences.
		explain: false,
	},
];

/** The tool's spec; every name has one. `catalog` is only for tests that make a tool the admin's alone. */
export function bobToolSpec(name: BobToolName, catalog: readonly BobToolSpec[] = BOB_TOOLS): BobToolSpec {
	const spec = catalog.find((s) => s.name === name);
	if (spec === undefined) throw new RangeError(`No tool called ${name}`);
	return spec;
}

/** The tools a role may use (`catalog` is only for tests). Both people get every tool today. */
export function bobToolsForRole(
	role: BobRole,
	catalog: readonly BobToolSpec[] = BOB_TOOLS,
): readonly BobToolSpec[] {
	return catalog.filter((spec) => spec.roles.includes(role));
}

/** Whether a role may use a tool. */
export const bobRoleMayUse = (
	role: BobRole,
	name: BobToolName,
	catalog: readonly BobToolSpec[] = BOB_TOOLS,
): boolean => bobToolSpec(name, catalog).roles.includes(role);
