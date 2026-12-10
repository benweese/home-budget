import { salesTaxRateText, type PriceBreakdown } from "@home-budget/core";
import { Money } from "../../components/Money.tsx";

/**
 * The three numbers a checked purchase is about (MR-182): the price, its sales tax and the total the answer is for. A real
 * description list, so a screen reader hears each name with its figure; each amount goes through `Money`, drawn plain
 * (they are sizes of one purchase, not money moving). Nothing when the household adds no tax (a rate of 0): the answer is
 * then about the price alone, as it always was. A purchase marked "No sales tax" shows the tax as none, so the total is
 * plainly the price.
 */
export function PriceLines({ price }: { price: PriceBreakdown }) {
	if (price.kind === "none") return null;
	return (
		<dl class="spend-price" aria-label="Price with sales tax">
			<div>
				<dt>Price</dt>
				<dd>
					<Money cents={price.priceCents} plain />
				</dd>
			</div>
			<div>
				<dt>{price.kind === "taxed" ? `Sales tax (${salesTaxRateText(price.rateBp)})` : "Sales tax"}</dt>
				<dd>{price.kind === "taxed" ? <Money cents={price.taxCents} plain /> : "None"}</dd>
			</div>
			<div class="spend-price-total">
				<dt>Total</dt>
				<dd>
					<Money cents={price.totalCents} plain />
				</dd>
			</div>
		</dl>
	);
}
