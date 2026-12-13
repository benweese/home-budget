import { formatDay, runwayWords, type WhatIfSide, type WhatIfView as View } from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money, MoneyParts } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import {
	createWhatIfController,
	isFormKind,
	type Draft,
	type Errors,
	type FieldId,
	type FocusTarget,
	type FormKind,
	type Ready,
} from "./what-if-controller.ts";
import { chartDays, WhatIfChart } from "./WhatIfChart.tsx";
import { WHAT_IF_WORDS as W } from "./what-if-words.ts";

/** Everything the page shows besides the data, and what a press does. */
export interface WhatIfUi {
	readonly draft: Draft;
	readonly errors: Errors;
	readonly status: string;
	readonly focus: FocusTarget;
	readonly onKind: (kind: FormKind) => void;
	readonly onSet: <K extends keyof Draft>(key: K, value: Draft[K]) => void;
	readonly onAdd: () => void;
	readonly onRemove: (id: string) => void;
	readonly onClear: () => void;
}

const TONES: Record<View["tone"], BannerTone> = {
	same: "info",
	better: "good",
	worse: "bad",
	mixed: "caution",
};

/** The fields of the change being added, by kind. */
function Fields({ ready, ui, fieldId }: { ready: Ready; ui: WhatIfUi; fieldId: (field: FieldId) => string }) {
	const { draft: d, errors: e, onSet } = ui;
	const bill = (
		<SelectField
			id={fieldId("bill")}
			label={W.billLabel}
			value={d.billId}
			options={ready.bills.map((b) => ({ value: b.id, label: b.name }))}
			onChange={(v) => {
				onSet("billId", v);
			}}
			error={e.bill}
		/>
	);
	const day = (field: FieldId, label: string, key: "to" | "from" | "first" | "on", min?: string) => (
		<DateField
			id={fieldId(field)}
			label={label}
			value={d[key]}
			onInput={(v) => {
				onSet(key, v);
			}}
			{...(min === undefined ? {} : { min })}
			error={e[field]}
		/>
	);
	const direction = (
		<ChoiceField
			legend={W.directionLegend}
			value={d.direction}
			options={[
				{ value: "out", label: W.out },
				{ value: "in", label: W.in },
			]}
			onChange={(v) => {
				onSet("direction", v === "in" ? "in" : "out");
			}}
		/>
	);
	const name = (
		<TextField
			id={fieldId("label")}
			label={W.nameLabel}
			hint={W.nameHint}
			value={d.label}
			maxLength={40}
			autoComplete="off"
			onInput={(v) => {
				onSet("label", v);
			}}
			error={e.label}
		/>
	);
	const amount = (field: FieldId, label: string) => (
		<TextField
			id={fieldId(field)}
			label={label}
			hint={W.amountHint}
			value={d.amount}
			inputMode="decimal"
			autoComplete="off"
			onInput={(v) => {
				onSet("amount", v);
			}}
			error={e[field]}
		/>
	);
	switch (d.kind) {
		case "skip-bill":
			return (
				<>
					{ready.bills.length === 0 ? <p class="whatif-empty">{W.noBills}</p> : bill}
					<ChoiceField
						legend={W.whichLegend}
						value={d.which}
						options={[
							{ value: "next", label: W.whichNext },
							{ value: "all", label: W.whichAll },
						]}
						onChange={(v) => {
							onSet("which", v === "all" ? "all" : "next");
						}}
					/>
				</>
			);
		case "move-bill":
			return (
				<>
					{ready.bills.length === 0 ? <p class="whatif-empty">{W.noBills}</p> : bill}
					{day("to", W.moveTo, "to", ready.today)}
				</>
			);
		case "raise":
			return (
				<>
					<SelectField
						label={W.whoseLabel}
						value={d.whose}
						options={[
							{ value: "", label: W.everyone },
							...ready.people.map((p) => ({ value: p.id, label: p.name })),
						]}
						onChange={(v) => {
							onSet("whose", v);
						}}
					/>
					<ChoiceField
						legend={W.raiseLegend}
						value={d.raiseKind}
						options={[
							{ value: "percent", label: W.raisePercent },
							{ value: "amount", label: W.raiseAmount },
						]}
						onChange={(v) => {
							onSet("raiseKind", v === "amount" ? "amount" : "percent");
						}}
					/>
					{d.raiseKind === "percent" ? (
						<TextField
							id={fieldId("percent")}
							label={W.percentLabel}
							hint={W.percentHint}
							value={d.percent}
							inputMode="decimal"
							autoComplete="off"
							onInput={(v) => {
								onSet("percent", v);
							}}
							error={e.percent}
						/>
					) : (
						amount("raise-amount", W.raiseAmountLabel)
					)}
					{day("from", W.fromLabel, "from")}
				</>
			);
		case "job-loss":
			return (
				<>
					{ready.people.length === 0 ? (
						<p class="whatif-empty">{W.noPeople}</p>
					) : (
						<SelectField
							id={fieldId("person")}
							label={W.personLabel}
							value={d.personId}
							options={ready.people.map((p) => ({ value: p.id, label: p.name }))}
							onChange={(v) => {
								onSet("personId", v);
							}}
							error={e.person}
						/>
					)}
					{day("from", W.stopsLabel, "from")}
				</>
			);
		case "new-recurring":
			return (
				<>
					{name}
					{direction}
					{amount("amount", W.amountLabel)}
					<SelectField
						label={W.everyLabel}
						value={d.every}
						options={W.every}
						onChange={(v) => {
							onSet("every", v === "week" ? "week" : v === "2 weeks" ? "2 weeks" : "month");
						}}
					/>
					{day("first", W.firstLabel, "first")}
				</>
			);
		case "one-off":
			return (
				<>
					{name}
					{direction}
					{amount("amount", W.amountLabel)}
					{day("on", W.onLabel, "on", ready.today)}
				</>
			);
	}
}

