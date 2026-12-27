/**
 * Chips: Bob's suggested questions. Each one is a fixed question mapped straight to a tool call, or to fixed words (the savings
 * chip: a plan needs a price the chip can't hold), so answering a chip never calls a model (zero neurons) and gives the same words
 * every time. A typed question that is one of a chip's own wordings (`also`, matched by `bobChipFor`) gets the same answer, so a
 * person who never looks at the chips still reaches it without the model. The public demo answers chips only.
 */

import { factsAnswer } from "./facts.ts";
import { runBobTool } from "./tools.ts";
import type { BobAnswer, BobAsker, BobRole, BobSnapshots, BobToolCall, BobToolName } from "./types.ts";

/** What a chip does: read one tool's facts (`call`), or say fixed words (`say`; no household name or figure, only an example). */
export type BobChipAction = { readonly call: BobToolCall } | { readonly say: string };

/**
 * One of Bob's suggested questions: the wordings that match it and the tool call or fixed answer behind it, so no model
 * is needed.
 */
export type BobChip = {
	readonly id: string;
	/** The question as the chip shows it. */
	readonly label: string;
	/** Other ways to ask the same thing, no digits (`bobChipFor` reads them as it reads the label: case, marks and politeness don't count). */
	readonly also: readonly string[];
	readonly roles: readonly BobRole[];
} & BobChipAction;

/** The tool a chip reads, or none for a chip that only says its words (it needs no snapshot). */
export const bobChipTool = (chip: BobChip): BobToolName | undefined =>
	"call" in chip ? chip.call.tool : undefined;

/**
 * The savings chip's words. It can't take a price, so it says how to ask: a typed request like the example is read by core's own
 * patterns (`parseBobAct`, no model) into a few ways to save, which wait for Confirm. A test reads the example.
 */
export const BOB_SAVINGS_EXAMPLE = "I want to buy a laptop for $400 by June 30";
/** The savings chip's fixed answer. */
export const BOB_SAVINGS_WORDS = [
	"Tell me what you want to save for, what it costs and, if you have one, the day you want it by.",
	`For example: ${BOB_SAVINGS_EXAMPLE}.`,
	"I'll show a few ways to save for it, worked out from your paychecks and what's already set aside. Nothing is saved until you confirm.",
	"Add the word private if only you should see the plan.",
].join("\n");

/** Every chip is for both people today; a chip for a tool that is the admin's alone would say `["admin"]`. */
const BOTH = ["admin", "member"] as const satisfies readonly BobRole[];

