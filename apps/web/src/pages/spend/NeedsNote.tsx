import type { PartnerHome } from "@home-budget/core";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { SpendController } from "./spend-controller.ts";
import { noteRowLabel, noteRowSaveName } from "./words.ts";

const errorOf = (text: string | undefined): string | undefined => (text === "" ? undefined : text);

/** Venmo and Zelle payments that still need a note: a labelled box and Save on each row. A saved row leaves. */
export function NeedsNote({ ctrl, home }: { ctrl: SpendController; home: PartnerHome }) {
	const rows = home.needsNote;
	const notice = ctrl.noteNotice.value;
	const noticeBox = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		// The row that was saved is gone, so focus would be lost: move it to the confirmation.
		if (ctrl.noteNoticeSeq.value > 0) noticeBox.current?.focus();
	}, [ctrl.noteNoticeSeq.value]);
	if (rows.length === 0 && notice === undefined) return null;
	return (
		<section class="card spend-notes" aria-labelledby="spend-notes-title">
			<h2 id="spend-notes-title">Needs a note</h2>
			<p>What were these Venmo and Zelle payments for?</p>
			<div ref={noticeBox} tabIndex={-1} role="status" class="spend-notice-box">
				{notice !== undefined && <Banner tone="good" title={notice} />}
			</div>
			{rows.length === 0 ? (
				<p>That's all of them.</p>
			) : (
				<ul class="spend-note-rows">
					{rows.map((row) => (
						<li key={row.entryId} class="spend-note-row">
							<form
								noValidate
								onSubmit={(event) => {
									event.preventDefault();
									void ctrl.saveNote(row);
								}}
							>
								<TextField
									label={noteRowLabel(row)}
									value={ctrl.noteDrafts.value[row.entryId] ?? ""}
									onInput={(value) => {
										ctrl.setNoteDraft(row.entryId, value);
									}}
									autoComplete="off"
									maxLength={home.noteMaxLength}
									error={errorOf(ctrl.noteErrors.value[row.entryId])}
								/>
								<Button submit variant="secondary" label={noteRowSaveName(row)}>
									{ctrl.savingNote.value === row.entryId ? "Saving…" : "Save"}
								</Button>
							</form>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}
