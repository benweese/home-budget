import type { ComponentChildren, Ref } from "preact";
import { useId } from "preact/hooks";
import { Icon, type IconName } from "./Icon.tsx";

/** The mood of an answer card. It picks the colour and icon; the heading's words carry the meaning. */
export type Tone = "good" | "tight" | "bad" | "neutral";

const toneIcon: Record<Tone, IconName> = { good: "check", tight: "alert", bad: "cross", neutral: "question" };

/** An answer set out as a card, such as the reply to "Can I spend this?" or an example on Help. */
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
	/**
	 * For a card that only shows what an answer looks like (the Help page): the visible word that says so, e.g.
	 * "Example". The card becomes a named group ("Example Yes"), so a screen reader hears it is not a real answer.
	 */
	example?: string | undefined;
}

/** A dark card with a coloured left border, a coloured heading word and a decorative icon. Neutral is for "Unknown". */
export function AnswerCard({
	tone,
	heading,
	children,
	level = 2,
	icon,
	headingRef,
	example,
}: AnswerCardProps) {
	const H = level === 3 ? "h3" : "h2";
	const id = useId();
	const exampleId = `${id}-example`;
	const headingId = `${id}-heading`;
	return (
		<section
			class={`hb-answer hb-answer--${tone}`}
			{...(example === undefined ? {} : { role: "group", "aria-labelledby": `${exampleId} ${headingId}` })}
		>
			{example !== undefined && (
				<p id={exampleId} class="hb-answer-example">
					{example}
				</p>
			)}
			<H
				{...(example === undefined ? {} : { id: headingId })}
				class="hb-answer-heading"
				tabIndex={-1}
				{...(headingRef === undefined ? {} : { ref: headingRef })}
			>
				<Icon name={icon ?? toneIcon[tone]} />
				{heading}
			</H>
			{children && <div class="hb-answer-body">{children}</div>}
		</section>
	);
}
