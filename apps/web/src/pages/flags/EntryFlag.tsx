import { FLAG_SEVERITY_WORDS, type Flag } from "@home-budget/core";
import { useContext } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { FlagAnswers } from "./FlagsCard.tsx";
import { FlagsContext } from "./flags-context.ts";
import type { DismissedLine, FlagsController } from "./flags-controller.ts";

/** One flag on a line: a native disclosure whose summary says what it is ("Flag: bigger than usual"). */
function LineFlag({ flag, flags, open }: { flag: Flag; flags: FlagsController; open: boolean }) {
	return (
		<details class="ledger-flag-details" {...(open ? { open: true } : {})}>
			<summary
				class="ledger-flag-summary"
				ref={(element: HTMLElement | null) => {
					element?.setAttribute("data-flag-item", flag.id);
				}}
			>
				<Icon name="alert" />
				<span>{flag.chip}</span>
			</summary>
			<div class="ledger-flag-body">
				<p class="flag-severity">{FLAG_SEVERITY_WORDS[flag.severity]}</p>
				<p class="flag-reason">{flag.reason}</p>
				<FlagAnswers flag={flag} flags={flags} />
			</div>
		</details>
	);
}

/** An answered flag's line, with Undo where the flag was. */
function LineUndo({ dismissed, flags }: { dismissed: DismissedLine; flags: FlagsController }) {
	return (
		<p class="flag-undo flag-undo--line">
			<span>{dismissed.text}</span>
			<Button
				variant="secondary"
				label={`Undo. ${dismissed.text}`}
				busy={flags.busy.value.has(dismissed.flag.id)}
				buttonRef={(element) => {
					element?.setAttribute("data-flag-undo", dismissed.flag.id);
				}}
				onPress={() => {
					void flags.undo(dismissed.flag.id);
				}}
			>
				Undo
			</Button>
		</p>
	);
}

/**
 * A Ledger line's flags, under the line's own button (a flag can't sit inside it: a button holds no other control). Each is a native
 * disclosure: the summary says what the flag is ("Flag: bigger than usual", "Flag: look at this later"), opening it gives the plain
 * reason and the two answers. A line can carry more than one (a charge the rules flagged that a person also marked). After an answer
 * the line says so, with Undo, where the flag was. Draws nothing when the line has no flag. `open` is for the gallery: it draws the
 * disclosures already opened.
 */
export function EntryFlag({ entryId, open = false }: { entryId: string; open?: boolean }) {
	const flags = useContext(FlagsContext);
	if (flags === undefined) return null;
	const shown = flags.forEntry(entryId);
	const dismissed = flags.dismissedForEntry(entryId);
	if (shown.length === 0 && dismissed.length === 0) return null;
	const failure = flags.failure.value;
	const mine =
		failure !== undefined && [...shown, ...dismissed.map((d) => d.flag)].some((f) => f.id === failure.flagId);
	return (
		<div class="ledger-flag">
			{shown.map((flag) => (
				<LineFlag key={flag.id} flag={flag} flags={flags} open={open} />
			))}
			{dismissed.map((line) => (
				<LineUndo key={line.flag.id} dismissed={line} flags={flags} />
			))}
			{mine && (
				<p class="flag-failure" role="alert">
					<Icon name="alert" />
					<span>{failure.text}</span>
				</p>
			)}
		</div>
	);
}