/** The suggested questions Bob offers, in the order shown. */
export const BOB_CHIPS: readonly BobChip[] = [
	{
		id: "checking-today",
		label: "How much is in checking today?",
		also: [
			"How much is in checking?",
			"How much is in checking right now?",
			"How much is in the checking account?",
			"How much is in the checking account today?",
			"How much is in our checking account?",
			"How much money is in checking?",
			"How much money do we have today?",
			"How much money do we have right now?",
			"How much do we have in checking?",
			"How much do we have in checking today?",
			"How much is in the bank?",
			"How much is in the bank today?",
			"What is in checking?",
			"What is the checking balance?",
			"What is my checking balance?",
			"What is our checking balance?",
			"What is the checking balance today?",
			"What is the balance today?",
			"Checking balance",
			"Checking balance today",
		],
		roles: BOTH,
		call: { tool: "balances" },
	},
	{
		id: "tightest-day",
		label: "Why is the tightest day so low?",
		also: [
			"Why is the lowest day so low?",
			"Why is the low point so low?",
			"Why is the tightest day coming so low?",
			"Why is our tightest day so low?",
			"What is the tightest day?",
			"What is the low point?",
			"What is the lowest point coming up?",
			"When is the tightest day?",
			"When is our tightest day?",
			"When is the tightest day coming?",
			"When is the lowest point?",
			"When is the low point?",
			"When are we tightest?",
			"When is money tightest?",
			"Explain the tightest day",
			"Explain the low point",
		],
		roles: BOTH,
		call: { tool: "explain_low_point" },
	},
	{
		id: "next-payday",
		label: "When is the next payday?",
		also: [
			"When is payday?",
			"When is next payday?",
			"When is the next pay day?",
			"When is the next paycheck?",
			"When is my next paycheck?",
			"When is our next paycheck?",
			"When does the next paycheck come?",
			"When does the next paycheck come in?",
			"When do we get paid?",
			"When do we get paid next?",
			"When do we next get paid?",
			"How long until payday?",
			"Next payday",
			"Next paycheck",
		],
		roles: BOTH,
		call: { tool: "next_payday" },
	},
	{
		id: "left-this-week",
		label: "What is left in each envelope?",
		also: [
			"What is left in the envelopes?",
			"What is left in my envelopes?",
			"What is left in our envelopes?",
			"What is left in each envelope this week?",
			"What is left in the envelopes this week?",
			"What is left this week?",
			"How much is left in each envelope?",
			"How much is left in the envelopes?",
			"How much is left in my envelopes?",
			"How much is left in the envelopes this week?",
			"How much is left this week?",
			"How much do we have left in each envelope?",
			"How are the envelopes?",
			"How are the envelopes doing?",
			"Envelope balances",
			"The envelopes",
		],
		roles: BOTH,
		call: { tool: "envelopes" },
	},
	{
		id: "funds",
		label: "How are the funds doing?",
		also: [
			"How are the funds?",
			"How are my funds?",
			"How are our funds?",
			"How are our funds doing?",
			"How much is in the funds?",
			"How much is in our funds?",
			"How much is in each fund?",
			"What is in the funds?",
			"What is in each fund?",
			"What are the funds?",
			"Fund balances",
			"The funds",
			"Are the funds on track?",
			"Are our funds on track?",
			"Are my funds on track?",
			"Are we on track with our funds?",
			"Are we on track with the funds?",
			"Are we on track for our fund goals?",
			"How are our fund goals?",
			"How are the fund goals?",
			"How are our fund goals doing?",
			"Fund goals",
		],
		roles: BOTH,
		call: { tool: "funds" },
	},
	{
		id: "subscriptions",
		label: "What subscriptions do we pay for?",
		also: [
			"What subscriptions do we have?",
			"What subscriptions are we paying for?",
			"What are we subscribed to?",
			"Which subscriptions do we pay for?",
			"Which subscriptions do we have?",
			"List our subscriptions",
			"Our subscriptions",
			"Subscriptions",
			"How much do we spend on subscriptions?",
			"How much do we pay for subscriptions?",
			"How much are our subscriptions?",
			"How much are the subscriptions?",
			"How much do subscriptions cost us?",
			"How much do our subscriptions cost?",
			"What do our subscriptions cost?",
			"What do subscriptions cost a month?",
			"What do we spend on subscriptions?",
			"Did any subscription go up?",
			"Did any subscriptions go up?",
			"Has any subscription gone up?",
			"Have any subscriptions gone up?",
			"Did a subscription go up?",
			"Did any of our subscriptions go up?",
			"Did any subscription go up in price?",
			"Which subscriptions went up?",
			"Which subscriptions went up in price?",
			"Which subscription went up?",
			"Any subscription price increases?",
			"Any subscription price hikes?",
		],
		roles: BOTH,
		call: { tool: "subscriptions" },
	},
	{
		id: "bills-coming",
		label: "What bills are coming up?",
		also: [
			"What bills are coming?",
			"What bills are due?",
			"What bills are due soon?",
			"What bills are next?",
			"What bills do we have coming up?",
			"What bills do we have coming?",
			"Which bills are coming up?",
			"Which bills are due?",
			"Any bills coming up?",
			"Any bills due?",
			"What is due soon?",
			"What is due next?",
			"What are the upcoming bills?",
			"Upcoming bills",
		],
		roles: BOTH,
		call: { tool: "upcoming" },
	},
	{
		id: "week-ahead",
		label: "What's coming up this week?",
		also: [
			"What is coming up this week?",
			"What is coming this week?",
			"What is due this week?",
			"What is due in the next week?",
			"What is due in the next seven days?",
			"What do we have coming up this week?",
			"What do we have this week?",
			"What bills are due this week?",
			"What bills are coming this week?",
			"What bills are coming up this week?",
			"What bills do we have this week?",
			"What bills do we have coming up this week?",
			"Which bills are due this week?",
			"Which bills are coming up this week?",
			"Any bills this week?",
			"Any bills due this week?",
			"Any bills coming this week?",
			"Any bills coming up this week?",
			"Are there any bills this week?",
			"Are any bills due this week?",
			"Do we have any bills this week?",
			"Do we have any bills due this week?",
			"How is this week looking?",
			"How is the week ahead?",
			"How does the week ahead look?",
			"How does this week look?",
			"What does the week look like?",
			"The week ahead",
			"Week ahead",
			"This week",
			"Bills this week",
		],
		roles: BOTH,
		call: { tool: "week_ahead" },
	},
	{
		id: "year-in-review",
		label: "Show my year in review",
		also: [],
		roles: BOTH,
		call: { tool: "year_review" },
	},
	{
		id: "year-hours",
		label: "How many hours did my spending cost?",
		also: [],
		roles: BOTH,
		call: { tool: "year_review", insight: "true-hourly-cost" },
	},
	{
		id: "year-leaks",
		label: "What are my small leaks?",
		also: [],
		roles: BOTH,
		call: { tool: "year_review", insight: "leak-finder" },
	},
	{
		id: "year-subscriptions",
		label: "What do my subscriptions cost a year?",
		also: [],
		roles: BOTH,
		call: { tool: "year_review", insight: "annualized-subscriptions" },
	},
	{
		id: "year-runway",
		label: "How long would my money last if income stopped?",
		also: [],
		roles: BOTH,
		call: { tool: "year_review", insight: "runway" },
	},
	{
		id: "year-raise",
		label: "Did my raise go to savings?",
		also: [],
		roles: BOTH,
		call: { tool: "year_review", insight: "paycheck-drift" },
	},
	{
		id: "year-over-budget",
		label: "Which envelopes do I keep going over?",
		also: [],
		roles: BOTH,
		call: { tool: "year_review", insight: "envelope-honesty" },
	},
	{
		id: "year-weeks",
		label: "What were my best and worst weeks?",
		also: [],
		roles: BOTH,
		call: { tool: "year_review", insight: "best-and-worst-weeks" },
	},
	{
		id: "taxes-status",
		label: "How are our taxes coming along?",
		also: [
			"How are our taxes going?",
			"How are the taxes going?",
			"How are the taxes coming along?",
			"Where are we on taxes?",
			"Where are we with taxes?",
			"What is the status of our taxes?",
			"Taxes status",
			"How are our taxes looking?",
			"Is our tax return done?",
			"When is the tax appointment?",
			"Any tax reminders?",
		],
		roles: BOTH,
		call: { tool: "taxes" },
	},
	{
		id: "taxes-forms",
		label: "Which tax forms are we still missing?",
		also: [
			"Which tax forms are missing?",
			"What tax forms are we missing?",
			"What tax forms are we still waiting on?",
			"Which tax forms are we still waiting on?",
			"What tax forms do we still need?",
			"Which tax forms do we still need?",
		],
		roles: BOTH,
		call: { tool: "taxes", topic: "forms" },
	},
	{
		id: "taxes-result",
		label: "Do we get a tax refund?",
		also: [
			"Are we getting a tax refund?",
			"Do we get a refund on our taxes?",
			"What did our taxes come to?",
			"Do we owe taxes?",
			"Do we owe any taxes?",
			"Do we owe taxes this year?",
			"How much do we owe in taxes?",
			"Do we owe anything on our taxes?",
			"Did we get money back on our taxes?",
			"How did our taxes turn out?",
			"What was the result of our tax return?",
			"What is our tax refund?",
		],
		roles: BOTH,
		call: { tool: "taxes", topic: "result" },
	},
	{
		id: "plan-savings",
		label: "Can you plan savings for something?",
		also: [
			"Plan savings for something",
			"Help me plan savings",
			"Help me plan my savings",
			"Help me plan a purchase",
			"Help me save for something",
			"Help me make a savings plan",
			"Make a savings plan",
			"Start a savings plan",
			"I want to save for something",
			"I want to save up for something",
			"I want to buy something",
			"I want to start saving",
			"I want to start a savings plan",
			"How do I save for something?",
			"How can I save for something?",
			"Can I save for something?",
			"Can we save for something?",
			"Savings planner",
		],
		roles: BOTH,
		say: BOB_SAVINGS_WORDS,
	},
];

