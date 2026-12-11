import type { ComponentChildren } from "preact";
import type { AvatarPerson } from "../avatar-model.ts";
import { APP_NAME } from "../app-name.ts";
import { DemoLoginBar } from "./DemoLogin.tsx";

/** The brand's app icon (the 192 PNG: about 27 KB, sharp at 2.5rem even at 3x). */
const BRAND_MARK = "/icons/budget-bob-icon-192.png";

/**
 * The page's banner: the Menu button when the sidebar is a panel (a phone, a tablet), the brand mark and the app name, and
 * in the demo the login button. It is the top of the sidebar's column on a wide screen and a bar across a phone. The
 * pages are not here: they are in the sidebar (`SiteChrome`). A phone's order is Menu, name, then the login on a row of its own;
 * in the demo (the mock build) the login is "Logged in as <name>" and flips the person; on the real app Access signs
 * people in, so there is nothing to press, and a session that can't be read leaves a quiet line there.
 */
export function SiteHeader({
	menu,
	person,
	failed,
	demo,
}: {
	/** The phone's Menu button (none where the sidebar is always showing). */
	menu?: ComponentChildren;
	person: AvatarPerson | undefined;
	/** The last read of the session failed. */
	failed: boolean;
	/** The demo (mock) build: the login button. */
	demo: boolean;
}) {
	// No box at all when there is nothing to show, so a phone gets no empty row.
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
	return (
		<header class="site-header">
			{menu}
			<div class="site-brand">
				{/* Decoration: the written name beside it says it all, so no alt text and hidden from a screen reader. */}
				<img class="site-brand-mark" src={BRAND_MARK} alt="" aria-hidden="true" width="40" height="40" />
				<p class="app-name">{APP_NAME}</p>
			</div>
			{login}
		</header>
	);
}
