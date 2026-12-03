import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";

/** A card with a heading and its words: a named region (the heading names it). The id is made per use, so the gallery may show several. */
export function HelpSection({
	title,
	children,
	className = "help-section",
	icon,
}: {
	title: string;
	children: ComponentChildren;
	className?: string;
	icon?: ComponentChildren;
}) {
	const id = useId();
	return (
		<section class={`card ${className}`} aria-labelledby={id}>
			<h2 id={id}>
				{icon}
				{title}
			</h2>
			{children}
		</section>
	);
}
