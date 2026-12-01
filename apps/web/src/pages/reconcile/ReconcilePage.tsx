import {
	DROP_CONFIRM,
	type ItemGroup,
	type ItemView,
	type LastRunView,
	type PullRow,
	type ReconcileAction,
	type ReconcilePageView,
	type RunRow,
} from "@home-budget/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppLink } from "../../components/AppLink.tsx";
import { AvatarName } from "../../components/Avatar.tsx";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
import {
	createReconcileController,
	type FocusTarget,
	type Notice,
	type ReconcileController,
} from "./reconcile-controller.ts";

/** Everything the page's pieces need besides the view: what is on its way, what to say, and what a press does. */
export interface ReconcileUi {
	/** The item and button whose answer is on its way. */
	readonly pressed: { readonly itemId: string; readonly action: ReconcileAction } | undefined;
	/** The item asking "Drop this?" before it goes through. */
	readonly confirming: string | undefined;
	readonly notice: Notice | undefined;
	/** The rows shown may be out of date (the list couldn't be read again after a press). */
	readonly stale: boolean;
	readonly onPress: (itemId: string, action: ReconcileAction, confirmed?: boolean) => void;
	readonly onCancelConfirm: (itemId: string) => void;
	readonly onFilter: (value: string) => void;
	readonly onRefresh: () => void;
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
	return (
		<section class="card rec-last" aria-labelledby={titleId}>
			<h2 id={titleId}>Last run</h2>
			<p class={`rec-outcome rec-outcome--${last.tone}`}>
				<Icon name={last.icon} />
				<span>
					<strong>{last.modeLabel}</strong>, {last.whenText}. {last.outcomeText}
				</span>
			</p>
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
	const busy = ui.pressed !== undefined;
	return (
		<li class="rec-item" tabIndex={-1} data-rec-focus={item.id}>
			<p class="rec-item-main">
				<span class="rec-item-label">{item.label}</span>
				<span class="rec-item-amount hb-amount">{item.amountText}</span>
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
						<dd class="hb-amount">{item.amounts.nowText}</dd>
					</div>
					<div>
						<dt>It was</dt>
						<dd class="hb-amount">{item.amounts.wasText}</dd>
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
	return (
		<section class="rec-group" aria-labelledby={titleId}>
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
	const { needs } = view;
	return (
		<section class="card rec-needs" aria-labelledby={titleId}>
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
			{view.modeWarning && needs.count > 0 && (
				<p class="rec-needs-note">These come from the last live run: a dry run writes nothing.</p>
			)}
			{needs.groups.map((group) => (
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
			<p class="rec-run-summary">{row.summary}</p>
			<p class="rec-run-summary">{row.balanceText}</p>
		</li>
	);
}

/** One line per account per pull: a real table, so a screen reader can read it by column. */
function Pulls({ pulls, emptyText }: { pulls: readonly PullRow[]; emptyText: string | undefined }) {
	const titleId = useId();
	return (
		<div class="rec-pulls">
			<h3 id={titleId}>Bank pulls</h3>
			{pulls.length === 0 ? (
				<p>{emptyText}</p>
			) : (
				<div class="rec-table-wrap" role="region" aria-labelledby={titleId} tabIndex={0}>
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

function History({ view, ui }: { view: ReconcilePageView; ui: ReconcileUi }) {
	const titleId = useId();
	const { history } = view;
	const shown = history.rows.length;
	const total = history.filters.find((f) => f.value === "all")?.count ?? 0;
	return (
		<section class="card rec-history" aria-labelledby={titleId}>
			<h2 id={titleId}>History</h2>
			<p class="rec-intro">Every run and every bank pull, newest first. Nothing is deleted.</p>
			<ChoiceField
				legend="Show"
				value={history.filter}
				options={history.filters.map((f) => ({ value: f.value, label: `${f.label} (${String(f.count)})` }))}
				onChange={ui.onFilter}
			/>
			<p role="status" class="rec-filter-status">
				{total === 0 ? "" : `Showing ${String(shown)} of ${String(total)} runs.`}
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
			<Pulls pulls={history.pulls} emptyText={history.pullsEmptyText} />
		</section>
	);
}

function Ready({ view, ui }: { view: ReconcilePageView; ui: ReconcileUi }) {
	const noneId = useId();
	return (
		<>
			<p class="rec-mode">
				<Icon name={view.modeWarning ? "alert" : "check"} />
				<span>{view.modeText}</span>
			</p>
			{view.lastRun === undefined ? (
				<section class="card rec-none" aria-labelledby={noneId}>
					<h2 id={noneId}>Last run</h2>
					<p>{view.noRunsText}</p>
				</section>
			) : (
				<LastRun last={view.lastRun} />
			)}
			<Needs view={view} ui={ui} />
			<History view={view} ui={ui} />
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
 * box, then the last run, what needs the admin, and the history. Focus follows `focus`: to the next item's first button once
 * an item is gone, to "No, keep it" when Drop this? asks, or to the status box.
 */
export function ReconcileView({ state, message, view, ui, focus, onRetry }: ReconcileViewProps) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0 || root.current === null) return;
		const target = Array.from(root.current.querySelectorAll<HTMLElement>("[data-rec-focus]")).find(
			(el) => el.dataset["recFocus"] === focus.id,
		);
		if (target === undefined) return;
		// The status box takes focus itself (its Try again button, if any, is not where the words are).
		(focus.id === "status" ? target : (target.querySelector<HTMLElement>("button") ?? target)).focus();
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
				stale: ctrl.staleList.value,
				onPress: (itemId, action, confirmed) => {
					void ctrl.press(itemId, action, confirmed);
				},
				onCancelConfirm: ctrl.cancelConfirm,
				onFilter: ctrl.setFilter,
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
				<AppLink href={PATHS.spend} class="hb-footer-link">
					Open Can I spend this?
				</AppLink>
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
			<AppLink href={PATHS.dashboard} class="hb-footer-link">
				Back to the dashboard
			</AppLink>
			<ReconcileBody ctrl={ctrl} />
		</div>
	);
}
