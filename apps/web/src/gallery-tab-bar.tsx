/**
 * The phone's bottom tab bar's states for `/gallery` (ADR 0033): the admin and a Member, the current page on a tab, a page
 * inside a tab's section, the Menu as the current section, the panel open, 320px, large text (a frame that scales its text, as the
 * bar's sizes are in em), and the words under the icons (`TAB_BAR_SHOWS_WORDS` on). Made-up pages only. Each bar is drawn in
 * a frame, not fixed to the screen here, and each landmark is named by its caption (`Pages, ...`), so the page's own bar stays
 * unique. Kept out of `Gallery.tsx` so that file stays a list; each caption is wrapped in `State` by the caller.
 */

import type { ComponentChildren } from "preact";
import { TabBar } from "./components/TabBar.tsx";
import { tabBar } from "./tab-bar.ts";
import { PATHS } from "./paths.ts";
import type { Route } from "./route-match.ts";

/** The routes the bar reads, with the words the real table gives them (no pages to draw, so no `render`). */
const page = (path: string, nav: string | undefined, extra: Partial<Route> = {}): Route => ({
	path,
	title: path,
	render: () => null,
	...(nav === undefined ? { navExcluded: "A gallery stand-in" } : { nav }),
	...extra,
});
const ROUTES: readonly Route[] = [
	page(PATHS.spend, "Can I spend this?"),
	page(PATHS.dashboard, "Dashboard"),
	page(PATHS.ledger, "The Lynx Ledger"),
	page(PATHS.ledgerSearch, undefined),
	page(PATHS.envelopes, "Envelopes"),
	page(PATHS.goals, "Goals", { hub: "goals" }),
	page(PATHS.plans, "Savings plans", { home: "goals" }),
	page(PATHS.bob, "Ask Bob"),
	page(PATHS.account, "Account", { home: "foot" }),
];

type Size = string;

/** One bar in its phone-sized frame; `size` is classes that narrow it to 320px (`gallery-tabbar--narrow`) or scale its text to 200% or 300% (`--large`, `--larger`). */
function Frame({
	tag,
	path,
	role = "admin",
	size = "",
	words = false,
	menuOpen = false,
}: {
	tag: string;
	path: string;
	role?: "admin" | "member";
	size?: Size;
	words?: boolean;
	menuOpen?: boolean;
}): ComponentChildren {
	return (
		<div class={`gallery-tabbar ${size}`.trim()}>
			<TabBar model={tabBar(ROUTES, path, role)} label={`Pages, ${tag}`} words={words} menuOpen={menuOpen} />
		</div>
	);
}

/** Every state, in the order the gallery shows them: a caption and what is drawn. */
export const tabBarStates = (): readonly (readonly [string, ComponentChildren])[] => [
	[
		"Tab bar, admin, on Can I spend this? (402px): icons only, a bar on top of the current tab, a heavier filled icon",
		<Frame tag="admin spend" path={PATHS.spend} />,
	],
	[
		"Tab bar, a Member, on Ask Bob: the same five tabs",
		<Frame tag="member bob" path={PATHS.bob} role="member" />,
	],
	[
		"Tab bar on the Lynx Ledger and on Goals: the current page is the tab, nothing else is marked",
		<>
			<Frame tag="ledger" path={PATHS.ledger} />
			<Frame tag="goals" path={PATHS.goals} />
		</>,
	],
	[
		"Tab bar on the Ledger's Search page and on Savings plans: the Ledger or the Goals tab is marked as the current section (aria-current true, not page)",
		<>
			<Frame tag="ledger search" path={PATHS.ledgerSearch} />
			<Frame tag="savings plans" path={PATHS.plans} />
		</>,
	],
	[
		"Tab bar on the Dashboard and on Envelopes, pages the panel holds (no tab of their own on a phone): the Menu tab is marked as the current section",
		<>
			<Frame tag="dashboard" path={PATHS.dashboard} />
			<Frame tag="envelopes" path={PATHS.envelopes} />
		</>,
	],
	[
		"Tab bar on the Account page: the Menu tab is marked as the current section",
		<Frame tag="account" path={PATHS.account} role="member" />,
	],
	[
		"Tab bar while the panel is open: the Menu tab says it is expanded",
		<Frame tag="panel open" path={PATHS.spend} menuOpen />,
	],
	["Tab bar at 320px", <Frame tag="320px" path={PATHS.goals} size="gallery-tabbar--narrow" />],
	[
		"Tab bar at 200% text, 402px: the icons grow, the bar stays one row",
		<Frame tag="200% text" path={PATHS.spend} size="gallery-tabbar--large" />,
	],
	[
		"Tab bar at 300% text, 320px: the icons stop at half a column, the bar stays one row",
		<Frame tag="300% text, 320px" path={PATHS.ledger} size="gallery-tabbar--larger gallery-tabbar--narrow" />,
	],
	[
		"Tab bar with the words switched on: the short word under each icon",
		<Frame tag="words" path={PATHS.spend} words />,
	],
	[
		"Tab bar with the words on, at 200% text, 320px",
		<Frame
			tag="words 200% text"
			path={PATHS.dashboard}
			words
			size="gallery-tabbar--large gallery-tabbar--narrow"
		/>,
	],
];
