import { useId } from "preact/hooks";
import { ERROR_SUMMARY_FROM, type FocusAttrs } from "./list-kit.ts";
import { useLabelledBy } from "./StateScope.tsx";

/** One mistake listed by {@link ErrorSummary}. */
export interface ErrorSummaryItem {
	/** Names the field (the page decides what a key means: it is handed back to `onPick`). */
	readonly key: string;
	/** The `id` of the field's input: the link's `href` is `#<fieldId>`, so a link works as a link too (hover, "copy link"). */
	readonly fieldId: string;
	/** The field's own message; it is also the link's words. */
	readonly message: string;
}

/** A form's mistakes gathered in one box, for when there are two or more. */
export interface ErrorSummaryProps {
	readonly items: readonly ErrorSummaryItem[];
	/** A link was pressed: move focus to that field (the page's own way; the link's `href` is the fallback). */
	readonly onPick: (key: string) => void;
	/** Extra attributes for the box, so a page can find it to move focus there (`data-ali-focus`). */
	readonly focusAttrs?: FocusAttrs;
	/** The heading's level: 4 (the default) under a level-3 form heading, 3 where the form's own heading is level 2. */
	readonly level?: 3 | 4;
}

/**
 * "There is a problem": the form's mistakes in one place, a link for each field. Shown from two mistakes on (one mistake
 * keeps focus on its field, as before); the page moves focus to the box (`tabIndex` -1). Each field still carries its own message.
 */
export function ErrorSummary({ items, onPick, focusAttrs = {}, level = 4 }: ErrorSummaryProps) {
	const titleId = useId();
	const countId = `${titleId}-count`;
	const Title = level === 3 ? "h3" : "h4";
	// The box is named by its heading and the count, so what focus reads is "There is a problem, 2 fields need fixing, group".
	const labelledBy = `${useLabelledBy(titleId)} ${countId}`;
	if (items.length < ERROR_SUMMARY_FROM) return null;
	return (
		<div class="hb-error-summary" role="group" aria-labelledby={labelledBy} tabIndex={-1} {...focusAttrs}>
			<Title id={titleId} class="hb-error-summary-title">
				There is a problem
			</Title>
			<span id={countId} class="visually-hidden">{`${String(items.length)} fields need fixing.`}</span>
			<ul>
				{items.map((item) => (
					<li key={item.key}>
						<a
							href={`#${item.fieldId}`}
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
