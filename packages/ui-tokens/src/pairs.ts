import { MIN_TEXT, MIN_UI } from "./contrast.ts";
import type { ColorName } from "./tokens.ts";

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
	{ fg: "onBrand", bg: "brand", min: MIN_TEXT, use: "button text on periwinkle" },
	{ fg: "onBrand", bg: "tight", min: MIN_TEXT, use: "caution banner text on amber" },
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
		...(["brand", "bad", "tight", "good"] as const).map((fg) => ({
			fg,
			bg,
			min: MIN_UI,
			use: `${fg} chart line or marker on ${bg} shading`,
		})),
	]),
	// The shading itself against the card it is drawn on, for the legend swatch's outline: the swatch has a border.
	...surfaces.flatMap((bg) => [
		{ fg: "border" as const, bg, min: MIN_UI, use: `control outline on ${bg}` },
		{ fg: "focus" as const, bg, min: MIN_UI, use: `focus ring on ${bg}` },
	]),
];
