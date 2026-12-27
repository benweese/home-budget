/**
 * The Taxes forms as plain text and the checks on them. A box is typed as dollars and read into whole cents here (no floats), then
 * core's `taxValuesCheck` decides, so the page and the Worker refuse the same things in the same words (including any text shaped
 * like a Social Security number). The boxes each kind shows, in order, are core's own field lists; {@link TAX_FORM_FIELDS} only says
 * how each one is typed and which of core's error names it carries.
 */

import {
	centsInputText,
	CHILDCARE_FIELDS,
	FORM_1098_FIELDS,
	FORM_1099_INT_FIELDS,
	FORM_1099_R_FIELDS,
	FORM_5498_FIELDS,
	NE_VEHICLE_TAX_FIELDS,
	NEST_529_FIELDS,
	parseAmountText,
	taxResultCheck,
	taxItemCheck,
	taxValuesCheck,
	W2_FIELDS,
	type TaxField,
	type TaxFieldWords,
	type TaxFormKind,
	type TaxItem,
	type TaxItemField,
	type TaxItemInput,
	type TaxResult,
	type TaxResultField,
	type TaxValues,
	type W2Box12,
} from "@home-budget/core";

/** How a box is typed: words, an employer number, a one or two character code, or dollars. */
export type TaxFieldType = "text" | "ein" | "code" | "money";

/** One box of a tax form and how it is typed. */
export interface TaxFormField {
	/** The key in the saved values (`wagesCents`). */
	readonly key: string;
	/** "Box 1", or "". */
	readonly box: string;
	/** What the paper form calls it. */
	readonly label: string;
	readonly type: TaxFieldType;
	/** The name a mistake in this box carries (core's `TaxField`). */
	readonly error: TaxField;
}

interface Extra {
	readonly type: TaxFieldType;
	readonly error: TaxField;
}

function fieldsOf<V>(
	words: readonly TaxFieldWords<V>[],
	extra: Readonly<Record<Exclude<keyof V, "kind">, Extra>>,
): readonly TaxFormField[] {
	return words.map((word) => {
		const how = extra[word.key];
		return { key: String(word.key), box: word.box, label: word.label, type: how.type, error: how.error };
	});
}

const w2Fields = fieldsOf(W2_FIELDS, {
	employerName: { type: "text", error: "employerName" },
	employerEin: { type: "ein", error: "employerEin" },
	wagesCents: { type: "money", error: "box1" },
	federalWithheldCents: { type: "money", error: "box2" },
	ssWagesCents: { type: "money", error: "box3" },
	ssWithheldCents: { type: "money", error: "box4" },
	medicareWagesCents: { type: "money", error: "box5" },
	medicareWithheldCents: { type: "money", error: "box6" },
	box12: { type: "text", error: "box12" },
	stateWagesCents: { type: "money", error: "box16" },
	stateWithheldCents: { type: "money", error: "box17" },
});

/** The boxes of each form, in the order the paper form lists them. W-2's box 12 is the one line list, drawn apart (`box12` below). */
export const TAX_FORM_FIELDS: Readonly<Record<TaxFormKind, readonly TaxFormField[]>> = {
	w2: w2Fields.filter((field) => field.key !== "box12"),
	"1098": fieldsOf(FORM_1098_FIELDS, {
		lenderName: { type: "text", error: "name" },
		interestCents: { type: "money", error: "box1" },
		principalCents: { type: "money", error: "box2" },
		insurancePremiumsCents: { type: "money", error: "box5" },
		pointsCents: { type: "money", error: "box6" },
	}),
	"1099-int": fieldsOf(FORM_1099_INT_FIELDS, {
		payerName: { type: "text", error: "name" },
		interestCents: { type: "money", error: "box1" },
		federalWithheldCents: { type: "money", error: "box4" },
	}),
	"1099-r": fieldsOf(FORM_1099_R_FIELDS, {
		payerName: { type: "text", error: "name" },
		grossCents: { type: "money", error: "box1" },
		taxableCents: { type: "money", error: "box2a" },
		federalWithheldCents: { type: "money", error: "box4" },
		distributionCode: { type: "code", error: "box7" },
	}),
	"5498": fieldsOf(FORM_5498_FIELDS, {
		trusteeName: { type: "text", error: "name" },
		iraContributionsCents: { type: "money", error: "box1" },
		fairMarketValueCents: { type: "money", error: "box5" },
	}),
	childcare: fieldsOf(CHILDCARE_FIELDS, {
		providerName: { type: "text", error: "name" },
		providerTaxId: { type: "ein", error: "providerTaxId" },
		amountPaidCents: { type: "money", error: "amountPaid" },
		childLabel: { type: "text", error: "childLabel" },
	}),
	"nest-529": fieldsOf(NEST_529_FIELDS, {
		accountOwnerLabel: { type: "text", error: "accountOwnerLabel" },
		amountCents: { type: "money", error: "amount" },
	}),
	"ne-vehicle-tax": fieldsOf(NE_VEHICLE_TAX_FIELDS, {
		totalPaidCents: { type: "money", error: "totalPaid" },
		taxPortionCents: { type: "money", error: "taxPortion" },
	}),
};

