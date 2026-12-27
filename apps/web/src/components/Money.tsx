import { MINUS, signedMoney, type MoneyPart } from "@home-budget/core";
import type { ComponentChildren } from "preact";

/** How to draw one amount, so money out and money in read the same everywhere. */
export interface MoneyProps {
	/** Signed whole cents: below zero is money out, above zero is money in, zero is neither (MR-160). */
	readonly cents: number;
	/**
	 * A money movement (a transaction, a payday), not a balance: a screen reader is told "Money out" / "Money in" before the
	 * amount, as the Lynx Ledger always has (and then the sign adds nothing to say). A balance or a "left" figure leaves it
	 * off: a screen reader is then told "minus" for money out.
	 */
	readonly flow?: boolean;
	/**
	 * Not money moving: a target or a size ("of $13,000.00"), drawn in the text colour whichever way it points. A figure
	 * that is out still wears the minus.
	 */
	readonly plain?: boolean;
	/** Extra classes for the page's own layout (the colour is the money rule's, never the page's). */
	readonly class?: string | undefined;
}

/**
 * The one way the app shows an amount of money (MR-160). Money out is red with a leading minus, money in is green with no
 * sign, zero is plain. The sign carries the meaning, never the colour alone, so it reads the same in forced colours,
 * under Increase Contrast and for a screen reader. The text comes from core's `signedMoney`.
 *
 * A screen reader doesn't reliably speak U+2212 (some skip it, some say "dash"), so the drawn minus is hidden from it and
 * the word "minus" is spoken in its place, once: `-$12.50` reads "minus $12.50". Beside a flow, "Money out" is the words
 * and the sign is left silent, so it is not said twice.
 */
export function Money({ cents, flow = false, plain = false, class: extra }: MoneyProps) {
	const money = signedMoney(cents);
	const out = money.direction === "out";
	const figure = out ? money.text.slice(MINUS.length) : money.text;
	return (
		<span
			class={`hb-amount hb-money hb-money--${plain ? "plain" : money.direction}${extra === undefined ? "" : ` ${extra}`}`}
		>
			{flow && money.words !== "" && <span class="visually-hidden">{money.words} </span>}
			{out && <span aria-hidden="true">{MINUS}</span>}
			{out && !flow && <span class="visually-hidden">minus </span>}
			{figure}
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
					<Money key={`${String(i)}:${String(part.cents)}`} cents={part.cents} plain={part.plain === true} />
				),
			)}
		</>
	);
}
