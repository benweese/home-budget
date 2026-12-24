/**
 * The sidebar's states for `/gallery`: the flat page list for the admin and for a Member, the badge slot (with a made-up count: no
 * page has a count yet), the foot's one Account link (person known, not known, on the Account page, on a page it leads to, a long
 * name), the phone's header and the phone's panel drawn open in the page (not modal here: a modal panel would cover the gallery).
 * Made-up pages and people only. Kept out of `Gallery.tsx` so that file stays a list; each caption is wrapped in `State` by the caller.
 */

import type { ComponentChildren } from "preact";
import type { AvatarPerson } from "./avatar-model.ts";
import { MenuPanel } from "./components/SiteChrome.tsx";
import { SidebarBody } from "./components/Sidebar.tsx";
import type { FootState } from "./components/SidebarFoot.tsx";
import { SiteHeader } from "./components/SiteHeader.tsx";
import { HubPage } from "./pages/hub/HubPage.tsx";
import type { HubLink, NavLink } from "./route-match.ts";

/** The everyday pages, in the order the sidebar lists them. Both people have all of them (the pages check the role themselves). */
const PAGES: readonly NavLink[] = [
	{ path: "/spend", label: "Can I spend this?", current: false, desktopOnly: false },
	{ path: "/dashboard", label: "Dashboard", current: false, desktopOnly: false },
	{ path: "/ledger", label: "The Lynx Ledger", current: false, desktopOnly: false },
	{ path: "/envelopes", label: "Envelopes", current: false, desktopOnly: false },
	{ path: "/bills", label: "Bills and dates", current: false, desktopOnly: false },
	{ path: "/goals", label: "Goals", current: false, desktopOnly: false },
	{ path: "/reports", label: "Reports", current: false, desktopOnly: false },
	{ path: "/bob", label: "Ask Bob", current: false, desktopOnly: false },
];
/** Goals while one of the pages it holds is shown. */
const GOALS_SECTION: NavLink = {
	path: "/goals",
	label: "Goals",
	current: false,
	desktopOnly: false,
	currentSection: true,
};
/** Made-up rows for the hub pages' states. */
const BILL_ROWS: readonly HubLink[] = [
	{
		path: "/bill-calendar",
		label: "Bill calendar",
		about: "What is due, day by day.",
		desktopOnly: false,
	},
	{
		path: "/reminders",
		label: "Reminders",
		about: "The things to do by a date, shared by both of you.",
		desktopOnly: false,
		badge: { count: 2, words: "2 due" },
	},
];
const REPORT_ROWS: readonly HubLink[] = [
	{ path: "/recap", label: "Monthly recap", about: "How last month went.", desktopOnly: false },
	{
		path: "/taxes",
		label: "Taxes",
		about: "A tax checklist and an estimate. Left out of this list on a narrow screen.",
		desktopOnly: true,
	},
];
/** The Dashboard with a made-up count, only here to show the badge slot (a later change feeds it the flag count). */
const DASHBOARD_BADGE: NavLink = {
	path: "/dashboard",
	label: "Dashboard",
	current: false,
	desktopOnly: false,
	badge: { count: 3, words: "3 flags" },
};

/** The pages one person is offered, with `here` (a path) marked as the page being shown. */
function links(here: string, swap: readonly NavLink[] = []): NavLink[] {
	return PAGES.map((link) => swap.find((s) => s.path === link.path) ?? link).map((link) => ({
		...link,
		current: link.path === here,
	}));
}

const GOMEZ: AvatarPerson = { id: "sample-1", name: "Sample 1", avatar: "badge-1" };
const MEMBER: AvatarPerson = { id: "sample-b", name: "Wednesday", avatar: null };
const LONG: AvatarPerson = {
	id: "sample-long",
	name: "Maximilian Alexander Bartholomew Montgomery-Featherstonehaugh",
	avatar: "badge-3",
};

