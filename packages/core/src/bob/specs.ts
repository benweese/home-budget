/**
 * The tool catalog: what each tool is for, who may use it and which snapshot it reads. The model is told only the tools its
 * asker's role may use (`toolsForRole`), and the tools check the role again when they run.
 */

import { TAX_PLACES } from "../sales-tax-places.ts";
import type { BobNeed, BobRole, BobToolName } from "./types.ts";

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

const BOTH = ["admin", "member"] as const satisfies readonly BobRole[];
const ADMIN = ["admin"] as const satisfies readonly BobRole[];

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
		roles: ADMIN,
		need: "dashboard",
		explain: true,
	},
	{
		name: "funds",
		summary: "Each fund's balance and what savings owes checking for it.",
		roles: ADMIN,
		need: "partner",
		explain: true,
	},
	{
		name: "upcoming",
		summary: "The bills and paydays coming in the next 30 days.",
		roles: ADMIN,
		need: "recurring",
		explain: true,
	},
	{
		name: "explain_low_point",
		summary: "Why the tightest day is as low as it is: the paydays and the biggest charges before it.",
		roles: ADMIN,
		need: "dashboard",
		explain: true,
	},
];

/** The tool's spec; every name has one. */
export function bobToolSpec(name: BobToolName): BobToolSpec {
	const spec = BOB_TOOLS.find((s) => s.name === name);
	if (spec === undefined) throw new RangeError(`No tool called ${name}`);
	return spec;
}

/** The tools a role may use: the admin gets all of them; the member only what Partner's page shows. */
export function bobToolsForRole(role: BobRole): readonly BobToolSpec[] {
	return BOB_TOOLS.filter((spec) => spec.roles.includes(role));
}

/** Whether a role may use a tool. */
export const bobRoleMayUse = (role: BobRole, name: BobToolName): boolean =>
	bobToolSpec(name).roles.includes(role);
