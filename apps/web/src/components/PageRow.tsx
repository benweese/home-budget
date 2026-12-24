import { useId } from "preact/hooks";
import type { NavBadge } from "../route-match.ts";
import { AppLink } from "./AppLink.tsx";
import { BADGE_MAX } from "./Sidebar.tsx";

/**
 * One row of a list of pages (the Account page's lists and the hub pages): the page's name as a real link, and one plain line
 * under it saying what it is for. The whole row is the press target (the link's box is stretched over it, so the target is
 * large and the link's accessible name stays just the page's name, plus its count; the line is its description).
 */
export function PageRow({
	path,
	label,
	about,
	badge,
}: {
	path: string;
	label: string;
	about: string;
	/** A count drawn after the name; a screen reader hears its words ("2 due"). */
	badge?: NavBadge;
}) {
	const aboutId = useId();
	return (
		<li class="acct-link-row">
			<AppLink href={path} class="acct-link" describedBy={aboutId}>
				{label}
				{badge !== undefined && (
					<>
						<span class="visually-hidden">{`, ${badge.words}`}</span>
						<span class="sidebar-badge acct-link-badge" aria-hidden="true">
							{badge.count > BADGE_MAX ? `${String(BADGE_MAX)}+` : badge.count}
						</span>
					</>
				)}
			</AppLink>
			<p id={aboutId} class="acct-link-about">
				{about}
			</p>
		</li>
	);
}
