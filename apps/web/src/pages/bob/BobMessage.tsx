import type { BobAnswer } from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { answerLines } from "./bob-lines.ts";
import { BOB_WORDS as W } from "./bob-words.ts";

/** One speaker's words. "You asked" and "Bob" are written, never only a colour or a side. */
export function Message({
	who,
	kind,
	children,
}: {
	who: "you" | "bob";
	kind?: BobAnswer["kind"];
	children: ComponentChildren;
}) {
	return (
		<div class={`bob-msg bob-msg--${who}`} data-kind={kind}>
			<p class="bob-who">{who === "you" ? W.you : W.bob}</p>
			{kind !== undefined && kind !== "answer" && <p class="bob-kind">{W.kindLine[kind]}</p>}
			{children}
		</div>
	);
}

/** An answer's plain text, a paragraph for each of its lines. Text only: never read as markup. */
export function Words({ text }: { text: string }) {
	return (
		<div class="bob-words">
			{answerLines(text).map((line, index) => (
				<p key={`${String(index)}:${line}`}>{line}</p>
			))}
		</div>
	);
}
