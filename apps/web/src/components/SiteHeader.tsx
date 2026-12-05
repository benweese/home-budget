import type { AvatarPerson } from "../avatar-model.ts";
import { APP_NAME } from "../app-name.ts";
import type { NavLink } from "../route-match.ts";
import { DemoLoginBar } from "./DemoLogin.tsx";
import { SignedIn } from "./SignedIn.tsx";
import { SiteNav } from "./SiteNav.tsx";

/**
 * The app header, a grid: the app name, the "Menu" button and then who is using the app, pushed to the right edge on a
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
}: {
	links: readonly NavLink[];
	person: AvatarPerson | undefined;
	/** The last read of the session failed. */
	failed: boolean;
	/** The demo (mock) build: the login button instead of the signed-in line. */
	demo: boolean;
}) {
	return (
		<header class="site-header">
			<p class="app-name">{APP_NAME}</p>
			<SiteNav links={links} />
			{/* No box at all when there is nothing to show, so a phone gets no empty grid row. */}
			{(demo || person !== undefined || failed) && (
				<div class="site-person">
					{demo ? (
						<DemoLoginBar reloadKey={person?.id} />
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
