import { signedMoney, type MoneyPart } from "@home-budget/core";
import type { ComponentChildren } from "preact";

export interface MoneyProps {
	/** Signed whole cents: below zero is money out, above zero is money in, zero is neither (MR-160). */
	readonly cents: number;
	/**
	 * A money movement (a transaction, a payday), not a balance: a screen reader is told "Money out" / "Money in" before the
	 * amount, as the Lynx Ledger always has. A balance or a "left" figure leaves it off (the minus sign is read as "minus").
	 */
	readonly flow?: boolean;
	/** Extra classes for the page's own layout (the colour is the money rule's, never the page's). */
	readonly class?: string | undefined;
}

/**
 * The one way the app shows an amount of money (MR-160). Money out is red with a leading minus, money in is green with no
 * sign, zero is plain. The sign carries the meaning, never the colour alone, so it reads the same in forced colours,
 * under Increase Contrast and for a screen reader. The text comes from core's `signedMoney`.
 */
export function Money({ cents, flow = false, class: extra }: MoneyProps) {
	const money = signedMoney(cents);
	return (
		<span class={`hb-amount hb-money hb-money--${money.direction}${extra === undefined ? "" : ` ${extra}`}`}>
			{flow && money.words !== "" && <span class="visually-hidden">{money.words} </span>}
			{money.text}
		</span>
	);
}

/** A line that holds figures (core's `MoneyPart`s): the words as they are, each amount through {@link Money}. */
export function MoneyParts({ parts }: { readonly parts: readonly MoneyPart[] }): ComponentChildren {
	return (
		<>
			{parts.map((part, i) =>
				typeof part === "string" ? (
					part
				) : (
					<Money key={`${String(i)}:${String(part.cents)}`} cents={part.cents} />
				),
			)}
		</>
	);
}
