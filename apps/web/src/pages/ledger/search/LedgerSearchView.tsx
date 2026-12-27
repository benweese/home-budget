import {
	FIND_DIRECTIONS,
	FIND_STATUSES,
	findFormIsEmpty,
	type FindChoices,
	type FindDirection,
	type FindFormField,
	type FindFormText,
	type FindStatus,
	type FoundDay,
	type FoundLine,
	type LedgerFound,
} from "@home-budget/core";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { AvatarName } from "../../../components/Avatar.tsx";
import { Button } from "../../../components/Button.tsx";
import { CheckboxField } from "../../../components/CheckboxField.tsx";
import { ChoiceField } from "../../../components/ChoiceField.tsx";
import { DateField } from "../../../components/DateField.tsx";
import { ErrorSummary } from "../../../components/ErrorSummary.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { LoadStatus } from "../../../components/LoadStatus.tsx";
import { EmptyState, NoMatch } from "../../../components/ListStates.tsx";
import { Money, MoneyParts } from "../../../components/Money.tsx";
import { SelectField } from "../../../components/SelectField.tsx";
import { useLabelledBy } from "../../../components/StateScope.tsx";
import { TextField } from "../../../components/TextField.tsx";
import type { FormErrors, SearchFocus, SearchState } from "./search-controller.ts";
import { SEARCH_WORDS as W, showingText } from "./search-words.ts";

/** What the page shows: the controller's signals as plain values, so the gallery and the tests can show every state. */
export interface SearchUi {
	readonly choices: FindChoices;
	readonly form: FindFormText;
	readonly errors: FormErrors;
	/** More filters is open. */
	readonly moreOpen: boolean;
	readonly state: SearchState;
	readonly days: readonly FoundDay[];
	readonly found: LedgerFound | undefined;
	readonly hasMore: boolean;
	/** How many matches the days list so far (the pages read). */
	readonly shown: number;
	readonly loadingMore: boolean;
	readonly moreError?: string | undefined;
	/** The search that is showing narrowed something: no match reads differently from a Ledger with nothing in it. */
	readonly narrowed: boolean;
	readonly focus: SearchFocus;
}

/** What the Ledger's Search page calls. */
export interface SearchActions {
	readonly setField: <K extends keyof FindFormText>(field: K, value: FindFormText[K]) => void;
	readonly setMoreOpen: (open: boolean) => void;
	readonly search: () => void;
	readonly retry: () => void;
	readonly more: () => void;
	readonly clear: () => void;
}

const FORM_ORDER: readonly FindFormField[] = ["text", "from", "to", "min", "max", "tag"];

const directionOf = (value: string): FindDirection =>
	FIND_DIRECTIONS.find((d) => d.value === value)?.value ?? "any";
const statusOf = (value: string): FindStatus => FIND_STATUSES.find((s) => s.value === value)?.value ?? "any";

/** A pause for a screen reader between the parts of a line (the eye sees them apart by their places). */
const Pause = () => <span class="visually-hidden">, </span>;

/** A line reads in one order: name, amount, status, envelope, then the owner when it has one, a pause between each. */
function Line({ line }: { line: FoundLine }) {
	return (
		<li class="ls-line" data-entry-id={line.id}>
			<span class="ls-name">
				{line.name}
				{line.withheld && <span class="visually-hidden">{W.privateNote}</span>}
			</span>
			<Pause />
			<span class="ls-amount">
				<Money cents={line.amountCents} flow />
			</span>
			<Pause />
			<span class="ls-meta">
				{line.statusWord}
				{line.recurring && ` · ${W.recurringTag}`}
			</span>
			<Pause />
			<span class="ls-meta">{line.envelope}</span>
			{line.owner !== undefined && (
				<>
					<Pause />
					<span class="ls-owner">
						<AvatarName person={line.owner} />
					</span>
				</>
			)}
			{line.userNote !== undefined && (
				<>
					<Pause />
					<span class="ls-note" data-line-note-text="">
						<span class="ls-note-label">Note: </span>
						{line.userNote}
					</span>
				</>
			)}
		</li>
	);
}

