import type { ComponentChildren } from "preact";
import { Icon, type IconName } from "./Icon.tsx";

/** A short status pill on a row or card. */
export interface ChipProps {
	/** `caution` is for "Needs fixing" and the like: an outline in the caution colour. Words always say it; the colour only adds. */
	tone?: "neutral" | "caution";
	icon?: IconName;
	children: ComponentChildren;
}

/** A short status in words (a pill with a visible outline), for a row's "Card payment" or "Needs fixing". */
export function Chip({ tone = "neutral", icon, children }: ChipProps) {
	return (
		<span class={`hb-chip hb-chip--${tone}`}>
			{icon !== undefined && <Icon name={icon} />}
			{children}
		</span>
	);
}
