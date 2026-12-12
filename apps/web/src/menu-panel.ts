import { signal } from "@preact/signals";

/**
 * Whether the phone's Menu panel is open, and the id of the button that opens it. The panel (in `SiteChrome`, at the top of the
 * page) and the Menu tab (in `TabBar`, the last thing in the page, as it is drawn at the bottom) are in different places in the
 * document, so they share this instead of a parent's state: pressing the Menu tab sets it, the panel opens, and when the panel
 * closes focus goes back to the tab by its id.
 */
export const menuOpen = signal(false);

/** The id of the Menu tab (a real button): where focus returns to when the panel closes. */
export const MENU_TAB_ID = "tab-bar-menu";

/** The id of the panel (a `<dialog>`), which the Menu tab's `aria-controls` points at. */
export const MENU_PANEL_ID = "menu-panel";
