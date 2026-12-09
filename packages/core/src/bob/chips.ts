/**
 * Chips: Bob's suggested questions. Each one is a fixed question mapped straight to a tool call, so answering a chip never
 * calls a model (zero neurons) and gives the same words every time. The public demo answers chips only.
 */

import { factsAnswer } from "./facts.ts";
import { runBobTool } from "./tools.ts";
import type { BobAnswer, BobAsker, BobRole, BobSnapshots, BobToolCall } from "./types.ts";

export interface BobChip {
	readonly id: string;
	/** The question as the chip shows it. */
	readonly label: string;
	readonly roles: readonly BobRole[];
	readonly call: BobToolCall;
}

const BOTH = ["admin", "member"] as const satisfies readonly BobRole[];
const ADMIN = ["admin"] as const satisfies readonly BobRole[];

export const BOB_CHIPS: readonly BobChip[] = [
	{ id: "checking-today", label: "How much is in checking today?", roles: ADMIN, call: { tool: "balances" } },
	{
		id: "tightest-day",
		label: "Why is the tightest day so low?",
		roles: ADMIN,
		call: { tool: "explain_low_point" },
	},
	{ id: "next-payday", label: "When is the next payday?", roles: BOTH, call: { tool: "next_payday" } },
	{ id: "left-this-week", label: "What is left in each envelope?", roles: BOTH, call: { tool: "envelopes" } },
	{ id: "funds", label: "How are the funds doing?", roles: ADMIN, call: { tool: "funds" } },
	{ id: "bills-coming", label: "What bills are coming up?", roles: ADMIN, call: { tool: "upcoming" } },
];

/** The chips a role is offered, in order. */
export const bobChipsFor = (role: BobRole): readonly BobChip[] =>
	BOB_CHIPS.filter((chip) => chip.roles.includes(role));

export const BOB_NO_SUCH_CHIP = "I don't know that suggestion. Pick one from the list.";
export const BOB_CHIP_NOT_FOR_YOU = "That suggestion isn't available to you.";
export const BOB_NO_NUMBERS_WORDS = "I can't read the numbers right now. Try again in a little while.";

/**
 * The answer to a chip, from facts alone (`factsAnswer`): no model. An unknown chip, or one the role isn't offered, is
 * refused or unavailable in fixed words; so is a snapshot that isn't the asker's or isn't there. Never throws on those.
 */
export function answerChip(
	chipId: string,
	snapshots: BobSnapshots,
	now: Date,
	asker: BobAsker,
): Extract<BobAnswer, { kind: "answer" | "refused" | "unavailable" }> {
	const chip = BOB_CHIPS.find((candidate) => candidate.id === chipId);
	if (chip === undefined) return { kind: "unavailable", text: BOB_NO_SUCH_CHIP };
	if (!chip.roles.includes(asker.role)) {
		return { kind: "refused", text: BOB_CHIP_NOT_FOR_YOU };
	}
	const result = runBobTool(chip.call, snapshots, now, asker);
	return result.ok ? factsAnswer(result.facts) : { kind: "unavailable", text: BOB_NO_NUMBERS_WORDS };
}
