import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
	settingSpec,
	type SettingConfirm,
	type SettingFormField,
	type SettingGroupView,
	type SettingRowView,
	type SettingsPageView,
} from "@home-budget/core";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { DateField } from "../../components/DateField.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import {
	createValuesController,
	type ValuesController,
	type ValuesEditing,
	type ValuesErrors,
	type ValuesFocus,
	type ValuesForm,
	type ValuesNotice,
	type ValuesRemoving,
} from "./values-controller.ts";
import { VALUES_WORDS as W } from "./values-words.ts";

/** What the editor needs besides the rows: what is typed, what is on its way, what to say, and what a press does. */
export interface ValuesUi {
	/** A change is open for this key, or none. */
	readonly editing: ValuesEditing | undefined;
	readonly form: ValuesForm;
	readonly errors: ValuesErrors;
	/** What saving would do, in words, once the form is good; none otherwise. */
	readonly preview: { readonly summary: string; readonly warnings: readonly string[] } | undefined;
	readonly saving: boolean;
	/** The question before going live, while it is showing. */
	readonly confirming: SettingConfirm | undefined;
	readonly notice: ValuesNotice | undefined;
	/** The rows couldn't be read again after a write: what shows may be out of date. */
	readonly stale: boolean;
	/** The question before removing a waiting change, while it is showing. */
	readonly removing: ValuesRemoving | undefined;
	readonly onChange: (key: string) => void;
	readonly onTurnOff: (key: string) => void;
	readonly onEdit: (key: string, day: string) => void;
	readonly onRemove: (key: string, day: string) => void;
	readonly onRemoveYes: () => void;
	readonly onRemoveNo: () => void;
	readonly onField: (field: SettingFormField, value: string) => void;
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onConfirmYes: () => void;
	readonly onConfirmNo: () => void;
	readonly onRefresh: () => void;
}

const NOTICE_TONE: Readonly<Record<ValuesNotice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	refused: "caution",
	stale: "caution",
	unknown: "caution",
	problem: "bad",
};

