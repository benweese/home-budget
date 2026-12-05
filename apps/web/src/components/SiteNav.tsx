import { useEffect, useRef } from "preact/hooks";
import type { NavLink } from "../route-match.ts";
import { useMatchMedia, WIDE_SCREEN } from "../use-match-media.ts";
import { AppLink } from "./AppLink.tsx";
import { Icon } from "./Icon.tsx";

/**
 * "Switch page": the page menu, one native `<details>` at every width. Its button is a bordered "Menu" (three lines
 * and the word); the pages are a list of real links inside `<nav aria-label="Switch page">`, from the routes registry,
 * the page you are on bold and underlined with `aria-current="page"`. Enter / Space open it; Escape closes it and puts
 * focus back on the button; focus leaving it, a press anywhere else, or picking a page closes it. There is one list
 * and one button, so a screen reader never meets a pair.
 *
 * A page that needs a wide screen (`desktopOnly`, Reconcile) is left out of the list below 56rem, as the phone's row
 * always did: it would only lead to the "This screen is desktop only" card. (The list is real conditional rendering,
 * through `useMatchMedia`.) Someone who opens that address on a phone still gets the card, with links to the pages
 * that fit.
 */
export function SiteNav({
	links,
	label = "Switch page",
	startOpen = false,
	logOutHref,
}: {
	links: readonly NavLink[];
	/** The landmark's name: "Switch page" in the app. The gallery shows more than one menu and names the extras. */
	label?: string;
	/** Only for the gallery: draws the menu open. */
	startOpen?: boolean;
	/** The real app's Log out address: the last item of the list, a plain link (it leaves the app). None on the demo. */
	logOutHref?: string | undefined;
}) {
	const menu = useRef<HTMLDetailsElement>(null);
	const wide = useMatchMedia(WIDE_SCREEN);
	const close = (): void => {
		if (menu.current !== null) menu.current.open = false;
	};
	useEffect(() => {
		// A press on the page outside the menu closes it (the focus rule below only sees focus move).
		// pointerdown, not click: iOS Safari fires no click for a tap on plain text.
		const onPress = (event: Event): void => {
			const menuEl = menu.current;
			if (menuEl?.open !== true) return;
			if (event.target instanceof Node && menuEl.contains(event.target)) return;
			menuEl.open = false;
		};
		document.addEventListener("pointerdown", onPress);
		return () => {
			document.removeEventListener("pointerdown", onPress);
		};
	}, []);
	const shown = links.filter((link) => wide || !link.desktopOnly);
	if (shown.length === 0 && logOutHref === undefined) return null;
	return (
		<nav class="site-nav" aria-label={label}>
			<details
				ref={menu}
				class="site-nav-menu"
				open={startOpen}
				onKeyDown={(event) => {
					if (event.key !== "Escape" || !menu.current?.open) return;
					close();
					menu.current.querySelector("summary")?.focus();
				}}
				onFocusOut={(event) => {
					// Only when focus really lands elsewhere: a mouse press on a link in Safari has no related target.
					const to = event.relatedTarget;
					if (to instanceof Node && !menu.current?.contains(to)) close();
				}}
			>
				<summary class="site-nav-summary">
					<Icon name="menu" />
					<span>Menu</span>
				</summary>
				<ul class="site-nav-list">
					{shown.map((link) => (
						<li key={link.path}>
							<AppLink href={link.path} current={link.current} class="site-nav-link" onNavigated={close}>
								{link.label}
							</AppLink>
						</li>
					))}
					{logOutHref !== undefined && (
						<li>
							<a class="site-nav-link" href={logOutHref} onClick={close}>
								Log out
							</a>
						</li>
					)}
				</ul>
			</details>
		</nav>
	);
}
