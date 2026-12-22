/**
 * Bob's `taxes` tool (MR-490): the Taxes page's own sentences, said as Bob's facts. It reads the `TaxesPage` the Worker built for the
 * asker (`taxesPage`, the same function the page reads) and only words what is already in it: the counts, the appointment, the typed
 * result, the forms still to come in and the reminders. No tax is worked out here and no figure is made.
 *
 * **No number from a form ever reaches Bob**: the page holds none (a row says only that numbers are saved), and the Worker also drops
 * the admin's worksheet before it hands the page over; this file never reads `worksheet`. A Member and the admin get the same facts: the
 * checklist and the year's result. A form's name is typed by the household, so it goes through `bobName` first.
 */

import { bobMoney, bobName, bobSentence } from "./facts.ts";
import type { TaxesPage, TaxItemRow } from "../tax/page.ts";
import type { BobFact, BobToolCall } from "./types.ts";

type TaxCall = Extract<BobToolCall, { tool: "taxes" }>;

/** How many forms "forms" names before it says how many more there are. */
export const BOB_TAX_FORMS_LISTED = 10;
/** How many reminders "reminders" says. */
export const BOB_TAX_REMINDERS_LISTED = 3;

const fact = (label: string, text: string, cents?: number): BobFact => ({
	label,
	text: bobSentence(text),
	...(cents === undefined ? {} : { cents }),
});

/**
 * The result as one fact: the page's own words when nothing is typed; otherwise its label and figure written as the app writes money
 * (a refund is money in, an amount owed is money out with the minus, MR-160), with the signed cents beside it.
 */
const resultFact = (page: TaxesPage): BobFact =>
	page.result === null
		? fact("Result", page.resultText)
		: fact("Result", `${page.result.label}: ${bobMoney(page.result.signedCents)}`, page.result.signedCents);

/** The forms not yet entered, each as "<name>: <status>", at most `BOB_TAX_FORMS_LISTED`, then the count of the rest. */
function formFacts(page: TaxesPage): readonly BobFact[] {
	const open = page.items.filter((item: TaxItemRow) => item.status !== "entered");
	if (page.empty) return [fact("Forms", page.emptyText)];
	if (open.length === 0) return [fact("Forms", "Every form is entered")];
	const shown = open.slice(0, BOB_TAX_FORMS_LISTED);
	const rest = open.length - shown.length;
	return [
		fact("Forms", `${String(open.length)} ${open.length === 1 ? "form is" : "forms are"} not entered yet`),
		...shown.map((item) => fact(item.formLabel, `${bobName(item.label) || "Unnamed"}: ${item.statusText}`)),
		...(rest > 0 ? [fact("Forms", `And ${String(rest)} more`)] : []),
	];
}

function reminderFacts(page: TaxesPage): readonly BobFact[] {
	if (page.reminders.length === 0) return [fact("Reminders", "There are no tax reminders right now")];
	// A reminder names forms by their typed labels: no dollar sign survives, so a label can't pass for an amount.
	return page.reminders
		.slice(0, BOB_TAX_REMINDERS_LISTED)
		.map((r) => fact(r.title, r.text.replaceAll("$", "")));
}

/** The facts for the Taxes page as one person reads it. */
export function taxesFacts(page: TaxesPage, call: TaxCall): readonly BobFact[] {
	if (page.taxYear === undefined) return [fact("Taxes", page.emptyText)];
	const topic = call.topic ?? "overview";
	// Every answer opens with the year it is about: only the newest one is read, so a question about another year can't pass for it.
	const year = fact("Tax year", `Tax year ${String(page.taxYear)}`);
	if (topic === "forms") return [year, ...formFacts(page)];
	if (topic === "result") return [year, resultFact(page)];
	if (topic === "reminders") return [year, ...reminderFacts(page)];
	return [
		year,
		fact("Forms", page.countText),
		fact("Appointment", page.appointmentText),
		resultFact(page),
		...page.reminders.slice(0, 1).map((r) => fact(r.title, r.text.replaceAll("$", ""))),
	];
}

/** Whether the question says the topic a call picked ("overview" needs no word), so a model can't make a topic up. */
export function taxesProblem(call: BobToolCall, question: string): string | undefined {
	if (call.tool !== "taxes") return undefined;
	// A property or car tax bill ("when is the property tax due") is about the bills, not the Taxes page.
	if (/\b(?:property|school|vehicle|car|county|bills?|payments?|installments?)\b/i.test(question)) {
		return "topic-not-in-question";
	}
	const topic = call.topic ?? "overview";
	if (topic === "overview") return undefined;
	const says =
		topic === "forms"
			? /\b(?:forms?|documents?|docs|missing|received|receive|w-?2s?|1099s?|1098s?|waiting)\b/i
			: topic === "result"
				? /\b(?:refund|refunds|owe|owed|result|come to|came to)\b/i
				: /\b(?:reminders?|due|deadline|appointment|remind)\b/i;
	return says.test(question) ? undefined : "topic-not-in-question";
}
