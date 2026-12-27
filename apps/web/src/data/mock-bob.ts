/**
 * Bob on the mock data source (the public demo and every test): the suggested questions and their answers come from core's
 * `bobChipsFor` and `answerChip` on the mock household, so they are the words the real app gives, with no AI at all. So is a
 * plain "Can I spend $12.50?", read by core's own `answerSpendQuestion` (the same no-model route the real app takes first, with the
 * household's sales tax). So is a plain what-if ("what if we get a 5% raise?", "how long would we last?"), read by core's
 * `answerWhatIfQuestion`. So is "what are my insights?", "any flags?" and "why is there a flag on Dec 3?", read by core's
 * `answerReadQuestion` from the same views the dashboard cards read. So is a plain question about the year, read by core's
 * `answerYearReviewQuestion`. So is a typed request to write ("I want to buy a laptop for $400"), read by core's `bobAct`: a proposal to
 * confirm, or words about what is missing. Any other question typed in your own words gets a plain refusal in Bob's voice: the demo
 * has no model to ask, and says so.
 */

import {
	answerChip,
	answerReadQuestion,
	answerSpendQuestion,
	answerWhatIfQuestion,
	answerYearReviewQuestion,
	bobAct,
	bobChipFor,
	bobChipsFor,
	bobLoaderOf,
	dateInZone,
	parseReadQuestion,
	type BobAnswer,
	type BobAsker,
	type BobSnapshots,
	type DashboardSnapshot,
	type FlagsView,
	type InsightsView,
	type PartnerSnapshot,
	type RecurringSnapshot,
	type TaxesPage,
	type YearReviewView,
} from "@home-budget/core";
import { settings } from "@home-budget/mocks";
import type { BobProposalResult } from "@home-budget/core/wire";
import type { BobSuggestion, Role } from "./data-source.ts";
import { DEMO_FREE_TEXT_WORDS } from "./mock-bob-words.ts";
import { createMockProposals, type MockBobWrites } from "./mock-bob-proposals.ts";

export { DEMO_FREE_TEXT_WORDS };

/** What the mock Bob reads to answer: the asker, the clock and the mock's own views. */
export interface MockBobParts {
	readonly asker: BobAsker;
	readonly now: Date;
	readonly partner: () => PartnerSnapshot;
	readonly dashboard: () => DashboardSnapshot;
	readonly recurring: () => Promise<RecurringSnapshot>;
	/** The same Insights and flags the dashboard cards read, for the signed-in person (what "what are my insights?" says). */
	readonly insights: () => Promise<InsightsView>;
	readonly flags: () => Promise<FlagsView>;
	/** The year in review for the signed-in person. */
	readonly yearReview: () => Promise<YearReviewView>;
	/** The Taxes page for the signed-in person (no worksheet). */
	readonly taxes: () => Promise<TaxesPage>;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
	/** The plan and charge writes the demo already has: a confirmed proposal goes through them, after core's own checks. */
	readonly writes: MockBobWrites;
}

/** The Ask Bob calls of the mock data source. */
export interface MockBob {
	bobChips(): Promise<readonly BobSuggestion[]>;
	askBob(question: string): Promise<BobAnswer>;
	bobProposalConfirm(id: string): Promise<BobProposalResult>;
	bobProposalCancel(id: string): Promise<BobProposalResult>;
}

/** Builds the no-AI Bob the demo and tests talk to. */
export function createMockBob(parts: MockBobParts): MockBob {
	const role: Role = parts.asker.role;
	const offered = (): readonly BobSuggestion[] =>
		bobChipsFor(role).map((chip) => ({ id: chip.id, text: chip.label }));
	/** Everything a chip reads, built for the signed-in person (both people have every chip: a Member's dashboard is hers). */
	const snapshotsFor = async (): Promise<BobSnapshots> => ({
		dashboard: parts.dashboard(),
		recurring: await parts.recurring(),
		yearReview: { viewerId: parts.asker.id, view: await parts.yearReview() },
		taxes: { viewerId: parts.asker.id, view: await parts.taxes() },
	});
	const proposals = createMockProposals(parts.writes, parts.asker.id);
	return {
		bobProposalConfirm: (id) => parts.fail() ?? proposals.confirm(id),
		bobProposalCancel: (id) => parts.fail() ?? proposals.cancel(id),
		bobChips: () => parts.fail() ?? Promise.resolve(offered()),
		askBob: async (question) => {
			const failed = parts.fail();
			if (failed !== undefined) return failed;
			// A suggested question, or one of its other wordings (core's `bobChipFor`): the same answer, no model.
			const chip = bobChipFor(question, role);
			if (chip === undefined) {
				// A plain "Can I spend $12.50?" is the app's own spend check, with no model (the real app answers it the same way).
				const direct = await answerSpendQuestion({
					question,
					asker: parts.asker,
					snapshotFor: bobLoaderOf({ partner: parts.partner() }),
					now: parts.now,
				});
				if (direct !== undefined) return direct.answer;
				// A plain what-if ("what if we get a 5% raise?", "how long would we last?") is the app's own what-if view, with no model.
				const whatIf = await answerWhatIfQuestion({
					question,
					asker: parts.asker,
					snapshotFor: bobLoaderOf({ partner: parts.partner() }),
					now: parts.now,
				});
				if (whatIf !== undefined) return whatIf.answer;
				// "What are my insights?", "any flags?" and "why is there a flag on Dec 3?": read by core's own patterns and worded from
				// the same Insights and Flags views the cards read (the real app answers them the same way), with no model.
				if (parseReadQuestion(question) !== undefined) {
					const read = await answerReadQuestion({
						question,
						asker: parts.asker,
						snapshotFor: {
							partner: () => parts.partner(),
							insights: async () => ({ viewerId: parts.asker.id, view: await parts.insights() }),
							flags: async () => ({ viewerId: parts.asker.id, view: await parts.flags() }),
						},
						now: parts.now,
					});
					if (read !== undefined) return read.answer;
				}
				// A plain question about the year ("what are my small leaks?") is read by core's patterns and answered with the review's
				// own sentences, with no model (the real app answers it the same way).
				const year = await answerYearReviewQuestion({
					question,
					asker: parts.asker,
					snapshotFor: bobLoaderOf({
						partner: parts.partner(),
						yearReview: { viewerId: parts.asker.id, view: await parts.yearReview() },
					}),
					now: parts.now,
				});
				if (year !== undefined) return year.answer;
				// A typed request to write is read by core, with no model: it is a proposal to confirm, or words about why not.
				const outcome = await bobAct({
					question,
					now: parts.now,
					today: dateInZone(parts.now, settings.timeZone),
					viewerId: parts.asker.id,
					channel: "app",
					plans: () => parts.writes.plans(),
					charge: () => Promise.resolve(parts.dashboard()),
				});
				if (outcome.kind === "say") return { kind: outcome.tone, text: outcome.text };
				if (outcome.kind === "propose") {
					const held = proposals.hold(parts.now, outcome.drafts);
					return { kind: "proposal", text: outcome.intro, choices: held.choices, expiresAt: held.expiresAt };
				}
				return { kind: "refused", text: DEMO_FREE_TEXT_WORDS };
			}
			return answerChip(chip.id, await snapshotsFor(), parts.now, parts.asker);
		},
	};
}