/** The chips a role is offered, in order (`chips` is only for tests that make a chip the admin's alone). */
export const bobChipsFor = (role: BobRole, chips: readonly BobChip[] = BOB_CHIPS): readonly BobChip[] =>
	chips.filter((chip) => chip.roles.includes(role));

/** Politeness and address a question may start with, and what it may end with: neither changes what is asked. */
const CHIP_LEAD =
	// eslint-disable-next-line security/detect-unsafe-regex -- one alternation of whole words under one `+`, anchored at the start; questions are 500 characters at most and timed worst-case in bob-act-redos.test.ts.
	/^(?:(?:hey|hi|hello|ok|okay|so|bob|budget bob|please|pls|quick question|can you|could you|would you|will you|tell me|show me|i want to know|i would like to know|i need to know|do you know)\b\s*)+/;
// eslint-disable-next-line security/detect-unsafe-regex -- one alternation of whole words under one `+`; questions are 500 characters at most and timed worst-case in bob-act-redos.test.ts.
const CHIP_TAIL = /(?:\s+(?:please|pls|thanks|thank you|for me))+$/;

/**
 * A question as a chip reads it: case, marks, spacing, a leading "hey Bob, can you tell me" and a trailing "please" don't count,
 * and "what's" is "what is". The same cleaning is applied to a chip's own words, so each wording matches itself.
 */
