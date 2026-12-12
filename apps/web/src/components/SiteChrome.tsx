import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { AvatarPerson } from "../avatar-model.ts";
import { MENU_PANEL_ID, MENU_TAB_ID, menuOpen } from "../menu-panel.ts";
import type { NavLink } from "../route-match.ts";
import { SIDEBAR_FROM_REM, useRemWide } from "../use-match-media.ts";
import { Icon } from "./Icon.tsx";
import { SidebarBody } from "./Sidebar.tsx";
import type { FootState } from "./SidebarFoot.tsx";
import { SiteHeader } from "./SiteHeader.tsx";

/** What the sidebar draws: the same whether it is the permanent column or the phone's panel. */
export interface SidebarProps {
	/** The pages of the page navigation, offered to this person, in the registry's order. */
	links: readonly NavLink[];
	/** The session was read (so the foot link knows who you are). */
	known: boolean;
	person: AvatarPerson | undefined;
	/** The last read of the session failed. */
	failed: boolean;
	/** Where the foot's Account link says you are: "page" on Account, "section" on Settings or an editor it leads to. */
	foot?: FootState | undefined;
}

/**
 * The app's chrome: the banner (brand and the demo's login) and the sidebar (the flat page list, then the foot's one link to
 * the Account page). From 74rem (`SIDEBAR_FROM_REM`, in the page's own rem so large text counts as a narrower screen) the sidebar
 * is a permanent column of a fixed width beside the page. Below it the sidebar is a panel: the bottom tab bar's Menu tab
 * (`TabBar`, ADR 0033; the header no longer has a Menu button) opens a modal `<dialog>` at the left edge (no animation, it just
 * appears), focus goes into it, Escape, the Close button, a press on the page behind it or picking a page closes it, and focus
 * goes back to the Menu tab (to the page's `main` after a page was picked, or when the bar is gone because the page went wide). A modal dialog makes the page behind it inert and
 * keeps a screen reader inside the panel, with no script of our own to trap focus. Only one of the two is ever in the page
 * (`useRemWide`), so a screen reader never meets two copies of the navigation, and a closed panel has no navigation at all.
 * Whether the panel is open is `menuOpen` (shared with the tab bar, which is elsewhere in the document).
 */
export function SiteChrome({ demo, ...sidebar }: SidebarProps & { demo: boolean }) {
	const wide = useRemWide(SIDEBAR_FROM_REM);
	const open = menuOpen.value;
	// True after a page was picked: focus then goes to the page, not back to the Menu tab.
	const picked = useRef(false);
	useEffect(() => {
		if (wide) menuOpen.value = false;
	}, [wide]);
	// Leaving the page (a test, a hot reload) never leaves the panel marked open for the next one.
	useEffect(
		() => () => {
			menuOpen.value = false;
		},
		[],
	);
	return (
		<div class="site-chrome">
			<SiteHeader person={sidebar.person} failed={sidebar.failed} demo={demo} />
			{wide ? (
				<div class="site-sidebar">
					<SidebarBody {...sidebar} />
				</div>
			) : (
				<MenuPanel
					id={MENU_PANEL_ID}
					open={open}
					onClosed={() => {
						menuOpen.value = false;
						// Back to the Menu tab, or to the page after a page was picked. No Menu tab (the panel closed because the page
						// went wide and the bar left) means the page's `main`, so focus is never dropped on the body.
						const menuTab = picked.current ? null : document.getElementById(MENU_TAB_ID);
						(menuTab ?? document.getElementById("main"))?.focus();
						picked.current = false;
					}}
					onDismiss={() => {
						menuOpen.value = false;
					}}
				>
					<SidebarBody
						{...sidebar}
						onNavigated={() => {
							picked.current = true;
							menuOpen.value = false;
						}}
					/>
				</MenuPanel>
			)}
		</div>
	);
}

/**
 * The phone's panel: a modal `<dialog>` that is only filled while it is open. `onClosed` runs when the dialog really closed
 * (Escape, or us); `onDismiss` when a press on the page behind (the backdrop) or the Close button asks for it.
 */
export function MenuPanel({
	id,
	open,
	modal = true,
	label = "Menu",
	onClosed,
	onDismiss,
	children,
}: {
	id?: string;
	open: boolean;
	/** False only in the gallery, which draws the open panel in the page. */
	modal?: boolean;
	label?: string;
	onClosed?: () => void;
	onDismiss?: () => void;
	children: ComponentChildren;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	// Whether the current press began on the dialog itself (the page behind it), so a drag that began inside the panel
	// (selecting text) and ended outside it is not mistaken for a press on the page behind.
	const pressBegan = useRef(false);
	useEffect(() => {
		const el = dialog.current;
		if (el === null) return;
		if (open && !el.open && modal) el.showModal();
		if (!open && el.open) el.close();
	}, [open, modal]);
	return (
		<dialog
			ref={dialog}
			id={id}
			// Drawn in the page (the gallery): open from the first paint, no script needed.
			open={!modal && open}
			class="site-panel"
			aria-label={label}
			onClose={onClosed}
			onPointerDown={(event) => {
				pressBegan.current = event.target === event.currentTarget;
			}}
			onClick={(event) => {
				// A press on the dim page behind lands on the dialog itself (its own box is all panel, no padding), and began there.
				const began = pressBegan.current;
				pressBegan.current = false;
				if (began && event.target === event.currentTarget) onDismiss?.();
			}}
		>
			{open && (
				<div class="site-panel-body">
					<button type="button" class="site-panel-close" aria-label="Close menu" onClick={onDismiss}>
						<Icon name="cross" />
						<span>Close</span>
					</button>
					{children}
				</div>
			)}
		</dialog>
	);
}
