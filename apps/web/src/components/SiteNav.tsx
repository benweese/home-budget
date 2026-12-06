import { useId } from "preact/hooks";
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
 * Pages with a `group` ("Manage": the admin's editors) are not at the top level. On the menu bar the group is one native
 * `<details>` dropdown button ("Manage", a disclosure, not a hover menu) with its pages in a list under it; in the phone's
 * hamburger it is a labelled section (a heading and its own list) so every page is one press from the open menu.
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
	startGroupOpen = false,
}: {
	links: readonly NavLink[];
	/** The landmark's name: "Switch page" in the app. The gallery shows more than one menu and names the extras. */
	label?: string;
	/** Only for the gallery: draws the hamburger open. */
	startOpen?: boolean;
	/** Only for the gallery: draws the phone's hamburger at any width, so both looks can be shown on one page. */
	forceMenu?: boolean;
	/** Only for the gallery: draws the menu bar's group (Manage) open. */
	startGroupOpen?: boolean;
}) {
	const menu = useDisclosure();
	const wideScreen = useMatchMedia(WIDE_SCREEN);
	const wide = wideScreen && !forceMenu;
	const shown = links.filter((link) => wideScreen || !link.desktopOnly);
	if (shown.length === 0) return null;
	const entries = entriesOf(shown);
	if (wide) {
		return (
			<nav class="site-nav site-menubar" aria-label={label}>
				<ul class="site-menubar-list">
					{entries.map((entry) =>
						entry.kind === "link" ? (
							<li key={entry.link.path}>
								<AppLink href={entry.link.path} current={entry.link.current} class="site-menubar-link">
									{entry.link.label}
								</AppLink>
							</li>
						) : (
							<li key={`group-${entry.name}`}>
								<MenubarGroup name={entry.name} links={entry.links} startOpen={startGroupOpen} />
							</li>
						),
					)}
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
					{entries.map((entry) =>
						entry.kind === "link" ? (
							<li key={entry.link.path}>
								<AppLink
									href={entry.link.path}
									current={entry.link.current}
									class="site-nav-link"
									onNavigated={menu.close}
								>
									{entry.link.label}
								</AppLink>
							</li>
						) : (
							<li key={`group-${entry.name}`} class="site-nav-section">
								<PhoneSection name={entry.name} links={entry.links} onNavigated={menu.close} />
							</li>
						),
					)}
				</ul>
			</details>
		</nav>
	);
}

type NavEntry =
	| { readonly kind: "link"; readonly link: NavLink }
	| { readonly kind: "group"; readonly name: string; readonly links: readonly NavLink[] };

/** The menu's entries in order: a page with no group is itself; the pages of one group are one entry, where its first page is. */
function entriesOf(links: readonly NavLink[]): NavEntry[] {
	const entries: NavEntry[] = [];
	for (const link of links) {
		if (link.group === undefined) {
			entries.push({ kind: "link", link });
			continue;
		}
		const name = link.group;
		const existing = entries.find((e) => e.kind === "group" && e.name === name);
		if (existing?.kind === "group")
			entries[entries.indexOf(existing)] = { ...existing, links: [...existing.links, link] };
		else entries.push({ kind: "group", name, links: [link] });
	}
	return entries;
}

/** A group on the menu bar: one native disclosure button with the pages in a list under it. */
function MenubarGroup({
	name,
	links,
	startOpen,
}: {
	name: string;
	links: readonly NavLink[];
	startOpen: boolean;
}) {
	const group = useDisclosure();
	const here = links.some((link) => link.current);
	return (
		<details ref={group.ref} class="site-menubar-group" open={startOpen} {...group.props}>
			<summary class="site-menubar-link site-menubar-group-button" data-here={here ? "true" : undefined}>
				<span>{name}</span>
				<span class="site-menubar-group-chevron">
					<Icon name="chevron-down" />
				</span>
				{here && <span class="visually-hidden">, current section</span>}
			</summary>
			<ul class="site-menubar-group-list">
				{links.map((link) => (
					<li key={link.path}>
						<AppLink href={link.path} current={link.current} class="site-nav-link" onNavigated={group.close}>
							{link.label}
						</AppLink>
					</li>
				))}
			</ul>
		</details>
	);
}

/** A group in the phone's hamburger: a written heading and its own list (so a screen reader says how many pages it has). */
function PhoneSection({
	name,
	links,
	onNavigated,
}: {
	name: string;
	links: readonly NavLink[];
	onNavigated: () => void;
}) {
	const id = useId();
	return (
		<>
			<p class="site-nav-heading" id={id}>
				{name}
			</p>
			<ul aria-labelledby={id}>
				{links.map((link) => (
					<li key={link.path}>
						<AppLink href={link.path} current={link.current} class="site-nav-link" onNavigated={onNavigated}>
							{link.label}
						</AppLink>
					</li>
				))}
			</ul>
		</>
	);
}
