import type { BobSuggestion } from "../../data/data-source.ts";
import { Button } from "../../components/Button.tsx";
import { BOB_WORDS as W } from "./bob-words.ts";

/**
 * The suggested questions in one native fold, shut until the person opens it, so they never crowd what is under them (and a
 * suggested question's words never share a name with a page's own buttons while it is shut). The box at the top of the pages
 * draws this.
 */
export function SuggestedQuestions({
	chips,
	busy,
	open,
	chipRef,
	onChip,
}: {
	chips: readonly BobSuggestion[];
	/** A question is on its way, so the buttons wait. */
	busy: boolean;
	/** Shows the fold open (for `/gallery`); left out, it is as the person last left it. */
	open?: boolean | undefined;
	/** Called with each question's button (and null when it goes), so focus can be sent back to it. */
	chipRef?: ((id: string, el: HTMLButtonElement | null) => void) | undefined;
	onChip: (chip: BobSuggestion) => void;
}) {
	if (chips.length === 0) return null;
	return (
		<details class="bob-suggest" open={open}>
			<summary>{W.chipsHeading}</summary>
			{/* What can be typed, kept in the fold so it costs the page no room until someone asks. */}
			<p class="hb-hint bob-can-ask">{W.canAsk}</p>
			<ul class="bob-chip-list">
				{chips.map((chip) => (
					<li key={chip.id}>
						<Button
							variant="secondary"
							busy={busy}
							buttonRef={(el) => {
								chipRef?.(chip.id, el);
							}}
							onPress={() => {
								onChip(chip);
							}}
						>
							{chip.text}
						</Button>
					</li>
				))}
			</ul>
		</details>
	);
}

/** Puts focus back on a suggested question, opening its fold first: a button in a shut fold can't take focus. */
export function focusQuestion(button: HTMLButtonElement): void {
	const fold = button.closest("details");
	if (fold !== null) fold.open = true;
	button.focus();
}
