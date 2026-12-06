import { useId } from "preact/hooks";
import { ERROR_SUMMARY_FROM } from "./list-kit.ts";
import { useLabelledBy } from "./StateScope.tsx";

export interface ErrorSummaryItem {
	/** Names the field (the page decides what a key means: it is handed back to `onPick`). */
	readonly key: string;
	/** The field's own message; it is also the link's words. */
	readonly message: string;
}

export interface ErrorSummaryProps {
	readonly items: readonly ErrorSummaryItem[];
	/** A link was pressed: move focus to that field. */
	readonly onPick: (key: string) => void;
	/** Extra attributes for the box, so a page can find it to move focus there (`data-ali-focus`). */
	readonly focusAttrs?: Readonly<Record<string, string>>;
}

/**
 * "There is a problem": the form's mistakes in one place, a link for each field. Shown from two mistakes on (one mistake
 * keeps focus on its field, as before); the page moves focus to the box (`tabIndex` -1). Each field still carries its own message.
 */
export function ErrorSummary({ items, onPick, focusAttrs = {} }: ErrorSummaryProps) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (items.length < ERROR_SUMMARY_FROM) return null;
	return (
		<div class="hb-error-summary" role="group" aria-labelledby={labelledBy} tabIndex={-1} {...focusAttrs}>
			<h4 id={titleId} class="hb-error-summary-title">
				There is a problem
			</h4>
			<ul>
				{items.map((item) => (
					<li key={item.key}>
						<a
							href="#"
							onClick={(event) => {
								event.preventDefault();
								onPick(item.key);
							}}
						>
							{item.message}
						</a>
					</li>
				))}
			</ul>
		</div>
	);
}
