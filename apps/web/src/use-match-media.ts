import { useEffect, useState } from "preact/hooks";

/** The width the app switches layouts at: 56rem, the same query the CSS uses (desktop-only pages; the Menu lists a desktop-only page only from here). */
export const WIDE_SCREEN = "(min-width: 56rem)";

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
