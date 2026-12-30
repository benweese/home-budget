import { BOB_QUESTION_MAX } from "@home-budget/core";
import type { Ref } from "preact";
import { useContext, useEffect, useId, useRef, useState } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { BobSuggestion, DataSource } from "../../data/data-source.ts";
import { bobChatFor } from "./bob-chat.ts";
import type { ChipsState, Failed, FocusTarget, Turn } from "./bob-controller.ts";
import { charactersLeft } from "./bob-lines.ts";
import type { ProposalState } from "./bob-proposals.ts";
import { DOCK_WORDS as D } from "./bob-dock-words.ts";
import { BOB_WORDS as W } from "./bob-words.ts";
import { BobAnswerLink } from "./BobLink.tsx";
import { Message, Words } from "./BobMessage.tsx";
import { DockContext } from "./dock-context.ts";
import { ProposalCard, type ProposalHandlers } from "./ProposalCard.tsx";
import { focusQuestion, SuggestedQuestions } from "./SuggestedQuestions.tsx";

/** What Bob suggests that writes, as the box holds it, and what the card's buttons do. */
export interface DockProposal {
	readonly state: ProposalState | undefined;
	/** Where focus goes when `seq` counts up: the card as it arrives, then its result. */
	readonly focus: FocusTarget;
	readonly handlers: ProposalHandlers;
}

/** What the docked Ask Bob box (under a page's heading) is drawn from. */
export interface AskBobDockViewProps {
	readonly chips: ChipsState;
	/** Shows the fold of suggested questions open (for `/gallery`); left out, it is as the person last left it. */
	readonly foldOpen?: boolean | undefined;
	readonly draft: string;
	/** What is wrong with the field (Ask pressed with nothing typed); none when nothing is. */
	readonly fieldError: string | undefined;
	/** The question on its way. */
	readonly pending: string | undefined;
	/** The question that couldn't be asked. */
	readonly failed: Failed | undefined;
	/** The answer to show: the last turn this box asked, until Close. */
	readonly shown: Turn | undefined;
	/** The card for `shown`, when it is a suggestion that would write something. */
	readonly proposal: DockProposal;
	readonly fieldRef?: Ref<HTMLInputElement> | undefined;
	/** Called with each suggested question's button (and null when it goes) so the box can return focus to it. */
	readonly chipRef?: ((id: string, el: HTMLButtonElement | null) => void) | undefined;
	readonly onDraft: (text: string) => void;
	readonly onSubmit: () => void;
	readonly onChip: (chip: BobSuggestion) => void;
	readonly onRetry: () => void;
	readonly onClose: () => void;
	readonly onChipsRetry: () => void;
}

/** The suggested questions, or (the box stays usable without them) why they couldn't load and a way to try again. */
function Suggestions({
	chips,
	foldOpen,
	busy,
	chipRef,
	onChip,
	onChipsRetry,
}: Pick<AskBobDockViewProps, "chips" | "foldOpen" | "chipRef" | "onChip" | "onChipsRetry"> & {
	busy: boolean;
}) {
	if (chips.kind === "loading") return null;
	if (chips.kind === "error") {
		return (
			<div class="bob-dock-chips-error">
				<p>{D.chipsUnavailable}</p>
				<Button variant="secondary" onPress={onChipsRetry}>
					{D.chipsRetry}
				</Button>
			</div>
		);
	}
	return (
		<SuggestedQuestions chips={chips.chips} busy={busy} open={foldOpen} chipRef={chipRef} onChip={onChip} />
	);
}

/** A suggestion whose turn has no state yet is shown as just arrived. */
/** No card moves focus. */
const NO_FOCUS: FocusTarget = { id: "none", seq: 0 };
const FRESH: ProposalState = {
	picked: undefined,
	working: undefined,
	outcome: undefined,
	undone: undefined,
	unreachable: false,
};

/**
 * The box at the top of a page, from plain props (so `/gallery` and the tests show every state): a labelled field and an Ask
 * button, then in a status region that is in the page before it has words Bob's answer as a compact card (with its kind line,
 * and Confirm and Cancel when it would write something) with Close, then the suggested questions in a fold (last, so an
 * answer lands right under the field, not under a list).
 * Focus moves by itself only to a suggestion: to its card as it arrives, then to the result of a press. Otherwise it stays on
 * the field or the suggested question that was pressed; Close and Ask again (which leave the page) send it back to where the
 * question came from.
 */
