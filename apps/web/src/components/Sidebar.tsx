import { useId, useState } from "preact/hooks";
import type { AvatarPerson } from "../avatar-model.ts";
import { DEFAULT_NAV_GROUP, NAV_GROUPS, type NavGroup, type NavLink } from "../route-match.ts";
import { useMatchMedia, WIDE_SCREEN } from "../use-match-media.ts";
import { browserStorage, readClosedGroups, writeClosedGroups, type GroupStorage } from "../sidebar-state.ts";
import { AccountMenu } from "./AccountMenu.tsx";
import { AppLink } from "./AppLink.tsx";
import { Icon } from "./Icon.tsx";

/** One drawn group: its name and the pages in it, in the registry's order. */
export interface SidebarGroupModel {
	readonly name: NavGroup;
	readonly links: readonly NavLink[];
}

/**
 * The pages filed under their groups, the groups in the sidebar's order (`NAV_GROUPS`), a page with no group in "Daily",
 * and a group with no page left out altogether (a Member has no "Manage").
 */
export function groupsOf(links: readonly NavLink[]): SidebarGroupModel[] {
	return NAV_GROUPS.flatMap((name) => {
		const inGroup = links.filter((link) => (link.group ?? DEFAULT_NAV_GROUP) === name);
		return inGroup.length === 0 ? [] : [{ name, links: inGroup }];
	});
}

/** The most a badge draws; a bigger count reads "99+" (a screen reader still hears the whole number). */
export const BADGE_MAX = 99;

/**
 * "Switch page": the page navigation, ONE `<nav aria-label="Switch page">` holding the groups (Daily, Manage, Bob). Each
 * group is a native `<details>` with its name as the `<summary>` (a 44px button that says expanded or collapsed), so the
 * group titles are not headings: the page keeps its one `h1` and the nav stays a plain list of links. A group opens and
 * closes in place and is remembered per person on this device (`sidebar-state.ts`); the first visit has all of them open.
 * (`use-disclosure.ts` is for pop-up menus that close on Escape or a press elsewhere; a group is a section of the page's own
 * furniture that stays as the person left it, so it does not use it.)
 *
 * Every page is a real link. The page you are on has `aria-current="page"`, a bar at its left edge and bold words, so it is
 * never colour alone; a group that holds it says ", current section" in its name (and is underlined) while it is closed. A page with a
 * count (the Inbox, later) draws a badge after its name and says "<count> <words>" to a screen reader. Account, Settings and
 * Log out are not here: they live in the avatar menu at the bottom of the sidebar.
 *
 * A page that needs a wide screen (`desktopOnly`; none today) is left out below 56rem.
 */
export function SidebarNav({
	links,
	label = "Switch page",
	personId,
	storage = browserStorage(),
	startClosed,
	onNavigated,
}: {
	links: readonly NavLink[];
	/** The landmark's name: "Switch page" in the app. The gallery shows more than one and names the extras. */
	label?: string;
	/** Whose choice of open and closed groups this is (the key it is kept under). None: remembered for this visit only. */
	personId?: string | undefined;
	/** Where the choice is kept: the browser's storage by default; a test hands in its own. */
	storage?: GroupStorage | undefined;
	/** Only for the gallery and tests: the groups drawn closed, instead of reading what was remembered. */
	startClosed?: readonly string[];
	/** Called after a link took the person to its page (the phone's panel closes itself here). */
	onNavigated?: () => void;
}) {
	const wideScreen = useMatchMedia(WIDE_SCREEN);
	// The person may only be known a moment after the first drawing (the page loads who is signed in): the choice is read
	// again for whoever arrives, so a closed group is not drawn open after a reload.
	const [kept, setKept] = useState<{
		readonly for: string | undefined;
		readonly closed: ReadonlySet<string>;
	}>(() => ({
		for: personId,
		closed: startClosed === undefined ? readClosedGroups(storage, personId) : new Set(startClosed),
	}));
	let closed = kept.closed;
	if (startClosed === undefined && kept.for !== personId) {
		closed = readClosedGroups(storage, personId);
		setKept({ for: personId, closed });
	}
	const setClosed = (next: ReadonlySet<string>): void => {
		setKept({ for: personId, closed: next });
	};
	const shown = links.filter((link) => wideScreen || !link.desktopOnly);
	const groups = groupsOf(shown);
	if (groups.length === 0) return null;
	const setGroupOpen = (name: string, open: boolean): void => {
		// The browser reports a toggle for every change of `open`, ours included: only a real change is kept.
		if (closed.has(name) === !open) return;
		const next = new Set(closed);
		if (open) next.delete(name);
		else next.add(name);
		setClosed(next);
		if (startClosed === undefined) writeClosedGroups(storage, personId, next);
	};
	return (
		<nav class="sidebar-nav" aria-label={label}>
			{groups.map((group) => (
				<SidebarGroup
					key={group.name}
					group={group}
					open={!closed.has(group.name)}
					onOpenChange={(open) => {
						setGroupOpen(group.name, open);
					}}
					{...(onNavigated === undefined ? {} : { onNavigated })}
				/>
			))}
		</nav>
	);
}