/** What the status box says about the last press. The box exists before its words, so they are announced. */
function NoticeBanner({ notice }: { notice: ValuesNotice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="sv-working">{notice.title}</p>;
	return (
		<Banner tone={tone} title={notice.title}>
			{notice.lines.map((line) => (
				<p key={line}>{line}</p>
			))}
		</Banner>
	);
}

/** The value field for the key's type: a native select for a fixed list or a person, else a text field. */
function ValueField({ row, ui }: { row: SettingRowView; ui: ValuesUi }) {
	const spec = settingSpec(row.key);
	if (spec === undefined) return null;
	const error = ui.errors.value;
	const hint = spec.fieldHint;
	if (row.type === "choice" || row.type === "person") {
		const options = [
			...(ui.form.value === "" ? [{ value: "", label: W.pickOne }] : []),
			...row.choices.map((c) => ({ value: c.value, label: c.label })),
		];
		return (
			<SelectField
				label={spec.fieldLabel}
				hint={hint}
				value={ui.form.value}
				options={options}
				onChange={(value) => {
					ui.onField("value", value);
				}}
				error={error}
			/>
		);
	}
	const mode =
		row.type === "cents"
			? "decimal"
			: row.type === "count" || row.type === "hour" || row.type === "hours"
				? "numeric"
				: row.type === "phone"
					? "tel"
					: "text";
	return (
		<TextField
			label={spec.fieldLabel}
			hint={row.sensitive ? `${hint} ${W.currentHidden}` : hint}
			value={ui.form.value}
			onInput={(value) => {
				ui.onField("value", value);
			}}
			inputMode={mode}
			autoComplete="off"
			verbatim={row.type === "tags" || row.type === "timezone" || row.type === "phone"}
			error={error}
		/>
	);
}

function Confirm({ confirm, ui }: { confirm: SettingConfirm; ui: ValuesUi }) {
	return (
		<div class="sv-confirm" role="group" aria-label={W.liveGroup}>
			<p class="sv-confirm-title">{confirm.title}</p>
			{confirm.lines.map((line) => (
				<p key={line}>{line}</p>
			))}
			<div class="sv-actions">
				<Button onPress={ui.onConfirmYes} variant="primary" busy={ui.saving}>
					{W.yesLive}
				</Button>
				<span data-sv-focus="keep">
					<Button onPress={ui.onConfirmNo} variant="secondary">
						{W.noLive}
					</Button>
				</span>
			</div>
		</div>
	);
}

function RemoveQuestion({ ask, ui }: { ask: ValuesRemoving; ui: ValuesUi }) {
	return (
		<div class="sv-confirm" role="group" aria-label={W.removeGroup}>
			<p class="sv-confirm-title">{W.removeGroup}</p>
			<p>{ask.question}</p>
			<div class="sv-actions">
				<Button onPress={ui.onRemoveYes} variant="primary" busy={ui.saving}>
					{W.yesRemove}
				</Button>
				<span data-sv-focus="keep">
					<Button onPress={ui.onRemoveNo} variant="secondary" busy={ui.saving}>
						{W.noRemove}
					</Button>
				</span>
			</div>
		</div>
	);
}

function ChangeForm({ row, view, ui }: { row: SettingRowView; view: SettingsPageView; ui: ValuesUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const mode = ui.editing?.mode ?? "change";
	const name = row.label.toLowerCase();
	const heading =
		mode === "off" ? W.offHeading(name) : mode === "edit" ? W.editHeading(name) : W.formHeading(name);
	const saveWords = mode === "off" ? W.saveOff : mode === "edit" ? W.saveEdit : W.save;
	const day = ui.editing?.day;
	const fixedDay = day === undefined ? undefined : row.scheduled.find((s) => s.day === day)?.fromText;
	return (
		<form
			class="sv-form"
			aria-labelledby={labelledBy}
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				ui.onSave();
			}}
		>
			<h4 id={titleId}>{heading}</h4>
			{mode !== "off" && (
				<div data-sv-focus="field:value">
					<ValueField row={row} ui={ui} />
				</div>
			)}
			{mode === "edit" ? (
				<p class="sv-muted sv-fixed-day">{W.fixedDay(fixedDay ?? day ?? "")}</p>
			) : (
				<div data-sv-focus="field:effectiveFrom">
					<DateField
						label={mode === "off" ? W.stopsLabel : W.startsLabel}
						hint={mode === "off" ? W.stopsHint : W.startsHint}
						value={ui.form.effectiveFrom}
						min={view.today}
						max={view.lastDay}
						onInput={(value) => {
							ui.onField("effectiveFrom", value);
						}}
						error={ui.errors.effectiveFrom}
					/>
				</div>
			)}
			{ui.preview !== undefined && ui.confirming === undefined && (
				<div class="sv-preview">
					<p class="sv-preview-title">{mode === "off" ? W.previewOffTitle : W.previewTitle}</p>
					<p>{ui.preview.summary}</p>
					{ui.preview.warnings.map((warning) => (
						<p key={warning}>{warning}</p>
					))}
				</div>
			)}
			{ui.confirming !== undefined && <Confirm confirm={ui.confirming} ui={ui} />}
			<div class="sv-actions">
				<Button submit busy={ui.saving} label={ui.saving ? W.savingLabel : saveWords}>
					{ui.saving ? W.saving : saveWords}
				</Button>
				<Button onPress={ui.onCancel} variant="secondary" busy={ui.saving}>
					{W.cancel}
				</Button>
			</div>
		</form>
	);
}

