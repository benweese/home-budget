import { MoneyParts, Money } from "./components/Money.tsx";

/** The amounts the gallery draws: made-up numbers, one of each kind the money rule (MR-160) tells apart. */
const ROWS = [
	{ label: "Money out (a transaction)", cents: -1_950, flow: true },
	{ label: "Money in (a paycheck)", cents: 310_000, flow: true },
	{ label: "Zero", cents: 0, flow: true },
	{ label: "A balance below zero", cents: -33_505, flow: false },
	{ label: "A balance above zero", cents: 544_750, flow: false },
] as const;

function Rows() {
	return (
		<ul class="gallery-money-rows">
			{ROWS.map((row) => (
				<li key={row.label}>
					<span>{row.label}: </span>
					<Money cents={row.cents} flow={row.flow} />
				</li>
			))}
		</ul>
	);
}

/**
 * Money (MR-160): money out is red with a minus, money in is green with no sign, zero is plain. Shown on the three
 * surfaces an amount sits on (the page, a card and a tile inside a card), and as a line with figures in it.
 */
export function MoneyGallery() {
	return (
		<>
			<p>
				Money out is red with a minus sign, money in is green with none, zero is plain. The sign carries the
				meaning: colour is never the only cue. A screen reader hears "Money out" or "Money in" before a
				transaction's amount, and "minus" for the sign of a balance (the drawn minus is hidden from it, since
				a screen reader may not speak it).
			</p>
			<div class="gallery-money-surface">
				<h3>On the page</h3>
				<Rows />
			</div>
			<div class="card">
				<h3>On a card</h3>
				<Rows />
				<div class="gallery-money-inner">
					<h4>On a tile inside a card</h4>
					<Rows />
				</div>
			</div>
			<p>
				<MoneyParts parts={["Lowest day ahead: ", { cents: -13_632 }, " on Mon, Dec 14"]} />
			</p>
			<p>
				<MoneyParts parts={[{ cents: -7_500 }, " left"]} />
			</p>
		</>
	);
}
