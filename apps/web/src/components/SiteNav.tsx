import type { NavLink } from "../route-match.ts";
import { useMatchMedia, WIDE_SCREEN } from "../use-match-media.ts";
import { AppLink } from "./AppLink.tsx";
import { Icon } from "./Icon.tsx";
import { useDisclosure } from "./use-disclosure.ts";

/**
 * "Switch page": the page navigation, one `<nav aria-label="Switch page">` of real links from the routes registry, the
 * page you are on bold and underlined with `aria-current="page"`. It has two looks and only one is ever in the page
 * (real conditional rendering, through `useMatchMedia`, so a screen reader never meets a pair):
 *
 * - From 56rem, a menu bar: the pages side by side in a row, always showing. No scripting: they are just links.
 * - Below 56rem (a phone), the hamburger: one native `<details>` with a bordered "Menu" button (three lines and the
 *   word) and the pages in a list under it. Enter / Space open it; Escape closes it and puts focus back on the button;
 *   focus leaving it, a press anywhere else, or picking a page closes it.
 *
 * A page that needs a wide screen (`desktopOnly`, Reconcile) is only in the list from 56rem, as the phone's menu
 * always left it out: it would only lead to the "This screen is desktop only" card. Someone who opens that address on
 * a phone still gets the card, with links to the pages that fit. Account, Settings and Log out are not here: they live
 * under the avatar (`AccountMenu`).
 */
export function SiteNav({
	links,
	label = "Switch page",
	startOpen = false,
	forceMenu = false,
}: {
	links: readonly NavLink[];
	/** The landmark's name: "Switch page" in the app. The gallery shows more than one menu and names the extras. */
	label?: string;
	/** Only for the gallery: draws the hamburger open. */
	startOpen?: boolean;
	/** Only for the gallery: draws the phone's hamburger at any width, so both looks can be shown on one page. */
	forceMenu?: boolean;
}) {
	const menu = useDisclosure();
	const wideScreen = useMatchMedia(WIDE_SCREEN);
	const wide = wideScreen && !forceMenu;
	const shown = links.filter((link) => wideScreen || !link.desktopOnly);
	if (shown.length === 0) return null;
	if (wide) {
		return (
			<nav class="site-nav site-menubar" aria-label={label}>
				<ul class="site-menubar-list">
					{shown.map((link) => (
						<li key={link.path}>
							<AppLink href={link.path} current={link.current} class="site-menubar-link">
								{link.label}
							</AppLink>
						</li>
					))}
				</ul>
			</nav>
		);
	}
	return (
		<nav class="site-nav" aria-label={label}>
			<details ref={menu.ref} class="site-nav-menu" open={startOpen} {...menu.props}>
				<summary class="site-nav-summary">
					<Icon name="menu" />
					<span>Menu</span>
				</summary>
				<ul class="site-nav-list">
					{shown.map((link) => (
						<li key={link.path}>
							<AppLink href={link.path} current={link.current} class="site-nav-link" onNavigated={menu.close}>
								{link.label}
							</AppLink>
						</li>
					))}
				</ul>
			</details>
		</nav>
	);
}
