import type { ComponentChildren } from "preact";

export interface SummaryItem {
	readonly term: string;
	readonly value: ComponentChildren;
}

/** A row's facts as key and value (a native `<dl>`, one `div` per pair), so a screen reader and Voice Control get the same words as the eye. */
export function SummaryList({ items }: { items: readonly SummaryItem[] }) {
	return (
		<dl class="hb-summary">
			{items.map((item) => (
				<div key={item.term} class="hb-summary-row">
					<dt>{item.term}</dt>
					<dd>{item.value}</dd>
				</div>
			))}
		</dl>
	);
}
