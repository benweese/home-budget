import type { AvatarPerson } from "../avatar-model.ts";
import { PATHS } from "../paths.ts";
import { AppLink } from "./AppLink.tsx";
import { Avatar } from "./Avatar.tsx";
import { Icon } from "./Icon.tsx";

/** Where you are, as far as the foot link is concerned: on the Account page, or on a page it leads to. */
export type FootState = "page" | "section";

/** The second line under the person's name. */
export const FOOT_SECOND_LINE = "Account and settings";

/**
 * The sidebar's foot: ONE plain link to the Account page (ADR 0032), no pop-up. It is the person's avatar, their name and a
 * second line saying what is behind it, in a box at least 44px tall. The Account page lists the rest: the admin's editors,
 * Settings, Help and emergency, Log out.
 *
 * Where you are is never colour alone. On the Account page the link is `aria-current="page"` (a bar and bold words, like any
 * page link). On Settings or an editor, which are reached from the Account page, it has the same bar and bold words and its
 * written name ends ", current section", but no `aria-current`, since it is not the page you are on.
 *
 * `person` is undefined when the session has no name for the login or could not be read: the link is then a plain "Account".
 */
export function SidebarFoot({
	person,
	state,
	onNavigated,
}: {
	person: AvatarPerson | undefined;
	state?: FootState | undefined;
	/** Called when the link took the person to the page (the phone's panel closes itself here). */
	onNavigated?: (() => void) | undefined;
}) {
	const here = state === "section" ? <span class="visually-hidden">, current section</span> : null;
	return (
		<AppLink
			href={PATHS.account}
			current={state === "page"}
			class={state === "section" ? "sidebar-foot-link sidebar-foot-link--section" : "sidebar-foot-link"}
			{...(onNavigated === undefined ? {} : { onNavigated })}
		>
			{person === undefined ? (
				<>
					<Icon name="user" />
					<span class="sidebar-foot-text">
						<span class="sidebar-foot-name">
							Account
							{here}
						</span>
					</span>
				</>
			) : (
				<>
					<Avatar person={person} />
					{/* The written name is the two lines read in turn: "<name> Account and settings", then ", current section". */}
					<span class="sidebar-foot-text">
						<span class="sidebar-foot-name">{person.name}</span>{" "}
						<span class="sidebar-foot-note">
							{FOOT_SECOND_LINE}
							{here}
						</span>
					</span>
				</>
			)}
		</AppLink>
	);
}
