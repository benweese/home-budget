/**
 * The phone's bottom tab bar, as pure data (no browser): which tabs there are, in what order, what each is called, and which
 * one marks where you are. `TabBar.tsx` only draws it. ADR 0033.
 */

import type { IconName } from "./components/Icon.tsx";
import { ACCOUNT_EXTRA_LINKS } from "./pages/account/account-links.ts";
import { ENVELOPE_CHARGES_ROUTE, PATHS } from "./paths.ts";
import { hubRoute, matchRoute, normalizePath, offeredTo, type Route } from "./route-match.ts";
import type { Role } from "./data/data-source.ts";

/**
 * The one switch for the words under the icons. The owner chose icons only (a bar of five labelled tabs breaks words in the
 * middle at 200% text); some people need the words, so turning them on is this one line: `true` draws each tab's short word
 * (`word`) under its icon and the bar grows to fit. Either way every tab has its full name as hidden text, so a screen
 * reader and voice control hear the same names. `test/components/TabBar.test.tsx` holds both modes.
 */
export const TAB_BAR_SHOWS_WORDS = false;

/** The four pages that get a tab, in the bar's order (the fifth tab is the Menu). */
export const TAB_ORDER: readonly string[] = [PATHS.spend, PATHS.ledger, PATHS.goals, PATHS.bob];

/** Each tab's icon and short word (the word is only drawn when `TAB_BAR_SHOWS_WORDS` is on). */
const TAB_LOOKS: Readonly<Record<string, { icon: IconName; word: string }>> = {
	[PATHS.spend]: { icon: "spend", word: "Spend" },
	[PATHS.ledger]: { icon: "ledger", word: "Ledger" },
	[PATHS.goals]: { icon: "goals", word: "Goals" },
	[PATHS.bob]: { icon: "bob", word: "Ask Bob" },
};

/** The pages that belong to a tab's section without being in the navigation: the tab marks them as its current section. */
const SECTION_OF: Readonly<Record<string, string>> = {
	[PATHS.ledgerSearch]: PATHS.ledger,
};

/**
 * Pages the Menu's panel leads to that no route entry of the navigation lists: the Account page's rows, the emergency page, and
 * one envelope's charges (reached from an envelope, and Envelopes lives in the panel on a phone, so the Menu is its section).
 */
const PANEL_EXTRA_PATHS: readonly string[] = [
	...ACCOUNT_EXTRA_LINKS.map((l) => l.path),
	PATHS.emergency,
	ENVELOPE_CHARGES_ROUTE,
];

/** "page": the page you are on (`aria-current="page"`); "section": a page inside it (`aria-current="true"`); none. */
export type TabState = "page" | "section" | undefined;

/** One link of the phone's bottom bar. */
export interface Tab {
	readonly path: string;
	/** The page's full name, exactly as the sidebar names it: the link's accessible name. */
	readonly label: string;
	/** The short word drawn under the icon when `TAB_BAR_SHOWS_WORDS` is on. */
	readonly word: string;
	readonly icon: IconName;
	readonly state: TabState;
}

/** The fifth tab: a button that opens the panel, not a link. It is never "the page", only the current section. */
export interface MenuTab {
	readonly label: "Menu";
	readonly word: "Menu";
	readonly icon: IconName;
	readonly state: "section" | undefined;
}

/** What the phone's bottom bar draws for one page and one person. */
export interface TabBarModel {
	readonly tabs: readonly Tab[];
	readonly menu: MenuTab;
}

/**
 * The tab bar for a path and a role: the four page tabs this person is offered (a page that is not theirs, or has no words in
 * the table, is left out), then the Menu. The current page's tab is "page"; a page inside a tab's section (the Ledger's Search)
 * marks that tab "section", and so does a page in a hub that has a tab (Debts marks Goals). The Menu is "section" when the
 * page lives in its panel: the rest of the sidebar's list (Dashboard, Envelopes and one envelope's charges, the other hubs
 * and their pages), the Account page and the pages it leads to (the admin's editors, Settings, Help and emergency). The
 * landing redirect, the gallery and a page that isn't there mark nothing.
 */
export function tabBar(routes: readonly Route[], path: string, role: Role | undefined): TabBarModel {
	const here = normalizePath(path);
	const matched = matchRoute(routes, here);
	// The tab whose section the page is in, when it is not the tab's own page: named in SECTION_OF, or the page's hub.
	const sectionTab =
		matched === undefined ? undefined : (SECTION_OF[matched.path] ?? hubRoute(routes, matched)?.path);
	const tabs = TAB_ORDER.flatMap((tabPath): Tab[] => {
		const route = routes.find((r) => r.path === tabPath);
		const look = TAB_LOOKS[tabPath];
		if (route?.nav === undefined || look === undefined || !offeredTo(route, role)) return [];
		const state: TabState = tabPath === here ? "page" : tabPath === sectionTab ? "section" : undefined;
		return [{ path: tabPath, label: route.nav, word: look.word, icon: look.icon, state }];
	});
	const inPanel =
		matched !== undefined &&
		!TAB_ORDER.includes(matched.path) &&
		!(sectionTab !== undefined && TAB_ORDER.includes(sectionTab)) &&
		(matched.nav !== undefined || PANEL_EXTRA_PATHS.includes(matched.path));
	return {
		tabs,
		menu: { label: "Menu", word: "Menu", icon: "menu", state: inPanel ? "section" : undefined },
	};
}
