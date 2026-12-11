import type { ComponentChildren, Ref } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { AvatarPerson } from "../avatar-model.ts";
import type { NavLink } from "../route-match.ts";
import type { GroupStorage } from "../sidebar-state.ts";
import { SIDEBAR_FROM_REM, useRemWide } from "../use-match-media.ts";
import { Icon } from "./Icon.tsx";
import { SidebarBody, useSidebarId } from "./Sidebar.tsx";
import { SiteHeader } from "./SiteHeader.tsx";

/** What the sidebar draws: the same whether it is the permanent column or the phone's panel. */
export interface SidebarProps {
	/** The pages of the page navigation, offered to this person, in the registry's order. */
	links: readonly NavLink[];
	/** The pages under the avatar: Account, and Settings for the admin. */
	accountLinks: readonly NavLink[];
	/** The session was read (so the avatar menu knows who you are and what you may open). */
	known: boolean;
	person: AvatarPerson | undefined;
	/** The last read of the session failed. */
	failed: boolean;
	/** The real app's Log out address (the last entry of the avatar menu); none on the demo or while the session is unread. */
	logOutHref?: string | undefined;
	/** Where the open and closed groups are remembered (the browser's storage unless a test hands one in). */
	storage?: GroupStorage | undefined;
}

/**
 * The app's chrome: the banner (brand, Menu button, the demo's login) and the sidebar (the grouped page navigation, then the
 * avatar menu at the bottom). From 74rem (`SIDEBAR_FROM_REM`, in the page's own rem so large text counts as a narrower screen) the sidebar is a
 * permanent column of a fixed width beside the page and there is no Menu button. Below it the sidebar is a panel: the
 * header's Menu button opens a modal `<dialog>` at the left edge (no animation, it just appears), focus goes into it, Escape,
 * the Close button, a press on the page behind it or picking a page closes it, and focus goes back to the Menu button (to the
 * page's `main` after a page was picked). A modal dialog makes the page behind it inert and keeps a screen reader inside the
 * panel, with no script of our own to trap focus. Only one of the two is ever in the page (`useRemWide`), so a screen
 * reader never meets two copies of the navigation, and a closed panel has no navigation at all.
 */
export function SiteChrome({ demo, ...sidebar }: SidebarProps & { demo: boolean }) {
	const wide = useRemWide(SIDEBAR_FROM_REM);
	const [open, setOpen] = useState(false);
	const panelId = useSidebarId();
	const menuButton = useRef<HTMLButtonElement>(null);
	// True after a page was picked: focus then goes to the page, not back to the Menu button.
	const picked = useRef(false);
	useEffect(() => {
		if (wide) setOpen(false);
	}, [wide]);
	const menu = wide ? undefined : (
		<MenuButton
			buttonRef={menuButton}
			open={open}
			panelId={panelId}
			onPress={() => {
				setOpen(true);
			}}
		/>
	);
	return (
		<div class="site-chrome">
			<SiteHeader menu={menu} person={sidebar.person} failed={sidebar.failed} demo={demo} />
			{wide ? (
				<div class="site-sidebar">
					<SidebarBody {...sidebar} />
				</div>
			) : (
				<MenuPanel
					id={panelId}
					open={open}
					onClosed={() => {
						setOpen(false);
						if (picked.current) document.getElementById("main")?.focus();
						else menuButton.current?.focus();
						picked.current = false;
					}}
					onDismiss={() => {
						setOpen(false);
					}}
				>
					<SidebarBody
						{...sidebar}
						onNavigated={() => {
							picked.current = true;
							setOpen(false);
						}}
					/>
				</MenuPanel>
			)}
		</div>
	);
}

/** The header's Menu button: a bordered 44px button, three lines and the word, that opens the panel. */
export function MenuButton({
	buttonRef,
	open,
	panelId,
	onPress,
}: {
	buttonRef?: Ref<HTMLButtonElement>;
	open: boolean;
	panelId?: string;
	onPress?: () => void;
}) {
	return (
		<button
			{...(buttonRef === undefined ? {} : { ref: buttonRef })}
			type="button"
			class="site-menu-button"
			aria-haspopup="dialog"
			aria-expanded={open}
			aria-controls={panelId}
			onClick={onPress}
		>
			<Icon name="menu" />
			<span>Menu</span>
		</button>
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
