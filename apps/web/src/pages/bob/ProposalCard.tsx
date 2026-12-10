import { useId, useLayoutEffect, useRef } from "preact/hooks";
import type { BobProposalResult } from "@home-budget/core/wire";
import { Button } from "../../components/Button.tsx";
import type { FocusTarget } from "./bob-controller.ts";
import type { ProposalAnswer, ProposalState } from "./bob-proposals.ts";
import { BOB_WORDS as W } from "./bob-words.ts";

/** What a press on this card does (one card per proposal turn). */
export interface ProposalHandlers {
	readonly onPick: (id: string) => void;
	readonly onConfirm: () => void;
	readonly onCancel: () => void;
	readonly onUndo: () => void;
}

/** The result's words: a written outcome first (colour never alone), then the server's own sentence when it says more. */
export function resultLines(result: BobProposalResult, savedWord: string): string[] {
	const message = result.message.trim();
	if (result.result === "saved") {
		return message === "" || message === savedWord ? [savedWord] : [savedWord, message];
	}
	// A cancel's own sentence already says nothing was saved; any other refusal is led by "Not saved."
	return result.result === "cancelled" ? [message] : [W.proposal.notSaved, message].filter((l) => l !== "");
}

/**
 * Something Bob suggests that writes: the exact words core wrote for what would be saved, then Confirm and Cancel (or one choice
 * to pick, then Confirm). Nothing here words or works out a figure: the text is shown as it came, and a press sends only an id.
 * After a press the buttons are gone and the result sits in a status box (focus moves to it); a saved result may offer Undo.
 */
export function ProposalCard({
	turnId,
	answer,
	state,
	focus,
	handlers,
}: {
	turnId: number;
	answer: ProposalAnswer;
	state: ProposalState;
	focus: FocusTarget;
	handlers: ProposalHandlers;
}) {
	const headingId = useId();
	const undoNoteId = useId();
	const heading = useRef<HTMLHeadingElement>(null);
	const result = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		if (focus.id === `proposal:${String(turnId)}`) heading.current?.focus();
		else if (focus.id === `result:${String(turnId)}`) result.current?.focus();
	}, [focus.seq]);

	const { choices } = answer;
	const decided = state.outcome !== undefined;
	const taken = choices.find((choice) => choice.id === state.picked);
	const busy = state.working !== undefined;
	const offer = state.outcome?.result === "saved" ? state.outcome.undo : undefined;
	const name = `choice-${String(turnId)}-${headingId}`;

	const lines: string[] = [];
	if (state.working !== undefined) lines.push(W.proposal.working);
	else {
		if (state.outcome !== undefined) lines.push(...resultLines(state.outcome, W.proposal.saved));
		if (state.undone !== undefined) lines.push(...resultLines(state.undone, W.proposal.undone));
		if (state.unreachable) lines.push(W.proposal.unreachable);
	}

	return (
		<div class="bob-proposal" data-decided={decided ? "yes" : "no"}>
			<h3 class="bob-proposal-heading" id={headingId} tabIndex={-1} ref={heading}>
				{W.proposal.heading}
			</h3>
			{!decided && choices.length === 1 && <p class="bob-proposal-text">{choices[0]?.text}</p>}
			{!decided && choices.length > 1 && (
				<fieldset class="bob-proposal-pick">
					<legend>{W.proposal.pickLegend}</legend>
					<ul>
						{choices.map((choice) => (
							<li key={choice.id}>
								<label class="bob-proposal-choice">
									<input
										type="radio"
										name={name}
										value={choice.id}
										checked={choice.id === state.picked}
										onChange={() => {
											handlers.onPick(choice.id);
										}}
									/>
									<span class="bob-proposal-choice-name">{choice.label}</span>
									<span class="bob-proposal-choice-text">{choice.text}</span>
								</label>
							</li>
						))}
					</ul>
				</fieldset>
			)}
			{decided && state.outcome?.result === "saved" && taken !== undefined && (
				<p class="bob-proposal-text">{taken.text}</p>
			)}
			{!decided && <p class="bob-proposal-window">{W.proposal.window}</p>}
			{!decided && (
				<div class="bob-proposal-buttons">
					<Button
						busy={busy}
						{...(state.picked === undefined ? { unavailableReason: W.proposal.pickFirst } : {})}
						onPress={handlers.onConfirm}
					>
						{W.proposal.confirm}
					</Button>
					<Button variant="secondary" busy={busy} onPress={handlers.onCancel}>
						{W.proposal.cancel}
					</Button>
				</div>
			)}
			<div
				class="bob-proposal-result"
				role="status"
				tabIndex={-1}
				ref={result}
				aria-label={W.proposal.resultLabel}
			>
				{lines.map((line, index) => (
					<p key={`${String(index)}:${line}`}>{line}</p>
				))}
			</div>
			{offer !== undefined && state.undone === undefined && (
				<div class="bob-proposal-undo">
					<p id={undoNoteId}>{offer.text}</p>
					<Button variant="secondary" busy={busy} describedBy={undoNoteId} onPress={handlers.onUndo}>
						{offer.label}
					</Button>
				</div>
			)}
		</div>
	);
}
