import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { settingSpec, type SettingRowView, type SettingsPageView } from "@home-budget/core";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { ListCounts, NoMatch } from "../../components/ListStates.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { SectionIndex } from "../../components/SectionIndex.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { SummaryList } from "../../components/SummaryList.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { rowDomId, SettingRow, TurnOffRow } from "./SettingRows.tsx";
import {
	allRows,
	planSections,
	rowMatches,
	RECONCILE_KEY,
	type SectionId,
	type SectionPlan,
} from "./settings-sections.ts";
import { createValuesController, type ValuesController, type ValuesFocus } from "./values-controller.ts";
import type { ValuesUi } from "./values-ui.ts";
import { PAGE_WORDS as P, VALUES_WORDS as W } from "./values-words.ts";

export type { ValuesUi } from "./values-ui.ts";

const NOTICE_TONE: Readonly<Record<NonNullable<ValuesUi["notice"]>["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	refused: "caution",
	stale: "caution",
	unknown: "caution",
	problem: "bad",
};

/** What the status box says about the last press. The box exists before its words, so they are announced. */
function NoticeBanner({ notice }: { notice: NonNullable<ValuesUi["notice"]> }) {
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

/** The words the search looks for in the bank connection and in disconnecting, which are not settings rows. */
const CONNECTION_WORDS = "simplefin bank connection connect disconnect setup token";
const DISCONNECT_WORDS = "disconnect the bank simplefin erase connection";
const connectionMatches = (find: string, words: string): boolean => {
	const needle = find.trim().toLowerCase();
	return needle === "" || words.includes(needle) || needle.split(/\s+/).every((part) => words.includes(part));
};

/** A required setting with no value in force: a banner names it and links to its row, and a search never hides it. */
const isMissing = (row: SettingRowView): boolean => settingSpec(row.key)?.required === true && !row.inForce;

interface SectionProps {
	readonly id: string;
	readonly title: string;
	readonly intro: string;
	/** The number after the title, for a section that is only settings. */
	readonly count: number | undefined;
	readonly first: boolean;
	/** Open whatever its own state: a search, a jump, a notice that lands here. */
	readonly forced: boolean;
	/** A form or a question of this section's is open: it stays open, so the form can't be hidden under a closed fold. */
	readonly holdsForm: boolean;
	readonly children: ComponentChildren;
}

/** One section: a native fold. The first is open; one that held a form stays open (closing it on Cancel would hide the button focus returns to). */
function Section({ id, title, intro, count, first, forced, holdsForm, children }: SectionProps) {
	const [pinned, setPinned] = useState(false);
	if ((holdsForm || forced) && !pinned) setPinned(true);
	return (
		<details class="sv-group" id={id} open={first || pinned ? true : undefined}>
			<summary>{count === undefined ? title : `${title} (${String(count)})`}</summary>
			<p class="sv-muted">{intro}</p>
			{children}
		</details>
	);
}

function RowList({
	rows,
	view,
	ui,
	idPrefix,
}: {
	rows: readonly SettingRowView[];
	view: SettingsPageView;
	ui: ValuesUi;
	idPrefix: string;
}) {
	if (rows.length === 0) return null;
	return (
		<ul class="sv-list">
			{rows.map((row) => (
				<SettingRow key={row.key} row={row} view={view} ui={ui} idPrefix={idPrefix} />
			))}
		</ul>
	);
}

/** The bank's own reconcile mode, shown in Bank as a plain summary: it is changed under Risky changes, where going live is asked first. */
function ReconcilePointer({
	row,
	idPrefix,
	onGo,
}: {
	row: SettingRowView;
	idPrefix: string;
	onGo: (key: string) => void;
}) {
	return (
		<div class="sv-pointer">
			<SummaryList
				items={[
					{
						term: P.reconcilePointer,
						value: (
							<>
								<span class="sv-value">{row.currentText}</span>
								{row.sinceText !== "" && <span class="sv-muted"> {row.sinceText}</span>}
							</>
						),
					},
				]}
			/>
			<p class="sv-muted">
				{P.reconcileWhere}{" "}
				<a
					href={`#${rowDomId(idPrefix, row.key)}`}
					onClick={(event) => {
						event.preventDefault();
						onGo(row.key);
					}}
				>
					{P.reconcileLink}
				</a>
			</p>
		</div>
	);
}

interface DrawProps {
	readonly view: SettingsPageView;
	readonly ui: ValuesUi;
	readonly idPrefix: string;
	readonly find: string;
	/** The slots the page fills with the SimpleFIN connection (Bank) and Disconnect (Risky changes). */
	readonly bank: ComponentChildren;
	readonly risky: ComponentChildren;
	readonly onGoToRow: (key: string) => void;
	/** Sections whose slot has news (an answer, a question, a key problem): a search never hides their slot. */
	readonly keep: readonly SectionId[];
}

/** What each section draws, after the search: the section's settings, and the blocks that aren't settings. */
function sectionBody(plan: SectionPlan, draw: DrawProps, visible: (row: SettingRowView) => boolean) {
	const { view, ui, idPrefix, find, bank, risky } = draw;
	const rows = plan.rows.filter(visible);
	if (plan.id === "bank") {
		const reconcile = allRows(view).find((r) => r.key === RECONCILE_KEY);
		return (
			<>
				{bank !== undefined && (draw.keep.includes("bank") || connectionMatches(find, CONNECTION_WORDS)) && (
					<div class="sv-slot">{bank}</div>
				)}
				{reconcile !== undefined && visible(reconcile) && (
					<ReconcilePointer row={reconcile} idPrefix={idPrefix} onGo={draw.onGoToRow} />
				)}
				<RowList rows={rows} view={view} ui={ui} idPrefix={idPrefix} />
			</>
		);
	}
	if (plan.id === "words") {
		const bankWords = plan.bankWords.filter(visible);
		return (
			<>
				<RowList rows={rows} view={view} ui={ui} idPrefix={idPrefix} />
				{bankWords.length > 0 && (
					<>
						<h3 class="sv-block-title">{P.bankWordsTitle}</h3>
						<p class="sv-muted">{plan.bankIntro}</p>
						<RowList rows={bankWords} view={view} ui={ui} idPrefix={idPrefix} />
					</>
				)}
			</>
		);
	}
	if (plan.id === "risky") {
		const canOff = allRows(view).filter((r) => canSwitchOff(r, ui) && visible(r));
		return (
			<>
				{rows.length > 0 && (
					<>
						<h3 class="sv-block-title">{P.riskyLiveHeading}</h3>
						<RowList rows={rows} view={view} ui={ui} idPrefix={idPrefix} />
					</>
				)}
				{canOff.length > 0 && (
					<>
						<h3 class="sv-block-title">{P.riskyOffHeading}</h3>
						<p class="sv-muted">{P.riskyOffIntro}</p>
						<ul class="sv-list">
							{canOff.map((row) => (
								<TurnOffRow key={row.key} row={row} view={view} ui={ui} idPrefix={idPrefix} />
							))}
						</ul>
					</>
				)}
				{risky !== undefined &&
					(draw.keep.includes("risky") || connectionMatches(find, DISCONNECT_WORDS)) && (
						<>
							<h3 class="sv-block-title">{P.riskyDisconnectHeading}</h3>
							<div class="sv-slot">{risky}</div>
						</>
					)}
			</>
		);
	}
	return <RowList rows={rows} view={view} ui={ui} idPrefix={idPrefix} />;
}

/** The settings a section draws a form or a question under: its own, and (risky changes) the ones that can be switched off. */
function shownIn(plan: SectionPlan, view: SettingsPageView, ui: ValuesUi): readonly SettingRowView[] {
	return [
		...plan.rows,
		...plan.bankWords,
		...(plan.id === "risky" ? allRows(view).filter((r) => canSwitchOff(r, ui)) : []),
	];
}

/** A setting the risky section lists to turn off: one that can be, or one whose turn-off form is open. */
const canSwitchOff = (row: SettingRowView, ui: ValuesUi): boolean =>
	row.canTurnOff || (ui.editing?.key === row.key && ui.editing.mode === "off");

/** True when the section has something to draw once the search has narrowed it. */
function hasContent(plan: SectionPlan, draw: DrawProps, visible: (row: SettingRowView) => boolean): boolean {
	const { view, ui, find, bank, risky } = draw;
	if (plan.rows.some(visible) || plan.bankWords.some(visible)) return true;
	if (plan.id === "bank") {
		const reconcile = allRows(view).find((r) => r.key === RECONCILE_KEY);
		return (
			(bank !== undefined && (draw.keep.includes("bank") || connectionMatches(find, CONNECTION_WORDS))) ||
			(reconcile !== undefined && visible(reconcile))
		);
	}
	if (plan.id === "risky") {
		return (
			(risky !== undefined && (draw.keep.includes("risky") || connectionMatches(find, DISCONNECT_WORDS))) ||
			allRows(view).some((r) => canSwitchOff(r, ui) && visible(r))
		);
	}
	return false;
}

/** The sections a settings plan puts in the page, and the ones that only hold settings show how many. */
const COUNTED: ReadonlySet<SectionId> = new Set(["money", "jobs", "people", "words", "household"]);

function EditorCard({
	view,
	ui,
	idPrefix,
	bank,
	risky,
	forceOpen,
	onGoToSection,
	onGoToRow,
}: {
	view: SettingsPageView;
	ui: ValuesUi;
	idPrefix: string;
	bank: ComponentChildren;
	risky: ComponentChildren;
	forceOpen: readonly SectionId[];
	onGoToSection: (id: string) => void;
	onGoToRow: (key: string) => void;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const rows = allRows(view);
	const missing = rows.filter(isMissing);
	const finding = ui.find.trim() !== "";
	const holdsKey = (row: SettingRowView): boolean =>
		row.key === ui.editing?.key || row.key === ui.removing?.key;
	// A search never hides a problem (a required setting with no value) or the row a form is open on.
	const visible = (row: SettingRowView): boolean =>
		rowMatches(row, ui.find) || isMissing(row) || holdsKey(row);
	const draw: DrawProps = { view, ui, idPrefix, find: ui.find, bank, risky, onGoToRow, keep: forceOpen };
	const plans = planSections(view).filter((plan) => hasContent(plan, draw, visible));
	const shown = rows.filter(visible).length;
	const sectionDomId = (id: string): string => `${idPrefix}-section-${id}`;
	return (
		<section class="card sv-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.heading}</h2>
			<p class="sv-muted">{W.intro}</p>
			<ListCounts
				countText={`${view.countText} ${view.todayText}${finding ? ` ${P.showing(shown, rows.length)}` : ""}`}
				problemText=""
			/>
			<div tabIndex={-1} role="status" class="sv-notice-box" data-sv-focus="status">
				{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
			</div>
			{ui.stale && (
				<Banner tone="caution" title={W.staleTitle}>
					<p>{W.staleBody}</p>
					<Button onPress={ui.onRefresh}>{W.tryAgain}</Button>
				</Banner>
			)}
			{missing.length > 0 && (
				<Banner tone="caution" title={W.missingTitle}>
					<p>{W.missingBody(view.missing)}</p>
					<ul class="sv-missing-links">
						{missing.map((row) => (
							<li key={row.key}>
								<a
									href={`#${rowDomId(idPrefix, row.key)}`}
									onClick={(event) => {
										event.preventDefault();
										onGoToRow(row.key);
									}}
								>
									{P.missingLinkLabel(row.label.toLowerCase())}
								</a>
							</li>
						))}
					</ul>
				</Banner>
			)}
			<div class="sv-find" data-sv-focus="find">
				<TextField
					label={P.findLabel}
					value={ui.find}
					onInput={ui.onFind}
					inputMode="search"
					autoComplete="off"
				/>
			</div>
			{plans.length === 0 ? (
				<NoMatch text={P.noMatchText} clearLabel={P.clearSearch} onClear={ui.onClearFind} />
			) : (
				<div class="sv-layout">
					<SectionIndex
						heading={P.jumpTo}
						items={plans.map((plan) => ({ id: sectionDomId(plan.id), label: plan.title }))}
						onPick={onGoToSection}
					/>
					<div class="sv-sections">
						{plans.map((plan, index) => (
							<Section
								key={plan.id}
								id={sectionDomId(plan.id)}
								title={plan.title}
								intro={plan.intro}
								count={
									COUNTED.has(plan.id)
										? plan.rows.filter(visible).length + plan.bankWords.filter(visible).length
										: undefined
								}
								first={index === 0}
								forced={finding || forceOpen.includes(plan.id)}
								holdsForm={shownIn(plan, view, ui).some(holdsKey)}
							>
								{sectionBody(plan, draw, visible)}
							</Section>
						))}
					</div>
				</div>
			)}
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
	/** The SimpleFIN connection, drawn in the Bank section (the page fills it; the editor alone has none). */
	readonly bank?: ComponentChildren;
	/** Disconnect, drawn with the risky changes. */
	readonly risky?: ComponentChildren;
	/** Sections to hold open (a notice landed in one; the gallery). */
	readonly forceOpen?: readonly SectionId[];
}

/** The editor from plain props (so `/gallery` and the tests can show every state). */
export function ValuesView({
	state,
	message,
	view,
	ui,
	focus,
	onRetry,
	bank,
	risky,
	forceOpen = [],
}: ValuesViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const idPrefix = useId();
	useLayoutEffect(() => {
		if (focus.seq === 0 || root.current === null) return;
		const target = Array.from(root.current.querySelectorAll<HTMLElement>("[data-sv-focus]")).find(
			(el) => el.dataset["svFocus"] === focus.id,
		);
		// The status box and the error summary take focus themselves; a wrapper hands it to the field or button inside.
		(focus.id === "status" || focus.id === "summary"
			? target
			: (target?.querySelector<HTMLElement>("input, select, button") ?? target)
		)?.focus();
	}, [focus.id, focus.seq]);
	/** Opens the fold that holds `element` (a link may point into a closed one), then runs `then`. */
	const reveal = (element: HTMLElement | null, then: (el: HTMLElement) => void): void => {
		if (element === null) return;
		const fold = element.closest("details");
		if (fold !== null) fold.open = true;
		then(element);
	};
	const goToSection = (id: string): void => {
		const section = root.current?.querySelector<HTMLElement>(`[id="${id}"]`) ?? null;
		reveal(section, (el) => {
			el.querySelector<HTMLElement>("summary")?.focus();
		});
	};
	const goToRow = (key: string): void => {
		const row = root.current?.querySelector<HTMLElement>(`[id="${rowDomId(idPrefix, key)}"]`) ?? null;
		reveal(row, (el) => {
			(
				el.querySelector<HTMLElement>('[data-sv-focus^="change:"] button') ??
				el.querySelector<HTMLElement>("button") ??
				el
			).focus();
		});
	};
	return (
		<div class="sv-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<EditorCard
					view={view}
					ui={ui}
					idPrefix={idPrefix}
					bank={bank}
					risky={risky}
					forceOpen={forceOpen}
					onGoToSection={goToSection}
					onGoToRow={goToRow}
				/>
			)}
		</div>
	);
}

/** The view wired to the editor's controller. */
export function ValuesBody({
	ctrl,
	bank,
	risky,
	forceOpen,
}: {
	ctrl: ValuesController;
	bank?: ComponentChildren;
	risky?: ComponentChildren;
	forceOpen?: readonly SectionId[];
}) {
	const state = ctrl.load.value;
	const preview = ctrl.preview();
	return (
		<ValuesView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			focus={ctrl.focusTarget.value}
			bank={bank}
			risky={risky}
			{...(forceOpen === undefined ? {} : { forceOpen })}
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
				find: ctrl.find.value,
				onFind: ctrl.setFind,
				onClearFind: ctrl.clearFind,
				onGoToField: ctrl.goToField,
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

/** The Settings editor for the admin: every key the app reads, in sections, with the value in force, what is scheduled, and a form to change one. */
export function ValuesEditor({
	source,
	bank,
	risky,
	forceOpen,
}: {
	source: DataSource;
	bank?: ComponentChildren;
	risky?: ComponentChildren;
	forceOpen?: readonly SectionId[];
}) {
	const [ctrl] = useState(() => createValuesController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<ValuesBody ctrl={ctrl} bank={bank} risky={risky} {...(forceOpen === undefined ? {} : { forceOpen })} />
	);
}