export function bobChipKey(text: string): string {
	const plain = text
		.toLowerCase()
		.replace(/[\u2018\u2019]/g, "'")
		.replace(/\b(what|how|when|where|who|that)'?s\b/g, "$1 is")
		.replace(/[^a-z0-9 ]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return plain.replace(CHIP_LEAD, "").replace(CHIP_TAIL, "").trim();
}

/**
 * The chip a typed question is, by its label or one of its other wordings (never a guess: the whole question has to be one of
 * them), among those the role is offered. A question that is empty after cleaning is no chip.
 */
export function bobChipFor(
	question: string,
	role: BobRole,
	chips: readonly BobChip[] = BOB_CHIPS,
): BobChip | undefined {
	const key = bobChipKey(question);
	if (key === "") return undefined;
	return bobChipsFor(role, chips).find(
		(chip) => bobChipKey(chip.label) === key || chip.also.some((other) => bobChipKey(other) === key),
	);
}

/** Answers a chip id that isn't in the list. */
export const BOB_NO_SUCH_CHIP = "I don't know that suggestion. Pick one from the list.";
/** Answers a chip the asker's role may not use. */
export const BOB_CHIP_NOT_FOR_YOU = "That suggestion isn't available to you.";
/** Said when the figures can't be read, for chips and typed questions alike. */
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
	chips: readonly BobChip[] = BOB_CHIPS,
): Extract<BobAnswer, { kind: "answer" | "refused" | "unavailable" }> {
	const chip = chips.find((candidate) => candidate.id === chipId);
	if (chip === undefined) return { kind: "unavailable", text: BOB_NO_SUCH_CHIP };
	if (!chip.roles.includes(asker.role)) {
		return { kind: "refused", text: BOB_CHIP_NOT_FOR_YOU };
	}
	if ("say" in chip) return { kind: "answer", text: chip.say };
	const result = runBobTool(chip.call, snapshots, now, asker);
	return result.ok ? factsAnswer(result.facts) : { kind: "unavailable", text: BOB_NO_NUMBERS_WORDS };
}
