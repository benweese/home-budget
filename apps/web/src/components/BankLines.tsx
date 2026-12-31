/** A linked savings account's newest bank lines (MR-590), folded away: what counts as a deposit and what doesn't. */

import type { ListedDepositLineView } from "@home-budget/core";
import { Money } from "./Money.tsx";
import "./bank-lines.css";

const WORDS = {
	title: (n: number): string => `Latest lines from the bank (${String(n)})`,
	counted: "Counted as a deposit",
	notCounted: "Not counted",
	noText: "No description",
} as const;

export const BANK_LINES_WORDS = WORDS;

/** `name` ends the fold's name for a screen reader, so one page's folds can be told apart. */
export function BankLines({ name, lines }: { name: string; lines: readonly ListedDepositLineView[] }) {
	if (lines.length === 0) return null;
	return (
		<details class="bank-lines">
			<summary>
				{WORDS.title(lines.length)}
				<span class="visually-hidden">{`, ${name}`}</span>
			</summary>
			<ul>
				{lines.map((line, i) => (
					<li key={`${String(i)}:${line.dayText}`}>
						<span>
							{line.dayText}: <Money cents={line.cents} flow />
						</span>
						<span>{line.text === "" ? WORDS.noText : line.text}</span>
						<span class="bank-lines-note">{line.counted ? WORDS.counted : WORDS.notCounted}</span>
					</li>
				))}
			</ul>
		</details>
	);
}
