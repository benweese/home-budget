/**
 * The mock's "Suggest with Bob" for the Taxes page (dev, the public demo and tests only: there is no model here). It builds the run the
 * Worker would build, from a small made-up year of spending (core's `taxPrefillInput`), answers with a CANNED reply written as the
 * model would write it (refs and JSON) and reads it with core's own `parseTaxPrefill`, so the page sees exactly what it would see from
 * the real thing. The places are fictional; nothing here calls anything or stores anything.
 */

import {
	parseIsoDate,
	parseTaxPrefill,
	taxPrefillInput,
	type PrefillEntry,
	type PrefillInput,
} from "@home-budget/core";
import { PREFILL_JUNK_WORDS, type TaxPrefillBody, type TaxPrefillResult } from "@home-budget/core/wire";

/** One made-up line: a month of the tax year, an amount in cents spent, and the place. */
const spent = (taxYear: number, month: number, cents: number, merchant: string): PrefillEntry => ({
	date: parseIsoDate(`${String(taxYear)}-${String(month).padStart(2, "0")}-09`),
	amountCents: -cents,
	status: "posted",
	merchant,
	hidden: false,
	notSpending: false,
});

/** The demo household's year: a daycare each month for a while, a county bill, a savings plan, and ordinary shops. */
export function mockPrefillEntries(taxYear: number): readonly PrefillEntry[] {
	return [
		...[1, 2, 3, 4, 5, 6].map((month) => spent(taxYear, month, 28_000, "Sunny Steps Daycare")),
		spent(taxYear, 3, 14_575, "Lancaster County Treasurer"),
		...[2, 5, 8, 11].map((month) => spent(taxYear, month, 12_500, "Sample College Savings")),
		...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((month) => spent(taxYear, month, 8_000 + month, "Corner Grocer")),
		spent(taxYear, 4, 5_400, "Raven Roost Diner"),
	];
}

const nameOf = (input: PrefillInput, text: string): string =>
	input.names.find((name) => name.name === text)?.ref ?? "none";

/** The canned model: it picks the daycare, the county bill and the savings plan, and nothing else. */
function cannedReply(input: PrefillInput): string {
	return JSON.stringify({
		matches: [
			{ kind: "childcare", refs: [nameOf(input, "Sunny Steps Daycare")] },
			{ kind: "ne-vehicle-tax", refs: [nameOf(input, "Lancaster County Treasurer")] },
			{ kind: "nest-529", refs: [nameOf(input, "Sample College Savings")] },
		],
	});
}

export function mockTaxPrefill(body: TaxPrefillBody): TaxPrefillResult {
	const input = taxPrefillInput(mockPrefillEntries(body.taxYear), body.taxYear);
	const read = parseTaxPrefill(cannedReply(input), input);
	if (!read.ok) return { kind: "junk", text: PREFILL_JUNK_WORDS };
	return {
		kind: "proposal",
		proposals: read.proposals,
		dropped: read.dropped,
		looked: input.names.length,
		omitted: input.omitted,
	};
}