export function AskBobDockView(props: AskBobDockViewProps) {
	const { chips, draft, fieldError, pending, failed, shown, proposal } = props;
	const left = charactersLeft(draft.length, BOB_QUESTION_MAX);
	const fieldId = useId();
	const labelId = `${fieldId}-label`;
	const hintId = `${fieldId}-hint`;
	const errorId = `${fieldId}-error`;
	const region = useLabelledBy(labelId);
	const describedBy = fieldError === undefined ? hintId : `${hintId} ${errorId}`;
	return (
		<section class="card bob-dock" aria-labelledby={region}>
			<form
				class="bob-dock-form"
				onSubmit={(event) => {
					event.preventDefault();
					props.onSubmit();
				}}
			>
				<div class="hb-field">
					<label class="hb-label" id={labelId} for={fieldId}>
						{D.label}
					</label>
					<div class="bob-dock-row">
						<input
							id={fieldId}
							{...(props.fieldRef === undefined ? {} : { ref: props.fieldRef })}
							class="hb-input"
							type="text"
							value={draft}
							onInput={(event) => {
								props.onDraft(event.currentTarget.value);
							}}
							maxLength={BOB_QUESTION_MAX}
							autoComplete="off"
							aria-invalid={fieldError === undefined ? undefined : "true"}
							aria-describedby={describedBy}
						/>
						<Button submit busy={pending !== undefined}>
							{D.ask}
						</Button>
					</div>
					<p id={hintId} class="hb-hint">
						{left === undefined ? D.hint : `${D.hint} ${W.limit(left)}`}
					</p>
					<p class="hb-error" aria-live="polite">
						{fieldError !== undefined && (
							<span id={errorId} class="hb-error-text">
								<Icon name="alert" />
								{fieldError}
							</span>
						)}
					</p>
				</div>
			</form>
			<div class="bob-dock-status" role="status">
				{pending !== undefined && <p class="bob-thinking">{W.thinking}</p>}
				{failed !== undefined && pending === undefined && (
					<Banner tone="bad" title={W.errorTitle}>
						{failed.lines.map((line, index) => (
							<p key={index}>{line}</p>
						))}
						<Button onPress={props.onRetry}>{D.askAgain}</Button>
					</Banner>
				)}
				{shown !== undefined && pending === undefined && (
					<div class="bob-turn bob-dock-turn">
						<Message who="you">
							<p class="bob-question">{shown.question}</p>
						</Message>
						<Message who="bob" kind={shown.answer.kind}>
							<Words text={shown.answer.text} />
							{shown.answer.kind === "answer" && shown.answer.link !== undefined && (
								<BobAnswerLink link={shown.answer.link} />
							)}
							{shown.back !== undefined && <p class="bob-back">{shown.back}</p>}
						</Message>
					</div>
				)}
			</div>
			{/* Outside the status region (which is read out whole): the card has a status box of its own for what a press did. */}
			{shown?.answer.kind === "proposal" && pending === undefined && (
				<ProposalCard
					key={shown.id}
					turnId={shown.id}
					answer={shown.answer}
					state={
						proposal.state ?? {
							...FRESH,
							picked: shown.answer.choices.length === 1 ? shown.answer.choices[0]?.id : undefined,
						}
					}
					focus={proposal.focus}
					handlers={proposal.handlers}
				/>
			)}
			{shown !== undefined && pending === undefined && (
				<div class="bob-dock-actions">
					<Button variant="secondary" label={D.closeLabel} onPress={props.onClose}>
						{D.close}
					</Button>
				</div>
			)}
			<Suggestions
				chips={chips}
				foldOpen={props.foldOpen}
				busy={pending !== undefined}
				chipRef={props.chipRef}
				onChip={props.onChip}
				onChipsRetry={props.onChipsRetry}
			/>
		</section>
	);
}

