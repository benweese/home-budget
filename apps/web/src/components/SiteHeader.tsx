import type { AvatarPerson } from "../avatar-model.ts";
import { APP_NAME } from "../app-name.ts";
import type { NavLink } from "../route-match.ts";
import { DemoLoginBar } from "./DemoLogin.tsx";
import { SignedIn } from "./SignedIn.tsx";
import { SiteNav } from "./SiteNav.tsx";

/** The brand's app icon (the 192 PNG: about 27 KB, sharp at 2.5rem even at 3x). */
const BRAND_MARK = "/icons/budget-bob-icon-192.png";

/**
 * The app header, a grid: the brand mark and the app name, the "Menu" button and then who is using the app, pushed to the right edge on a
 * wide screen. Under 40rem the first row is the name and the Menu button (its list opens under the button, right
 * aligned) and the second row is the full-width login button. In the demo (the mock build) that slot is the
 * "Logged in as <name>" button (`DemoLoginBar`); on the real app it is the "Signed in as <name>" line, since Access
 * signs people in and there is nothing to press. A session that can't be read leaves a quiet line in that slot.
 */
export function SiteHeader({
	links,
	person,
	failed,
	demo,
	logOutHref,
}: {
	links: readonly NavLink[];
	person: AvatarPerson | undefined;
	/** The last read of the session failed. */
	failed: boolean;
	/** The demo (mock) build: the login button instead of the signed-in line. */
	demo: boolean;
	/** The real app's Log out address (the last item of the Menu); none on the demo or while the session is unread. */
	logOutHref?: string | undefined;
}) {
	return (
		<header class="site-header">
			<div class="site-brand">
				{/* Decoration: the written name beside it says it all, so no alt text and hidden from a screen reader. */}
				<img class="site-brand-mark" src={BRAND_MARK} alt="" aria-hidden="true" width="40" height="40" />
				<p class="app-name">{APP_NAME}</p>
			</div>
			<SiteNav links={links} logOutHref={logOutHref} />
			{/* No box at all when there is nothing to show, so a phone gets no empty grid row. */}
			{(demo || person !== undefined || failed) && (
				<div class="site-person">
					{demo ? (
						<DemoLoginBar
							reloadKey={
								person === undefined ? undefined : `${person.id}|${person.name}|${person.avatar ?? ""}`
							}
						/>
					) : (
						person !== undefined && <SignedIn person={person} />
					)}
					{person === undefined && failed && (
						<p class="site-person-note">Couldn't load your name. Some links may be missing.</p>
					)}
				</div>
			)}
		</header>
	);
}
