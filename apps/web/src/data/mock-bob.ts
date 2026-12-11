/**
 * Bob on the mock data source (the public demo and every test): the suggested questions and their answers come from core's
 * `bobChipsFor` and `answerChip` on the mock household, so they are the words the real app gives, with no AI at all. So is a
 * plain "Can I spend $12.50?", read by core's own `answerSpendQuestion` (the same no-model route the real app takes first, with the
 * household's sales tax). Any other question typed in your own words gets a plain refusal in Bob's voice: the demo has no model to
 * ask, and says so.
 */

import {
	answerChip,
	answerSpendQuestion,
	bobChipsFor,
	bobLoaderOf,
	type BobAnswer,
	type BobAsker,
	type BobSnapshots,
	type DashboardSnapshot,
	type PartnerSnapshot,
	type RecurringSnapshot,
} from "@home-budget/core";
import type { BobSuggestion, Role } from "./data-source.ts";

/** What Bob says to a question typed in the demo, which can only answer the suggested ones. */
export const DEMO_FREE_TEXT_WORDS =
	'Typing your own question needs the real app. This demo answers the suggested questions and a plain "Can I spend $12.50?", so pick one of those.';

/** Words that differ only in case and spacing are the same question. */
const sameWords = (text: string): string => text.replace(/\s+/g, " ").trim().toLowerCase();

export interface MockBobParts {
	readonly asker: BobAsker;
	readonly now: Date;
	readonly partner: () => PartnerSnapshot;
	readonly dashboard: () => DashboardSnapshot;
	readonly recurring: () => Promise<RecurringSnapshot>;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
}

export interface MockBob {
	bobChips(): Promise<readonly BobSuggestion[]>;
	askBob(question: string): Promise<BobAnswer>;
}

export function createMockBob(parts: MockBobParts): MockBob {
	const role: Role = parts.asker.role;
	const offered = (): readonly BobSuggestion[] =>
		bobChipsFor(role).map((chip) => ({ id: chip.id, text: chip.label }));
	/** Only what the role's chips read (a Member's chips need Partner's page alone). */
	const snapshotsFor = async (): Promise<BobSnapshots> =>
		role === "admin"
			? { dashboard: parts.dashboard(), recurring: await parts.recurring() }
			: { partner: parts.partner() };
	return {
		bobChips: () => parts.fail() ?? Promise.resolve(offered()),
		askBob: async (question) => {
			const failed = parts.fail();
			if (failed !== undefined) return failed;
			const chip = offered().find((candidate) => sameWords(candidate.text) === sameWords(question));
			if (chip === undefined) {
				// A plain "Can I spend $12.50?" is the app's own spend check, with no model (the real app answers it the same way).
				const direct = await answerSpendQuestion({
					question,
					asker: parts.asker,
					snapshotFor: bobLoaderOf({ partner: parts.partner() }),
					now: parts.now,
				});
				return direct?.answer ?? { kind: "refused", text: DEMO_FREE_TEXT_WORDS };
			}
			return answerChip(chip.id, await snapshotsFor(), parts.now, parts.asker);
		},
	};
}
