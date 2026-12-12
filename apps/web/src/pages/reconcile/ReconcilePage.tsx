import {
	AUDIT_AREA_LABELS,
	DROP_CONFIRM,
	HISTORY_PAGE,
	type AuditFilter,
	type AuditHistoryView,
	type ReconcilePerson,
	type UndoView,
	type ItemGroup,
	type ItemView,
	type LastRunView,
	type PullRow,
	type ReconcileAction,
	type ReconcilePageView,
	type RunRow,
} from "@home-budget/core";
import { pullNowButton } from "@home-budget/core/wire";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AvatarName } from "../../components/Avatar.tsx";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import { HEADER_ONE_ROW, useMatchMedia } from "../../use-match-media.ts";
import {
	createReconcileController,
	type ActivityState,
	type FocusTarget,
	type Notice,
	type ReconcileController,
	type UndoStep,
} from "./reconcile-controller.ts";

/** Everything the page's pieces need besides the view: what is on its way, what to say, and what a press does. */
export interface ReconcileUi {
	/** The item and button whose answer is on its way. */
	readonly pressed: { readonly itemId: string; readonly action: ReconcileAction } | undefined;
	/** The item asking "Drop this?" before it goes through. */
	readonly confirming: string | undefined;
	readonly notice: Notice | undefined;
	/** What the last "Pull now" said: shown right under the button. */
	readonly pullNotice: Notice | undefined;
	/** "Pull now" was pressed and its answer is on its way. */
	readonly pulling: boolean;
	readonly onPullNow: () => void;
	/** The rows shown may be out of date (the list couldn't be read again after a press). */
	readonly stale: boolean;
	readonly onPress: (itemId: string, action: ReconcileAction, confirmed?: boolean) => void;
	readonly onCancelConfirm: (itemId: string) => void;
	readonly onFilter: (value: string) => void;
	readonly onShowMore: () => void;
	readonly onRefresh: () => void;
	/** "Undo the last reconcile": where the press is, what it said, and its three buttons. */
	readonly undo: {
		readonly step: UndoStep;
		readonly notice: Notice | undefined;
		readonly onAsk: () => void;
		readonly onConfirm: () => void;
		readonly onCancel: () => void;
	};
	/** The change history: closed, loading, failed or read, with its filter and buttons. */
	readonly activity: {
		readonly state: ActivityState;
		readonly view: AuditHistoryView | undefined;
		readonly people: readonly ReconcilePerson[];
		readonly onOpen: () => void;
		readonly onFilter: (value: string) => void;
		readonly onMore: () => void;
		readonly onRetry: () => void;
	};
}

/** What the Reconcile status box says about the last press. It exists before its words, so they are announced. */
function NoticeBanner({ notice }: { notice: Notice }) {
	switch (notice.kind) {
		case "working":
			return <p class="rec-working">{notice.text}</p>;
		case "done":
			return <Banner tone="good" title={notice.text} />;
		case "refused":
			return <Banner tone="caution" title={notice.text} />;
		case "problem":
			return (
				<Banner tone="bad" title="Nothing changed">
					<p>{notice.text}</p>
				</Banner>
			);
	}
}

function LastRun({ last }: { last: LastRunView }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card rec-last" aria-labelledby={labelledBy}>
			<h2 id={titleId}>Last run</h2>
			<p class={`rec-outcome rec-outcome--${last.tone}`}>
				<Icon name={last.icon} />
				<span>
					<strong>{last.modeLabel}</strong>, {last.whenText}. {last.outcomeText}
				</span>
			</p>
			{last.reasonText !== null && <p class="rec-reason">{last.reasonText}</p>}
			<p class="rec-balance">{last.balanceText}</p>
			<dl class="rec-counts">
				{last.counts.map((count) => (
					<div key={count.label} class="rec-count">
						<dt>{count.label}</dt>
						<dd class="hb-amount">{count.value}</dd>
					</div>
				))}
			</dl>
		</section>
	);
}

