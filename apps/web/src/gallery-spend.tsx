/**
 * Can I spend this? with sales tax, for `/gallery` (MR-182): the Check form with its "Where are you buying this?" list and its "No sales tax on this" box,
 * and the answer with its price, tax and total, in each state (tax added, tax turned off for one purchase, a household with no tax,
 * the tax tipping a purchase over its envelope, a No, an unreadable amount). The real `CheckForm` and `Result` on made-up data
 * (`gallery-envelopes.ts`), checked by core's own `partnerCheck`, so the words and figures are the real ones. Nothing here is
 * the demo household. Kept out of `Gallery.tsx` so that file stays a list.
 */

import { signal } from "@preact/signals";
import {
	DEFAULT_TAX_PLACE_ID,
	NO_TAX_PLACE_ID,
	partnerCheck,
	partnerHome,
	type PartnerHome,
	type PartnerSnapshot,
	type SpendRequest,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { GALLERY_ENVELOPES_NOW, snapshotFor } from "./gallery-envelopes.ts";
import { CheckForm } from "./pages/spend/CheckForm.tsx";
import { Result } from "./pages/spend/Result.tsx";
import { resultView, type PullChoice } from "./pages/spend/result-view.ts";
import type { Checked, CheckFormControls, ResultControls } from "./pages/spend/spend-controller.ts";

/** The made-up household with its default tax place (the app's default, or `none` for a household that adds no tax). */
const snapshot = (placeId: string, openingCents?: number): PartnerSnapshot => {
	const week = snapshotFor("week");
	return {
		...week,
		salesTaxPlace: placeId,
		...(openingCents === undefined ? {} : { ledger: { ...week.ledger, openingCents } }),
	};
};

const NOTHING = (): void => undefined;

/** The Check form's controls with the fields set by hand (the gallery draws one state at a time). */
function formControls(
	fields: {
		amount?: string;
		noTax?: boolean;
		placeId?: string;
		amountError?: string;
		problems?: readonly string[];
		envelopeId?: string;
	} = {},
): CheckFormControls {
	return {
		amount: signal(fields.amount ?? ""),
		note: signal(fields.amount === undefined ? "" : "shoes"),
		when: signal("today"),
		day: signal("2026-12-03"),
		envelopeId: signal(fields.envelopeId ?? ""),
		noTax: signal(fields.noTax ?? false),
		placeId: signal(fields.placeId ?? ""),
		amountError: signal(fields.amountError),
		dayError: signal(undefined),
		problems: signal(fields.problems ?? []),
		invalid: signal(undefined),
		setAmount: NOTHING,
		setNote: NOTHING,
		setWhen: NOTHING,
		setDay: NOTHING,
		setEnvelope: NOTHING,
		setNoTax: NOTHING,
		setPlace: NOTHING,
		check: NOTHING,
	};
}

const resultControls: ResultControls = {
	adding: signal(false),
	confirmingLog: signal(false),
	acceptPull: NOTHING,
	declinePull: NOTHING,
	add: () => Promise.resolve(),
	cancelLog: NOTHING,
};

/** The answer for one made-up purchase, read the way the page reads it (core's check, then the page's view of it). */
function answerFor(
	placeId: string,
	request: SpendRequest,
	choice: PullChoice = { kind: "open" },
	openingCents?: number,
): { readonly home: PartnerHome; readonly checked: Checked } {
	const snap = snapshot(placeId, openingCents);
	const answer = partnerCheck(snap, request, GALLERY_ENVELOPES_NOW);
	if (!answer.ok) throw new Error(answer.problems.join(" "));
	return {
		home: partnerHome(snap, GALLERY_ENVELOPES_NOW),
		checked: {
			seq: 1,
			request,
			answer,
			choice,
			requestId: "gallery-spend",
			view: resultView(answer, choice),
		},
	};
}

const SHOES: SpendRequest = { amountCents: 4_000, note: "shoes", date: "2026-12-03" };
/** Groceries has $127.60 left: $120.00 fits on its own, but with the tax ($128.70) it is $1.10 over. */
const GROCERIES: SpendRequest = {
	amountCents: 12_000,
	note: "groceries",
	date: "2026-12-03",
	envelopeId: "groceries",
};

/** The form and its answer, one under the other, as the page draws them. */
function Both({
	placeId = DEFAULT_TAX_PLACE_ID,
	request,
	fields,
	choice,
	openingCents,
}: {
	placeId?: string;
	request: SpendRequest;
	fields: Parameters<typeof formControls>[0];
	choice?: PullChoice;
	openingCents?: number;
}) {
	const { home, checked } = answerFor(placeId, request, choice, openingCents);
	return (
		<div class="spend-main">
			<CheckForm ctrl={formControls(fields)} home={home} />
			<Result ctrl={resultControls} checked={checked} />
		</div>
	);
}

/** The `/gallery` states of the spend check with sales tax: the price, tax and total lines by place, no tax, and bad input. */
export const spendTaxStates = (): readonly { readonly title: string; readonly node: ComponentChildren }[] => {
	const empty = answerFor(DEFAULT_TAX_PLACE_ID, SHOES);
	const none = answerFor(NO_TAX_PLACE_ID, SHOES);
	return [
		{
			title: "The form, nothing asked yet (the box is there, unticked)",
			node: <CheckForm ctrl={formControls()} home={empty.home} />,
		},
		{
			title: "Sales tax added: price, tax and total, then the answer",
			node: <Both request={SHOES} fields={{ amount: "40" }} />,
		},
		{
			title: "No sales tax on this, ticked: the tax is None and the total is the price",
			node: <Both request={{ ...SHOES, noTax: true }} fields={{ amount: "40", noTax: true }} />,
		},
		{
			title: "A household with no sales tax: no box, no price lines",
			node: (
				<div class="spend-main">
					<CheckForm ctrl={formControls({ amount: "40" })} home={none.home} />
					<Result ctrl={resultControls} checked={none.checked} />
				</div>
			),
		},
		{
			title: "Bought in Omaha, NE (groceries untaxed there): the line names the place and its rate",
			node: (
				<Both request={{ ...SHOES, placeId: "omaha-ne" }} fields={{ amount: "40", placeId: "omaha-ne" }} />
			),
		},
		{
			title: "Bought in Sioux Falls, SD (the state taxes groceries): the box says so, and is not ticked",
			node: (
				<Both
					request={{ ...SHOES, placeId: "sioux-falls-sd" }}
					fields={{ amount: "40", placeId: "sioux-falls-sd" }}
				/>
			),
		},
		{
			title: "Bought in Council Bluffs, IA, no sales tax on this ticked",
			node: (
				<Both
					request={{ ...SHOES, placeId: "council-bluffs-ia", noTax: true }}
					fields={{ amount: "40", placeId: "council-bluffs-ia", noTax: true }}
				/>
			),
		},
		{
			title: "The tax tips it over the envelope: the answer is about the total",
			node: <Both request={GROCERIES} fields={{ amount: "120", envelopeId: "groceries" }} />,
		},
		{
			title: "Too much for what the account will have, with tax: a No",
			node: (
				<Both
					request={{ ...SHOES, amountCents: 280_000 }}
					fields={{ amount: "2800" }}
					openingCents={300_000}
				/>
			),
		},
		{
			title: "An amount that can't be read: said on the field, no answer",
			node: (
				<CheckForm
					ctrl={formControls({
						amount: "abc",
						amountError: "Enter an amount in dollars and cents, like 12.50.",
					})}
					home={empty.home}
				/>
			),
		},
		{
			title: "A purchase the app can't check: said in words above the button",
			node: (
				<CheckForm
					ctrl={formControls({
						amount: "99999999",
						problems: ["That is more than the app takes once tax is added. Ask Sample 1 to add it."],
					})}
					home={empty.home}
				/>
			),
		},
	];
};
