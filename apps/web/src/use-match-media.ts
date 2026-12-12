import { useEffect, useState } from "preact/hooks";

/** The width the app switches layouts at: 56rem, the same query the CSS uses (the width a desktop-only page would need; the Menu would list one only from here). */
export const WIDE_SCREEN = "(min-width: 56rem)";

/**
 * The width the sidebar is always showing from: 74rem, where a rem is the PAGE's own (the root font size), not the browser's
 * default that a media query counts. The pages are laid out for a screen at least as wide as their own breakpoint (56rem for
 * tables, 60rem for the Ledger's five days and Partner's two columns) and the sidebar takes 15rem of it, so 74rem leaves the
 * page 59rem: nothing a page draws for a wide screen is ever squeezed. Counting the page's own rem is what puts 200% text on
 * a desktop in the phone's panel (74rem is then 2368px): a media query would not see a larger root font. The CSS says the same
 * number in a container query on `.shell` (`test/sidebar-css.test.ts` keeps them together), and `useRemWide` reads it in script.
 */
export const SIDEBAR_FROM_REM = 74;

/**
 * The width the dashboard's grid goes from three columns to five: 90rem of page, in the page's own rem (`useRemWide`). The
 * sidebar takes 15rem of it, so five columns get 75rem: at least 14rem each. Below it (and from 56rem) the grid is three
 * columns; a phone is one. The CSS follows the grid's `data-columns`, so the two can't disagree. Browser zoom shrinks the window in CSS
 * pixels (so in rem), which can only move the grid to fewer columns: never five cramped ones.
 */
export const DASHBOARD_FIVE_FROM_REM = 90;

/** The width the header's grid goes from stacked rows to one row (40rem): the demo's login then sits before the avatar. */
export const HEADER_ONE_ROW = "(min-width: 40rem)";

/**
 * The width the shared envelope cards switch at: 60rem. Below it (a phone) the cards collapse behind a toggle; from it
 * there is no toggle and the cards are always shown. Not the 56rem of the layout, on purpose: the Ledger's five day
 * columns begin at 60rem too.
 */
export const ENVELOPES_WIDE = "(min-width: 60rem)";

/**
 * Whether a media query matches now and as it changes. Read on the first render, so there is no flash; where the
 * browser has no `matchMedia` (a test of plain markup) it answers true, the wide layout, which has everything.
 */
export function useMatchMedia(query: string): boolean {
	const [matches, setMatches] = useState(() =>
		typeof matchMedia === "function" ? matchMedia(query).matches : true,
	);
	useEffect(() => {
		if (typeof matchMedia !== "function") return undefined;
		const list = matchMedia(query);
		const update = (): void => {
			setMatches(list.matches);
		};
		update();
		list.addEventListener("change", update);
		return () => {
			list.removeEventListener("change", update);
		};
	}, [query]);
	return matches;
}

/**
 * Whether the page is at least `rems` wide, counting a rem as the page's own root font size: a media query counts the
 * browser's default size, so it never sees text made larger in the page (iPadOS Dynamic Type, a larger root font) and the
 * page would be squeezed beside the sidebar. Measures a hidden probe `rems` wide (fixed, so it adds no scrolling), kept
 * up to date by a ResizeObserver on the probe (it changes size when the root font does) and the window's resize. Where there is no
 * document (a plain Node test) it answers true, the wide layout.
 */
export function useRemWide(rems: number): boolean {
	const [wide, setWide] = useState(() => measureRemWide(rems));
	useEffect(() => {
		const probe = document.createElement("div");
		probe.setAttribute("aria-hidden", "true");
		for (const [name, value] of [
			["position", "fixed"],
			["inset-block-start", "0"],
			["inset-inline-start", "0"],
			["width", `${String(rems)}rem`],
			["height", "0"],
			["overflow", "hidden"],
			["visibility", "hidden"],
			["pointer-events", "none"],
		] as const)
			probe.style.setProperty(name, value);
		document.body.append(probe);
		const update = (): void => {
			setWide(document.documentElement.clientWidth >= probe.getBoundingClientRect().width);
		};
		const observer = typeof ResizeObserver === "function" ? new ResizeObserver(update) : undefined;
		observer?.observe(probe);
		window.addEventListener("resize", update);
		update();
		return () => {
			observer?.disconnect();
			window.removeEventListener("resize", update);
			probe.remove();
		};
	}, [rems]);
	return wide;
}

function measureRemWide(rems: number): boolean {
	if (typeof document === "undefined") return true;
	const rootPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
	return !Number.isFinite(rootPx) || document.documentElement.clientWidth >= rems * rootPx;
}