/** The facts side by side: now, and with the changes. */
function Facts({ view }: { view: View }) {
	const side = (s: WhatIfSide): ComponentChildren[] => [
		<MoneyParts parts={[{ cents: s.lowest.cents }, ` ${W.on(formatDay(s.lowest.date))}`]} />,
		s.firstNegative === undefined ? W.none : formatDay(s.firstNegative),
		String(s.daysBelowZero),
		<Money cents={s.endCents} />,
		runwayWords(s.runway),
	];
	const labels = [W.lowest, W.firstBelow, W.daysBelow, W.lastBalance(formatDay(view.last)), W.runway];
	const now = side(view.baseline);
	const changed = side(view.scenario);
	return (
		<table class="whatif-facts">
			<caption class="visually-hidden">{W.factsCaption}</caption>
			<thead>
				<tr>
					<th scope="col">{W.factsFact}</th>
					<th scope="col">{W.factsNow}</th>
					<th scope="col">{W.factsWith}</th>
				</tr>
			</thead>
			<tbody>
				{labels.map((label, i) => (
					<tr key={label}>
						<th scope="row">{label}</th>
						<td>{now.at(i)}</td>
						<td>{changed.at(i)}</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}

/**
 * The page below its heading, from plain props (so `/gallery` and the tests show every state): the list of changes, the form to add
 * one, and what the changes do.
 */
export function WhatIfView({ ready, view, ui }: { ready: Ready; view: View; ui: WhatIfUi }) {
	const root = useRef<HTMLDivElement>(null);
	// Field ids are made per view, so the gallery's many views never share one (a label points at its own field).
	const uid = useId();
	const fieldId = (field: FieldId): string => `${uid}-${field}`;
	const changesId = useId();
	const formId = useId();
	const resultId = useId();
	const changesLabel = useLabelledBy(changesId);
	const formLabel = useLabelledBy(formId);
	const resultLabel = useLabelledBy(resultId);
	// Focus moves when the controller says so: not on first draw (seq 0).
	useLayoutEffect(() => {
		if (ui.focus.seq === 0 || ui.focus.id === "none") return;
		const target =
			ui.focus.id === "status"
				? root.current?.querySelector<HTMLElement>('[data-whatif-focus="status"]')
				: root.current?.querySelector<HTMLElement>(`[id="${fieldId(ui.focus.id)}"]`);
		target?.focus();
	}, [ui.focus]);
	const unavailable =
		(ui.draft.kind === "skip-bill" || ui.draft.kind === "move-bill") && ready.bills.length === 0
			? W.noBills
			: ui.draft.kind === "job-loss" && ready.people.length === 0
				? W.noPeople
				: undefined;
	return (
		<div ref={root} class="whatif-body">
			<p class="whatif-intro">{W.intro}</p>
			<section class="card whatif-card" aria-labelledby={changesLabel}>
				<h2 id={changesId}>{W.changesTitle}</h2>
				<div tabIndex={-1} role="status" class="whatif-status" data-whatif-focus="status">
					{ui.status}
				</div>
				{view.items.length === 0 ? (
					<p class="whatif-empty">{W.noChanges}</p>
				) : (
					<ul class="whatif-items">
						{view.items.map((item) => (
							<li key={item.id} class="whatif-item">
								<div class="whatif-item-words">
									<p class="whatif-item-label">{item.label}</p>
									<p class="whatif-item-effect">
										{!item.applied && <Icon name="info" />}
										{item.effect}
									</p>
								</div>
								<Button
									variant="secondary"
									label={W.removeLabel(item.label)}
									onPress={() => {
										ui.onRemove(item.id);
									}}
								>
									{W.remove}
								</Button>
							</li>
						))}
					</ul>
				)}
				{view.notes.map((note) => (
					<p key={note} class="whatif-empty">
						{note}
					</p>
				))}
				{view.items.length > 1 && (
					<div class="whatif-actions">
						<Button variant="secondary" onPress={ui.onClear}>
							{W.clearAll}
						</Button>
					</div>
				)}
			</section>
			<section class="card card--form whatif-card" aria-labelledby={formLabel}>
				<h2 id={formId}>{W.formTitle}</h2>
				<form
					class="whatif-form"
					noValidate
					onSubmit={(event) => {
						event.preventDefault();
						ui.onAdd();
					}}
				>
					<SelectField
						id={fieldId("kind")}
						label={W.kindLabel}
						value={ui.draft.kind}
						options={W.kinds}
						onChange={(v) => {
							if (isFormKind(v)) ui.onKind(v);
						}}
						error={ui.errors.kind}
					/>
					<Fields ready={ready} ui={ui} fieldId={fieldId} />
					<div class="whatif-actions">
						<Button submit {...(unavailable === undefined ? {} : { unavailableReason: unavailable })}>
							{W.add}
						</Button>
					</div>
				</form>
			</section>
			<section class="card whatif-card" aria-labelledby={resultLabel}>
				<h2 id={resultId}>{W.resultTitle}</h2>
				<Banner tone={TONES[view.tone]} title={view.headline} />
				{view.lines.length > 0 && (
					<ul class="whatif-lines">
						{view.lines.map((line) => (
							<li key={line.text}>
								<MoneyParts parts={line.parts} />
							</li>
						))}
					</ul>
				)}
				<Facts view={view} />
				<h3>{W.chartTitle}</h3>
				<WhatIfChart
					points={view.points}
					lowNow={view.baseline.lowest.cents}
					lowWith={view.scenario.lowest.cents}
				/>
				<p class="whatif-range">
					{chartDays(view.points)}. {W.zeroNote}
				</p>
				<ul class="whatif-legend">
					<li>
						<svg class="whatif-swatch" viewBox="0 0 32 8" aria-hidden="true" focusable="false">
							<line class="whatif-line whatif-line--now" x1="0" x2="32" y1="4" y2="4" />
						</svg>
						{W.legendNow}
					</li>
					<li>
						<svg class="whatif-swatch" viewBox="0 0 32 8" aria-hidden="true" focusable="false">
							<line class="whatif-line whatif-line--with" x1="0" x2="32" y1="4" y2="4" />
						</svg>
						{W.legendWith}
					</li>
				</ul>
				<details class="whatif-numbers">
					<summary>{W.numbers}</summary>
					<table class="whatif-table">
						<caption>{W.numbersCaption}</caption>
						<thead>
							<tr>
								<th scope="col">{W.day}</th>
								<th scope="col">{W.factsNow}</th>
								<th scope="col">{W.factsWith}</th>
							</tr>
						</thead>
						<tbody>
							{view.points.map((p) => (
								<tr key={p.date}>
									<th scope="row">{formatDay(p.date)}</th>
									<td>
										<Money cents={p.baselineCents} />
									</td>
									<td>
										<Money cents={p.scenarioCents} />
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</details>
			</section>
		</div>
	);
}

/**
 * What if: both people use it. It reads Partner's snapshot (the same forecast "Can I spend this?" reads), lets a person try changes
 * to it and shows the balance line move. Nothing is written anywhere, and the changes are gone when the page is.
 */
export function WhatIfPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createWhatIfController(source));
	useEffect(() => {
		void ctrl.open();
	}, [ctrl]);
	const state = ctrl.load.value;
	const view = ctrl.view.value;
	return (
		<div class="whatif">
			<h1 class="page-title">{W.title}</h1>
			{state.kind === "ready" && view !== undefined ? (
				<WhatIfView
					ready={state.ready}
					view={view}
					ui={{
						draft: ctrl.draft.value,
						errors: ctrl.errors.value,
						status: ctrl.status.value,
						focus: ctrl.focus.value,
						onKind: (kind) => {
							ctrl.setKind(kind);
						},
						onSet: (key, value) => {
							ctrl.set(key, value);
						},
						onAdd: () => {
							ctrl.add();
						},
						onRemove: (id) => {
							ctrl.remove(id);
						},
						onClear: () => {
							ctrl.clear();
						},
					}}
				/>
			) : (
				<LoadStatus
					state={state.kind === "ready" ? "loading" : state.kind}
					title={W.loadError}
					message={W.loadErrorBody}
					onRetry={() => {
						void ctrl.open();
					}}
				/>
			)}
		</div>
	);
}
