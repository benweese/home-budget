import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";

/** A card with a heading and its words: a named region (the heading names it). The id is made per use, so the gallery may show several. */
export function HelpSection({
	title,
	children,
	className = "help-section",
	icon,
	headingId,
}: {
	title: string;
	children: ComponentChildren;
	className?: string;
	icon?: ComponentChildren;
	/** The heading's id, when a "Jump to" link points at it; the heading then takes focus (tabindex -1) when the link is pressed. */
	headingId?: string | undefined;
}) {
	const made = useId();
	const id = headingId ?? made;
	return (
		<section class={`card ${className}`} aria-labelledby={id}>
			<h2 id={id} tabIndex={headingId === undefined ? undefined : -1}>
				{icon}
				{title}
			</h2>
			{children}
		</section>
	);
}
