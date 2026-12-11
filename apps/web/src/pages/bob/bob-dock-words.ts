/**
 * Every word the docked Ask Bob box says besides Bob's own answers (those come from core and the Worker and are shown as
 * written, with the kind lines and the "back at" time of the Ask Bob page: `bob-words.ts`). Plain sentences with no money and no
 * names: never inline words in a component.
 */

export const DOCK_WORDS = {
	/** The field's visible label, and the box's name as a landmark. */
	label: "Ask Bob",
	hint: "Bob explains your numbers. He never approves a purchase.",
	/** The button. The box's label above it says whom you are asking, so the button is one word. */
	ask: "Ask",
	/** Said on the field when Ask is pressed with nothing typed (focus goes to the field). */
	empty: "Type a question first.",
	chipsLabel: "Suggested questions",
	chipsUnavailable: "Couldn't load the suggested questions.",
	/** The two retry buttons say what they retry, never "Try again": a page whose own data failed has a "Try again" of its own. */
	chipsRetry: "Load the questions again",
	askAgain: "Ask again",
	keepTalking: "Keep talking in Ask Bob",
	/** Under a suggestion that would write something: the card with Confirm and Cancel is on the Ask Bob page, never in this box. */
	proposalElsewhere:
		"The suggestion, with Confirm and Cancel, is in Ask Bob. Nothing is saved until you confirm it there.",
	close: "Close",
	/** The Close button's full name for a screen reader: it starts with the visible word. */
	closeLabel: "Close Bob's answer",
} as const;
