import type { ComponentChildren } from "preact";
import { Button } from "./Button.tsx";
import { Icon } from "./Icon.tsx";

/**
 * The line above a list: how many there are, and (when some need fixing) how many and a button that shows just those. The words
 * come from core (the whole list, never narrowed by a filter, so a filter never hides a problem). The counts line is a polite live
 * region, so a screen reader hears "Showing 1 of 7." as the list narrows.
 */
export function ListCounts({
	countText,
	problemText,
	problemLabel,
	onShowProblems,
}: {
	countText: string;
	problemText: string;
	/** The button's words ("Show the ones that need fixing"). Needs `onShowProblems`. */
	problemLabel?: string;
	onShowProblems?: () => void;
}) {
	return (
		<div class="hb-list-counts">
			<p class="hb-list-count" aria-live="polite">
				<span>{countText}</span>
				{problemText !== "" && (
					<span class="hb-list-problem">
						<Icon name="alert" />
						{problemText}
					</span>
				)}
			</p>
			{problemText !== "" && onShowProblems !== undefined && problemLabel !== undefined && (
				<button type="button" class="hb-text-button" onClick={onShowProblems}>
					{problemLabel}
				</button>
			)}
		</div>
	);
}

/**
 * An empty list does three jobs: the title says why it is empty, the body says what the page is for, and there is one
 * button for the first thing to do. (The toolbar is left out while the list is empty, so there is only this one Add.)
 */
export function EmptyState({
	title,
	children,
	addLabel,
	onAdd,
	addAttrs = {},
}: {
	title: string;
	/** What the page is for, in a sentence or two. */
	children: ComponentChildren;
	addLabel: string;
	onAdd: () => void;
	/** Extra attributes for the button's wrapper, so a page can move focus back to it. */
	addAttrs?: Readonly<Record<string, string>>;
}) {
	return (
		<div class="hb-empty">
			<h3>{title}</h3>
			<p>{children}</p>
			<span {...addAttrs}>
				<Button onPress={onAdd}>{addLabel}</Button>
			</span>
		</div>
	);
}

/** A search or filter that hides every row: a different message from "empty", with a button to get the rows back. */
export function NoMatch({
	text,
	clearLabel,
	onClear,
}: {
	text: string;
	clearLabel: string;
	onClear: () => void;
}) {
	return (
		<div class="hb-empty hb-no-match">
			<p>{text}</p>
			<Button variant="secondary" onPress={onClear}>
				{clearLabel}
			</Button>
		</div>
	);
}
