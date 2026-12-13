/**
 * Bob's `year_review` tool (MR-290): the Year in review's own sentences, said as Bob's facts. It reads the `YearReviewView` the Worker
 * built for the asker (`buildYearReview`, the same function the page and the dashboard card read) and only words what is already in
 * it: an insight's own sentence, the funds' sentence, or the card's headlines. No sum is made here and no sentence is rebuilt.
 * Another person's private envelope is "Private" in the view and a purchase the asker may not read is never named, so nothing here
 * can say either. An insight that needs a setting says where to set it, as its sentence does.
 */

import { yearReviewCard, YEAR_INSIGHT_TITLES, type YearReviewView } from "../year-review/index.ts";
import { bobSentence } from "./facts.ts";
import type { BobFact, BobToolCall } from "./types.ts";

type YearCall = Extract<BobToolCall, { tool: "year_review" }>;

const fact = (label: string, text: string, cents?: number): BobFact => ({
	label,
	text: bobSentence(text),
	...(cents === undefined ? {} : { cents }),
});

/** Said last under the overview, so a person knows where the other figures are. */
export const BOB_YEAR_PAGE_WORDS =
	"The Year in review page, under Account, has all seven insights with their figures";

/** The facts for the year in review of one person. */
export function yearReviewFacts(view: YearReviewView, call: YearCall): readonly BobFact[] {
	const topic = call.insight ?? "overview";
	if (topic === "funds") return [fact("What the funds saved", view.funds.sentence)];
	if (topic !== "overview") {
		const insight = view.insights.find((i) => i.id === topic);
		return insight === undefined ? [] : [fact(YEAR_INSIGHT_TITLES[insight.id], insight.sentence)];
	}
	const card = yearReviewCard(view);
	if (card.state === "not-enough-history") return [fact("Year in review", card.text)];
	return [
		...card.lines.map((line) =>
			fact(line.label, line.text, line.id === "spent" ? -view.totalCents : undefined),
		),
		fact("More", BOB_YEAR_PAGE_WORDS),
	];
}
