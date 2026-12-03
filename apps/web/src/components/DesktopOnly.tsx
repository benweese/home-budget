import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";
import { PATHS } from "../paths.ts";
import { useMatchMedia, WIDE_SCREEN } from "../use-match-media.ts";
import { AppLink } from "./AppLink.tsx";
import { Icon } from "./Icon.tsx";

/** The pages a phone can use instead, offered on the card. */
export interface DesktopOnlyLink {
	readonly path: string;
	readonly label: string;
}

/** The two layouts' front pages, for the admin (the only person who is ever shown the card). */
export const ADMIN_PHONE_LINKS: readonly DesktopOnlyLink[] = [
	{ path: PATHS.dashboard, label: "Open the dashboard" },
	{ path: PATHS.spend, label: "Open Can I spend this?" },
];

/**
 * A page that needs a wide screen. Below 56rem (the same width the "Switch page" menu starts at, in rem so large text
 * counts) only the card is shown: what is going on in plain words and where to go instead. From 56rem the page itself is
 * shown and the card is not. Both are always in the page and CSS picks one (`display: none` takes the other out of
 * the reading order too), so there is no flash while a script measures the screen. The page's own content is only
 * mounted from 56rem on (a phone never builds it, so it never reads its data).
 */
export function DesktopOnly({
	title,
	links,
	showCard = false,
	note,
	children,
}: {
	/** The page's name: its heading, on the phone as well as on a wide screen. */
	title: string;
	links: readonly DesktopOnlyLink[];
	/** Always show the card, whatever the width, and leave out the page heading (the gallery has its own: it checks the card on a wide screen too). */
	showCard?: boolean;
	/** Something to say on the card after its words, e.g. a Try again button when the role couldn't be read. */
	note?: ComponentChildren;
	children: ComponentChildren;
}) {
	const headingId = useId();
	const wide = useMatchMedia(WIDE_SCREEN);
	return (
		<div class={`desktop-only${showCard ? " desktop-only--card" : ""}`}>
			<div class="desktop-only-phone">
				{!showCard && <h1 class="page-title">{title}</h1>}
				<section class="card desktop-only-card" aria-labelledby={headingId}>
					<h2 id={headingId}>
						<Icon name="info" />
						This screen is desktop only
					</h2>
					<p>
						{title} needs a wider screen than this one. Open it on a computer, turn a tablet sideways, or zoom
						out or make the text smaller.{links.length > 0 && " You can use these pages here:"}
					</p>
					{links.length > 0 && (
						<ul class="desktop-only-links">
							{links.map((link) => (
								<li key={link.path}>
									<AppLink href={link.path} class="hb-footer-link">
										{link.label}
									</AppLink>
								</li>
							))}
						</ul>
					)}
					{(!wide || showCard) && note}
				</section>
			</div>
			<div class="desktop-only-page">{wide && !showCard ? children : null}</div>
		</div>
	);
}