/** Where the W-2's box 12 sits among the fields: after box 6 (the order on the paper), before box 16. */
export const BOX12_AFTER = "medicareWithheldCents";

/** One box 12 line as typed. */
export interface Box12Line {
	readonly code: string;
	readonly amountText: string;
}

/** A form as typed: every box as text, by its key, and the W-2's box 12 lines. */
export interface TaxDraft {
	readonly texts: Readonly<Record<string, string>>;
	readonly box12: readonly Box12Line[];
}

/** A tax form with nothing typed in it. */
export const blankTaxDraft = (): TaxDraft => ({ texts: {}, box12: [] });

/** The form for numbers already saved (or blank, for a form with none). Saved dollars show as `1200.00`. */
export function taxDraftOf(kind: TaxFormKind, values: TaxValues | undefined): TaxDraft {
	if (values === undefined || values.kind !== kind) return blankTaxDraft();
	const record: Readonly<Record<string, unknown>> = { ...values };
	const texts: Record<string, string> = {};
	for (const field of TAX_FORM_FIELDS[kind]) {
		const value = record[field.key];
		if (typeof value === "number") texts[field.key] = centsInputText(value);
		else if (typeof value === "string") texts[field.key] = value;
	}
	return {
		texts,
		box12:
			values.kind === "w2"
				? values.box12.map((line) => ({ code: line.code, amountText: centsInputText(line.cents) }))
				: [],
	};
}

/** The message under each tax form box that has a mistake. */
export type TaxFormErrors = Readonly<Partial<Record<TaxField, string>>>;

/** A form's numbers ready to save, or its mistakes. */
export type TaxValuesRead =
	| { readonly ok: true; readonly values: TaxValues }
	| { readonly ok: false; readonly errors: TaxFormErrors; readonly first: TaxField };

/** What the first box to fix is, in the order the form shows them (the W-2's box 12 after box 6). */
function firstOf(kind: TaxFormKind, errors: TaxFormErrors): TaxField | undefined {
	const order: TaxField[] = [];
	for (const field of TAX_FORM_FIELDS[kind]) {
		order.push(field.error);
		if (kind === "w2" && field.key === BOX12_AFTER) order.push("box12");
	}
	return order.find((name) => Object.hasOwn(errors, name));
}

