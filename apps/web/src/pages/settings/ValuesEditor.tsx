import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { settingSpec, type SettingRowView, type SettingsPageView } from "@home-budget/core";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { ListCounts, NoMatch } from "../../components/ListStates.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Chip } from "../../components/Chip.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { SummaryList } from "../../components/SummaryList.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { useMatchMedia, WIDE_SCREEN } from "../../use-match-media.ts";
import { rowDomId, SettingRow, TurnOffRow } from "./SettingRows.tsx";
import {
	allRows,
	pickSection,
	planSections,
	rowMatches,
	RECONCILE_KEY,
	sectionEntry,
	sectionHolding,
	sectionOf,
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
						<h4 class="sv-block-title">{P.bankWordsTitle}</h4>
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
						<h4 class="sv-block-title">{P.riskyLiveHeading}</h4>
						<RowList rows={rows} view={view} ui={ui} idPrefix={idPrefix} />
					</>
				)}
				{canOff.length > 0 && (
					<>
						<h4 class="sv-block-title">{P.riskyOffHeading}</h4>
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
							<h4 class="sv-block-title">{P.riskyDisconnectHeading}</h4>
							<div class="sv-slot">{risky}</div>
						</>
					)}
			</>
		);
	}
	return <RowList rows={rows} view={view} ui={ui} idPrefix={idPrefix} />;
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

/** Where focus goes once the page has drawn what a press changed: a setting's Change button, a section's title (it just opened), a section's button in the list (it just closed). */
type Pending =
	| { readonly kind: "row"; readonly key: string }
	| { readonly kind: "title" }
	| { readonly kind: "button"; readonly id: SectionId };

/** What the page knows that the editor doesn't (it reads the bank connection itself), and where it starts. */
export interface SectionHints {
	/** Sections whose slot has news: a search never hides it (the bank's connection, the question asking "Disconnect?"). */
	readonly keepSlots?: readonly SectionId[];
	/** Sections to flag "Needs a look" in the list: a problem that stays until it is fixed (the encryption key, a connection it can't open). */
	readonly attention?: readonly SectionId[];
	/** One fact to lead a section's line in the list with (the connection's state in Bank). */
	readonly facts?: Readonly<Partial<Record<SectionId, string>>>;
	/** A press elsewhere answered in this section (Disconnect says so in Bank): it opens, whenever `seq` moves. */
	readonly showSection?: { readonly id: SectionId; readonly seq: number };
	/** The section a narrow screen starts in, instead of the list (the gallery shows each section this way). */
	readonly startSection?: SectionId;
}

/** One section's list entry: a native button with its name, a flag if something in it needs a look, and a sum-up. */
function SectionButton({
	entry,
	current,
	onChoose,
}: {
	entry: ReturnType<typeof sectionEntry>;
	current: boolean;
	onChoose: (id: SectionId) => void;
}) {
	return (
		<li>
			<button
				type="button"
				class="sv-section-btn"
				data-sv-section={entry.id}
				aria-current={current ? "true" : undefined}
				onClick={() => {
					onChoose(entry.id);
				}}
			>
				<span class="sv-section-name">{entry.title}</span>
				<span class="sv-section-chev" aria-hidden="true">
					›
				</span>
				{entry.flag !== undefined && (
					<span class="sv-section-flag">
						<Chip tone="caution" icon="alert">
							{entry.flag === "missing" ? P.flagMissing : P.flagAttention}
						</Chip>
					</span>
				)}
				<span class="sv-section-sum">{entry.summary}</span>
			</button>
		</li>
	);
}

/** An open section: Back (a narrow screen only), its name, what it is for, and its settings. */
function SectionPane({
	plan,
	narrow,
	saving,
	onBack,
	children,
}: {
	plan: SectionPlan;
	narrow: boolean;
	saving: boolean;
	onBack: () => void;
	children: ComponentChildren;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="sv-pane" aria-labelledby={labelledBy}>
			{narrow && (
				<div class="sv-back">
					<Button variant="secondary" onPress={onBack} {...(saving ? { unavailableReason: P.backBusy } : {})}>
						<span aria-hidden="true">‹ </span>
						{P.backToSections}
					</Button>
				</div>
			)}
			<h3 id={titleId} class="sv-pane-title" tabIndex={-1} data-sv-focus="section-title">
				{plan.title}
			</h3>
			<p class="sv-muted">{plan.intro}</p>
			{children}
		</section>
	);
}

