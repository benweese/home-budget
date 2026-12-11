/**
 * Sales tax on a purchase (MR-182). The rate comes from a tax place (`sales-tax-places.ts`: the household's default place is a
 * Setting) in basis points (hundredths of a percent: 725 is 7.25%), so every figure stays whole cents and whole numbers. The tax of one purchase is its price times
 * the rate, rounded to whole cents with a half cent going UP (once per purchase, never per line or per day). Pure.
 */

/** The biggest rate a tax place may have: 25%. A rate above it is a typo, not a tax. */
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
	/** The tax place the rate is from (`TAX_PLACES`); none when the household adds no tax or the rate has no place. */
	readonly placeId?: string;
}

/** The price, its tax and the total, for a place's rate and a "no sales tax on this" choice. */
export function priceWithTax(
	priceCents: number,
	rateBp: number,
	noTax: boolean,
	placeId?: string,
): PriceBreakdown {
	if (rateBp === 0) {
		return { kind: "none", priceCents, taxCents: 0, totalCents: priceCents, rateBp };
	}
	const at = placeId === undefined ? {} : { placeId };
	if (noTax) {
		salesTaxCents(priceCents, rateBp);
		return { kind: "exempt", priceCents, taxCents: 0, totalCents: priceCents, rateBp, ...at };
	}
	const taxCents = salesTaxCents(priceCents, rateBp);
	return { kind: "taxed", priceCents, taxCents, totalCents: priceCents + taxCents, rateBp, ...at };
}

/** A rate as people write it: 725 is "7.25%", 700 is "7%", 750 is "7.5%". No floats: the digits are cut from the integer. */
export function salesTaxRateText(rateBp: number): string {
	const whole = Math.floor(rateBp / 100);
	const hundredths = rateBp % 100;
	if (hundredths === 0) return `${String(whole)}%`;
	const fraction = String(hundredths).padStart(2, "0").replace(/0$/, "");
	return `${String(whole)}.${fraction}%`;
}
