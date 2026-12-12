import { useId } from "preact/hooks";
import type { AvatarPerson } from "../avatar-model.ts";
import type { NavLink } from "../route-match.ts";
import { useMatchMedia, WIDE_SCREEN } from "../use-match-media.ts";
import { AppLink } from "./AppLink.tsx";
import { SidebarFoot, type FootState } from "./SidebarFoot.tsx";

/** The most a badge draws; a bigger count reads "99+" (a screen reader still hears the whole number). */
export const BADGE_MAX = 99;

/**
 * "Switch page": the page navigation, ONE `<nav aria-label="Switch page">` holding one flat list of links (ADR 0032): no
 * groups, nothing to open or close, nothing remembered. The list is the routes table's order, so the everyday pages come first.
 *
 * Every page is a real link. The page you are on has `aria-current="page"`, a bar at its left edge and bold words, so it is
 * never colour alone. A page with a count (the Dashboard's flags, later) draws a badge after its name and says
 * "<count> <words>" to a screen reader. The admin's editors, Settings and Log out are not here: the foot's one link goes to the
 * Account page, which lists them.
 *
 * A page that needs a wide screen (`desktopOnly`; none today) is left out below 56rem.
 */
export function SidebarNav({
	links,
	label = "Switch page",
	onNavigated,
}: {
	links: readonly NavLink[];
	/** The landmark's name: "Switch page" in the app. The gallery shows more than one and names the extras. */
	label?: string;
	/** Called after a link took the person to its page (the phone's panel closes itself here). */
	onNavigated?: () => void;
}) {
	const wideScreen = useMatchMedia(WIDE_SCREEN);
	const shown = links.filter((link) => wideScreen || !link.desktopOnly);
	if (shown.length === 0) return null;
	return (
		<nav class="sidebar-nav" aria-label={label}>
			<ul class="sidebar-list">
				{shown.map((link) => (
					<li key={link.path}>
						<SidebarLink link={link} {...(onNavigated === undefined ? {} : { onNavigated })} />
					</li>
				))}
			</ul>
		</nav>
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
 * What the sidebar holds, top to bottom: the flat page list, then the foot's one link to the Account page. The desktop's
 * permanent column and the phone's panel both draw this one body. The foot is left out where `account` is false (a gallery
 * state that is only about the list).
 */
export function SidebarBody({
	links,
	known,
	person,
	failed,
	foot,
	label,
	accountLabel = "Account",
	account = true,
	onNavigated,
}: {
	links: readonly NavLink[];
	/** The session was read (so the foot knows who you are). */
	known: boolean;
	person: AvatarPerson | undefined;
	/** The last read of the session failed. */
	failed: boolean;
	/** "page" on the Account page, "section" on Settings or an editor it leads to (see `accountFoot`), else none. */
	foot?: FootState | undefined;
	label?: string;
	/** The foot's landmark name: "Account" in the app. The gallery shows more than one and names the extras. */
	accountLabel?: string;
	account?: boolean;
	onNavigated?: () => void;
}) {
	// Nothing until the session is read (or has failed), so the link never changes under a finger.
	const showFoot = account && (known || failed);
	return (
		<>
			<SidebarNav
				links={links}
				{...(label === undefined ? {} : { label })}
				{...(onNavigated === undefined ? {} : { onNavigated })}
			/>
			{showFoot && (
				// A landmark of its own (axe wants all content inside one), named "Account", holding the one link.
				<nav class="sidebar-foot" aria-label={accountLabel}>
					<SidebarFoot person={person} state={foot} {...(onNavigated === undefined ? {} : { onNavigated })} />
				</nav>
			)}
		</>
	);
}

/** An id for a part of a sidebar view (the panel's name and the Menu button's pointer to it). */
export function useSidebarId(): string {
	return `sidebar-${useId()}`;
}
