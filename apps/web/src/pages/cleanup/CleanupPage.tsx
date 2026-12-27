import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
	formatDay,
	type CleanupWizardSnapshot,
	type WizardElsewhere,
	type WizardView,
} from "@home-budget/core";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import {
	createCleanupController,
	type Ask,
	type BobState,
	type ChoiceKind,
	type CleanupController,
	type FocusTarget,
	type FormErrors,
	type Notice,
	type StepForm,
} from "./cleanup-controller.ts";
import { CLEANUP_WORDS as W } from "./cleanup-words.ts";

/** What the page needs besides the steps: what is typed, what is on its way, what to say, and what a press does. */
export interface CleanupUi {
	readonly form: StepForm;
	readonly errors: FormErrors;
	readonly saving: boolean;
	/** "Also apply to N earlier entries?", while it is being asked. */
	readonly ask: Ask | undefined;
	readonly notice: Notice | undefined;
	readonly bob: BobState;
	/** Bob's name for the step being shown, when he has one. */
	readonly bobName: string | undefined;
	/** The places that exist, for the select (a place's alias id and name). */
	readonly places: readonly { readonly value: string; readonly label: string }[];
	readonly onKind: (kind: ChoiceKind) => void;
	readonly onName: (value: string) => void;
	readonly onExisting: (value: string) => void;
	readonly onMatch: (value: string) => void;
	readonly onApply: (value: boolean) => void;
	readonly onSave: () => void;
	readonly onYes: () => void;
	readonly onNo: () => void;
	readonly onCancelAsk: () => void;
	readonly onSkip: () => void;
	readonly onBack: () => void;
	readonly onNext: () => void;
	readonly onReview: () => void;
	readonly onLookAgain: () => void;
	readonly onAskBob: () => void;
	readonly onUseBob: (name: string) => void;
}

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	info: "info",
	refused: "caution",
	gone: "caution",
	problem: "bad",
};

