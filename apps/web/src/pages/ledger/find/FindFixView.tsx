import {
	NO_ENVELOPE_FILTER,
	SEARCH_DIRECTIONS,
	searchAmount,
	type BulkEnvelopeChoices,
	type BulkFixPreview,
	type LedgerSearchRow,
	type SearchDirection,
	type SearchEnvelopeChoice,
	type SearchFormText,
} from "@home-budget/core";
import type { Ref } from "preact";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { Banner } from "../../../components/Banner.tsx";
import { Button } from "../../../components/Button.tsx";
import { DateField } from "../../../components/DateField.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { LoadStatus } from "../../../components/LoadStatus.tsx";
import { SelectField } from "../../../components/SelectField.tsx";
import { useLabelledBy } from "../../../components/StateScope.tsx";
import { TextField } from "../../../components/TextField.tsx";
import type { FindFocus, FormErrors, Outcome, SearchState } from "./find-fix-controller.ts";
import { PICK } from "./find-fix-controller.ts";
import { cannotCount, FIND_WORDS, pickedCount, resultsHeading, selectAllLabel } from "./find-fix-words.ts";

/** What the panel shows: the controller's signals as plain values, so the gallery and the tests can show every state. */
export interface FindUi {
	readonly form: SearchFormText;
	readonly errors: FormErrors;
	readonly summary?: string | undefined;
	readonly state: SearchState;
	readonly rows: readonly LedgerSearchRow[];
	readonly total: number;
	readonly hasMore: boolean;
	readonly choices: readonly SearchEnvelopeChoice[];
	readonly loadingMore: boolean;
	readonly moreError?: string | undefined;
	/** The list may be out of date (a re-read after a write failed). */
	readonly stale: boolean;
	readonly picked: ReadonlySet<string>;
	readonly envelopeChoice: string;
	readonly choiceError?: string | undefined;
	/** What the picked lines can be put in (read from core). */
	readonly offered: BulkEnvelopeChoices;
	readonly confirm?: BulkFixPreview | undefined;
	readonly applying: boolean;
	readonly undoing: boolean;
	readonly outcome?: Outcome | undefined;
	readonly canUndo: boolean;
	readonly focus: FindFocus;
}

export interface FindActions {
	readonly setField: <K extends keyof SearchFormText>(field: K, value: SearchFormText[K]) => void;
	readonly search: () => void;
	readonly retry: () => void;
	readonly more: () => void;
	readonly pick: (id: string, on: boolean) => void;
	readonly pickAll: (on: boolean) => void;
	readonly chooseEnvelope: (value: string) => void;
	readonly review: () => void;
	readonly keepThem: () => void;
	readonly apply: () => void;
	readonly undo: () => void;
	readonly dismiss: () => void;
	readonly close: () => void;
}

/** An amount with its sign (out wears "−", in none) and a second cue in colour: the sign alone carries the direction. */
export function FindAmount({ cents }: { cents: number }) {
	const { text, direction } = searchAmount(cents);
	return <span class={`find-amount find-amount--${direction}`}>{text}</span>;
}

/**
 * Find and fix (MR-180): the admin's panel on the Ledger. Search every line (old ones too), pick many with native checkboxes, put
 * them in one envelope after one confirm step. Pure: the controller's values come in as props, and the only thing done here is
 * moving focus (the results heading after a search, the question when it opens, the result after a press).
 */
