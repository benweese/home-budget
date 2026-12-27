import { BOB_QUESTION_MAX } from "@home-budget/core";
import type { Ref } from "preact";
import { useContext, useEffect, useId, useRef, useState } from "preact/hooks";
import { AppLink } from "../../components/AppLink.tsx";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { BobSuggestion, DataSource } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
import { bobChatFor } from "./bob-chat.ts";
import type { ChipsState, Failed, Turn } from "./bob-controller.ts";
import { DOCK_WORDS as D } from "./bob-dock-words.ts";
import { BOB_WORDS as W } from "./bob-words.ts";
import { BobAnswerLink } from "./BobLink.tsx";
import { Message, Words } from "./BobPage.tsx";
import { DockContext } from "./dock-context.ts";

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

function ChipButtons({
	chips,
	busy,
	chipRef,
	onChip,
}: {
	chips: readonly BobSuggestion[];
	busy: boolean;
	chipRef: AskBobDockViewProps["chipRef"];
	onChip: (chip: BobSuggestion) => void;
}) {
	return (
		<ul class="bob-chip-list bob-dock-chips">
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
	);
}

/**
 * The suggested questions in one native fold, shut at every width, so they never crowd the page's own first card (and a
 * suggested question's words never share a name with the page's own buttons while the fold is shut).
 */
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
	if (chips.chips.length === 0) return null;
	const buttons = <ChipButtons chips={chips.chips} busy={busy} chipRef={chipRef} onChip={onChip} />;
	return (
		<details class="bob-dock-suggest bob-dock-suggest--fold" open={foldOpen}>
			<summary>{D.chipsLabel}</summary>
			{buttons}
		</details>
	);
}

/**
 * The box at the top of a page, from plain props (so `/gallery` and the tests show every state): a labelled field and an Ask
 * button, then in a status region that is in the page before it has words Bob's answer as a compact card (the Ask Bob page's
 * own words and kind lines) with "Keep talking in Ask Bob" and Close, then the suggested questions in a fold (last, so an
 * answer lands right under the field, not under a list).
 * Focus never moves by itself: after Ask it stays on the field or the suggested question that was pressed; Close and Try
 * again (which leave the page) send it back to where the question came from.
 */
export function AskBobDockView(props: AskBobDockViewProps) {
	const { chips, draft, fieldError, pending, failed, shown } = props;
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
						{D.hint}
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
							{shown.answer.kind === "proposal" && <p class="bob-back">{D.proposalElsewhere}</p>}
							{shown.back !== undefined && <p class="bob-back">{shown.back}</p>}
						</Message>
					</div>
				)}
			</div>
			{shown !== undefined && pending === undefined && (
				<div class="bob-dock-actions">
					<AppLink href={PATHS.bob} class="bob-dock-link">
						{D.keepTalking}
					</AppLink>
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
function WiredDock({ source }: { source: DataSource }) {
	const [chat] = useState(() => bobChatFor(source));
	const [draft, setDraft] = useState("");
	const [fieldError, setFieldError] = useState<string | undefined>(undefined);
	const [shownId, setShownId] = useState<number | undefined>(undefined);
	const field = useRef<HTMLInputElement>(null);
	const chipEls = useRef(new Map<string, HTMLButtonElement>());
	/** Where the last question came from: the field, or a suggested question (its id). Ask again returns focus there. */
	const origin = useRef<string>("field");
	useEffect(() => {
		void chat.ensureChips();
	}, [chat]);

	const focusOrigin = (): void => {
		const chip = origin.current === "field" ? undefined : chipEls.current.get(origin.current);
		(chip ?? field.current)?.focus();
	};
	const ask = async (question: string, from: string): Promise<void> => {
		origin.current = from;
		setShownId(undefined);
		setFieldError(undefined);
		if (from === "field") {
			setDraft("");
			// Pressing the Ask button leaves focus on the button; the field is where the next question goes (Enter already is there).
			field.current?.focus();
		}
		const turn = await chat.askFromDock(question);
		if (turn !== undefined) setShownId(turn.id);
	};

	const failed = chat.failed.value;
	return (
		<AskBobDockView
			chips={chat.chips.value}
			draft={draft}
			fieldError={fieldError}
			pending={chat.pending.value}
			failed={failed?.from.kind === "dock" ? failed : undefined}
			shown={chat.turns.value.find((turn) => turn.id === shownId)}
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
				void chat.retryFromDock().then((turn) => {
					if (turn !== undefined) setShownId(turn.id);
				});
			}}
			onClose={() => {
				setShownId(undefined);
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
 * flag (`routes.tsx`), so the registry decides which pages have it. Not for Ask Bob's own page, Help, Emergency, Settings or
 * the editors.
 */
export function AskBobDock({ source }: { source: DataSource }) {
	return useContext(DockContext) ? <WiredDock source={source} /> : null;
}
