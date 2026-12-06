import type { AvatarPerson } from "../avatar-model.ts";
import { APP_NAME } from "../app-name.ts";
import type { NavLink } from "../route-match.ts";
import { DemoLoginBar } from "./DemoLogin.tsx";
import { AccountMenu } from "./AccountMenu.tsx";
import { SiteNav } from "./SiteNav.tsx";
import { HEADER_ONE_ROW, useMatchMedia, WIDE_SCREEN } from "../use-match-media.ts";

/** The brand's app icon (the 192 PNG: about 27 KB, sharp at 2.5rem even at 3x). */
const BRAND_MARK = "/icons/budget-bob-icon-192.png";

/**
 * The app header, a grid: the brand mark and the app name, the page navigation and, at the right edge, your avatar
 * and name as one menu button (Account, Settings, Log out). From 56rem the page navigation is a menu bar (a row of
 * links on its own row under the rest); below that it is the "Menu" hamburger. On a phone the Menu and the avatar
 * share the first row and the name with its mark sits on the row under them. The page order follows the picture: the
 * hamburger comes first, then (on a phone) the avatar and the login, or (from 40rem) the login and the avatar; the
 * menu bar comes after them. In the demo (the mock build) the demo's "Logged in as <name>" button is a full-width row
 * last under 40rem; on the real app Access signs people in, so there is nothing to press. A session that can't be read leaves a quiet line there.
 */
export function SiteHeader({
	links,
	accountLinks,
	known,
	person,
	failed,
	demo,
	logOutHref,
}: {
	/** The pages of the page navigation. */
	links: readonly NavLink[];
	/** The pages under the avatar: Account, and Settings for the admin. */
	accountLinks: readonly NavLink[];
	/** The session was read (so the avatar menu knows who you are and what you may open). */
	known: boolean;
	person: AvatarPerson | undefined;
	/** The last read of the session failed. */
	failed: boolean;
	/** The demo (mock) build: the login button. */
	demo: boolean;
	/** The real app's Log out address (the last entry of the avatar menu); none on the demo or while the session is unread. */
	logOutHref?: string | undefined;
}) {
	const barBelow = useMatchMedia(WIDE_SCREEN);
	const oneRow = useMatchMedia(HEADER_ONE_ROW);
	const nav = <SiteNav links={links} />;
	// No box at all when there is nothing to show, so a phone gets no empty grid row.
	const login =
		demo || (person === undefined && failed) ? (
			<div key="login" class="site-person">
				{demo && (
					<DemoLoginBar
						reloadKey={
							person === undefined ? undefined : `${person.id}|${person.name}|${person.avatar ?? ""}`
						}
					/>
				)}
				{person === undefined && failed && (
					<p class="site-person-note">Couldn't load your name. Some links may be missing.</p>
				)}
			</div>
		) : null;
	// Nothing until the session is read (or has failed), so the button never changes under a finger.
	const account =
		known || failed ? (
			<AccountMenu
				// A new person or a read that now works starts a fresh menu, closed, rather than changing an open one.
				key={`account-${person?.id ?? "unnamed"}`}
				person={person}
				links={accountLinks}
				logOutHref={logOutHref}
			/>
		) : null;
	return (
		<header class="site-header">
			<div class="site-brand">
				{/* Decoration: the written name beside it says it all, so no alt text and hidden from a screen reader. */}
				<img class="site-brand-mark" src={BRAND_MARK} alt="" aria-hidden="true" width="40" height="40" />
				<p class="app-name">{APP_NAME}</p>
			</div>
			{!barBelow && nav}
			{/* The picture decides the order: from 40rem the login is drawn before the avatar; on a phone the avatar shares
			    the Menu's row and the login comes last. */}
			{oneRow ? (
				<>
					{login}
					{account}
				</>
			) : (
				<>
					{account}
					{login}
				</>
			)}
			{barBelow && nav}
		</header>
	);
}