/** What the status box says about the last press. The box exists before its words, so they are announced. */
function NoticeBanner({ notice }: { notice: Notice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="cw-working">{notice.title}</p>;
	return (
		<Banner tone={tone} title={notice.title}>
			{notice.lines.map((line) => (
				<p key={line}>{line}</p>
			))}
		</Banner>
	);
}

/** The lines this name was seen on: day, the bank's words, the amount. */
function Examples({ group }: { group: NonNullable<WizardView["group"]> }) {
	const id = useId();
	return (
		<div class="cw-examples">
			<h3 id={id} class="cw-subheading">
				{W.examplesHeading}
			</h3>
			<ul aria-labelledby={id} class="cw-lines">
				{group.examples.map((line, i) => (
					<li key={`${line.date}-${String(i)}`} class="cw-line">
						<span class="cw-line-day">{formatDay(line.date)}</span>
						<span class="cw-line-text">{line.text}</span>
						<Money cents={line.amountCents} flow />
					</li>
				))}
			</ul>
			{group.more > 0 && <p class="cw-muted">{W.exampleMore(group.more)}</p>}
		</div>
	);
}

/** Bob's optional ideas: one button to ask, then a chip on a step that has one. He only suggests. */
function BobIdeas({ ui }: { ui: CleanupUi }) {
	const { bob } = ui;
	return (
		<div class="cw-bob" tabIndex={-1} data-cw-focus="bob">
			{bob.kind === "idle" && (
				<>
					<Button onPress={ui.onAskBob} variant="secondary">
						{W.bobAsk}
					</Button>
					<p class="cw-muted">{W.bobHint}</p>
				</>
			)}
			{/* The status box exists before its words, so "Asking Bob…" and the answer are announced. */}
			<div role="status" class="cw-bob-status">
				{bob.kind === "running" && <p class="cw-working">{W.bobRunning}</p>}
				{bob.kind === "ready" && <p class="cw-muted">{bob.proposals.length === 0 ? W.bobNone : W.bobDone}</p>}
				{bob.kind === "problem" && <p class="cw-muted">{bob.text}</p>}
			</div>
		</div>
	);
}

/**
 * "Also apply to N earlier entries?" (MR-123): the count, a few of the changes in words, what is left alone and what a new place
 * does to an envelope, then Yes or No. Nothing is written before an answer. Focus lands on it when it appears.
 */
function AskPanel({ ask, ui }: { ask: Ask; ui: CleanupUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const { preview } = ask;
	return (
		<div class="cw-ask" role="group" aria-labelledby={labelledBy} tabIndex={-1} data-cw-focus="ask">
			<h3 id={titleId} class="cw-subheading">
				{preview.question}
			</h3>
			<p class="cw-muted">{W.askSaving(ask.merchant, ask.match)}</p>
			<p>{ask.created ? W.askIntroNew : W.askIntroExisting(ask.merchant)}</p>
			<h4 class="cw-subheading">{W.askSampleLabel}</h4>
			<ul class="cw-ask-list">
				{preview.sample.map((line, index) => (
					<li key={`${String(index)}:${line}`}>{line}</li>
				))}
			</ul>
			{preview.sampleMore !== "" && <p class="cw-muted">{preview.sampleMore}</p>}
			{preview.heldWords.length > 0 && (
				<ul class="cw-ask-list">
					{preview.heldWords.map((line) => (
						<li key={line}>{line}</li>
					))}
				</ul>
			)}
			{preview.capWords !== "" && <p>{preview.capWords}</p>}
			<div class="cw-actions">
				<Button onPress={ui.onYes} busy={ui.saving}>
					{W.askYes(preview.count)}
				</Button>
				<Button onPress={ui.onNo} variant="secondary" busy={ui.saving}>
					{W.askNo}
				</Button>
				<Button onPress={ui.onCancelAsk} variant="secondary" busy={ui.saving}>
					{W.askBack}
				</Button>
			</div>
		</div>
	);
}

/** One step: the name, how often it was seen, a few of its lines, and the form that names it. */
function StepCard({ wizard, ui }: { wizard: WizardView; ui: CleanupUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const base = useId();
	const { group } = wizard;
	if (group === undefined || wizard.progress === undefined) return null;
	const { form, errors, ask } = ui;
	const saved = wizard.status === "saved";
	const places = ui.places;
	return (
		<section class="card cw-card" aria-labelledby={labelledBy}>
			<h2 id={titleId} class="cw-heading" tabIndex={-1} data-cw-focus="heading">
				{W.stepHeading(wizard.progress)}
			</h2>
			<p class="cw-name">{group.name}</p>
			<p class="cw-muted">{W.seenOn(group.count)}</p>
			<Examples group={group} />
			{saved && (
				<>
					<p class="cw-status-line">{W.savedStatus(wizard.savedAs ?? "")}</p>
					<div class="cw-actions">
						{wizard.canBack && (
							<Button onPress={ui.onBack} variant="secondary">
								{W.back}
							</Button>
						)}
						<Button onPress={ui.onNext}>{W.next}</Button>
					</div>
				</>
			)}
			{!saved && ask !== undefined && <AskPanel ask={ask} ui={ui} />}
			{!saved && ask === undefined && (
				<form
					class="cw-form"
					noValidate
					onSubmit={(event) => {
						event.preventDefault();
						ui.onSave();
					}}
				>
					{wizard.status === "skipped" && <p class="cw-muted">{W.skippedStatus}</p>}
					{ui.bobName !== undefined && (
						<div class="cw-chip-row">
							<span class="hb-chip hb-chip--neutral">{W.bobChip(ui.bobName)}</span>
							<Button
								variant="secondary"
								onPress={() => {
									ui.onUseBob(ui.bobName ?? "");
								}}
							>
								{W.bobUse(ui.bobName)}
							</Button>
						</div>
					)}
					<ChoiceField
						legend={W.choiceLegend}
						value={form.kind}
						options={[
							{ value: "new", label: W.choiceNew },
							...(places.length === 0 ? [] : [{ value: "existing", label: W.choiceExisting }]),
						]}
						onChange={(value) => {
							ui.onKind(value === "existing" ? "existing" : "new");
						}}
					/>
					{form.kind === "new" ? (
						<div data-cw-focus="field:name">
							<TextField
								id={`${base}-name`}
								label={W.nameLabel}
								hint={W.nameHint}
								value={form.name}
								onInput={ui.onName}
								autoComplete="off"
								maxLength={80}
								error={errors.name}
							/>
						</div>
					) : (
						<div data-cw-focus="field:existing">
							<SelectField
								id={`${base}-existing`}
								label={W.existingLabel}
								hint={W.existingHint}
								value={form.existingId}
								options={[{ value: "", label: W.existingNone }, ...places]}
								onChange={ui.onExisting}
								error={errors.choice}
							/>
						</div>
					)}
					<div data-cw-focus="field:match">
						<TextField
							id={`${base}-match`}
							label={W.matchLabel}
							hint={W.matchHint}
							value={form.match}
							onInput={ui.onMatch}
							autoComplete="off"
							maxLength={80}
							error={errors.match}
						/>
					</div>
					<CheckboxField label={W.applyLabel} hint={W.applyHint} checked={form.apply} onChange={ui.onApply} />
					<div class="cw-actions">
						{wizard.canBack && (
							<Button onPress={ui.onBack} variant="secondary" busy={ui.saving}>
								{W.back}
							</Button>
						)}
						<Button onPress={ui.onSkip} variant="secondary" busy={ui.saving}>
							{W.skip}
						</Button>
						<span data-cw-focus="save">
							<Button submit busy={ui.saving} label={ui.saving ? W.saving : wizard.saveLabel}>
								{ui.saving ? W.saving : wizard.saveLabel}
							</Button>
						</span>
					</div>
				</form>
			)}
		</section>
	);
}

/** The end: what was done, and the way back over what was skipped. */
function DoneCard({ wizard, ui }: { wizard: WizardView; ui: CleanupUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card cw-card" aria-labelledby={labelledBy}>
			<h2 id={titleId} class="cw-heading" tabIndex={-1} data-cw-focus="heading">
				{W.doneHeading}
			</h2>
			<p>{wizard.summary}</p>
			{wizard.skippedCount > 0 && <p class="cw-muted">{W.doneBody}</p>}
			<div class="cw-actions">
				<Button onPress={ui.onBack} variant="secondary">
					{W.back}
				</Button>
				{wizard.canReview && <Button onPress={ui.onReview}>{W.review}</Button>}
				<Button onPress={ui.onLookAgain} variant="secondary">
					{W.lookAgain}
				</Button>
			</div>
		</section>
	);
}

/** Nothing to name: the page says why, and what it is for. */
function EmptyCard({ wizard, ui }: { wizard: WizardView; ui: CleanupUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card cw-card" aria-labelledby={labelledBy}>
			<h2 id={titleId} class="cw-heading" tabIndex={-1} data-cw-focus="empty">
				{wizard.emptyTitle}
			</h2>
			<p>{wizard.emptyText}</p>
			<div class="cw-actions">
				<Button onPress={ui.onLookAgain} variant="secondary">
					{W.lookAgain}
				</Button>
			</div>
		</section>
	);
}

/** The names an alias can't fix: not steps, each with what to do. */
function Elsewhere({ wizard }: { wizard: WizardView }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (wizard.elsewhere.length === 0) return null;
	return (
		<section class="cw-elsewhere" aria-labelledby={labelledBy}>
			<h2 id={titleId} class="cw-subheading">
				{wizard.elsewhereTitle}
			</h2>
			<p class="cw-muted">{W.elsewhereIntro}</p>
			<ul class="cw-else-list">
				{wizard.elsewhere.map((item: WizardElsewhere) => (
					<li key={item.id} class="cw-else">
						<strong class="cw-else-name">{item.name}</strong>{" "}
						<span class="cw-muted">{W.elsewhereLine(item.count)}</span>
						<p>{item.why}</p>
					</li>
				))}
			</ul>
		</section>
	);
}

/** What the Merchant cleanup wizard is drawn from. */
export interface CleanupViewProps {
	readonly state: "loading" | "error" | "ready";
	readonly message: string;
	readonly snapshot: CleanupWizardSnapshot | undefined;
	/** The step, its progress and buttons, in words (core's `cleanupWizardView`). */
	readonly wizard: WizardView | undefined;
	readonly ui: CleanupUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function CleanupView({ state, message, snapshot, wizard, ui, focus, onRetry }: CleanupViewProps) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-cw-focus]") ?? []).find(
			(el) => el.dataset["cwFocus"] === focus.id,
		);
		if (target === undefined) return;
		const own = ["heading", "empty", "status", "bob", "ask"].includes(focus.id);
		(own ? target : (target.querySelector<HTMLElement>("input, select, button") ?? target)).focus();
	}, [focus.id, focus.seq]);
	return (
		<div class="cw-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && snapshot !== undefined && wizard !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="cw-notice-box" data-cw-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					<p class="cw-intro">{W.intro}</p>
					<p class="cw-muted cw-read-note">{wizard.readNote}</p>
					{wizard.kind !== "empty" && <BobIdeas ui={ui} />}
					{wizard.kind === "step" && <StepCard wizard={wizard} ui={ui} />}
					{wizard.kind === "done" && <DoneCard wizard={wizard} ui={ui} />}
					{wizard.kind === "empty" && <EmptyCard wizard={wizard} ui={ui} />}
					<Elsewhere wizard={wizard} />
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function CleanupBody({ ctrl }: { ctrl: CleanupController }) {
	const state = ctrl.load.value;
	return (
		<CleanupView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			snapshot={state.kind === "ready" ? state.snapshot : undefined}
			wizard={ctrl.view()}
			focus={ctrl.focusTarget.value}
			ui={{
				form: ctrl.form.value,
				errors: ctrl.errors.value,
				saving: ctrl.saving.value,
				ask: ctrl.ask.value,
				notice: ctrl.notice.value,
				bob: ctrl.bob.value,
				bobName: ctrl.bobName(),
				places: ctrl.places(),
				onKind: ctrl.setKind,
				onName: ctrl.setName,
				onExisting: ctrl.setExisting,
				onMatch: ctrl.setMatch,
				onApply: ctrl.setApply,
				onSave: () => {
					void ctrl.save();
				},
				onYes: () => {
					void ctrl.confirmApply();
				},
				onNo: () => {
					void ctrl.saveAlone();
				},
				onCancelAsk: ctrl.cancelAsk,
				onSkip: ctrl.skip,
				onBack: ctrl.back,
				onNext: ctrl.next,
				onReview: ctrl.review,
				onLookAgain: () => {
					void ctrl.start();
				},
				onAskBob: () => {
					void ctrl.askBob();
				},
				onUseBob: ctrl.useBob,
			}}
			onRetry={() => {
				void ctrl.start();
			}}
		/>
	);
}

/**
 * Merchant cleanup: the admin's step-by-step screen for the bank names no alias catches. One name at a time, worst first, Back / Skip
 * / Save and next. Admin only: anyone else gets a plain "not for you" note and nothing of the page; the source is never read for them.
 */
export function CleanupPage({ role, source }: { role: Role; source: DataSource }) {
	if (role !== "admin") {
		return (
			<div class="route-note">
				<h1 class="page-title">{W.forAdminTitle}</h1>
				<p>{W.forAdminBody}</p>
			</div>
		);
	}
	return <AdminCleanup source={source} />;
}

function AdminCleanup({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createCleanupController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="cw">
			<h1 class="page-title">{W.title}</h1>
			<CleanupBody ctrl={ctrl} />
		</div>
	);
}
