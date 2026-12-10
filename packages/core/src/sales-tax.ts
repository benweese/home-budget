/**
 * Sales tax on a purchase (MR-182). The household's local combined rate is a Setting in basis points (hundredths of a
 * percent: 725 is 7.25%), so every figure stays whole cents and whole numbers. The tax of one purchase is its price times
 * the rate, rounded to whole cents with a half cent going UP (once per purchase, never per line or per day). Pure.
 */

import { formatMoney } from "./format.ts";

/**
 * The rate used when the Settings have none: the household's local combined sales tax rate, 7.25%, in basis points.
 * It is only a starting point: the admin changes it on the Settings page (`sales_tax_rate_bp`).
 */
export const DEFAULT_SALES_TAX_BP = 725;

/** The biggest rate the Settings take: 25%. A rate above it is a typo, not a tax. */
export const MAX_SALES_TAX_BP = 2500;

/** The biggest price a tax is worked out on: the same ceiling as every cents number in a request ($10,000,000.00). */
export const MAX_TAXED_PRICE_CENTS = 1_000_000_000;

/** One basis point is a ten-thousandth. */
const BP_SCALE = 10_000;

/** Tax on a price: `price x rate`, whole cents, a half cent rounds up. Throws on anything that isn't whole and in range. */
export function salesTaxCents(priceCents: number, rateBp: number): number {
	if (!Number.isSafeInteger(priceCents) || priceCents < 0 || priceCents > MAX_TAXED_PRICE_CENTS) {
		throw new RangeError(
			`The price must be whole cents from 0 to ${String(MAX_TAXED_PRICE_CENTS)}: ${String(priceCents)}`,
		);
	}
	if (!Number.isSafeInteger(rateBp) || rateBp < 0 || rateBp > MAX_SALES_TAX_BP) {
		throw new RangeError(
			`The rate must be whole basis points from 0 to ${String(MAX_SALES_TAX_BP)}: ${String(rateBp)}`,
		);
	}
	// Integer math only: price x bp / 10,000, plus half of 10,000 so a half cent goes up. The product is under 2.5e12.
	return Math.floor((priceCents * rateBp + BP_SCALE / 2) / BP_SCALE);
}

/**
 * What a check is run on. `taxed`: the tax is added; `exempt`: the person said no sales tax on this one; `none`: the household's
 * rate is 0, so there is no tax to add or to turn off.
 */
export interface PriceBreakdown {
	readonly kind: "taxed" | "exempt" | "none";
	readonly priceCents: number;
	readonly taxCents: number;
	/** What the spend check runs on, and what Add it writes: the price plus the tax. */
	readonly totalCents: number;
	/** The rate in force, in basis points (also when the tax is turned off for this check). */
	readonly rateBp: number;
}

/** The price, its tax and the total, for a household rate and a "no sales tax on this" choice. */
export function priceWithTax(priceCents: number, rateBp: number, noTax: boolean): PriceBreakdown {
	if (rateBp === 0) {
		return { kind: "none", priceCents, taxCents: 0, totalCents: priceCents, rateBp };
	}
	if (noTax) {
		salesTaxCents(priceCents, rateBp);
		return { kind: "exempt", priceCents, taxCents: 0, totalCents: priceCents, rateBp };
	}
	const taxCents = salesTaxCents(priceCents, rateBp);
	return { kind: "taxed", priceCents, taxCents, totalCents: priceCents + taxCents, rateBp };
}

/** A rate as people write it: 725 is "7.25%", 700 is "7%", 750 is "7.5%". No floats: the digits are cut from the integer. */
export function salesTaxRateText(rateBp: number): string {
	const whole = Math.floor(rateBp / 100);
	const hundredths = rateBp % 100;
	if (hundredths === 0) return `${String(whole)}%`;
	const fraction = String(hundredths).padStart(2, "0").replace(/0$/, "");
	return `${String(whole)}.${fraction}%`;
}

/**
 * The rate to use from a stored Settings value. No row, or a blank (turned-off) row, is the default; a value that isn't a
 * whole number of basis points from 0 to {@link MAX_SALES_TAX_BP} is the default too, with `bad` set so the caller can say so.
 */
export function salesTaxRateFrom(stored: string | undefined): {
	readonly rateBp: number;
	readonly bad?: true;
} {
	if (stored === undefined || stored === "") return { rateBp: DEFAULT_SALES_TAX_BP };
	if (!/^\d{1,5}$/.test(stored)) return { rateBp: DEFAULT_SALES_TAX_BP, bad: true };
	const rateBp = Number(stored);
	return rateBp > MAX_SALES_TAX_BP ? { rateBp: DEFAULT_SALES_TAX_BP, bad: true } : { rateBp };
}

/**
 * The tax line in words, for a reply that is plain text (Bob, Discord). Nothing when the rate is 0. The page draws the same
 * three figures itself, each through the Money component.
 */
export function salesTaxLine(b: PriceBreakdown): string {
	switch (b.kind) {
		case "taxed":
			return `${formatMoney(b.priceCents)} plus ${formatMoney(b.taxCents)} sales tax (${salesTaxRateText(b.rateBp)}) is ${formatMoney(b.totalCents)}.`;
		case "exempt":
			return `No sales tax on this, so it stays ${formatMoney(b.priceCents)}.`;
		case "none":
			return "";
	}
}