/** One day's lines under an h3: a plain block (not a landmark: a long search would list dozens of regions). */
function Day({ day }: { day: FoundDay }) {
	return (
		<div class="ls-day">
			<h3 class="ls-day-title">{day.dayText}</h3>
			<ul class="ls-lines">
				{day.lines.map((line) => (
					<Line key={line.id} line={line} />
				))}
			</ul>
		</div>
	);
}

/**
 * Search the Ledger (MR-196 to MR-199): one Find box and a More filters fold of native, labelled fields; the matches by day, newest
 * first, under a heading that says how many and what went out and came in. Pure: the controller's values come in as props, and the
 * only thing done here is moving focus (the results heading after a search, a field after a mistake, the Find box after Clear).
 */
export function LedgerSearchView({ ui, actions }: { ui: SearchUi; actions: SearchActions }) {
	const base = useId();
	const formLabel = useLabelledBy(`${base}-form`);
	const resultsLabel = useLabelledBy(`${base}-results`);
	const root = useRef<HTMLDivElement>(null);
	const refs = {
		text: useRef<HTMLInputElement>(null),
		from: useRef<HTMLInputElement>(null),
		to: useRef<HTMLInputElement>(null),
		min: useRef<HTMLInputElement>(null),
		max: useRef<HTMLInputElement>(null),
		tag: useRef<HTMLInputElement>(null),
	};
	const fieldId = (field: FindFormField): string => `${base}-${field}`;
	useLayoutEffect(() => {
		if (ui.focus.seq === 0) return;
		const id = ui.focus.id;
		if (id === "find") refs.text.current?.focus();
		else if (id.startsWith("field:")) {
			const field = FORM_ORDER.find((f) => `field:${f}` === id);
			if (field !== undefined) refs[field].current?.focus();
		} else root.current?.querySelector<HTMLElement>(`[data-ls-focus="${id}"]`)?.focus();
		// The focus signal is the only trigger: its counter says "move now".
	}, [ui.focus.seq]);

	const items = FORM_ORDER.flatMap((field) => {
		const message = ui.errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: fieldId(field), message }];
	});
	const loading = ui.state.kind === "loading";
	const found = ui.found;
	return (
		<div ref={root} class="ls">
			<form
				class="card card--form ls-form"
				role="search"
				aria-labelledby={formLabel}
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					actions.search();
				}}
			>
				<h2 id={`${base}-form`} class="visually-hidden">
					{W.form}
				</h2>
				<ErrorSummary
					items={items}
					level={3}
					focusAttrs={{ "data-ls-focus": "summary" }}
					onPick={(key) => {
						const field = FORM_ORDER.find((f) => f === key);
						if (field !== undefined) refs[field].current?.focus();
					}}
				/>
				<TextField
					id={fieldId("text")}
					label={W.find}
					value={ui.form.text}
					error={ui.errors.text}
					inputRef={refs.text}
					onInput={(value) => {
						actions.setField("text", value);
					}}
				/>
				<details
					class="ls-more"
					open={ui.moreOpen}
					onToggle={(event) => {
						if (event.currentTarget.open !== ui.moreOpen) actions.setMoreOpen(event.currentTarget.open);
					}}
				>
					<summary class="ls-more-summary">{W.moreFilters}</summary>
					<div class="ls-fields">
						<div class="ls-pair">
							<DateField
								id={fieldId("from")}
								label={W.from}
								value={ui.form.from}
								error={ui.errors.from}
								inputRef={refs.from}
								onInput={(value) => {
									actions.setField("from", value);
								}}
							/>
							<DateField
								id={fieldId("to")}
								label={W.to}
								value={ui.form.to}
								error={ui.errors.to}
								inputRef={refs.to}
								onInput={(value) => {
									actions.setField("to", value);
								}}
							/>
						</div>
						<div class="ls-pair">
							<TextField
								id={fieldId("min")}
								label={W.min}
								hint={W.amountHint}
								value={ui.form.min}
								error={ui.errors.min}
								inputRef={refs.min}
								inputMode="decimal"
								onInput={(value) => {
									actions.setField("min", value);
								}}
							/>
							<TextField
								id={fieldId("max")}
								label={W.max}
								hint={W.amountHint}
								value={ui.form.max}
								error={ui.errors.max}
								inputRef={refs.max}
								inputMode="decimal"
								onInput={(value) => {
									actions.setField("max", value);
								}}
							/>
						</div>
						<ChoiceField
							legend={W.moneyLegend}
							value={ui.form.direction}
							options={FIND_DIRECTIONS}
							onChange={(value) => {
								actions.setField("direction", directionOf(value));
							}}
						/>
						<SelectField
							label={W.envelope}
							value={ui.form.envelope}
							options={ui.choices.envelopes}
							onChange={(value) => {
								actions.setField("envelope", value);
							}}
						/>
						<SelectField
							label={W.owner}
							value={ui.form.owner}
							options={ui.choices.owners}
							onChange={(value) => {
								actions.setField("owner", value);
							}}
						/>
						<SelectField
							label={W.status}
							value={ui.form.status}
							options={FIND_STATUSES}
							onChange={(value) => {
								actions.setField("status", statusOf(value));
							}}
						/>
						<TextField
							id={fieldId("tag")}
							label={W.tag}
							hint={W.tagHint}
							value={ui.form.tag}
							error={ui.errors.tag}
							inputRef={refs.tag}
							verbatim
							onInput={(value) => {
								actions.setField("tag", value);
							}}
						/>
						<CheckboxField
							label={W.recurring}
							checked={ui.form.recurring}
							onChange={(on) => {
								actions.setField("recurring", on);
							}}
						/>
					</div>
				</details>
				<div class="ls-buttons">
					<Button submit busy={loading}>
						{loading ? W.searching : W.search}
					</Button>
					{!findFormIsEmpty(ui.form) && (
						<Button variant="secondary" onPress={actions.clear}>
							{W.clear}
						</Button>
					)}
				</div>
			</form>

			{ui.state.kind === "idle" && <p class="ls-idle">{W.idle}</p>}
			<LoadStatus
				state={ui.state.kind === "idle" || ui.state.kind === "ready" ? "ready" : ui.state.kind}
				title={W.errorTitle}
				message={ui.state.kind === "error" ? ui.state.message : ""}
				onRetry={actions.retry}
			/>

			{ui.state.kind === "ready" && found !== undefined && (
				<section class="ls-results" aria-labelledby={resultsLabel}>
					<h2 id={`${base}-results`} class="ls-results-title" tabIndex={-1} data-ls-focus="results">
						<MoneyParts parts={found.countParts} />
					</h2>
					{found.count === 0 &&
						(ui.narrowed ? (
							<NoMatch text={W.noMatch} clearLabel={W.clearSearch} onClear={actions.clear} />
						) : (
							<EmptyState title={W.emptyTitle}>{W.emptyBody}</EmptyState>
						))}
					{ui.days.map((day) => (
						<Day key={day.date} day={day} />
					))}
					<p class="ls-showing" role="status">
						{ui.hasMore ? showingText(ui.shown, found.count) : undefined}
					</p>
					{ui.hasMore && (
						<div class="ls-more-box">
							<Button variant="secondary" busy={ui.loadingMore} onPress={actions.more}>
								{ui.loadingMore ? W.loadingMore : W.more}
							</Button>
						</div>
					)}
					<p class="ls-more-status hb-error" role="status">
						{ui.moreError !== undefined && (
							<span class="hb-error-text">
								<Icon name="alert" />
								{ui.moreError}
							</span>
						)}
					</p>
				</section>
			)}
		</div>
	);
}
