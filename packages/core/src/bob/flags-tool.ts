/**
 * Bob's `flags` and `explain_flag` tools (MR-260, MR-261). Both read the `FlagsView` the Worker built for the asker
 * (`flagsFor`, the view the Flags card reads), so a flag that is private to someone else already has no name in it: its amount
 * and its words stay, the store and the envelope never do. Neither tool adds a figure: the list words each flag from the flag
 * itself, and the explanation is core's `explainFlag`, built from the rule's own facts and `FLAG_LIMITS`.
 *
 * A canary flag is worded without the token's first characters: they are on the Flags card, and Bob (who also speaks in a shared
 * Discord channel) does not repeat them.
 */

import { addDays, isIsoDate, type IsoDate } from "../dates.ts";
import { explainFlag, type FlagExplanation } from "../flags/explain.ts";
import type { FlagsView } from "../flags/compute.ts";
import { FLAG_RULES, FLAG_SEVERITY_WORDS, type Flag } from "../flags/types.ts";
import { formatDay } from "../format.ts";
import { bobName, bobSentence } from "./facts.ts";
import { BOB_TEXT_MAX, type BobFact, type BobToolCall } from "./types.ts";

type ExplainCall = Extract<BobToolCall, { tool: "explain_flag" }>;

/** How many flags the list names (the card shows 25; an answer has to fit in one message). */
export const BOB_FLAGS_LISTED = 8;
/** How many other flags an explanation names beside the ones it explains. */
export const BOB_FLAGS_ALSO = 3;
/** How many flags one answer explains in full when the question names a day or a kind (as many as fit in one message). */
export const BOB_FLAGS_EXPLAINED = 3;
/** Room kept in the message for the "also open" line. */
const ALSO_ROOM = 300;

const fact = (label: string, text: string, cents?: number): BobFact => ({
	label,
	text: bobSentence(text),
	...(cents === undefined || cents === 0 ? {} : { cents }),
});

const named = (name: string): string => bobName(name) || "Unnamed";

/** A flag's name for a sentence: cleaned, and absent when the flag is private to someone else. */
const nameOf = (flag: Flag): string | undefined => (flag.name === undefined ? undefined : named(flag.name));

/**
 * The flag's own reason with its name cleaned: the reason was built with `flag.name` in it, so the clean name goes where it stood.
 * A flag with no name (private to someone else) has its masked reason already. A canary flag's reason holds the token's start, so it
 * is worded from its own explanation instead.
 */
export function flagWords(flag: Flag): string {
	if (flag.rule === "canary-hit") return explainFlag(flag).compared.slice(0, 1).join("");
	const clean = nameOf(flag);
	if (flag.name === undefined || flag.name === "" || clean === undefined) return flag.reason;
	return flag.reason.split(flag.name).join(clean);
}

/** "Check soon: Bigger than usual on Thu, Dec 3". */
const headline = (flag: Flag): string =>
	`${FLAG_SEVERITY_WORDS[flag.severity]}: ${flag.title} on ${formatDay(flag.date)}`;

/** The headline with the store, bill or envelope after it, so two flags of one kind on one day can be told apart. */
const labelled = (flag: Flag): string => {
	const name = nameOf(flag);
	return name === undefined || flag.rule === "canary-hit" ? headline(flag) : `${headline(flag)} (${name})`;
};

const countWords = (n: number): string => (n === 1 ? "1 flag" : `${String(n)} flags`);

const dismissedFact = (view: FlagsView): readonly BobFact[] =>
	view.dismissedCount === 0
		? []
		: [
				fact(
					"Answered",
					`${countWords(view.dismissedCount)} ${view.dismissedCount === 1 ? "was" : "were"} answered and ${view.dismissedCount === 1 ? "is" : "are"} hidden for now`,
				),
			];

/** The open flags, highest first, as the Flags card lists them. */
export function flagsFacts(view: FlagsView): readonly BobFact[] {
	if (view.flags.length === 0) {
		return [fact("Flags", view.emptyText), fact("Checked", view.checkedText), ...dismissedFact(view)];
	}
	const total = view.flags.length + view.moreCount;
	const shown = view.flags.slice(0, BOB_FLAGS_LISTED);
	return [
		fact("Flags", `${countWords(total)} ${total === 1 ? "is" : "are"} open. ${view.checkedText}`),
		...shown.map((flag) => fact(flag.title, `${headline(flag)}. ${flagWords(flag)}`, flag.amountCents)),
		...(total > shown.length
			? [fact("More", `Showing the highest ${String(shown.length)} of ${String(total)}`)]
			: []),
		...dismissedFact(view),
	];
}

