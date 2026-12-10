import { FLAG_SEVERITY_WORDS } from "@home-budget/core";
import { useContext } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { dismissLabel } from "./FlagsCard.tsx";
import { FlagsContext } from "./flags-context.ts";

/**
 * A Ledger line's flag, under the line's own button (a flag can't sit inside it: a button holds no other control). A native
 * disclosure: the summary says what the flag is ("Flag: bigger than usual"), opening it gives the plain reason and Dismiss. After a
 * Dismiss the line says so, with Undo, where the flag was. Draws nothing when the line has no flag. `open` is for the gallery: it
 * draws the disclosure already opened.
 */
export function EntryFlag({ entryId, open = false }: { entryId: string; open?: boolean }) {
	const flags = useContext(FlagsContext);
	if (flags === undefined) return null;
	const flag = flags.forEntry(entryId);
	const dismissed = flags.dismissedForEntry(entryId);
	if (flag === undefined && dismissed === undefined) return null;
	return (
		<div class="ledger-flag">
			{flag !== undefined && (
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
						<Button
							variant="secondary"
							label={dismissLabel(flag)}
							busy={flags.busy.value.has(flag.id)}
							onPress={() => {
								void flags.dismiss(flag);
							}}
						>
							Dismiss
						</Button>
					</div>
				</details>
			)}
			{dismissed !== undefined && (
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
			)}
			{flags.failure.value !== undefined && flags.failure.value.flagId === (flag ?? dismissed?.flag)?.id && (
				<p class="flag-failure" role="alert">
					<Icon name="alert" />
					<span>{flags.failure.value.text}</span>
				</p>
			)}
		</div>
	);
}
