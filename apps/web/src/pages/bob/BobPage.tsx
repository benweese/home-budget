import { BOB_QUESTION_MAX, type BobAnswer } from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { BobSuggestion, DataSource } from "../../data/data-source.ts";
import { answerLines } from "./bob-lines.ts";
import { bobChatFor } from "./bob-chat.ts";
import type { ProposalState } from "./bob-proposals.ts";
import { BobAnswerLink } from "./BobLink.tsx";
import { ProposalCard } from "./ProposalCard.tsx";
import {
	type BobController,
	type ChipsState,
	type Failed,
	type FocusTarget,
	type Turn,
} from "./bob-controller.ts";
import { BOB_WORDS as W } from "./bob-words.ts";
import { focusQuestion, SuggestedQuestions } from "./SuggestedQuestions.tsx";

/** Everything the view shows besides the suggested questions, and what a press does. */
export interface BobUi {
	/** What is typed in the field. */
	readonly draft: string;
	/** Characters left, once near the limit (the counter is only shown then). */
	readonly left: number | undefined;
	/** Why Ask Bob can't be pressed right now; none when it can. */
	readonly submitReason: string | undefined;
	/** Oldest first; the view shows the newest on top. */
	readonly turns: readonly Turn[];
	/** The question on its way. */
	readonly pending: string | undefined;
	readonly failed: Failed | undefined;
	/** Where focus goes when `seq` counts up: the field, or a suggested question (never on first draw). */
	readonly focus: FocusTarget;
	readonly onDraft: (text: string) => void;
	readonly onSubmit: () => void;
	readonly onChip: (chip: BobSuggestion) => void;
	readonly onRetry: () => void;
	/** What Bob suggested that writes, by turn (see `bob-proposals.ts`), and what the card's buttons do. */
	readonly proposals: ReadonlyMap<number, ProposalState>;
	readonly onPick: (turnId: number, choiceId: string) => void;
	readonly onConfirm: (turnId: number) => void;
	readonly onCancel: (turnId: number) => void;
	readonly onUndo: (turnId: number) => void;
}

/** A suggestion whose turn has no state yet is shown as just arrived. */
const FRESH: ProposalState = {
	picked: undefined,
	working: undefined,
	outcome: undefined,
	undone: undefined,
	unreachable: false,
};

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

function TurnItem({ turn, ui }: { turn: Turn; ui: BobUi }) {
	const { answer } = turn;
	return (
		<li class="bob-turn">
			<Message who="you">
				<p class="bob-question">{turn.question}</p>
			</Message>
			<Message who="bob" kind={turn.answer.kind}>
				<Words text={answer.text} />
				{answer.kind === "answer" && answer.link !== undefined && <BobAnswerLink link={answer.link} />}
				{answer.kind === "proposal" && (
					<ProposalCard
						turnId={turn.id}
						answer={answer}
						state={
							ui.proposals.get(turn.id) ?? {
								...FRESH,
								picked: answer.choices.length === 1 ? answer.choices[0]?.id : undefined,
							}
						}
						focus={ui.focus}
						handlers={{
							onPick: (id) => {
								ui.onPick(turn.id, id);
							},
							onConfirm: () => {
								ui.onConfirm(turn.id);
							},
							onCancel: () => {
								ui.onCancel(turn.id);
							},
							onUndo: () => {
								ui.onUndo(turn.id);
							},
						}}
					/>
				)}
				{turn.back !== undefined && <p class="bob-back">{turn.back}</p>}
			</Message>
		</li>
	);
}

function Chips({
	state,
	foldOpen,
	busy,
	focus,
	onChip,
	onRetry,
}: {
	state: ChipsState;
	foldOpen: boolean | undefined;
	busy: boolean;
	focus: FocusTarget;
	onChip: (chip: BobSuggestion) => void;
	onRetry: () => void;
}) {
	const titleId = useId();
	const label = useLabelledBy(titleId);
	const buttons = useRef(new Map<string, HTMLButtonElement>());
	useLayoutEffect(() => {
		if (focus.seq === 0 || !focus.id.startsWith("chip:")) return;
		const button = buttons.current.get(focus.id.slice("chip:".length));
		if (button !== undefined) focusQuestion(button);
	}, [focus.seq]);
	if (state.kind !== "ready") {
		return (
			<section class="card bob-chips" aria-labelledby={label}>
				<h2 id={titleId}>{W.chipsHeading}</h2>
				<LoadStatus
					state={state.kind}
					title={W.chipsUnavailableTitle}
					message={W.chipsUnavailableBody}
					onRetry={onRetry}
				/>
			</section>
		);
	}
	if (state.chips.length === 0) return null;
	return (
		<div class="card bob-chips">
			<SuggestedQuestions
				chips={state.chips}
				busy={busy}
				open={foldOpen}
				chipRef={(id, el) => {
					if (el === null) buttons.current.delete(id);
					else buttons.current.set(id, el);
				}}
				onChip={onChip}
			/>
		</div>
	);
}

