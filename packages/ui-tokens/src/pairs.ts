import { MIN_DANGER_BUTTON, MIN_TEXT, MIN_UI } from "./contrast.ts";
import { AVATAR_TONES, type ColorName } from "./tokens.ts";

/** A foreground/background pairing the UI uses, with the minimum contrast it must meet. */
export interface Pair {
	fg: ColorName;
	bg: ColorName;
	min: number;
	use: string;
}

const surfaces = ["bg", "surfaceRaised"] as const;
const textColours = ["text", "textMuted", "brand", "good", "tight", "bad"] as const;

/** Every pairing in use. Add a pair here whenever a new combination appears in the UI. */
export const pairs: readonly Pair[] = [
	...surfaces.flatMap((bg) =>
		textColours.map((fg) => ({ fg, bg, min: MIN_TEXT, use: `${fg} text on ${bg}` })),
	),
	// The inner surface (surfaceInner: a tile inside a card, and the dashboard's verdict): its words and numbers, and the
	// verdict's coloured left bar.
	...(["text", "textMuted", "brand", "good", "tight", "bad"] as const).map((fg) => ({
		fg,
		bg: "surfaceInner" as const,
		min: MIN_TEXT,
		use: `${fg} text on the inner surface`,
	})),
	...(["good", "tight", "bad", "text"] as const).map((fg) => ({
		fg,
		bg: "surfaceInner" as const,
		min: MIN_UI,
		use: `${fg} verdict bar on the inner surface`,
	})),
	{ fg: "onBrand", bg: "brand", min: MIN_TEXT, use: "button text on periwinkle" },
	{ fg: "onBrand", bg: "tight", min: MIN_TEXT, use: "caution banner text on amber" },
	// The Lynx Ledger's Danger zone button: dark text on a yellow or a red fill, 6:1 or better (the approved design).
	{ fg: "onBrand", bg: "tight", min: MIN_DANGER_BUTTON, use: "Danger zone button text on yellow" },
	{ fg: "onBrand", bg: "bad", min: MIN_DANGER_BUTTON, use: "Danger zone button text on red" },
	// Answer-card left borders, banner borders and the selected-choice outline (non-text, so 3:1).
	...surfaces.flatMap((bg) =>
		(["good", "tight", "bad", "text", "brand"] as const).map((fg) => ({
			fg,
			bg,
			min: MIN_UI,
			use: `${fg} card or banner border on ${bg}`,
		})),
	),
	// The balance chart draws its Today and Cushion labels and its lines over the weekend and bank-holiday shading
	// (the red "Below zero" label sits on its own card-coloured plate, and the axis labels are outside the shading).
	...(["bandWeekend", "bandHoliday"] as const).flatMap((bg) => [
		...(["text", "tight"] as const).map((fg) => ({
			fg,
			bg,
			min: MIN_TEXT,
			use: `${fg} chart label on ${bg} shading`,
		})),
		// The marks under the weekend and holiday shading (the shading alone is only 1.3:1 and 1.6:1 on the card).
		...(["text", "textMuted"] as const).map((fg) => ({
			fg,
			bg,
			min: MIN_UI,
			use: `${fg} chart mark under ${bg} shading`,
		})),
		...(["brand", "bad", "tight", "good"] as const).map((fg) => ({
			fg,
			bg,
			min: MIN_UI,
			use: `${fg} chart line or marker on ${bg} shading`,
		})),
	]),
	// The shading's own contrast with the card is decorative (the marks under it carry the meaning): its floor is
	// pinned here so it can't be made fainter by accident.
	{ fg: "bandWeekend", bg: "surfaceRaised", min: 1.2, use: "weekend shading on the card (decorative only)" },
	{
		fg: "bandHoliday",
		bg: "surfaceRaised",
		min: 1.5,
		use: "bank holiday shading on the card (decorative only)",
	},
	// The shading itself against the card it is drawn on, for the legend swatch's outline: the swatch has a border.
	// The avatar badge: its colour against the surface it sits on, and the glyph or initials drawn on it.
	...AVATAR_TONES.flatMap((tone) => [
		...surfaces.map((bg) => ({ fg: tone, bg, min: MIN_UI, use: `${tone} avatar badge on ${bg}` })),
		{ fg: "onBrand" as const, bg: tone, min: MIN_TEXT, use: `avatar glyph or initials on ${tone}` },
	]),
	...surfaces.flatMap((bg) => [
		{ fg: "border" as const, bg, min: MIN_UI, use: `control or card outline on ${bg}` },
		{ fg: "focus" as const, bg, min: MIN_UI, use: `focus ring on ${bg}` },
	]),
];
