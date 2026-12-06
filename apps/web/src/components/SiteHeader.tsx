import type { AvatarPerson } from "../avatar-model.ts";
import { APP_NAME } from "../app-name.ts";
import type { NavLink } from "../route-match.ts";
import { DemoLoginBar } from "./DemoLogin.tsx";
import { AccountMenu } from "./AccountMenu.tsx";
import { SiteNav } from "./SiteNav.tsx";
import { useMatchMedia, WIDE_SCREEN } from "../use-match-media.ts";

/** The brand's app icon (the 192 PNG: about 27 KB, sharp at 2.5rem even at 3x). */
const BRAND_MARK = "/icons/budget-bob-icon-192.png";

/**
 * The app header, a grid: the brand mark and the app name, the page navigation and, at the right edge, your avatar
 * menu (Account, Settings, Log out). From 56rem the page navigation is a menu bar (a row of links on its own row under
 * the rest); below that it is the "Menu" hamburger next to the avatar. The page order follows the picture: the
 * hamburger comes before the login and the avatar, the menu bar after them. In the demo (the mock build)
 * the demo's "Logged in as <name>" button sits beside the avatar (a full-width second row under 40rem); on the real app
 * Access signs people in, so there is nothing to press. A session that can't be read leaves a quiet line there.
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
	/** The demo (mock) build: the login button instead of the signed-in line. */
	demo: boolean;
	/** The real app's Log out address (the last entry of the avatar menu); none on the demo or while the session is unread. */
	logOutHref?: string | undefined;
}) {
	const barBelow = useMatchMedia(WIDE_SCREEN);
	const nav = <SiteNav links={links} />;
	return (
		<header class="site-header">
			<div class="site-brand">
				{/* Decoration: the written name beside it says it all, so no alt text and hidden from a screen reader. */}
				<img class="site-brand-mark" src={BRAND_MARK} alt="" aria-hidden="true" width="40" height="40" />
				<p class="app-name">{APP_NAME}</p>
			</div>
			{!barBelow && nav}
			{/* No box at all when there is nothing to show, so a phone gets no empty grid row. */}
			{(demo || (person === undefined && failed)) && (
				<div class="site-person">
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
			)}
			{/* Nothing until the session is read (or has failed), so the button never changes under a finger. */}
			{(known || failed) && (
				<AccountMenu
					// A new person or a read that now works starts a fresh menu, closed, rather than changing an open one.
					key={person?.id ?? "unnamed"}
					person={person}
					links={accountLinks}
					logOutHref={logOutHref}
				/>
			)}
			{barBelow && nav}
		</header>
	);
}