/** The sidebar's own look, at its own width, so a state reads as the column it is. */
function Column({ children }: { children: ComponentChildren }) {
	return <div class="gallery-sidebar">{children}</div>;
}

/** One state's sidebar body: the list (and the foot link when `person` is given or `foot` says so), each landmark named by `tag`. */
function body(
	tag: string,
	here: string,
	options: {
		swap?: readonly NavLink[];
		person?: AvatarPerson | undefined;
		foot?: FootState;
		withFoot?: boolean;
	} = {},
): ComponentChildren {
	return (
		<SidebarBody
			links={links(here, options.swap)}
			known
			person={options.person}
			failed={false}
			account={options.withFoot === true || options.person !== undefined}
			label={`Switch page, ${tag}`}
			accountLabel={`Account, ${tag}`}
			foot={options.foot}
		/>
	);
}

/** Every state, in the order the gallery shows them: a caption and what is drawn. */
export const sidebarStates = (): readonly (readonly [string, ComponentChildren])[] => [
	[
		"Flat list for the admin: no groups, nothing to open (Can I spend this? is the current page)",
		<Column>{body("admin", "/spend")}</Column>,
	],
	[
		"Flat list for a Member on a page the Goals hub holds: the same eight entries, Goals marked as the current section",
		<Column>{body("member", "/debts", { swap: [GOALS_SECTION] })}</Column>,
	],
	[
		"A hub page: one row per page, the name and one plain line, with a count on a row that has one",
		<HubPage title="Bills and dates" rows={BILL_ROWS} />,
	],
	[
		"A hub page holding a wide-screen page: it is left out below 56rem",
		<HubPage title="Reports" rows={REPORT_ROWS} />,
	],
	[
		"The badge slot: made-up count of 3 on the Dashboard, and a count over 99",
		<Column>
			{body("badge", "/spend", {
				swap: [
					DASHBOARD_BADGE,
					{ ...DASHBOARD_BADGE, path: "/bob", label: "Ask Bob", badge: { count: 120, words: "120 new" } },
				],
			})}
		</Column>,
	],
	[
		"The foot: one plain Account link, the person known (avatar, name, second line)",
		<Column>{body("foot known", "/spend", { person: GOMEZ })}</Column>,
	],
	[
		"The foot, a Member with no picture (initials) on the demo",
		<Column>{body("foot member", "/spend", { person: MEMBER })}</Column>,
	],
	[
		"The foot when no person is known (the session could not be read): a plain Account link",
		<Column>{body("foot unknown", "/spend", { withFoot: true })}</Column>,
	],
	[
		"The foot on the Account page itself: aria-current, a bar and bold words",
		<Column>{body("foot account", "/account", { person: GOMEZ, foot: "page" })}</Column>,
	],
	[
		'The foot on a page the Account page leads to (a Manage page, Settings): a bar and bold words and ", current section" in its name, but no aria-current',
		<Column>{body("foot section", "/aliases", { person: GOMEZ, foot: "section" })}</Column>,
	],
	[
		"The foot with a very long name: it wraps inside the column",
		<Column>{body("foot long name", "/spend", { person: LONG })}</Column>,
	],
	[
		"A phone's header: the brand only (the Menu is a tab in the bottom bar, see below)",
		<div class="gallery-phone-header">
			<SiteHeader person={undefined} failed={false} demo={false} />
		</div>,
	],
	[
		"The phone's panel, open, for the admin (drawn in the page here; on a phone it covers the left of the screen)",
		<div class="gallery-panel">
			<MenuPanel label="Menu, admin example" open modal={false}>
				{body("panel admin", "/spend", { person: GOMEZ })}
			</MenuPanel>
		</div>,
	],
	[
		"The phone's panel, open, for a Member, on a page the Account page leads to",
		<div class="gallery-panel">
			<MenuPanel label="Menu, member example" open modal={false}>
				{body("panel member", "/bob", { person: MEMBER, foot: "section" })}
			</MenuPanel>
		</div>,
	],
];
