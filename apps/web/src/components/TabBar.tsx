import { useLayoutEffect, useRef } from "preact/hooks";
import type { Role } from "../data/data-source.ts";
import { MENU_PANEL_ID, MENU_TAB_ID, menuOpen } from "../menu-panel.ts";
import type { Route } from "../route-match.ts";
import { TAB_BAR_SHOWS_WORDS, tabBar, type MenuTab, type Tab, type TabBarModel } from "../tab-bar.ts";
import { SIDEBAR_FROM_REM, useRemWide } from "../use-match-media.ts";
import { AppLink } from "./AppLink.tsx";
import { Icon } from "./Icon.tsx";

/** The custom property the bar's measured height is published in: the page's bottom padding and scroll padding read it. */
export const TAB_BAR_HEIGHT_PROPERTY = "--hb-tabbar-h";

/**
 * The phone's bottom tab bar (ADR 0033): one `<nav aria-label="Pages">` of four equal columns, icons only (`TAB_BAR_SHOWS_WORDS`
 * flips on the words). Three are real links, the fourth is a button named "Menu" that opens the panel (the full list, and the
 * Account link). Every tab has its full name as hidden text, so the icons are never the only name; the current tab has a bar on
 * top, a heavier filled icon AND `aria-current` ("page" for the page itself, "true" for the section a page is in, such as the
 * Menu while you are on the Dashboard), so it is never colour alone.
 *
 * This is the drawing only (the gallery draws it with made-up models); `PhoneTabBar` is the one the app mounts.
 */
export function TabBar({
	model,
	menuOpen: open = false,
	panelId,
	menuId,
	label = "Pages",
	words = TAB_BAR_SHOWS_WORDS,
	barRef,
	onMenu,
	onNavigated,
}: {
	model: TabBarModel;
	/** The panel the Menu tab opens is open (`aria-expanded`). */
	menuOpen?: boolean;
	/** The panel's id (`aria-controls`). */
	panelId?: string;
	/** The Menu tab's id, the place focus returns to; one on the page only, so the gallery's copies leave it out. */
	menuId?: string;
	/** The landmark's name: "Pages" in the app (never "Main", which would be confused with the main landmark). The gallery shows more than one and names the extras. */
	label?: string;
	/** Draw each tab's short word under its icon. The app passes nothing and gets `TAB_BAR_SHOWS_WORDS`. */
	words?: boolean;
	barRef?: { current: HTMLElement | null };
	onMenu?: () => void;
	onNavigated?: () => void;
}) {
	return (
		<nav
			class={words ? "tab-bar tab-bar--words" : "tab-bar"}
			aria-label={label}
			{...(barRef === undefined ? {} : { ref: barRef })}
		>
			<ul class="tab-bar-list">
				{model.tabs.map((tab) => (
					<li class="tab-bar-item" key={tab.path}>
						<TabLink tab={tab} words={words} {...(onNavigated === undefined ? {} : { onNavigated })} />
					</li>
				))}
				<li class="tab-bar-item">
					<MenuTabButton
						tab={model.menu}
						open={open}
						words={words}
						{...(panelId === undefined ? {} : { panelId })}
						{...(menuId === undefined ? {} : { id: menuId })}
						{...(onMenu === undefined ? {} : { onPress: onMenu })}
					/>
				</li>
			</ul>
		</nav>
	);
}

/** A tab's contents: the icon (heavier where you are), the full name as hidden text, and the short word when words are on. */
function TabFace({ tab, words }: { tab: Tab | MenuTab; words: boolean }) {
	return (
		<>
			<Icon name={tab.icon} bold={tab.state !== undefined} />
			<span class="visually-hidden">{tab.label}</span>
			{words && (
				<span class="tab-bar-word" aria-hidden="true">
					{tab.word}
				</span>
			)}
		</>
	);
}

function TabLink({ tab, words, onNavigated }: { tab: Tab; words: boolean; onNavigated?: () => void }) {
	return (
		<AppLink
			href={tab.path}
			class="tab-bar-tab"
			current={tab.state === "page"}
			currentSection={tab.state === "section"}
			{...(onNavigated === undefined ? {} : { onNavigated })}
		>
			<TabFace tab={tab} words={words} />
		</AppLink>
	);
}

/** The Menu tab: a native button that opens the panel. It is "the current section" (never "the page") while you are on a page the panel holds. */
function MenuTabButton({
	tab,
	open,
	words,
	panelId,
	id,
	onPress,
}: {
	tab: MenuTab;
	open: boolean;
	words: boolean;
	panelId?: string;
	id?: string;
	onPress?: () => void;
}) {
	return (
		<button
			type="button"
			id={id}
			class="tab-bar-tab"
			aria-haspopup="dialog"
			aria-expanded={open}
			aria-controls={panelId}
			aria-current={tab.state === undefined ? undefined : "true"}
			onClick={onPress}
		>
			<TabFace tab={tab} words={words} />
		</button>
	);
}

/**
 * The tab bar the app mounts, below the sidebar's width (`SIDEBAR_FROM_REM` of the page's own text size, so large text counts):
 * the model for the path and role, the Menu tab wired to the panel, and the bar's height published as `--hb-tabbar-h` on the
 * page while it is there, so the page gets matching bottom padding and scroll padding and nothing it holds (a focused field, the
 * footer, the last card) is hidden behind the fixed bar. Wide, there is no bar and no property.
 */
export function PhoneTabBar({
	routes,
	path,
	role,
}: {
	routes: readonly Route[];
	path: string;
	role: Role | undefined;
}) {
	const wide = useRemWide(SIDEBAR_FROM_REM);
	const bar = useRef<HTMLElement | null>(null);
	// A layout effect, so the first paint already has the page's bottom padding (no frame with the end of the page under the bar).
	useLayoutEffect(() => {
		const el = bar.current;
		if (wide || el === null) return undefined;
		const root = document.documentElement;
		const publish = (): void => {
			root.style.setProperty(TAB_BAR_HEIGHT_PROPERTY, `${String(el.getBoundingClientRect().height)}px`);
		};
		publish();
		const observer = typeof ResizeObserver === "function" ? new ResizeObserver(publish) : undefined;
		observer?.observe(el);
		return () => {
			observer?.disconnect();
			root.style.removeProperty(TAB_BAR_HEIGHT_PROPERTY);
		};
	}, [wide]);
	if (wide) return null;
	return (
		<TabBar
			model={tabBar(routes, path, role)}
			menuOpen={menuOpen.value}
			menuId={MENU_TAB_ID}
			panelId={MENU_PANEL_ID}
			barRef={bar}
			onMenu={() => {
				menuOpen.value = true;
			}}
		/>
	);
}