export function FindFixView({ ui, actions }: { ui: FindUi; actions: FindActions }) {
	const titleId = useId();
	const resultsId = useId();
	const labelledBy = useLabelledBy(titleId);
	const root = useRef<HTMLElement>(null);
	const refs = {
		q: useRef<HTMLInputElement>(null),
		tag: useRef<HTMLInputElement>(null),
		from: useRef<HTMLInputElement>(null),
		to: useRef<HTMLInputElement>(null),
	};
	const envelopeRef = useRef<HTMLSelectElement>(null);
	useLayoutEffect(() => {
		if (ui.focus.seq === 0) return;
		const id = ui.focus.id;
		if (id.startsWith("field:")) {
			const field = id.slice("field:".length);
			if (field === "q" || field === "tag" || field === "from" || field === "to") {
				refs[field].current?.focus();
			}
			return;
		}
		if (id === "envelope") {
			envelopeRef.current?.focus();
			return;
		}
		root.current?.querySelector<HTMLElement>(`[data-find-focus="${id}"]`)?.focus();
		// The focus signal is the only trigger: its counter says "move now".
	}, [ui.focus.seq]);

	const fixable = ui.rows.filter((r) => r.fix.ok);
	const cannot = ui.rows.length - fixable.length;
	const allPicked = fixable.length > 0 && fixable.every((r) => ui.picked.has(r.id));
	const envelopeFilter: readonly { value: string; label: string }[] = [
		{ value: "", label: "Any envelope" },
		{ value: NO_ENVELOPE_FILTER, label: "No envelope" },
		...ui.choices,
	];
	return (
		<section ref={root} class="card card--form find" aria-labelledby={labelledBy}>
			<div class="find-head">
				<h2 id={titleId} class="find-title" tabIndex={-1} data-find-focus="top">
					{FIND_WORDS.title}
				</h2>
				<button
					type="button"
					class="hb-button hb-button--secondary"
					data-find-focus="close"
					onClick={actions.close}
				>
					{FIND_WORDS.close}
				</button>
			</div>
			<p class="find-intro">{FIND_WORDS.intro}</p>

			<form
				class="find-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					actions.search();
				}}
			>
				{ui.summary !== undefined && (
					<div class="find-summary" role="alert">
						<Icon name="alert" /> {ui.summary}
					</div>
				)}
				<TextField
					label={FIND_WORDS.q.label}
					hint={FIND_WORDS.q.hint}
					value={ui.form.q}
					error={ui.errors.q}
					inputRef={refs.q}
					onInput={(value) => {
						actions.setField("q", value);
					}}
				/>
				<TextField
					label={FIND_WORDS.tag.label}
					hint={FIND_WORDS.tag.hint}
					value={ui.form.tag}
					error={ui.errors.tag}
					inputRef={refs.tag}
					verbatim
					onInput={(value) => {
						actions.setField("tag", value);
					}}
				/>
				<div class="find-days">
					<DateField
						label={FIND_WORDS.from.label}
						value={ui.form.from}
						error={ui.errors.from}
						inputRef={refs.from}
						onInput={(value) => {
							actions.setField("from", value);
						}}
					/>
					<DateField
						label={FIND_WORDS.to.label}
						value={ui.form.to}
						error={ui.errors.to}
						inputRef={refs.to}
						onInput={(value) => {
							actions.setField("to", value);
						}}
					/>
				</div>
				<div class="find-days">
					<SelectField
						label={FIND_WORDS.envelope.label}
						value={ui.form.envelope}
						options={envelopeFilter}
						onChange={(value) => {
							actions.setField("envelope", value);
						}}
					/>
					<SelectField
						label={FIND_WORDS.direction.label}
						value={ui.form.direction}
						options={SEARCH_DIRECTIONS}
						onChange={(value) => {
							const found = SEARCH_DIRECTIONS.find((d) => d.value === value);
							actions.setField("direction", found?.value ?? ("any" satisfies SearchDirection));
						}}
					/>
				</div>
				<Button submit busy={ui.state.kind === "loading"}>
					{ui.state.kind === "loading" ? FIND_WORDS.searching : FIND_WORDS.search}
				</Button>
			</form>

			<LoadStatus
				state={ui.state.kind === "idle" ? "ready" : ui.state.kind}
				title={FIND_WORDS.loadErrorTitle}
				message={ui.state.kind === "error" ? ui.state.message : ""}
				onRetry={actions.retry}
			/>

			{ui.state.kind === "ready" && (
				<div class="find-results">
					<h3 id={resultsId} class="find-results-title" tabIndex={-1} data-find-focus="results">
						{resultsHeading(ui.total, ui.rows.length)}
					</h3>
					{ui.stale && (
						<>
							<Banner tone="caution" title={FIND_WORDS.staleList} />
							<div class="find-buttons">
								<Button variant="secondary" onPress={actions.retry}>
									Try again
								</Button>
							</div>
						</>
					)}
					{ui.rows.length === 0 && <p class="find-none">{FIND_WORDS.none}</p>}
					{ui.rows.length > 0 && (
						<>
							<div class="find-bar">
								{fixable.length > 0 ? (
									<label class="hb-check find-check">
										<input
											type="checkbox"
											checked={allPicked}
											aria-describedby={cannot > 0 ? `${resultsId}-cannot` : undefined}
											onChange={(event) => {
												actions.pickAll(event.currentTarget.checked);
											}}
										/>
										<span class="hb-check-mark" aria-hidden="true">
											{allPicked && <Icon name="check" />}
										</span>
										<span class="hb-check-label">{selectAllLabel(fixable.length)}</span>
									</label>
								) : (
									<p class="find-none">{FIND_WORDS.selectNone}</p>
								)}
								<p class="find-count" role="status">
									{pickedCount(ui.picked.size)}
								</p>
							</div>
							{cannot > 0 && fixable.length > 0 && (
								<p id={`${resultsId}-cannot`} class="hb-hint">
									{cannotCount(cannot)}
								</p>
							)}
							<ApplyBar ui={ui} actions={actions} selectRef={envelopeRef} />
							<ul class="find-list">
								{ui.rows.map((row) => (
									<FindRow
										key={row.id}
										row={row}
										checked={ui.picked.has(row.id)}
										onPick={(on) => {
											actions.pick(row.id, on);
										}}
									/>
								))}
							</ul>
							{ui.hasMore && (
								<div class="find-more">
									<Button variant="secondary" busy={ui.loadingMore} onPress={actions.more}>
										{ui.loadingMore ? FIND_WORDS.loadingMore : FIND_WORDS.showMore}
									</Button>
									{ui.moreError !== undefined && (
										<p class="hb-error">
											<span class="hb-error-text">
												<Icon name="alert" />
												{ui.moreError}
											</span>
										</p>
									)}
								</div>
							)}
						</>
					)}
				</div>
			)}

			<Confirm ui={ui} actions={actions} />
			<Result ui={ui} actions={actions} />
		</section>
	);
}

