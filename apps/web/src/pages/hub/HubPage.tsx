import { PageRow } from "../../components/PageRow.tsx";
import type { HubLink } from "../../route-match.ts";
import { useMatchMedia, WIDE_SCREEN } from "../../use-match-media.ts";

/**
 * A hub page (ADR 0052): the page's name and one row per page it holds, drawn like the Account page's lists. A page that
 * needs a wide screen (`desktopOnly`: Taxes) is left out below 56rem, as the Menu does. No script: native links, in
 * reading order. The pure view, so `/gallery` and the tests show every state.
 */
export function HubPage({ title, rows }: { title: string; rows: readonly HubLink[] }) {
	const wideScreen = useMatchMedia(WIDE_SCREEN);
	const shown = rows.filter((row) => wideScreen || !row.desktopOnly);
	return (
		<div class="hub">
			<h1 class="page-title">{title}</h1>
			<ul class="acct-link-list">
				{shown.map((row) => (
					<PageRow
						key={row.path}
						path={row.path}
						label={row.label}
						about={row.about}
						{...(row.badge === undefined ? {} : { badge: row.badge })}
					/>
				))}
			</ul>
		</div>
	);
}