/** Reads the typed form into the values core checks: a blank money box is $0.00; a mistake sits on its own box. */
export function taxValuesRead(kind: TaxFormKind, draft: TaxDraft): TaxValuesRead {
	const typed: Partial<Record<TaxField, string>> = {};
	const text = (key: string): string => draft.texts[key] ?? "";
	const money = (key: string, field: TaxField): number => {
		const typedText = text(key);
		if (typedText.trim() === "") return 0;
		const parsed = parseAmountText(typedText);
		if ("problem" in parsed) {
			typed[field] = parsed.problem;
			return 0;
		}
		return parsed.cents;
	};
	const lines = (): W2Box12[] => {
		const out: W2Box12[] = [];
		for (const line of draft.box12) {
			if (line.code.trim() === "" && line.amountText.trim() === "") continue;
			let cents = 0;
			if (line.amountText.trim() !== "") {
				const parsed = parseAmountText(line.amountText);
				if ("problem" in parsed) typed.box12 ??= parsed.problem;
				else cents = parsed.cents;
			}
			out.push({ code: line.code, cents });
		}
		return out;
	};
	let input: TaxValues;
	switch (kind) {
		case "w2":
			input = {
				kind,
				employerName: text("employerName"),
				employerEin: text("employerEin"),
				wagesCents: money("wagesCents", "box1"),
				federalWithheldCents: money("federalWithheldCents", "box2"),
				ssWagesCents: money("ssWagesCents", "box3"),
				ssWithheldCents: money("ssWithheldCents", "box4"),
				medicareWagesCents: money("medicareWagesCents", "box5"),
				medicareWithheldCents: money("medicareWithheldCents", "box6"),
				box12: lines(),
				stateWagesCents: money("stateWagesCents", "box16"),
				stateWithheldCents: money("stateWithheldCents", "box17"),
			};
			break;
		case "1098":
			input = {
				kind,
				lenderName: text("lenderName"),
				interestCents: money("interestCents", "box1"),
				principalCents: money("principalCents", "box2"),
				insurancePremiumsCents: money("insurancePremiumsCents", "box5"),
				pointsCents: money("pointsCents", "box6"),
			};
			break;
		case "1099-int":
			input = {
				kind,
				payerName: text("payerName"),
				interestCents: money("interestCents", "box1"),
				federalWithheldCents: money("federalWithheldCents", "box4"),
			};
			break;
		case "1099-r":
			input = {
				kind,
				payerName: text("payerName"),
				grossCents: money("grossCents", "box1"),
				taxableCents: money("taxableCents", "box2a"),
				federalWithheldCents: money("federalWithheldCents", "box4"),
				distributionCode: text("distributionCode"),
			};
			break;
		case "5498":
			input = {
				kind,
				trusteeName: text("trusteeName"),
				iraContributionsCents: money("iraContributionsCents", "box1"),
				fairMarketValueCents: money("fairMarketValueCents", "box5"),
			};
			break;
		case "childcare":
			input = {
				kind,
				providerName: text("providerName"),
				providerTaxId: text("providerTaxId"),
				amountPaidCents: money("amountPaidCents", "amountPaid"),
				childLabel: text("childLabel"),
			};
			break;
		case "nest-529":
			input = {
				kind,
				accountOwnerLabel: text("accountOwnerLabel"),
				amountCents: money("amountCents", "amount"),
			};
			break;
		case "ne-vehicle-tax":
			input = {
				kind,
				totalPaidCents: money("totalPaidCents", "totalPaid"),
				taxPortionCents: money("taxPortionCents", "taxPortion"),
			};
			break;
	}
	const checked = taxValuesCheck(input);
	// A typed problem is shown; core's words for the other boxes come with it.
	const errors: TaxFormErrors = { ...(checked.ok ? {} : checked.errors), ...typed };
	const first = firstOf(kind, errors);
	if (first !== undefined) return { ok: false, errors, first };
	if (!checked.ok) return { ok: false, errors: checked.errors, first: checked.first };
	return { ok: true, values: checked.values };
}

// ---------------------------------------------------------------------------------------------------------------
// One item (a form on the checklist)
// ---------------------------------------------------------------------------------------------------------------

/** The details of one checklist form as typed. */
export interface TaxItemFormInput {
	readonly formKind: TaxFormKind;
	readonly label: string;
	/** A person's id or "household". */
	readonly holder: string;
	readonly whereItLives: string;
}

/** The form for adding to the checklist. */
export const blankTaxItemForm = (): TaxItemFormInput => ({
	formKind: "w2",
	label: "",
	holder: "household",
	whereItLives: "",
});

/** The details form filled in from a saved checklist item. */
export const taxItemFormOf = (item: TaxItem): TaxItemFormInput => ({
	formKind: item.formKind,
	label: item.label,
	holder: item.holder,
	whereItLives: item.whereItLives,
});

/** The message under each field of the details form that has a mistake. */
export type TaxItemErrors = Readonly<Partial<Record<TaxItemField, string>>>;

/** Checklist details ready to save, or their mistakes. */
export type TaxItemRead =
	| { readonly ok: true; readonly input: TaxItemInput }
	| { readonly ok: false; readonly errors: TaxItemErrors; readonly first: TaxItemField };

/** Core's check of the form, with the household's people and the forms already on the list (so a repeat is refused here too). */
export function taxItemRead(
	form: TaxItemFormInput,
	peopleIds: readonly string[],
	existing: readonly TaxItem[],
	exceptId?: string,
): TaxItemRead {
	const checked = taxItemCheck(form, {
		peopleIds,
		existing,
		...(exceptId === undefined ? {} : { exceptId }),
	});
	if (!checked.ok) return { ok: false, errors: checked.errors, first: checked.first };
	return { ok: true, input: checked.item };
}

/** A year's filing result ready to save, or its mistakes. */
export type TaxResultRead =
	| { readonly ok: true; readonly result: TaxResult }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<TaxResultField, string>>>;
			readonly first: TaxResultField;
	  };

/** Reads the typed result (a kind and dollars) into whole cents, then core's `taxResultCheck` decides; a mistake sits on its own box. */
export function taxResultRead(kind: string, amountText: string): TaxResultRead {
	const parsed = parseAmountText(amountText);
	if ("problem" in parsed) {
		const checked = taxResultCheck({ kind, cents: 0 });
		return {
			ok: false,
			errors: { ...(checked.ok ? {} : checked.errors), resultAmount: parsed.problem },
			first: checked.ok ? "resultAmount" : "resultKind",
		};
	}
	const checked = taxResultCheck({ kind, cents: parsed.cents });
	return checked.ok ? { ok: true, result: checked.result } : checked;
}