function Row({ row, view, ui }: { row: SettingRowView; view: SettingsPageView; ui: ValuesUi }) {
	const open = ui.editing?.key === row.key;
	return (
		<li class="sv-row">
			<h3 class="sv-row-title">{row.label}</h3>
			<dl class="sv-facts">
				<div>
					<dt>{W.nowTerm}</dt>
					<dd>
						<span class="sv-value">{row.currentText}</span>
						{row.sinceText !== "" && <span class="sv-muted"> {row.sinceText}</span>}
					</dd>
				</div>
				{row.fallbackText !== "" && (
					<div>
						<dt class="visually-hidden">{W.notSet}</dt>
						<dd class="sv-muted">{row.fallbackText}</dd>
					</div>
				)}
				{row.scheduled.length > 0 && (
					<div>
						<dt>{W.laterTerm}</dt>
						<dd>
							<ul class="sv-plain">
								{row.scheduled.map((s) => (
									<li key={s.day} class="sv-waiting">
										<span>{W.scheduledLine(s.fromText, s.valueText)}</span>
										{!open && ui.removing?.key !== row.key && (
											<span class="sv-actions sv-waiting-actions">
												<span data-sv-focus={`edit:${row.key}@${s.day}`}>
													<Button
														onPress={() => {
															ui.onEdit(row.key, s.day);
														}}
														variant="secondary"
														label={s.editLabel}
													>
														{W.edit}
													</Button>
												</span>
												<span data-sv-focus={`remove:${row.key}@${s.day}`}>
													<Button
														onPress={() => {
															ui.onRemove(row.key, s.day);
														}}
														variant="secondary"
														label={s.removeLabel}
													>
														{W.remove}
													</Button>
												</span>
											</span>
										)}
									</li>
								))}
							</ul>
						</dd>
					</div>
				)}
			</dl>
			<p class="sv-help">{row.help}</p>
			<details class="sv-history">
				<summary>{W.historySummary(row.history.length)}</summary>
				{row.history.length === 0 ? (
					<p class="sv-muted">{W.noHistory}</p>
				) : (
					<ul class="sv-plain">
						{row.history.map((h) => (
							<li key={h.fromText}>{W.historyLine(h.fromText, h.valueText)}</li>
						))}
					</ul>
				)}
			</details>
			{ui.removing?.key === row.key && <RemoveQuestion ask={ui.removing} ui={ui} />}
			{open ? (
				<ChangeForm row={row} view={view} ui={ui} />
			) : (
				<div class="sv-actions">
					<span data-sv-focus={`change:${row.key}`}>
						<Button
							onPress={() => {
								ui.onChange(row.key);
							}}
							variant="secondary"
							label={W.changeLabel(row.label.toLowerCase())}
						>
							{W.change}
						</Button>
					</span>
					{row.canTurnOff && (
						<span data-sv-focus={`off:${row.key}`}>
							<Button
								onPress={() => {
									ui.onTurnOff(row.key);
								}}
								variant="secondary"
								label={row.turnOffLabel}
							>
								{W.turnOff}
							</Button>
						</span>
					)}
				</div>
			)}
		</li>
	);
}

function RowList({
	rows,
	view,
	ui,
}: {
	rows: readonly SettingRowView[];
	view: SettingsPageView;
	ui: ValuesUi;
}) {
	return (
		<ul class="sv-list">
			{rows.map((row) => (
				<Row key={row.key} row={row} view={view} ui={ui} />
			))}
		</ul>
	);
}

function Group({ group, view, ui }: { group: SettingGroupView; view: SettingsPageView; ui: ValuesUi }) {
	// A group that holds the open form stays open, so the form can't be hidden under a closed fold.
	const holdsForm = group.rows.some((r) => r.key === ui.editing?.key || r.key === ui.removing?.key);
	// Once a form has opened the fold it stays open: closing it on Cancel would hide the button focus goes back to.
	const [pinned, setPinned] = useState(false);
	if (holdsForm && !pinned) setPinned(true);
	return (
		<details class="sv-group" open={holdsForm || pinned ? true : undefined}>
			<summary>
				{group.title} ({group.rows.length})
			</summary>
			<p class="sv-muted">{group.intro}</p>
			<RowList rows={group.rows} view={view} ui={ui} />
		</details>
	);
}

