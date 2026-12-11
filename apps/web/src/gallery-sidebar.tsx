/**
 * The sidebar's states for `/gallery`: the grouped navigation open and closed, the current page in a closed group, a Member's
 * shorter list, the badge slot (with a made-up count: no page has a count yet), the avatar menu at the foot, the Menu button
 * and the phone's panel drawn open in the page (not modal here: a modal panel would cover the gallery). Made-up pages and
 * people only. Kept out of `Gallery.tsx` so that file stays a list; each caption is wrapped in `State` by the caller.
 */

import type { ComponentChildren } from "preact";
import type { AvatarPerson } from "./avatar-model.ts";
import { MenuButton, MenuPanel } from "./components/SiteChrome.tsx";
import { SidebarBody } from "./components/Sidebar.tsx";
import { SiteHeader } from "./components/SiteHeader.tsx";
import type { NavLink } from "./route-match.ts";

const DAILY: readonly NavLink[] = [
	{ path: "/dashboard", label: "Dashboard", current: false, desktopOnly: false },
	{ path: "/spend", label: "Can I spend this?", current: false, desktopOnly: false },
	{ path: "/ledger", label: "The Lynx Ledger", current: false, desktopOnly: false },
	{ path: "/envelopes", label: "Envelopes", current: false, desktopOnly: false },
];
const MANAGE: readonly NavLink[] = [
	{ path: "/reconcile", label: "Reconcile", current: false, desktopOnly: false, group: "Manage" },
	{ path: "/aliases", label: "Aliases", current: false, desktopOnly: false, group: "Manage" },
	{ path: "/cards", label: "Cards", current: false, desktopOnly: false, group: "Manage" },
	{ path: "/recurring", label: "Recurring", current: false, desktopOnly: false, group: "Manage" },
	{ path: "/money-movements", label: "Money movements", current: false, desktopOnly: false, group: "Manage" },
];
const BOB: NavLink = { path: "/bob", label: "Ask Bob", current: false, desktopOnly: false, group: "Bob" };
/** A page that doesn't exist yet, only here to show the badge slot (the Inbox will be the first to use it). */
const INBOX: NavLink = {
	path: "/inbox",
	label: "Inbox",
	current: false,
	desktopOnly: false,
	group: "Bob",
	badge: { count: 3, words: "3 unread" },
};

/** The pages one person is offered, with `here` (a path) marked as the page being shown. */
function links(admin: boolean, here: string, extra: readonly NavLink[] = []): NavLink[] {
	return [...DAILY, ...(admin ? MANAGE : []), BOB, ...extra].map((link) => ({
		...link,
		current: link.path === here,
	}));
}

const GOMEZ: AvatarPerson = { id: "sample-1", name: "Sample 1", avatar: "badge-1" };
const MEMBER: AvatarPerson = { id: "sample-b", name: "Wednesday", avatar: null };
const ACCOUNT: readonly NavLink[] = [
	{ path: "/account", label: "Account", current: false, desktopOnly: false },
	{ path: "/settings", label: "Settings", current: false, desktopOnly: false },
];

/** The sidebar's own look, at its own width, so a state reads as the column it is. */
function Column({ children, room = false }: { children: ComponentChildren; room?: boolean }) {
	return <div class={room ? "gallery-sidebar gallery-sidebar--room" : "gallery-sidebar"}>{children}</div>;
}

/** One state's sidebar body: the navigation (and the avatar menu when `person` is given), each landmark named by `tag`. */
function body(
	tag: string,
	admin: boolean,
	here: string,
	options: {
		closed?: readonly string[];
		extra?: readonly NavLink[];
		person?: AvatarPerson;
		accountOpen?: boolean;
		logOut?: boolean;
	} = {},
): ComponentChildren {
	return (
		<SidebarBody
			links={links(admin, here, options.extra)}
			accountLinks={admin ? ACCOUNT : ACCOUNT.slice(0, 1)}
			known
			person={options.person}
			failed={false}
			account={options.person !== undefined}
			label={`Switch page, ${tag}`}
			accountLabel={`Account menu, ${tag}`}
			startClosed={options.closed ?? []}
			startAccountOpen={options.accountOpen ?? false}
			logOutHref={options.logOut === true ? "/gallery#example-log-out" : undefined}
			storage={undefined}
		/>
	);
}

/** Every state, in the order the gallery shows them: a caption and what is drawn. */
export const sidebarStates = (): readonly (readonly [string, ComponentChildren])[] => [
	[
		"Admin, every group open, Dashboard is the current page",
		<Column>{body("admin open", true, "/dashboard")}</Column>,
	],
	[
		"Admin, Manage and Bob closed (what a person who closed them finds next time)",
		<Column>{body("admin closed", true, "/dashboard", { closed: ["Manage", "Bob"] })}</Column>,
	],
	[
		'Admin, the current page is inside a closed group (its name is underlined and says "current section")',
		<Column>{body("current inside closed", true, "/aliases", { closed: ["Manage"] })}</Column>,
	],
	[
		"Admin, on a page inside an open group (a bar, bold words and aria-current)",
		<Column>{body("current inside open", true, "/cards")}</Column>,
	],
	["Member: Daily and Bob only, no Manage", <Column>{body("member", false, "/spend")}</Column>],
	[
		"The badge slot: made-up Inbox entry with 3 unread, and a count over 99",
		<Column>
			{body("badge", false, "/bob", {
				extra: [
					INBOX,
					{
						...INBOX,
						path: "/inbox-big",
						label: "Inbox, big count",
						badge: { count: 120, words: "120 unread" },
					},
				],
			})}
		</Column>,
	],
	[
		"The avatar menu at the foot, closed (admin on the real app)",
		<Column>{body("avatar closed", true, "/dashboard", { person: GOMEZ, logOut: true })}</Column>,
	],
	[
		"The avatar menu at the foot, open (opens upward): Account, Settings, Log out",
		<Column room>
			{body("avatar open", true, "/dashboard", { person: GOMEZ, accountOpen: true, logOut: true })}
		</Column>,
	],
	[
		"The avatar menu for a Member on the demo: only Account",
		<Column room>{body("avatar member", false, "/spend", { person: MEMBER, accountOpen: true })}</Column>,
	],
	[
		"A phone's header: the Menu button, then the brand",
		<div class="gallery-phone-header">
			<SiteHeader menu={<MenuButton open={false} />} person={undefined} failed={false} demo={false} />
		</div>,
	],
	[
		"A phone's header while the panel is open: the Menu button says it is expanded",
		<div class="gallery-phone-header">
			<SiteHeader menu={<MenuButton open />} person={undefined} failed={false} demo={false} />
		</div>,
	],
	[
		"The phone's panel, open, for the admin (drawn in the page here; on a phone it covers the left of the screen)",
		<div class="gallery-panel">
			<MenuPanel label="Menu, admin example" open modal={false}>
				{body("panel admin", true, "/spend", { person: GOMEZ, logOut: true })}
			</MenuPanel>
		</div>,
	],
	[
		"The phone's panel, open, for a Member with a closed group",
		<div class="gallery-panel">
			<MenuPanel label="Menu, member example" open modal={false}>
				{body("panel member", false, "/bob", { person: MEMBER, closed: ["Daily"] })}
			</MenuPanel>
		</div>,
	],
];
