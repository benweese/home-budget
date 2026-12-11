import type { AvatarPerson } from "../avatar-model.ts";
import type { NavLink } from "../route-match.ts";
import { AppLink } from "./AppLink.tsx";
import { Avatar } from "./Avatar.tsx";
import { Icon } from "./Icon.tsx";
import { useDisclosure } from "./use-disclosure.ts";

/**
 * The avatar menu, at the bottom of the sidebar: your round avatar and your name as one native `<details>` button,
 * and above it (the panel opens upward, so it stays inside the sidebar) the pages that belong to you (Account, and Settings for the admin) and Log out on the real app. Enter / Space open it; Escape closes it and
 * puts focus back on the button; focus leaving it, a press anywhere else, or picking an entry closes it. The button's
 * name is always written ("<name>, account menu", which holds the drawn name): the avatar is decoration.
 *
 * `person` is undefined when the session has no name for the login (or couldn't be read): the button then says
 * "Account" with a plain person mark, and the menu still has what it can (Account, and Log out when there is an address).
 */
export function AccountMenu({
	person,
	links,
	logOutHref,
	label = "Account menu",
	startOpen = false,
	onNavigated,
}: {
	person: AvatarPerson | undefined;
	/** Account, and Settings for the admin (from `accountLinks`). */
	links: readonly NavLink[];
	/** The real app's Log out address, the last entry: a plain link (it leaves the app). None on the demo. */
	logOutHref?: string | undefined;
	/** The landmark's name; the gallery shows more than one and names the extras. */
	label?: string;
	/** Only for the gallery: draws the menu open. */
	startOpen?: boolean;
	/** Called when an entry was picked (the phone's panel closes itself here, as well as this menu). */
	onNavigated?: (() => void) | undefined;
}) {
	const menu = useDisclosure();
	const picked = (): void => {
		menu.close();
		onNavigated?.();
	};
	return (
		<nav class="site-account" aria-label={label}>
			<details ref={menu.ref} class="site-account-menu" open={startOpen} {...menu.props}>
				<summary class="site-account-summary">
					{person === undefined ? (
						<>
							<Icon name="user" />
							<span>Account</span>
						</>
					) : (
						<>
							<Avatar person={person} />
							{/* The button's name, always: "<name>, account menu" (screen-reader-only text). */}
							<span class="visually-hidden">{`${person.name}, account menu`}</span>
							{/* The same name drawn beside the avatar (a copy hidden from a screen reader, so it is not read twice). */}
							<span class="site-account-name" aria-hidden="true">
								{person.name}
							</span>
						</>
					)}
					<span class="site-account-chevron">
						<Icon name="chevron-up" />
					</span>
				</summary>
				<div class="site-account-panel">
					<ul class="site-account-list">
						{links.map((link) => (
							<li key={link.path}>
								<AppLink href={link.path} current={link.current} class="sidebar-link" onNavigated={picked}>
									<span class="sidebar-link-label">{link.label}</span>
								</AppLink>
							</li>
						))}
						{logOutHref !== undefined && (
							<li>
								<a class="sidebar-link" href={logOutHref} onClick={picked}>
									Log out
								</a>
							</li>
						)}
					</ul>
				</div>
			</details>
		</nav>
	);
}