function FindRow({
	row,
	checked,
	onPick,
}: {
	row: LedgerSearchRow;
	checked: boolean;
	onPick: (on: boolean) => void;
}) {
	const reasonId = useId();
	const body = (
		<>
			<span class="find-line">
				<span class="find-name">{row.name}</span>
				<FindAmount cents={row.amountCents} />
			</span>
			<span class="find-meta">
				{row.dayText} · {row.stateText}
			</span>
			<span class="find-meta">Envelope: {row.envelopeLabel}</span>
		</>
	);
	if (!row.fix.ok) {
		return (
			<li class="find-row find-row--fixed-no" data-entry-id={row.id}>
				<div class="find-row-body" aria-describedby={reasonId}>
					{body}
				</div>
				<p id={reasonId} class="find-reason">
					<Icon name="info" /> {FIND_WORDS.cannotFix} {row.fix.reason}
				</p>
			</li>
		);
	}
	return (
		<li class="find-row" data-entry-id={row.id}>
			<label class="hb-check find-check find-check--row">
				<input
					type="checkbox"
					checked={checked}
					onChange={(event) => {
						onPick(event.currentTarget.checked);
					}}
				/>
				<span class="hb-check-mark" aria-hidden="true">
					{checked && <Icon name="check" />}
				</span>
				<span class="find-row-body">{body}</span>
			</label>
		</li>
	);
}