function EditorCard({ view, ui }: { view: SettingsPageView; ui: ValuesUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const featuredId = useId();
	const featuredLabelled = useLabelledBy(featuredId);
	const groupsId = useId();
	const groupsLabelled = useLabelledBy(groupsId);
	return (
		<section class="card sv-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.heading}</h2>
			<p class="sv-muted">{W.intro}</p>
			<p class="sv-count">
				{view.countText} {view.todayText}
			</p>
			<div tabIndex={-1} role="status" class="sv-notice-box" data-sv-focus="status">
				{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
			</div>
			{ui.stale && (
				<Banner tone="caution" title={W.staleTitle}>
					<p>{W.staleBody}</p>
					<Button onPress={ui.onRefresh}>{W.tryAgain}</Button>
				</Banner>
			)}
			{view.missing.length > 0 && (
				<Banner tone="caution" title={W.missingTitle}>
					<p>{W.missingBody(view.missing)}</p>
				</Banner>
			)}
			<section aria-labelledby={featuredLabelled} class="sv-section">
				<h3 id={featuredId}>{W.featuredHeading}</h3>
				<RowList rows={view.featured} view={view} ui={ui} />
			</section>
			<section class="sv-section" aria-labelledby={groupsLabelled}>
				<h3 id={groupsId}>{W.groupsHeading}</h3>
				{view.groups.map((group) => (
					<Group key={group.id} group={group} view={view} ui={ui} />
				))}
			</section>
			{view.otherText !== "" && <p class="sv-muted">{view.otherText}</p>}
		</section>
	);
}

export interface ValuesViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The page in words; none until it has loaded. */
	readonly view: SettingsPageView | undefined;
	readonly ui: ValuesUi;
	readonly focus: ValuesFocus;
	readonly onRetry: () => void;
}

/** The editor from plain props (so `/gallery` and the tests can show every state). */
export function ValuesView({ state, message, view, ui, focus, onRetry }: ValuesViewProps) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0 || root.current === null) return;
		const target = Array.from(root.current.querySelectorAll<HTMLElement>("[data-sv-focus]")).find(
			(el) => el.dataset["svFocus"] === focus.id,
		);
		// The status box takes focus itself; a wrapper hands it to the field or button inside.
		(focus.id === "status"
			? target
			: (target?.querySelector<HTMLElement>("input, select, button") ?? target)
		)?.focus();
	}, [focus.id, focus.seq]);
	return (
		<div class="sv-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && <EditorCard view={view} ui={ui} />}
		</div>
	);
}

/** The view wired to the editor's controller. */
export function ValuesBody({ ctrl }: { ctrl: ValuesController }) {
	const state = ctrl.load.value;
	const preview = ctrl.preview();
	return (
		<ValuesView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			focus={ctrl.focusTarget.value}
			ui={{
				editing: ctrl.editing.value,
				form: ctrl.form.value,
				errors: ctrl.errors.value,
				preview: preview === undefined ? undefined : { summary: preview.summary, warnings: preview.warnings },
				saving: ctrl.saving.value,
				confirming: ctrl.confirming.value,
				removing: ctrl.removing.value,
				notice: ctrl.notice.value,
				stale: ctrl.stale.value,
				onChange: ctrl.openChange,
				onTurnOff: ctrl.openOff,
				onEdit: ctrl.openEdit,
				onRemove: ctrl.openRemove,
				onRemoveYes: () => {
					void ctrl.removeYes();
				},
				onRemoveNo: ctrl.removeNo,
				onField: ctrl.setField,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onConfirmYes: () => {
					void ctrl.confirmYes();
				},
				onConfirmNo: ctrl.confirmNo,
				onRefresh: () => {
					void ctrl.refresh();
				},
			}}
			onRetry={() => {
				void ctrl.start();
			}}
		/>
	);
}

/** The Settings editor for the admin: every key the app reads, the value in force, what is scheduled, and a form to change one. */
export function ValuesEditor({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createValuesController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return <ValuesBody ctrl={ctrl} />;
}