function Item({ item, ui }: { item: ItemView; ui: ReconcileUi }) {
	const questionId = useId();
	const busy = ui.pressed !== undefined || ui.pulling;
	return (
		<li class="rec-item" tabIndex={-1} data-rec-focus={item.id}>
			<p class="rec-item-main">
				<span class="rec-item-label">{item.label}</span>
				<span class="rec-item-amount">
					<Money cents={item.amountCents} flow />
				</span>
			</p>
			<p class="rec-item-meta">
				{item.dayText}
				<span aria-hidden="true"> · </span>
				{item.ageText}
			</p>
			{item.amounts === undefined ? (
				<p>{item.reason}</p>
			) : (
				<dl class="rec-amounts">
					<div>
						<dt>Bank's amount</dt>
						<dd>
							<Money cents={item.amounts.nowCents} flow />
						</dd>
					</div>
					<div>
						<dt>It was</dt>
						<dd>
							<Money cents={item.amounts.wasCents} flow />
						</dd>
					</div>
				</dl>
			)}
			{item.addedBy !== undefined && (
				<p class="rec-item-meta">
					<span>Added by </span>
					<AvatarName person={item.addedBy} />
				</p>
			)}
			{ui.confirming === item.id ? (
				<div class="rec-confirm" role="group" aria-labelledby={questionId}>
					<p id={questionId}>{DROP_CONFIRM.question}</p>
					<div class="rec-actions">
						<Button
							label={`${DROP_CONFIRM.yes}: ${item.label}, ${item.dayText}`}
							busy={busy}
							onPress={() => {
								ui.onPress(item.id, "drop", true);
							}}
						>
							{DROP_CONFIRM.yes}
						</Button>
						<span data-rec-focus={`${item.id}#no`} class="rec-no">
							<Button
								variant="secondary"
								label={`${DROP_CONFIRM.no}: ${item.label}, ${item.dayText}`}
								onPress={() => {
									ui.onCancelConfirm(item.id);
								}}
							>
								{DROP_CONFIRM.no}
							</Button>
						</span>
					</div>
				</div>
			) : (
				item.actions.length > 0 && (
					<div class="rec-actions">
						{item.actions.map((a) => (
							<Button
								key={a.action}
								variant="secondary"
								busy={busy}
								label={a.name}
								onPress={() => {
									ui.onPress(item.id, a.action);
								}}
							>
								{a.label}
							</Button>
						))}
					</div>
				)
			)}
		</li>
	);
}

function Group({ group, ui }: { group: ItemGroup; ui: ReconcileUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="rec-group" aria-labelledby={labelledBy}>
			<h3 id={titleId}>
				{group.heading} <span class="rec-group-count">({group.items.length})</span>
			</h3>
			<p class="rec-group-intro">{group.intro}</p>
			<ul class="rec-items">
				{group.items.map((item) => (
					<Item key={item.id} item={item} ui={ui} />
				))}
			</ul>
		</section>
	);
}