function ApplyBar({
	ui,
	actions,
	selectRef,
}: {
	ui: FindUi;
	actions: FindActions;
	selectRef: Ref<HTMLSelectElement>;
}) {
	if (ui.picked.size === 0) return null;
	const { all, some } = ui.offered;
	const options = [
		{ value: PICK, label: FIND_WORDS.apply.pick },
		...all.map((c) => ({ value: c.value, label: c.label })),
		...some.map((c) => ({
			value: c.value,
			label: `${c.label} (${String(c.takes)} of ${String(c.of)} lines)`,
		})),
	];
	return (
		<form
			class="find-apply"
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				actions.review();
			}}
		>
			<h4 class="find-apply-title">{FIND_WORDS.apply.title}</h4>
			<SelectField
				label={FIND_WORDS.apply.label}
				value={ui.envelopeChoice}
				options={options}
				error={ui.choiceError}
				{...(some.length > 0 ? { hint: FIND_WORDS.apply.hint } : {})}
				onChange={actions.chooseEnvelope}
				selectRef={selectRef}
			/>
			<Button submit variant="primary" busy={ui.applying}>
				{FIND_WORDS.apply.review}
			</Button>
		</form>
	);
}

function Confirm({ ui, actions }: { ui: FindUi; actions: FindActions }) {
	const questionId = useId();
	const notesId = useId();
	const preview = ui.confirm;
	if (preview === undefined) return null;
	return (
		<div
			class="find-confirm"
			role="group"
			tabIndex={-1}
			data-find-focus="confirm"
			aria-labelledby={questionId}
			aria-describedby={notesId}
		>
			<h3 id={questionId} class="find-confirm-title">
				{preview.question}
			</h3>
			<div id={notesId}>
				<ul class="find-changes">
					{preview.first.map((change) => (
						<li key={change.id}>
							{change.dayText}: {change.name}, <FindAmount cents={change.amountCents} />, from {change.from}{" "}
							to {change.to}.
						</li>
					))}
				</ul>
				{preview.count > preview.first.length && (
					<p class="find-note">and {String(preview.count - preview.first.length)} more.</p>
				)}
				{preview.notes.map((note) => (
					<p key={note} class="find-note">
						{note}
					</p>
				))}
			</div>
			<div class="find-buttons">
				<Button busy={ui.applying} onPress={actions.apply}>
					{ui.applying ? FIND_WORDS.applying : preview.yesLabel}
				</Button>
				<Button variant="secondary" busy={ui.applying} onPress={actions.keepThem}>
					{preview.noLabel}
				</Button>
			</div>
		</div>
	);
}

/** The result of the last press: a status box that is in the page before it has words, and takes focus after a press. */
function Result({ ui, actions }: { ui: FindUi; actions: FindActions }) {
	const outcome = ui.outcome;
	return (
		<div class="find-result" role="status" tabIndex={-1} data-find-focus="status">
			{ui.applying && <p>{FIND_WORDS.applying}</p>}
			{ui.undoing && <p>{FIND_WORDS.undoing}</p>}
			{outcome?.kind === "applied" && (
				<>
					<Banner
						tone={outcome.answer.skipped.length > 0 ? "caution" : "good"}
						title={outcome.answer.summary}
					>
						{outcome.answer.skipped.length > 0 && (
							<>
								<p class="find-result-sub">{FIND_WORDS.skippedTitle}</p>
								<ul class="find-skipped">
									{outcome.answer.skipped.map((line) => (
										<li key={line.id}>
											{line.name}: {line.message}
										</li>
									))}
								</ul>
							</>
						)}
					</Banner>
					<div class="find-buttons">
						{ui.canUndo && (
							<Button variant="secondary" busy={ui.undoing} onPress={actions.undo}>
								{FIND_WORDS.undo}
							</Button>
						)}
						<Button variant="secondary" onPress={actions.dismiss}>
							{FIND_WORDS.dismiss}
						</Button>
					</div>
					{ui.canUndo && <p class="hb-hint">{FIND_WORDS.undoHint}</p>}
				</>
			)}
			{outcome?.kind === "undone" && (
				<>
					<Banner tone="info" title={outcome.message} />
					<div class="find-buttons">
						<Button variant="secondary" onPress={actions.dismiss}>
							{FIND_WORDS.dismiss}
						</Button>
					</div>
				</>
			)}
			{outcome?.kind === "problem" && (
				<>
					<Banner tone="bad" title={outcome.message} />
					<div class="find-buttons">
						<Button variant="secondary" onPress={actions.dismiss}>
							{FIND_WORDS.dismiss}
						</Button>
					</div>
				</>
			)}
		</div>
	);
}