function AskForm({ ui }: { ui: BobUi }) {
	const field = useRef<HTMLInputElement>(null);
	useLayoutEffect(() => {
		if (ui.focus.seq > 0 && ui.focus.id === "field") field.current?.focus();
	}, [ui.focus.seq]);
	return (
		<form
			class="card card--form bob-form"
			onSubmit={(event) => {
				event.preventDefault();
				ui.onSubmit();
			}}
		>
			<TextField
				label={W.formLabel}
				value={ui.draft}
				onInput={ui.onDraft}
				hint={ui.left === undefined ? W.hint : `${W.hint} ${W.limit(ui.left)}`}
				maxLength={BOB_QUESTION_MAX}
				autoComplete="off"
				inputRef={field}
			/>
			<Button submit {...(ui.submitReason === undefined ? {} : { unavailableReason: ui.submitReason })}>
				{W.submit}
			</Button>
		</form>
	);
}

/**
 * The conversation, newest on top (so an answer lands right under the field, with nothing to scroll to). The log region holds
 * the finished turns, so each answer is announced once, with its question; the question on its way is drawn outside it, and
 * "Bob is thinking…" (or the error with Try again) sits in its own status box, which stays in the page while empty so its
 * words are announced.
 */
function Conversation({ ui }: { ui: BobUi }) {
	const titleId = useId();
	const label = useLabelledBy(titleId);
	const waiting = ui.pending ?? ui.failed?.question;
	return (
		<section class="card bob-talk" aria-labelledby={label}>
			<h2 id={titleId}>{W.transcriptHeading}</h2>
			{ui.turns.length === 0 && waiting === undefined && <p class="bob-empty">{W.empty}</p>}
			{waiting !== undefined && (
				<div class="bob-turn bob-turn--waiting">
					<Message who="you">
						<p class="bob-question">{waiting}</p>
					</Message>
				</div>
			)}
			<div class="bob-status" role="status">
				{ui.pending !== undefined && <p class="bob-thinking">{W.thinking}</p>}
				{ui.failed !== undefined && ui.pending === undefined && (
					<Banner tone="bad" title={W.errorTitle}>
						{ui.failed.lines.map((line, index) => (
							<p key={index}>{line}</p>
						))}
						<Button onPress={ui.onRetry}>{W.tryAgain}</Button>
					</Banner>
				)}
			</div>
			<div role="log" aria-live="polite" aria-label={W.transcriptLabel} class="bob-log">
				{ui.turns.length > 0 && (
					<ol class="bob-turns">
						{[...ui.turns].reverse().map((turn) => (
							<TurnItem key={turn.id} turn={turn} ui={ui} />
						))}
					</ol>
				)}
			</div>
		</section>
	);
}

/** What the Ask Bob page is drawn from. */
export interface BobViewProps {
	readonly chips: ChipsState;
	/** Shows the fold of suggested questions open (for `/gallery`); left out, it is as the person last left it. */
	readonly foldOpen?: boolean | undefined;
	readonly ui: BobUi;
	readonly onChipsRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests show every state). */
export function BobView({ chips, foldOpen, ui, onChipsRetry }: BobViewProps) {
	return (
		<div class="bob-body">
			<p class="bob-intro">{W.intro}</p>
			<Chips
				state={chips}
				foldOpen={foldOpen}
				busy={ui.pending !== undefined}
				focus={ui.focus}
				onChip={ui.onChip}
				onRetry={onChipsRetry}
			/>
			<AskForm ui={ui} />
			<Conversation ui={ui} />
		</div>
	);
}

/** The view wired to the page's controller. */
export function BobBody({ ctrl }: { ctrl: BobController }) {
	return (
		<BobView
			chips={ctrl.chips.value}
			onChipsRetry={() => {
				void ctrl.start();
			}}
			ui={{
				draft: ctrl.draft.value,
				left: ctrl.left.value,
				submitReason: ctrl.submitReason.value,
				turns: ctrl.turns.value,
				pending: ctrl.pending.value,
				failed: ctrl.failed.value,
				focus: ctrl.focusTarget.value,
				onDraft: (text) => {
					ctrl.setDraft(text);
				},
				onSubmit: () => {
					void ctrl.submit();
				},
				onChip: (chip) => {
					void ctrl.askChip(chip);
				},
				onRetry: () => {
					void ctrl.retry();
				},
				proposals: ctrl.proposals.states.value,
				onPick: (turnId, id) => {
					ctrl.proposals.pick(turnId, id);
				},
				onConfirm: (turnId) => {
					void ctrl.proposals.confirm(turnId);
				},
				onCancel: (turnId) => {
					void ctrl.proposals.cancel(turnId);
				},
				onUndo: (turnId) => {
					void ctrl.proposals.undo(turnId);
				},
			}}
		/>
	);
}

/**
 * Ask Bob: a chat that explains and suggests (it never saves by itself: a suggestion waits for Confirm). Suggested questions, a field for your own, and this visit's conversation (in memory only, never
 * saved). Both the admin and the member use it; what Bob can tell each is decided on the server.
 */
export function BobPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => {
		const chat = bobChatFor(source);
		chat.resetFocus();
		return chat;
	});
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="bob">
			<h1 class="page-title">{W.title}</h1>
			<BobBody ctrl={ctrl} />
		</div>
	);
}