function EditorCard({
	view,
	ui,
	idPrefix,
	bank,
	risky,
	hints,
	root,
}: {
	view: SettingsPageView;
	ui: ValuesUi;
	idPrefix: string;
	bank: ComponentChildren;
	risky: ComponentChildren;
	hints: SectionHints;
	root: { readonly current: HTMLElement | null };
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const wide = useMatchMedia(WIDE_SCREEN);
	const [chosen, setChosen] = useState<SectionId | undefined>(hints.startSection);
	const [, setPressed] = useState(0);
	const pending = useRef<Pending | undefined>(undefined);
	const keepSlots = hints.keepSlots ?? [];
	const attention = hints.attention ?? [];
	const rows = allRows(view);
	const missing = rows.filter(isMissing);
	const finding = ui.find.trim() !== "";
	const holdsKey = (row: SettingRowView): boolean =>
		row.key === ui.editing?.key || row.key === ui.removing?.key;
	// A search never hides a problem (a required setting with no value) or the row a form is open on.
	const visible = (row: SettingRowView): boolean =>
		rowMatches(row, ui.find) || isMissing(row) || holdsKey(row);
	const draw: DrawProps = {
		view,
		ui,
		idPrefix,
		find: ui.find,
		bank,
		risky,
		onGoToRow: goToRow,
		keep: keepSlots,
	};
	const plans = planSections(view).filter((plan) => hasContent(plan, draw, visible));
	const shown = rows.filter(visible).length;
	const holding = sectionHolding(rows, ui.editing, ui.removing?.key);
	const open = pickSection({ available: plans.map((p) => p.id), chosen, holding, wide });
	const openPlan = plans.find((p) => p.id === open);
	const showList = wide || open === undefined;
	const entries = plans.map((plan) =>
		sectionEntry({
			plan,
			shown: [...plan.rows, ...plan.bankWords].filter(visible),
			missing: missing.filter((r) => sectionOf(r) === plan.id),
			...(hints.facts?.[plan.id] === undefined ? {} : { fact: hints.facts[plan.id] }),
			attention: attention.includes(plan.id),
		}),
	);

	// An answer that belongs to another section (Disconnect is pressed under Risky changes, its words are in Bank) opens that one.
	const showSeq = hints.showSection?.seq ?? 0;
	const showId = hints.showSection?.id;
	useLayoutEffect(() => {
		if (showSeq > 0 && showId !== undefined) setChosen(showId);
	}, [showSeq]);

	// Focus goes where the press that just changed the page said, once the page has drawn it.
	useLayoutEffect(() => {
		const next = pending.current;
		if (next === undefined || root.current === null) return;
		pending.current = undefined;
		const find = (selector: string): HTMLElement | null =>
			root.current?.querySelector<HTMLElement>(selector) ?? null;
		if (next.kind === "row") {
			const row = find(`[id="${rowDomId(idPrefix, next.key)}"]`);
			(
				row?.querySelector<HTMLElement>('[data-sv-focus^="change:"] button') ??
				row?.querySelector<HTMLElement>("button") ??
				row
			)?.focus();
		} else if (next.kind === "title") {
			find('[data-sv-focus="section-title"]')?.focus();
		} else {
			find(`[data-sv-section="${next.id}"]`)?.focus();
		}
	});

	/** Leaving the section a form or a question is open in closes it (Back would hide it). A save on its way can't be left. */
	function leave(target: SectionId | undefined): boolean {
		if (holding === undefined || holding === target) return true;
		if (ui.saving) return false;
		if (ui.removing !== undefined) ui.onRemoveNo();
		else ui.onCancel();
		return true;
	}
	function go(next: Pending, section: SectionId | undefined): void {
		pending.current = next;
		setChosen(section);
		setPressed((n) => n + 1);
	}
	function choose(id: SectionId): void {
		if (leave(id)) go(wide ? { kind: "button", id } : { kind: "title" }, id);
	}
	function back(): void {
		if (open !== undefined && leave(undefined)) go({ kind: "button", id: open }, undefined);
	}
	function goToRow(key: string): void {
		const row = rows.find((r) => r.key === key);
		if (row === undefined) return;
		const target = sectionOf(row);
		if (leave(target)) go({ kind: "row", key }, target);
	}

	return (
		<section class="card sv-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.heading}</h2>
			{showList && <p class="sv-muted">{W.intro}</p>}
			<div tabIndex={-1} role="status" class="sv-notice-box" data-sv-focus="status">
				{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
			</div>
			{ui.stale && (
				<Banner tone="caution" title={W.staleTitle}>
					<p>{W.staleBody}</p>
					<Button onPress={ui.onRefresh}>{W.tryAgain}</Button>
				</Banner>
			)}
			{showList && missing.length > 0 && (
				<Banner tone="caution" title={W.missingTitle}>
					<p>{W.missingBody(view.missing)}</p>
					<ul class="sv-missing-links">
						{missing.map((row) => (
							<li key={row.key}>
								<a
									href={`#${rowDomId(idPrefix, row.key)}`}
									onClick={(event) => {
										event.preventDefault();
										goToRow(row.key);
									}}
								>
									{P.missingLinkLabel(row.label.toLowerCase())}
								</a>
							</li>
						))}
					</ul>
				</Banner>
			)}
			<div class="sv-layout">
				{showList && (
					<div class="sv-nav">
						<ListCounts
							countText={`${view.countText} ${view.todayText}${finding ? ` ${P.showing(shown, rows.length)}` : ""}`}
							problemText=""
						/>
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
							<ul class="sv-sections" aria-label={P.sectionsLabel}>
								{entries.map((entry) => (
									<SectionButton
										key={entry.id}
										entry={entry}
										current={wide && entry.id === open}
										onChoose={choose}
									/>
								))}
							</ul>
						)}
					</div>
				)}
				{openPlan !== undefined && (
					<SectionPane plan={openPlan} narrow={!wide} saving={ui.saving} onBack={back}>
						{sectionBody(openPlan, draw, visible)}
					</SectionPane>
				)}
			</div>
			{showList && view.otherText !== "" && <p class="sv-muted">{view.otherText}</p>}
		</section>
	);
}

/** What the settings editor is drawn from. */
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
	/** What the page knows about the sections (the bank connection's state, where to start); the editor alone has none. */
	readonly hints?: SectionHints;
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
	hints = {},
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
					hints={hints}
					root={root}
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
	hints,
}: {
	ctrl: ValuesController;
	bank?: ComponentChildren;
	risky?: ComponentChildren;
	hints?: SectionHints;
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
			{...(hints === undefined ? {} : { hints })}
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

/** The Settings editor for the admin: every key the app reads, in sections that open, with the value in force, what is scheduled, and a form to change one. */
export function ValuesEditor({
	source,
	bank,
	risky,
	hints,
}: {
	source: DataSource;
	bank?: ComponentChildren;
	risky?: ComponentChildren;
	hints?: SectionHints;
}) {
	const [ctrl] = useState(() => createValuesController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return <ValuesBody ctrl={ctrl} bank={bank} risky={risky} {...(hints === undefined ? {} : { hints })} />;
}