/** Needs you: the status box first (it exists before any words), then the groups or "Nothing needs you." */
function Needs({ view, ui }: { view: ReconcilePageView; ui: ReconcileUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const { needs } = view;
	return (
		<section class="card rec-needs" aria-labelledby={labelledBy}>
			<h2 id={titleId}>Needs you</h2>
			<p class="rec-needs-count">{needs.text}</p>
			<div tabIndex={-1} role="status" class="rec-status" data-rec-focus="status">
				{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
				{ui.stale && (
					<Banner tone="bad" title="Couldn't update the list">
						<p>The list below may be out of date.</p>
						<Button onPress={ui.onRefresh}>Try again</Button>
					</Banner>
				)}
			</div>
			{needs.note !== undefined && <p class="rec-needs-note">{needs.note}</p>}
			{needs.groups.map((group) => (
				<Group key={group.kind} group={group} ui={ui} />
			))}
		</section>
	);
}

/** For your information: entries with no button. Listed to read, never counted as needing the admin. */
function Info({ view, ui }: { view: ReconcilePageView; ui: ReconcileUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const { info } = view;
	return (
		<section class="card rec-info" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{info.heading}</h2>
			<p class="rec-info-intro">
				These have no button: nothing to press here. They don't count as needing you.
			</p>
			{info.groups.map((group) => (
				<Group key={group.kind} group={group} ui={ui} />
			))}
		</section>
	);
}

function RunItem({ row }: { row: RunRow }) {
	return (
		<li class="rec-run">
			<p class="rec-run-main">
				<span class="rec-run-when">{row.whenText}</span>
				<span class={`rec-tag${row.dryRun ? " rec-tag--dry" : ""}`}>{row.modeLabel}</span>
				<span class={row.failed ? "rec-run-failed" : undefined}>
					{row.failed && <Icon name="alert" />}
					{row.outcomeText}
				</span>
			</p>
			{row.reasonText !== null && <p class="rec-run-summary">{row.reasonText}</p>}
			<p class="rec-run-summary">{row.summary}</p>
			<p class="rec-run-summary">{row.balanceText}</p>
			{row.undoneText !== null && <p class="rec-run-summary rec-run-undone">{row.undoneText}</p>}
		</li>
	);
}

/** One line per account per pull: a real table, so a screen reader can read it by column. */
function Pulls({ pulls, emptyText }: { pulls: readonly PullRow[]; emptyText: string | undefined }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<div class="rec-pulls">
			<h3 id={titleId}>Bank pulls</h3>
			{pulls.length === 0 ? (
				<p>{emptyText}</p>
			) : (
				<div class="rec-table-wrap" role="region" aria-labelledby={labelledBy} tabIndex={0}>
					<table class="rec-table">
						<caption class="visually-hidden">
							Bank pulls, newest first: one line for each account in each pull
						</caption>
						<thead>
							<tr>
								<th scope="col">When</th>
								<th scope="col">Account</th>
								<th scope="col">Result</th>
								<th scope="col">Items</th>
								<th scope="col">Pending</th>
								<th scope="col">Bank updated</th>
							</tr>
						</thead>
						<tbody>
							{pulls.map((pull) => (
								<tr key={pull.id}>
									<th scope="row">{pull.whenText}</th>
									<td>{pull.accountText}</td>
									<td class={pull.failed ? "rec-run-failed" : undefined}>
										{pull.failed && <Icon name="alert" />}
										{pull.resultText}
									</td>
									<td>{pull.itemsText}</td>
									<td>{pull.pendingText}</td>
									<td>{pull.bankUpdatedText}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</div>
	);
}

/**
 * The run history and the bank pulls. From 40rem it is a card with a heading. On a phone it is folded behind one native
 * disclosure (closed): the last run and Pull now lead the page, and everything older is one press away.
 */
function History({ view, ui }: { view: ReconcilePageView; ui: ReconcileUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const phone = !useMatchMedia(HEADER_ONE_ROW);
	const { history } = view;
	const body = (
		<>
			<p class="rec-intro">Every run and every bank pull, newest first. Nothing is deleted.</p>
			<ChoiceField
				legend="Show runs"
				value={history.filter}
				options={history.filters.map((f) => ({ value: f.value, label: `${f.label} (${String(f.count)})` }))}
				onChange={ui.onFilter}
			/>
			<p role="status" class="rec-filter-status">
				{history.statusText}
			</p>
			{history.rows.length === 0 ? (
				<p>{history.emptyText}</p>
			) : (
				<ol class="rec-runs">
					{history.rows.map((row) => (
						<RunItem key={row.id} row={row} />
					))}
				</ol>
			)}
			{history.total > HISTORY_PAGE && (
				// Stays on the page (and in focus) after the last runs are shown, then says why it can't do more.
				<div class="rec-more">
					<Button
						variant="secondary"
						onPress={ui.onShowMore}
						{...(history.hasMore ? {} : { unavailableReason: "All runs are shown." })}
					>
						Show more
					</Button>
				</div>
			)}
			<Pulls pulls={history.pulls} emptyText={history.pullsEmptyText} />
		</>
	);
	if (phone) {
		const runs = history.filters.find((f) => f.value === "all")?.count ?? 0;
		return (
			<details class="card rec-history rec-history--fold">
				<summary>{`History: every run and bank pull (${String(runs)} ${runs === 1 ? "run" : "runs"})`}</summary>
				<div role="group" aria-label="History">
					{body}
				</div>
			</details>
		);
	}
	return (
		<section class="card rec-history" aria-labelledby={labelledBy}>
			<h2 id={titleId}>History</h2>
			{body}
		</section>
	);
}

/**
 * "Undo the last reconcile" (MR-250). Only an admin is ever shown this page. Nothing here is a bare destructive press: the button
 * asks first, in plain words, what will be taken back and what will be left alone, with "No, keep it" as the place focus lands.
 * The status box exists before its words, so the answer is announced.
 */
function UndoCard({ undo, ui }: { undo: UndoView; ui: ReconcileUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const questionId = useId();
	const { step } = ui.undo;
	const busy = step === "working" || ui.pulling || ui.pressed !== undefined;
	return (
		<section class="card rec-undo" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{undo.heading}</h2>
			<p class="rec-undo-summary">{undo.summary}</p>
			{undo.confirm !== undefined && step === "idle" && (
				<span data-rec-focus="undo-ask" class="rec-undo-ask">
					<Button variant="secondary" busy={busy} onPress={ui.undo.onAsk}>
						{undo.buttonLabel ?? undo.confirm.question}
					</Button>
				</span>
			)}
			{undo.confirm !== undefined && step !== "idle" && (
				<div class="rec-confirm" role="group" aria-labelledby={questionId}>
					<p id={questionId} class="rec-undo-question">
						{undo.confirm.question}
					</p>
					<ul class="rec-undo-details">
						{undo.confirm.details.map((line) => (
							<li key={line}>{line}</li>
						))}
					</ul>
					<div class="rec-actions">
						<Button
							label={`${undo.confirm.yes}: the last reconcile`}
							busy={step === "working"}
							onPress={ui.undo.onConfirm}
						>
							{undo.confirm.yes}
						</Button>
						<span data-rec-focus="undo-no" class="rec-no">
							<Button variant="secondary" busy={step === "working"} onPress={ui.undo.onCancel}>
								{undo.confirm.no}
							</Button>
						</span>
					</div>
				</div>
			)}
			<div tabIndex={-1} role="status" class="rec-undo-status" data-rec-focus="undo-status">
				{ui.undo.notice !== undefined && <NoticeBanner notice={ui.undo.notice} />}
			</div>
		</section>
	);
}

function ActivityRow({
	row,
	people,
}: {
	row: AuditHistoryView["rows"][number];
	people: readonly ReconcilePerson[];
}) {
	const person = row.actor === null ? undefined : people.find((p) => p.id === row.actor);
	return (
		<li class="rec-activity-row">
			<p class="rec-activity-main">
				{person === undefined ? (
					<strong>{row.actorLabel}</strong>
				) : (
					<strong>
						<AvatarName person={person} />
					</strong>
				)}{" "}
				<span>{row.what}</span>
			</p>
			<p class="rec-activity-meta">
				{row.whenText}
				<span aria-hidden="true"> · </span>
				{row.areaLabel}
			</p>
		</li>
	);
}

/**
 * The change history (MR-251): who did what and when, by area, a page at a time. Read only, and it holds no amounts, notes or
 * names of anything: each line says that something of a kind changed. It is read the first time it is opened. From 40rem it is a
 * card with a heading; on a phone it is folded behind a native disclosure, like the run history.
 */
function Activity({ ui }: { ui: ReconcileUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const phone = !useMatchMedia(HEADER_ONE_ROW);
	const { state, view, people } = ui.activity;
	// On a wide screen the section is always open, so it reads at once; on a phone it reads when the fold is opened.
	useEffect(() => {
		if (!phone) ui.activity.onOpen();
	}, [phone]);
	const body = (
		<>
			<p class="rec-intro">
				Who changed what, and when, newest first. It says that something changed, never what it was changed
				to.
			</p>
			<ChoiceField
				legend="Show changes in"
				value={view?.filter ?? "all"}
				options={(Object.keys(AUDIT_AREA_LABELS) as AuditFilter[]).map((value) => ({
					value,
					label: AUDIT_AREA_LABELS[value],
				}))}
				onChange={ui.activity.onFilter}
			/>
			<div role="status" class="rec-filter-status">
				{state.kind === "loading" && "Loading…"}
				{view !== undefined && view.statusText}
			</div>
			{state.kind === "error" && (
				<Banner tone="bad" title="Couldn't load the change history">
					<p>{state.message}</p>
					<Button onPress={ui.activity.onRetry}>Try again</Button>
				</Banner>
			)}
			{view !== undefined &&
				(view.rows.length === 0 ? (
					<p>{view.emptyText}</p>
				) : (
					<ol class="rec-activity">
						{view.rows.map((row) => (
							<ActivityRow key={row.id} row={row} people={people} />
						))}
					</ol>
				))}
			{state.kind === "ready" && state.problem !== undefined && (
				<Banner tone="bad" title="Couldn't read more">
					<p>{state.problem}</p>
				</Banner>
			)}
			{view !== undefined && view.rows.length > 0 && (
				<div class="rec-more">
					<Button
						variant="secondary"
						busy={state.kind === "ready" && state.loadingMore}
						onPress={ui.activity.onMore}
						{...(view.hasMore ? {} : { unavailableReason: "All changes are shown." })}
					>
						Show more
					</Button>
				</div>
			)}
		</>
	);
	if (phone) {
		return (
			<details
				class="card rec-history--fold rec-activity-fold"
				onToggle={(event) => {
					if (event.currentTarget.open) ui.activity.onOpen();
				}}
			>
				<summary>Activity: who changed what</summary>
				<div role="group" aria-label="Activity">
					{body}
				</div>
			</details>
		);
	}
	return (
		<section class="card rec-activity-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>Activity</h2>
			{body}
		</section>
	);
}

function Ready({ view, ui }: { view: ReconcilePageView; ui: ReconcileUi }) {
	const noneId = useId();
	const noneLabelledBy = useLabelledBy(noneId);
	const pull = pullNowButton(view.mode);
	return (
		<>
			<div class="rec-top">
				<p class="rec-mode">
					<Icon name={view.modeWarning ? "alert" : "check"} />
					<span>{view.modeText}</span>
					<Button
						busy={ui.pulling || ui.pressed !== undefined}
						{...(pull.unavailableReason === undefined ? {} : { unavailableReason: pull.unavailableReason })}
						onPress={ui.onPullNow}
					>
						{pull.label}
					</Button>
				</p>
				{/* Right under the button, so a phone sees the answer where it pressed. It exists before its words, so they are announced. */}
				<div tabIndex={-1} role="status" class="rec-pull-status" data-rec-focus="pull-status">
					{ui.pullNotice !== undefined && <NoticeBanner notice={ui.pullNotice} />}
				</div>
			</div>
			{view.lastRun === undefined ? (
				<section class="card rec-none" aria-labelledby={noneLabelledBy}>
					<h2 id={noneId}>Last run</h2>
					<p>{view.noRunsText}</p>
				</section>
			) : (
				<LastRun last={view.lastRun} />
			)}
			<UndoCard undo={view.undo} ui={ui} />
			<Needs view={view} ui={ui} />
			{view.info.count > 0 && <Info view={view} ui={ui} />}
			<History view={view} ui={ui} />
			<Activity ui={ui} />
		</>
	);
}

export interface ReconcileViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The page's words and rows; none until it has loaded. */
	readonly view: ReconcilePageView | undefined;
	readonly ui: ReconcileUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/**
 * The page below its heading, from plain props (so `/gallery` and the tests can show every state): the loading or error
 * box, then the last run, what needs the admin, and the history. Focus follows `focus`: to the status box after a press (it holds
 * the words), back to "Drop this?" when a drop didn't go through, and to "No, keep it" when Drop this? asks.
 */
export function ReconcileView({ state, message, view, ui, focus, onRetry }: ReconcileViewProps) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0 || root.current === null) return;
		const target = Array.from(root.current.querySelectorAll<HTMLElement>("[data-rec-focus]")).find(
			(el) => el.dataset["recFocus"] === focus.id,
		);
		if (target === undefined) return;
		// A status box takes focus itself (its Try again button, if any, is not where the words are).
		(focus.id === "status" || focus.id === "pull-status" || focus.id === "undo-status"
			? target
			: (target.querySelector<HTMLElement>("button") ?? target)
		).focus();
	}, [focus.id, focus.seq]);
	return (
		<div ref={root} class="rec-body">
			<LoadStatus state={state} title="Couldn't load the page" message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && <Ready view={view} ui={ui} />}
		</div>
	);
}

/** The view wired to the page's controller. */
export function ReconcileBody({ ctrl }: { ctrl: ReconcileController }) {
	const state = ctrl.load.value;
	const timeZone = state.kind === "ready" ? state.snapshot.timeZone : "UTC";
	return (
		<ReconcileView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={state.kind === "ready" ? ctrl.view(state.snapshot) : undefined}
			focus={ctrl.focusTarget.value}
			ui={{
				pressed: ctrl.pressed.value,
				confirming: ctrl.confirming.value,
				notice: ctrl.notice.value,
				pullNotice: ctrl.pullNotice.value,
				pulling: ctrl.pulling.value,
				onPullNow: () => {
					void ctrl.pullNow();
				},
				stale: ctrl.staleList.value,
				onPress: (itemId, action, confirmed) => {
					void ctrl.press(itemId, action, confirmed);
				},
				onCancelConfirm: ctrl.cancelConfirm,
				onFilter: ctrl.setFilter,
				onShowMore: ctrl.showMore,
				onRefresh: () => {
					void ctrl.refresh();
				},
				undo: {
					step: ctrl.undoStep.value,
					notice: ctrl.undoNotice.value,
					onAsk: ctrl.askUndo,
					onConfirm: () => {
						void ctrl.confirmUndo();
					},
					onCancel: ctrl.cancelUndo,
				},
				activity: {
					state: ctrl.activity.value,
					view: ctrl.activityView(timeZone),
					people: state.kind === "ready" ? state.snapshot.people : [],
					onOpen: ctrl.openActivity,
					onFilter: ctrl.setActivityFilter,
					onMore: ctrl.moreActivity,
					onRetry: ctrl.retryActivity,
				},
			}}
			onRetry={() => {
				void ctrl.start();
			}}
		/>
	);
}

/**
 * The Reconcile page: the last run, what needs the admin (with the buttons), the run history with its filter, and the
 * bank pulls. Admin only: anyone else gets a plain "not for you" note and nothing of the page. It reads and writes only
 * through the `source` it is given.
 */
export function ReconcilePage({ role, source }: { role: Role; source: DataSource }) {
	if (role !== "admin") {
		return (
			<div class="route-note">
				<h1 class="page-title">This page is for the admin</h1>
				<p>It isn't available to you. You can check a purchase on the Can I spend this? page.</p>
			</div>
		);
	}
	return <AdminReconcile source={source} />;
}

function AdminReconcile({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createReconcileController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="rec">
			<h1 class="page-title">Reconcile</h1>
			<ReconcileBody ctrl={ctrl} />
		</div>
	);
}
