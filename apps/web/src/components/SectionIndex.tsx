import { useId } from "preact/hooks";
import { useLabelledBy } from "./StateScope.tsx";

/** One "Jump to" link on a long page. */
export interface SectionIndexItem {
	/** The id of the section the link points at (the link's `href` is `#<id>`). */
	readonly id: string;
	readonly label: string;
}

/** The "Jump to" links of a long page (Help). */
export interface SectionIndexProps {
	/** The visible words above the links: "Jump to". */
	readonly heading: string;
	readonly items: readonly SectionIndexItem[];
	/** A link was pressed: the page opens that section and moves focus there (the link's `href` is the fallback). */
	readonly onPick: (id: string) => void;
	/** Keep the links a wrapping row from 56rem too, for a page that is one narrow column (Help), not an index beside the sections. */
	readonly row?: boolean;
}

/**
 * The links to a page's sections, in one native `<nav>`: a "Jump to" list above the sections on a phone and the index down the
 * left from 56rem (the same links, moved by CSS alone, so Tab order and reading order never change). Plain links with 44px
 * targets; nothing here is scripted beyond the page's own `onPick`.
 */
export function SectionIndex({ heading, items, onPick, row = false }: SectionIndexProps) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<nav
			class={row ? "hb-section-index hb-section-index--row" : "hb-section-index"}
			aria-labelledby={labelledBy}
		>
			<p id={titleId} class="hb-section-index-title">
				{heading}
			</p>
			<ul>
				{items.map((item) => (
					<li key={item.id}>
						<a
							href={`#${item.id}`}
							onClick={(event) => {
								event.preventDefault();
								onPick(item.id);
							}}
						>
							{item.label}
						</a>
					</li>
				))}
			</ul>
		</nav>
	);
}
