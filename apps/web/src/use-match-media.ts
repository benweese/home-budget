import { useEffect, useState } from "preact/hooks";

/** The width the app switches layouts at: 56rem, the same query the CSS uses (the width a desktop-only page would need; the Menu would list one only from here). */
export const WIDE_SCREEN = "(min-width: 56rem)";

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
