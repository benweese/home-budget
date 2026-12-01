import { useRef } from "preact/hooks";
import type { NavLink } from "../route-match.ts";
import { AppLink } from "./AppLink.tsx";

/**
 * "Switch page": the links to the app's main pages, from the routes registry. On a phone they are a compact row of
 * plain links under the app name; from 56rem up they sit in a menu (a native `<details>`: Enter / Space opens it,
 * Escape or leaving it closes it). Both are the same real links, and CSS shows one of them (the other is
 * `display: none`, so a screen reader never meets the pair). The row is for phones, so it leaves out a page that needs a
 * wide screen (Reconcile); the menu, which only shows on a wide screen, lists it.
 */
export function SiteNav({ links }: { links: readonly NavLink[] }) {
	const menu = useRef<HTMLDetailsElement>(null);
	if (links.length === 0) return null;
	const close = (): void => {
		if (menu.current !== null) menu.current.open = false;
	};
	// Two lists of the same links: each needs its own elements.
	const items = (forPhone: boolean) =>
		links
			.filter((link) => !(forPhone && link.desktopOnly))
			.map((link) => (
				<li key={link.path}>
					<AppLink href={link.path} current={link.current} class="site-nav-link" onNavigated={close}>
						{link.label}
					</AppLink>
				</li>
			));
	return (
		<nav class="site-nav" aria-label="Switch page">
			<ul class="site-nav-row">{items(true)}</ul>
			<details
				ref={menu}
				class="site-nav-menu"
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
				<summary class="site-nav-summary">Switch page</summary>
				<ul class="site-nav-list">{items(false)}</ul>
			</details>
		</nav>
	);
}
