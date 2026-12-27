import { createContext } from "preact";
import { useContext } from "preact/hooks";
import type { LineNoteForm } from "@home-budget/core";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { LineNoteController } from "./line-note-controller.ts";

/** The note a person keeps on one Ledger line. */
export interface LineNoteProps {
	readonly form: LineNoteForm;
	/** What is in the box now. */
	readonly text: string;
	readonly busy: boolean;
	/** What the last press said, or "" before any (the status line is on the page before it has words). */
	readonly status: string;
	/** The last press did not go through. */
	readonly failed: boolean;
	/** The line's name, so the button's name tells two lines apart: "Save note: Gloom Coffee". */
	readonly lineName: string;
	readonly onInput: (text: string) => void;
	readonly onSave: () => void;
}

/**
 * "Your note", in the Edit transaction form (MR-270 to MR-272): a labelled group with one native text box, its own Save note button and
 * a status line. It is its own write: it does not need Save changes and Save changes does not carry it, so it works on a locked or
 * bank-made line too, for either person. Enter in the box saves the note (not the form). An empty box and Save note take the note off.
 */
export function LineNote({ form, text, busy, status, failed, lineName, onInput, onSave }: LineNoteProps) {
	return (
		<fieldset class="hb-choice-group line-note" data-line-note="">
			<legend class="hb-label">{form.legend}</legend>
			<div
				onKeyDown={(event) => {
					// Enter in this box saves the note, never the whole form (a locked line has no form to save).
					if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
					event.preventDefault();
					onSave();
				}}
			>
				<TextField
					label={form.label}
					value={text}
					onInput={onInput}
					hint={form.hint}
					maxLength={form.maxLength}
				/>
			</div>
			<div class="line-note-actions">
				<Button
					variant="secondary"
					label={lineName === "" ? form.saveLabel : `${form.saveLabel}: ${lineName}`}
					busy={busy}
					onPress={onSave}
				>
					{form.saveLabel}
				</Button>
			</div>
			<p
				role="status"
				data-line-note-status=""
				class={failed ? "line-note-status line-note-status--failed" : "line-note-status"}
			>
				{failed && <Icon name="alert" />}
				<span>{status}</span>
			</p>
		</fieldset>
	);
}

/** What the page gives the Edit form to draw the note group: the controller and which lines may take a note. */
export interface LineNoteContextValue {
	readonly controller: LineNoteController;
	readonly formFor: (entryId: string) => LineNoteForm | undefined;
}

/** Hands the page's line notes to the edit form without passing them through every layer. */
export const LineNoteContext = createContext<LineNoteContextValue | undefined>(undefined);

/** The note group wired to the page; nothing when the line takes no note (someone else's Private line) or the page has no notes (a gallery part). */
export function LineNoteFor({ entryId, lineName }: { entryId: string; lineName: string }) {
	const context = useContext(LineNoteContext);
	const form = context?.formFor(entryId);
	if (context === undefined || form === undefined) return null;
	const { controller } = context;
	const status = controller.statusFor(entryId);
	return (
		<LineNote
			form={form}
			text={controller.textFor(entryId, form.value)}
			busy={controller.isBusy(entryId)}
			status={status?.text ?? ""}
			failed={status?.failed === true}
			lineName={lineName}
			onInput={(text) => {
				controller.setText(entryId, text);
			}}
			onSave={() => {
				void controller.save(entryId, form.value);
			}}
		/>
	);
}

/** A person's note, shown under its line (outside the line's button, so the button's name stays short). */
export function LineNoteText({ note }: { note: string | undefined }) {
	if (note === undefined || note === "") return null;
	return (
		<p class="ledger-line-note" data-line-note-text="">
			<Icon name="note" />
			<span class="ledger-line-note-label">Note: </span>
			<span class="ledger-line-note-words">{note}</span>
		</p>
	);
}
