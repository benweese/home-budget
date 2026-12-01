import type { ComponentChildren, Ref } from "preact";
import { Icon, type IconName } from "./Icon.tsx";

export type Tone = "good" | "tight" | "bad" | "neutral";

const toneIcon: Record<Tone, IconName> = { good: "check", tight: "alert", bad: "cross", neutral: "question" };

export interface AnswerCardProps {
	tone: Tone;
	/** The answer in words, e.g. "Yes". The colour and icon only repeat it. */
	heading: string;
	children?: ComponentChildren;
	/** Heading level for the page outline (default 2). */
	level?: 2 | 3;
	/** Another icon than the tone's usual one (e.g. a question mark on a warning-coloured card). */
	icon?: IconName;
	/** Lets the page move focus to the answer after a check. The heading is focusable by script only (tabindex -1). */
	headingRef?: Ref<HTMLHeadingElement> | undefined;
}

/** A dark card with a coloured left border, a coloured heading word and a decorative icon. Neutral is for "Unknown". */
export function AnswerCard({ tone, heading, children, level = 2, icon, headingRef }: AnswerCardProps) {
	const H = level === 3 ? "h3" : "h2";
	return (
		<section class={`hb-answer hb-answer--${tone}`}>
			<H class="hb-answer-heading" tabIndex={-1} {...(headingRef === undefined ? {} : { ref: headingRef })}>
				<Icon name={icon ?? toneIcon[tone]} />
				{heading}
			</H>
			{children && <div class="hb-answer-body">{children}</div>}
		</section>
	);
}