function SidebarGroup({
	group,
	open,
	onOpenChange,
	onNavigated,
}: {
	group: SidebarGroupModel;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onNavigated?: () => void;
}) {
	// Only a closed group needs to say it holds the page you are on: an open one shows the page itself, marked.
	const here = !open && group.links.some((link) => link.current);
	return (
		<details
			class="sidebar-group"
			open={open}
			onToggle={(event) => {
				onOpenChange(event.currentTarget.open);
			}}
		>
			<summary class="sidebar-group-summary" data-here={here ? "true" : undefined}>
				<span class="sidebar-group-name">{group.name}</span>
				{here && <span class="visually-hidden">, current section</span>}
				<span class="sidebar-group-chevron">
					<Icon name="chevron-down" />
				</span>
			</summary>
			<ul class="sidebar-list">
				{group.links.map((link) => (
					<li key={link.path}>
						<SidebarLink link={link} {...(onNavigated === undefined ? {} : { onNavigated })} />
					</li>
				))}
			</ul>
		</details>
	);
}

/** One page's link: its words, and the badge slot (a count with its written words) when the page has a count. */
export function SidebarLink({ link, onNavigated }: { link: NavLink; onNavigated?: () => void }) {
	return (
		<AppLink
			href={link.path}
			current={link.current}
			class="sidebar-link"
			{...(onNavigated === undefined ? {} : { onNavigated })}
		>
			<span class="sidebar-link-label">
				{link.label}
				{link.badge !== undefined && <span class="visually-hidden">{`, ${link.badge.words}`}</span>}
			</span>
			{link.badge !== undefined && (
				<span class="sidebar-badge" aria-hidden="true">
					{link.badge.count > BADGE_MAX ? `${String(BADGE_MAX)}+` : link.badge.count}
				</span>
			)}
		</AppLink>
	);
}

/**
 * What the sidebar holds, top to bottom: the grouped page navigation, then the avatar menu at the bottom (Account, Settings
 * for the admin, Log out on the real app). The desktop's permanent column and the phone's panel both draw this one body.
 * The avatar menu is left out where `account` is false (a gallery state that is only about the groups).
 */
export function SidebarBody({
	links,
	accountLinks,
	known,
	person,
	failed,
	logOutHref,
	label,
	accountLabel,
	account = true,
	storage,
	startClosed,
	startAccountOpen,
	onNavigated,
}: {
	links: readonly NavLink[];
	accountLinks: readonly NavLink[];
	/** The session was read (so the avatar menu knows who you are and what you may open). */
	known: boolean;
	person: AvatarPerson | undefined;
	/** The last read of the session failed. */
	failed: boolean;
	logOutHref?: string | undefined;
	label?: string;
	accountLabel?: string;
	account?: boolean;
	storage?: GroupStorage | undefined;
	startClosed?: readonly string[];
	startAccountOpen?: boolean;
	onNavigated?: () => void;
}) {
	const nav = (
		<SidebarNav
			// A new person starts from their own remembered groups, never the last person's.
			key={`groups-${person?.id ?? "unnamed"}`}
			links={links}
			personId={person?.id}
			{...(label === undefined ? {} : { label })}
			{...(storage === undefined ? {} : { storage })}
			{...(startClosed === undefined ? {} : { startClosed })}
			{...(onNavigated === undefined ? {} : { onNavigated })}
		/>
	);
	// Nothing until the session is read (or has failed), so the button never changes under a finger.
	const foot =
		account && (known || failed) ? (
			<div class="sidebar-foot">
				<AccountMenu
					// A new person or a read that now works starts a fresh menu, closed, rather than changing an open one.
					key={`account-${person?.id ?? "unnamed"}`}
					person={person}
					links={accountLinks}
					logOutHref={logOutHref}
					{...(accountLabel === undefined ? {} : { label: accountLabel })}
					{...(startAccountOpen === undefined ? {} : { startOpen: startAccountOpen })}
					{...(onNavigated === undefined ? {} : { onNavigated })}
				/>
			</div>
		) : null;
	return (
		<>
			{nav}
			{foot}
		</>
	);
}

/** An id for a part of a sidebar view (the panel's name and the Menu button's pointer to it). */
export function useSidebarId(): string {
	return `sidebar-${useId()}`;
}
