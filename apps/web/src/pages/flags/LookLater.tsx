import { useContext } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { FlagsContext } from "./flags-context.ts";

/** The words of the Edit form's "Look at this later" group (in one place so the tests, the gallery and the docs read the same). */
export const LOOK_LATER_WORDS = {
	legend: "Look at this later",
	hint: "A note to both of you. It shows on the To do card and under the line, and it changes nothing about this transaction.",
	mark: "Mark to look at later",
	unmark: "Take the mark off",
	/** The state in words, so it never rests on the button's change of label alone. */
	stateOn: "Now: marked to look at later.",
	stateOff: "Now: not marked.",
} as const;

/** The "Look at this later" control of one Ledger line. */
export interface LookLaterProps {
	/** Whether the line carries a mark now. */
	readonly marked: boolean;
	/** A press is on its way: the button says so and waits. */
	readonly busy: boolean;
	/** What the last press said, or "" before any (the status line is on the page before it has words). */
	readonly status: string;
	/** The last press did not go through. */
	readonly failed: boolean;
	/** The line's name, so the button's name tells two lines apart: "Mark to look at later: Graveside Grocer". */
	readonly lineName: string;
	readonly onPress: () => void;
}

/**
 * "Look at this later", in the Edit transaction form: a labelled group with ONE native button, "Mark to look at later" or "Take the
 * mark off", the state in words beside it, and a status line of its own. There is no button on the Ledger's list (that would be a tab
 * stop on every line). The button is the same element when it changes its words, so focus stays on it; while a press is on its way it
 * is `aria-disabled` and still focusable. It changes nothing about the transaction.
 */
export function LookLater({ marked, busy, status, failed, lineName, onPress }: LookLaterProps) {
	const words = marked ? LOOK_LATER_WORDS.unmark : LOOK_LATER_WORDS.mark;
	return (
		<fieldset class="hb-choice-group look-later" data-look-later="">
			<legend class="hb-label">{LOOK_LATER_WORDS.legend}</legend>
			<p class="hb-hint">{LOOK_LATER_WORDS.hint}</p>
			<p class="look-later-state">{marked ? LOOK_LATER_WORDS.stateOn : LOOK_LATER_WORDS.stateOff}</p>
			<div class="look-later-actions">
				<Button
					variant="secondary"
					label={lineName === "" ? words : `${words}: ${lineName}`}
					busy={busy}
					onPress={onPress}
				>
					{words}
				</Button>
			</div>
			<p
				role="status"
				data-look-later-status=""
				class={failed ? "look-later-status look-later-status--failed" : "look-later-status"}
			>
				{failed && <Icon name="alert" />}
				<span>{status}</span>
			</p>
		</fieldset>
	);
}

/**
 * The Edit form's group wired to the page's flags: it needs the flags to have been read (the mark's state comes from them), and
 * draws nothing until they have, or when the page shows no flags at all (a gallery part).
 */
export function LookLaterFor({ entryId, lineName }: { entryId: string; lineName: string }) {
	const flags = useContext(FlagsContext);
	if (flags === undefined) return null;
	const marked = flags.isMarked(entryId);
	if (marked === undefined) return null;
	const status = flags.markStatus.value;
	const mine = status !== undefined && status.entryId === entryId;
	return (
		<LookLater
			marked={marked}
			busy={flags.markBusy.value.has(entryId)}
			status={mine ? status.text : ""}
			failed={mine && status.failed}
			lineName={lineName}
			onPress={() => {
				void flags.setMark(entryId, !marked);
			}}
		/>
	);
}