/** The view wired to this visit's one conversation (`bobChatFor`), with the box's own field and the answer it last asked. */
function WiredDock({ source, onSaved }: { source: DataSource; onSaved: () => void }) {
	const [chat] = useState(() => bobChatFor(source));
	const [draft, setDraft] = useState("");
	const [fieldError, setFieldError] = useState<string | undefined>(undefined);
	const field = useRef<HTMLInputElement>(null);
	const chipEls = useRef(new Map<string, HTMLButtonElement>());
	/** Where the last question came from: the field, or a suggested question (its id). Ask again returns focus there. */
	const origin = useRef<string>("field");
	// Focus follows only what was done in THIS box: a box that mounts onto an older card, or one an answer reaches after a
	// change of page, takes none.
	const [mountSeq] = useState(() => chat.focusTarget.value.seq);
	const mine = useRef(false);
	const target = chat.focusTarget.value;
	const focus = mine.current && target.seq > mountSeq ? target : NO_FOCUS;
	const saves = chat.saves.value;
	const seenSaves = useRef(saves);
	useEffect(() => {
		if (saves === seenSaves.current) return;
		seenSaves.current = saves;
		onSaved();
	}, [saves]);
	useEffect(() => {
		void chat.ensureChips();
	}, [chat]);

	const focusOrigin = (): void => {
		const chip = origin.current === "field" ? undefined : chipEls.current.get(origin.current);
		if (chip === undefined) field.current?.focus();
		else focusQuestion(chip);
	};
	const ask = async (question: string, from: string): Promise<void> => {
		origin.current = from;
		mine.current = true;
		setFieldError(undefined);
		if (from === "field") {
			setDraft("");
			// Pressing the Ask button leaves focus on the button; the field is where the next question goes (Enter already is there).
			field.current?.focus();
		}
		await chat.ask(question);
	};

	const failed = chat.failed.value;
	const shown = chat.turns.value.find((turn) => turn.id === chat.shown.value);
	/** A press on the card: from here on this box moves focus to what it brings back. */
	const press = (run: (turnId: number) => unknown): void => {
		if (shown === undefined) return;
		mine.current = true;
		void run(shown.id);
	};
	return (
		<AskBobDockView
			chips={chat.chips.value}
			draft={draft}
			fieldError={fieldError}
			pending={chat.pending.value}
			failed={failed}
			shown={shown}
			proposal={{
				state: shown === undefined ? undefined : chat.proposals.states.value.get(shown.id),
				focus,
				handlers: {
					onPick: (id) => {
						if (shown !== undefined) chat.proposals.pick(shown.id, id);
					},
					onConfirm: () => {
						press((id) => chat.confirm(id));
					},
					onCancel: () => {
						press((id) => chat.proposals.cancel(id));
					},
					onUndo: () => {
						press((id) => chat.undo(id));
					},
				},
			}}
			fieldRef={field}
			chipRef={(id, el) => {
				if (el === null) chipEls.current.delete(id);
				else chipEls.current.set(id, el);
			}}
			onDraft={(text) => {
				setDraft(text);
				if (fieldError !== undefined) setFieldError(undefined);
			}}
			onSubmit={() => {
				if (chat.pending.value !== undefined) return;
				if (draft.trim() === "") {
					setFieldError(D.empty);
					field.current?.focus();
					return;
				}
				void ask(draft, "field");
			}}
			onChip={(chip) => {
				void ask(chip.text, chip.id);
			}}
			onRetry={() => {
				focusOrigin();
				mine.current = true;
				void chat.retry();
			}}
			onClose={() => {
				chat.dismiss();
				field.current?.focus();
			}}
			onChipsRetry={() => {
				void chat.start();
			}}
		/>
	);
}

/**
 * The docked Ask Bob box: put it right under a page's heading. It draws nothing unless the page's route has the `askBobDock`
 * flag (`routes.tsx`), so the registry decides which pages have it. Not for Help, Emergency, Settings or the editors.
 * `onSaved` reads the page's numbers again after a suggestion saved something (or was undone).
 */
export function AskBobDock({ source, onSaved }: { source: DataSource; onSaved: () => void }) {
	return useContext(DockContext) ? <WiredDock source={source} onSaved={onSaved} /> : null;
}