/** The day a question asked about, as the days a flag may be on. Undefined when it isn't one this can read. */
function dayMatcher(date: string, today: IsoDate): ((flagDay: IsoDate) => boolean) | undefined {
	if (date === "today") return (day) => day === today;
	if (date === "yesterday") return (day) => day === addDays(today, -1);
	if (isIsoDate(date)) return (day) => day === date;
	// "MM-DD" in any year: checked against a leap year, so Feb 29 is a day.
	if (/^\d{2}-\d{2}$/.test(date) && isIsoDate(`2024-${date}`)) return (day) => day.slice(5) === date;
	return undefined;
}

/** Why a flag explanation can't be made for this call: it names a day or a kind that isn't one. */
function validCall(call: ExplainCall): boolean {
	return call.rule === undefined || FLAG_RULES.includes(call.rule);
}

/** What `explain_flag` finds: the flags the call asks about (all open ones when it names nothing), highest first. */
export function flagsAsked(view: FlagsView, call: ExplainCall): readonly Flag[] | undefined {
	if (!validCall(call)) return undefined;
	const matches = call.date === undefined ? undefined : dayMatcher(call.date, view.today);
	if (call.date !== undefined && matches === undefined) return undefined;
	return view.flags.filter(
		(flag) =>
			(matches === undefined || matches(flag.date)) && (call.rule === undefined || flag.rule === call.rule),
	);
}

const explanationFacts = (flag: Flag, explanation: FlagExplanation): readonly BobFact[] => [
	fact("Flag", `${headline(flag)}, from money rule ${explanation.ruleId}`, flag.amountCents),
	...explanation.compared.map((text) => fact("What it compared", text)),
	fact("Rating", explanation.rated),
	...explanation.clears.map((text) => fact("What would clear it", text)),
	fact("Answering", "Someone can also answer it on the Flags card, which hides it for both people"),
];

const lengthOf = (facts: readonly BobFact[]): number => facts.reduce((sum, f) => sum + f.text.length + 1, 0);

/**
 * Why there is a flag. With no day or kind in the question it is the highest flag, in full; with one, every flag that fits it (at
 * most {@link BOB_FLAGS_EXPLAINED}, and as many as fit in one message). The others are named after, so a person can ask for one.
 */
export function explainFlagFacts(view: FlagsView, call: ExplainCall): readonly BobFact[] {
	const asked = flagsAsked(view, call);
	if (asked === undefined) {
		return [
			fact(
				"Flag",
				"I couldn't read which flag you mean. Say a day like Dec 3, or a kind like the double charge flag",
			),
		];
	}
	if (asked.length === 0) {
		if (view.flags.length === 0) return [fact("Flags", view.emptyText), ...dismissedFact(view)];
		const days = view.flags.slice(0, BOB_FLAGS_LISTED).map(labelled).join("; ");
		return [fact("Flag", "No open flag matches that"), fact("Open flags", `The open flags are: ${days}`)];
	}
	const most = call.date === undefined && call.rule === undefined ? 1 : BOB_FLAGS_EXPLAINED;
	const blockOf = (flag: Flag): readonly BobFact[] => explanationFacts(flag, explainFlag(flag, nameOf(flag)));
	// The first flag is always explained; each next one only while the whole answer still fits in one message.
	const [first, ...next] = asked.slice(0, most);
	const facts: BobFact[] = first === undefined ? [] : [...blockOf(first)];
	let explained = facts.length === 0 ? 0 : 1;
	for (const flag of next) {
		const block = blockOf(flag);
		if (lengthOf(facts) + lengthOf(block) + ALSO_ROOM > BOB_TEXT_MAX) break;
		facts.push(...block);
		explained += 1;
	}
	const others = asked.slice(explained);
	if (others.length > 0) {
		const named = others.slice(0, BOB_FLAGS_ALSO).map(labelled).join("; ");
		facts.push(
			fact(
				"Also open",
				`${others.length === 1 ? "One more flag fits" : `${String(others.length)} more flags fit`}: ${named}${others.length > BOB_FLAGS_ALSO ? "; and more" : ""}. Ask about one by its day or kind to hear why`,
			),
		);
	}
	return facts;
}
