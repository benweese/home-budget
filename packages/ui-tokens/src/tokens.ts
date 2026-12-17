/**
 * Design tokens for home-budget: the single source of truth. `tokens.css` is generated from this file
 * (`npm run build:css -w @home-budget/ui-tokens`) and a test fails if the committed CSS drifts.
 * Always dark. Colours from docs/brand.md (base, text, muted, brand, status) plus the surface, border and
 * focus colours added with this package.
 */

/** Colours in the default (dark) theme. */
export const color = {
	/** App background (charcoal, not pure black). */
	bg: "#16181d",
	/** Cards and inputs, one step lighter than the background. */
	surfaceRaised: "#1e2128",
	/** A tile inside a card (the dashboard's At a glance): one step lighter than the card it sits on. */
	surfaceInner: "#262a33",
	/** Primary text (softened off-white, low glare). */
	text: "#efece6",
	/** Labels and secondary text. */
	textMuted: "#9aa3ad",
	/** Periwinkle: buttons, links, focus accents. */
	brand: "#8b9cf4",
	/** Text on periwinkle (white on periwinkle fails contrast). */
	onBrand: "#16181d",
	/** Status: good. Always paired with an icon and words. */
	good: "#7fbf8e",
	/** Status: caution. Always paired with an icon and words. */
	tight: "#e0b25a",
	/** Status: bad (soft coral-red, never neon). Always paired with an icon and words. */
	bad: "#e07a6f",
	/** Outlines of inputs and controls (meets 3:1 against bg and surfaceRaised). */
	border: "#6b7280",
	/** Stronger outline, used under Increase Contrast. */
	borderStrong: "#9aa3ad",
	/** Decorative dividers only: never the only sign of a control or a state. */
	divider: "#2c3039",
	/** The balance chart's weekend shading: the card colour with a little of the text colour in it (opaque, so contrast is checkable). */
	bandWeekend: "#313339",
	/** The chart's bank-holiday shading, a step lighter than the weekend's (the holiday also has a mark under it). */
	bandHoliday: "#3f4246",
	/** Focus ring colour (drawn 3px wide). */
	focus: "#8b9cf4",
	/**
	 * The eight badge colours of the people's avatars (and of the initials badge; the automatic pick uses the first six). Decoration only: the person's name is
	 * always written beside the badge. Each clears 4.5:1 with `onBrand` drawn on it and 3:1 on both surfaces.
	 */
	avatar1: "#b79af0",
	avatar2: "#5cc4c4",
	avatar3: "#e58fbd",
	avatar4: "#6fb4ee",
	avatar5: "#d4c07a",
	avatar6: "#f0a070",
	avatar7: "#8fd19e",
	avatar8: "#c4cad3",
} as const;

/** The avatar badge colours, in order (`avatar1` to `avatar8`, the order of core's `AVATAR_COLOURS`). */
export const AVATAR_TONES = [
	"avatar1",
	"avatar2",
	"avatar3",
	"avatar4",
	"avatar5",
	"avatar6",
	"avatar7",
	"avatar8",
] as const satisfies readonly ColorName[];

export type ColorName = keyof typeof color;

/**
 * Overrides under `prefers-contrast: more` (iOS Increase Contrast): muted text goes full white, borders strong, and the
 * link, focus and status colours are lightened so each is 7:1 or better (WCAG 1.4.6, the enhanced level) on the page, the
 * card and the inner tile, not only the 4.5:1 of the default palette. Same hues, paler: red is still red, green still green.
 */
export const colorMoreContrast = {
	...color,
	textMuted: color.text,
	border: color.borderStrong,
	divider: color.border,
	brand: "#a9b6f7",
	focus: "#a9b6f7",
	good: "#8bc599",
	bad: "#eaa79f",
} as const satisfies Record<ColorName, string>;

/** Spacing scale on a 4px (0.25rem) base, in rem so it grows with the reader's text size. */
export const space = {
	1: "0.25rem",
	2: "0.5rem",
	3: "0.75rem",
	4: "1rem",
	5: "1.5rem",
	6: "2rem",
	7: "3rem",
} as const;

/** Corner radii. */
export const radius = {
	control: "0.5rem",
	card: "0.75rem",
	pill: "999px",
} as const;

/** Smallest touch target: 44px, growing with Dynamic Type (2.75rem = 44px at the default 16px root). */
export const targetMin = "max(44px, 2.75rem)";

/** Type scale in rem, so every size follows Dynamic Type and the browser's font size. */
export const text = {
	sm: "0.875rem",
	md: "1rem",
	lg: "1.25rem",
	xl: "1.5rem",
	"2xl": "2rem",
	"3xl": "2.5rem",
} as const;

/** Atkinson Hyperlegible Next (self-hosted, variable 200–800), then system fallbacks. */
export const fontFamily = '"Atkinson Hyperlegible Next Variable", ui-sans-serif, system-ui, sans-serif';

/** Body line height. */
export const lineHeight = "1.5";

/** Focus ring width. */
export const focusWidth = "3px";
