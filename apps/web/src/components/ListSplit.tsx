import type { ComponentChildren } from "preact";
import { useMatchMedia, WIDE_SCREEN } from "../use-match-media.ts";

/** True from 56rem, where a list is a table and an editor sits under or beside it; below, a compact list and the form in the page. Read with `useMatchMedia`. */
export function useWideList(): boolean {
	return useMatchMedia(WIDE_SCREEN);
}

/**
 * The list, and with the editor (`panel`) open: beside it from 70rem, under it from 56rem to 70rem (the table needs the width). With
 * no panel the list has the whole width. The panel is a normal region of the page (not a modal); it comes after the list in the page,
 * so Tab goes list then panel. Below 56rem the page does not pass a panel: its form sits in the page, as before.
 */
export function ListSplit({
	panel,
	children,
}: {
	panel: ComponentChildren | undefined;
	children: ComponentChildren;
}) {
	const open = panel !== undefined && panel !== false && panel !== null;
	return (
		<div class={open ? "hb-split hb-split--open" : "hb-split"}>
			<div class="hb-split-list">{children}</div>
			{open && <div class="hb-panel">{panel}</div>}
		</div>
	);
}
