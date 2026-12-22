import type { CategoryRowView, ChristmasPageView, GiftRowView } from "@home-budget/core";
import { CHRISTMAS_BUYERS, buyerLabel } from "@home-budget/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { Chip } from "../../components/Chip.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import {
	createChristmasController,
	type BudgetForm,
	type ChristmasController,
	type ChristmasForm,
	type FocusTarget,
	type Notice,
} from "./christmas-controller.ts";
import { CHRISTMAS_WORDS as W } from "./christmas-words.ts";

/** What the view shows besides the season, and what a press does. */
export interface ChristmasUi {
	readonly form: ChristmasForm | undefined;
	readonly budget: BudgetForm;
	readonly saving: boolean;
	readonly notice: Notice | undefined;
	readonly confirmingRemove: string | undefined;
	readonly removing: string | undefined;
	readonly toggling: string | undefined;
	readonly confirmingClose: boolean;
	readonly closing: boolean;
	readonly stale: boolean;
	readonly onYear: (year: number) => void;
	readonly onAdd: () => void;
	readonly onEdit: (id: string) => void;
	readonly onField: ChristmasController["setField"];
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onGoToField: (field: string) => void;
	readonly onToggle: (id: string, bought: boolean) => void;
	readonly onAskRemove: (id: string) => void;
	readonly onCancelRemove: (id: string) => void;
	readonly onRemove: (id: string) => void;
	readonly onBudgetBuyer: (value: string) => void;
	readonly onBudgetAmount: (value: string) => void;
	readonly onSaveBudget: () => void;
	readonly onAskClose: () => void;
	readonly onCancelClose: () => void;
	readonly onClose: () => void;
	readonly onRefresh: () => void;
}

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	refused: "caution",
	problem: "bad",
};

function NoticeBanner({ notice }: { notice: Notice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="christmas-working">{notice.title}</p>;
	return <Banner tone={tone} title={notice.title} />;
}

const BUYER_OPTIONS = CHRISTMAS_BUYERS.map((buyer) => ({ value: buyer, label: buyerLabel(buyer) }));

function GiftFormView({ ui, view }: { ui: ChristmasUi; view: ChristmasPageView }) {
	const form = ui.form;
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (form === undefined) return null;
	const { input, errors } = form;
	const editing = input.id !== undefined;
	const idOf = (field: string): string => `${titleId}-${field}`;
	const items = (
		["recipient", "item", "planned", "buyer", "fund", "date", "actual", "note"] as const
	).flatMap((field) => {
		const message = errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	return (
		<section class="card card--form christmas-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-christmas-focus="form-heading">
				{editing ? W.editHeading : W.addHeading}
			</h2>
			<form
				class="christmas-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSave();
				}}
			>
				<ErrorSummary
					level={3}
					items={items}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-christmas-focus": "summary" }}
				/>
				<div data-christmas-focus="field:recipient">
					<TextField
						id={idOf("recipient")}
						label={W.recipient}
						hint={W.recipientHint}
						value={input.recipient}
						maxLength={60}
						error={errors.recipient}
						onInput={(value) => {
							ui.onField("recipient", value);
						}}
					/>
				</div>
				<div data-christmas-focus="field:item">
					<TextField
						id={idOf("item")}
						label={W.item}
						hint={W.itemHint}
						value={input.item}
						maxLength={120}
						error={errors.item}
						onInput={(value) => {
							ui.onField("item", value);
						}}
					/>
				</div>
				<div data-christmas-focus="field:planned">
					<TextField
						id={idOf("planned")}
						label={W.plannedPrice}
						hint={W.plannedPriceHint}
						value={input.plannedText}
						inputMode="decimal"
						error={errors.planned}
						onInput={(value) => {
							ui.onField("plannedText", value);
						}}
					/>
				</div>
				<div data-christmas-focus="field:buyer">
					<SelectField
						id={idOf("buyer")}
						label={W.buyer}
						value={input.buyer}
						options={[{ value: "", label: W.buyerPick }, ...BUYER_OPTIONS]}
						error={errors.buyer}
						onChange={(value) => {
							ui.onField("buyer", CHRISTMAS_BUYERS.find((b) => b === value) ?? "");
						}}
					/>
				</div>
				{input.buyer === "fund" && (
					<div data-christmas-focus="field:fund">
						<SelectField
							id={idOf("fund")}
							label={W.fund}
							hint={W.fundHint}
							value={input.fundId}
							options={[
								{ value: "", label: W.fundNone },
								...view.funds.map((f) => ({ value: f.id, label: f.name })),
								// A fund the gift already has but this person may not pick stays as it is.
								...(input.fundId !== "" && !view.funds.some((f) => f.id === input.fundId)
									? [{ value: input.fundId, label: "Private" }]
									: []),
							]}
							error={errors.fund}
							onChange={(value) => {
								ui.onField("fundId", value);
							}}
						/>
					</div>
				)}
				<CheckboxField
					label={W.purchased}
					checked={input.purchased}
					onChange={(checked) => {
						ui.onField("purchased", checked);
					}}
				/>
				{input.purchased && (
					<>
						<div data-christmas-focus="field:date">
							<DateField
								id={idOf("date")}
								label={W.date}
								hint={W.dateHint}
								value={input.date}
								error={errors.date}
								onInput={(value) => {
									ui.onField("date", value);
								}}
							/>
						</div>
						<div data-christmas-focus="field:actual">
							<TextField
								id={idOf("actual")}
								label={W.actual}
								hint={W.actualHint}
								value={input.actualText}
								inputMode="decimal"
								error={errors.actual}
								onInput={(value) => {
									ui.onField("actualText", value);
								}}
							/>
						</div>
					</>
				)}
				<div data-christmas-focus="field:note">
					<TextField
						id={idOf("note")}
						label={W.note}
						hint={W.noteHint}
						value={input.note}
						maxLength={200}
						error={errors.note}
						onInput={(value) => {
							ui.onField("note", value);
						}}
					/>
				</div>
				<div class="christmas-actions">
					<Button submit busy={ui.saving}>
						{editing ? W.saveChanges : W.save}
					</Button>
					<Button variant="secondary" onPress={ui.onCancel}>
						{W.cancel}
					</Button>
				</div>
			</form>
		</section>
	);
}

/** One buyer's row: the budget in words and what was bought against it. */
function CategoryCard({ row }: { row: CategoryRowView }) {
	const headingId = useId();
	return (
		<li class="card christmas-category" aria-labelledby={headingId} data-state={row.state}>
			<h3 id={headingId}>{row.label}</h3>
			<p class="christmas-line">
				<strong>{row.text}</strong>
			</p>
			<p class="christmas-figures">
				<span>
					{W.spent} <Money plain cents={row.spentCents} />
				</span>
				{row.budgetCents !== undefined && (
					<span>
						{W.budget} <Money plain cents={row.budgetCents} />
					</span>
				)}
			</p>
			<p class="christmas-muted">{row.detailText}</p>
		</li>
	);
}

function BudgetFormView({ ui }: { ui: ChristmasUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const { budget } = ui;
	return (
		<section class="card christmas-budget-form" aria-labelledby={labelledBy}>
			<h3 id={titleId}>{W.setBudgetHeading}</h3>
			<form
				class="christmas-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveBudget();
				}}
			>
				<div data-christmas-focus="field:budget-buyer">
					<SelectField
						label={W.budgetBuyer}
						value={budget.buyer}
						options={[{ value: "", label: W.budgetBuyerPick }, ...BUYER_OPTIONS]}
						error={budget.buyerError}
						onChange={ui.onBudgetBuyer}
					/>
				</div>
				<div data-christmas-focus="field:budget-amount">
					<TextField
						label={W.budgetAmount}
						hint={W.budgetAmountHint}
						value={budget.amountText}
						inputMode="decimal"
						error={budget.amountError}
						onInput={ui.onBudgetAmount}
					/>
				</div>
				<div class="christmas-actions">
					<Button submit busy={ui.saving}>
						{W.saveBudget}
					</Button>
				</div>
			</form>
		</section>
	);
}

/** One gift: what it is, who it is for, what it costs and whether it is bought, with its buttons while the year is open. */
function GiftCard({ row, ui, level }: { row: GiftRowView; ui: ChristmasUi; level: "h3" | "h4" }) {
	const Heading = level;
	const headingId = useId();
	const busy = ui.removing === row.id;
	const confirming = ui.confirmingRemove === row.id;
	const name = `${row.item} for ${row.recipient}`;
	return (
		<li
			class="card christmas-card christmas-gift"
			aria-labelledby={headingId}
			data-bought={row.purchased ? "yes" : "no"}
		>
			<Heading id={headingId} class="christmas-name">
				{row.item}
			</Heading>
			<div class="christmas-chips">
				<Chip tone="neutral">{row.buyerLabel}</Chip>
				<Chip tone="neutral">{row.statusText}</Chip>
			</div>
			<p class="christmas-figures">
				<span>
					{row.purchased ? W.spent : W.planned}{" "}
					<Money plain cents={row.purchased ? row.costCents : row.plannedCents} />
				</span>
				{row.purchased && row.actualCents !== undefined && row.actualCents !== row.plannedCents && (
					<span>
						Planned <Money plain cents={row.plannedCents} />
					</span>
				)}
			</p>
			{row.fundName !== undefined && (
				<p class="christmas-line christmas-muted">
					{W.paidFrom} {row.fundName}
				</p>
			)}
			{row.note !== undefined && <p class="christmas-line christmas-muted">{row.note}</p>}
			{row.canChange &&
				(confirming ? (
					<div class="christmas-confirm">
						<p>
							<strong>{W.removeAsk}</strong> {W.removeWords}
						</p>
						<div class="christmas-actions">
							<span data-christmas-focus={`keep:${row.id}`}>
								<Button
									variant="secondary"
									label={`${W.removeKeep}: ${name}`}
									onPress={() => {
										ui.onCancelRemove(row.id);
									}}
								>
									{W.removeKeep}
								</Button>
							</span>
							<Button
								variant="danger"
								busy={busy}
								label={`${W.removeYes}: ${name}`}
								onPress={() => {
									ui.onRemove(row.id);
								}}
							>
								{W.removeYes}
							</Button>
						</div>
					</div>
				) : (
					<div class="christmas-actions">
						<span data-christmas-focus={`toggle:${row.id}`}>
							<Button
								variant="secondary"
								busy={ui.toggling === row.id}
								label={`${row.purchased ? W.markNotBought : W.markBought}: ${name}`}
								onPress={() => {
									ui.onToggle(row.id, !row.purchased);
								}}
							>
								{row.purchased ? W.markNotBought : W.markBought}
							</Button>
						</span>
						<span data-christmas-focus={`edit:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.edit}: ${name}`}
								onPress={() => {
									ui.onEdit(row.id);
								}}
							>
								{W.edit}
							</Button>
						</span>
						<span data-christmas-focus={`remove:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.remove}: ${name}`}
								onPress={() => {
									ui.onAskRemove(row.id);
								}}
							>
								{W.remove}
							</Button>
						</span>
					</div>
				))}
		</li>
	);
}

function Recipient({ group, ui }: { group: ChristmasPageView["groups"][number]; ui: ChristmasUi }) {
	const id = useId();
	const labelledBy = useLabelledBy(id);
	return (
		<section class="christmas-group" aria-labelledby={labelledBy}>
			<h3 id={id}>
				<span class="christmas-for">{W.for} </span>
				{group.recipient}
			</h3>
			<p class="christmas-muted">{group.text}</p>
			<ul class="christmas-list">
				{group.gifts.map((row) => (
					<GiftCard key={row.id} row={row} ui={ui} level="h4" />
				))}
			</ul>
		</section>
	);
}

function CloseSection({ view, ui }: { view: ChristmasPageView; ui: ChristmasUi }) {
	const id = useId();
	const labelledBy = useLabelledBy(id);
	if (!view.canClose) return null;
	return (
		<section class="card christmas-close" aria-labelledby={labelledBy}>
			<h2 id={id}>{W.closeHeading}</h2>
			<p>{W.closeWords}</p>
			{ui.confirmingClose ? (
				<div class="christmas-confirm">
					<p>
						<strong>{W.closeAsk}</strong>
					</p>
					<div class="christmas-actions">
						<span data-christmas-focus="close-keep">
							<Button variant="secondary" onPress={ui.onCancelClose}>
								{W.closeKeep}
							</Button>
						</span>
						<Button variant="danger" busy={ui.closing} onPress={ui.onClose}>
							{W.closeYes}
						</Button>
					</div>
				</div>
			) : (
				<div class="christmas-actions" data-christmas-focus="close">
					<Button variant="secondary" onPress={ui.onAskClose}>
						{W.closeButton}
					</Button>
				</div>
			)}
		</section>
	);
}

function Season({ view, ui }: { view: ChristmasPageView; ui: ChristmasUi }) {
	const budgetId = useId();
	const budgetLabel = useLabelledBy(budgetId);
	const giftsId = useId();
	const giftsLabel = useLabelledBy(giftsId);
	const archivedId = useId();
	const archivedLabel = useLabelledBy(archivedId);
	return (
		<>
			<div class="card christmas-summary">
				{view.daysText !== undefined && <p class="christmas-days">{view.daysText}</p>}
				<p class="christmas-line">{view.progressText}</p>
				{view.closedText !== undefined && <Banner tone="info" title={view.closedText} />}
			</div>
			<section class="christmas-section" aria-labelledby={budgetLabel}>
				<h2 id={budgetId}>{W.budgetHeading}</h2>
				<p class="christmas-muted">{W.budgetNote}</p>
				<ul class="christmas-list">
					{view.categories.map((row) => (
						<CategoryCard key={row.buyer} row={row} />
					))}
					<CategoryCard row={view.totals} />
				</ul>
				{view.canEdit && <BudgetFormView ui={ui} />}
			</section>
			<section class="christmas-section" aria-labelledby={giftsLabel}>
				<h2 id={giftsId}>{W.giftsHeading}</h2>
				{view.canEdit && (
					<div data-christmas-focus="add" class="christmas-add">
						{view.full ? (
							<p class="christmas-muted">{W.fullWords}</p>
						) : (
							<Button onPress={ui.onAdd}>{W.add}</Button>
						)}
					</div>
				)}
				{view.empty ? (
					<div class="card christmas-empty">
						<h3>{W.emptyTitle}</h3>
						<p>{view.emptyText}</p>
					</div>
				) : (
					view.groups.map((group) => <Recipient key={group.recipient} group={group} ui={ui} />)
				)}
			</section>
			{view.archived.length > 0 && (
				<section class="christmas-section" aria-labelledby={archivedLabel}>
					<h2 id={archivedId}>{W.archivedHeading}</h2>
					<p class="christmas-muted">{W.archivedNote}</p>
					<ul class="christmas-list">
						{view.archived.map((row) => (
							<GiftCard key={row.id} row={row} ui={ui} level="h3" />
						))}
					</ul>
				</section>
			)}
			<CloseSection view={view} ui={ui} />
		</>
	);
}

export interface ChristmasViewProps {
	readonly state: "loading" | "error" | "ready";
	readonly message: string;
	readonly view: ChristmasPageView | undefined;
	readonly ui: ChristmasUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function ChristmasView({ state, message, view, ui, focus, onRetry }: ChristmasViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const focusOn = (name: string): boolean => {
		const target = Array.from(
			root.current?.querySelectorAll<HTMLElement>("[data-christmas-focus]") ?? [],
		).find((el) => el.dataset["christmasFocus"] === name);
		if (target === undefined) return false;
		const own = target.hasAttribute("tabindex") || target.tagName === "BUTTON" || target.tagName === "INPUT";
		(own ? target : (target.querySelector<HTMLElement>("input, select, button, textarea") ?? target)).focus();
		return true;
	};
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const id = focus.id;
		const fallbacks = /^(edit|remove|keep|toggle):|^add$|^close/.test(id) ? ["add", "status"] : [];
		[id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	const covering = ui.form !== undefined;
	const yearId = useId();
	return (
		<div class="christmas-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="christmas-notice-box" data-christmas-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					{ui.stale && (
						<div class="christmas-stale">
							<Banner tone="caution" title={W.staleList} />
							<Button variant="secondary" onPress={ui.onRefresh}>
								{W.readAgain}
							</Button>
						</div>
					)}
					{covering && <GiftFormView ui={ui} view={view} />}
					<div class="christmas-main" hidden={covering}>
						{view.yearOptions.length > 1 && (
							<div data-christmas-focus="year" class="christmas-year">
								<SelectField
									id={yearId}
									label={W.year}
									hint={W.yearHint}
									value={String(view.year)}
									options={view.yearOptions.map((o) => ({ value: String(o.year), label: o.label }))}
									onChange={(value) => {
										const next = view.yearOptions.find((o) => String(o.year) === value);
										if (next !== undefined) ui.onYear(next.year);
									}}
								/>
							</div>
						)}
						<Season view={view} ui={ui} />
					</div>
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function ChristmasBody({ ctrl }: { ctrl: ChristmasController }) {
	const state = ctrl.load.value;
	return (
		<ChristmasView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			focus={ctrl.focusTarget.value}
			ui={{
				form: ctrl.form.value,
				budget: ctrl.budgetForm.value,
				saving: ctrl.saving.value,
				notice: ctrl.notice.value,
				confirmingRemove: ctrl.confirmingRemove.value,
				removing: ctrl.removing.value,
				toggling: ctrl.toggling.value,
				confirmingClose: ctrl.confirmingClose.value,
				closing: ctrl.closing.value,
				stale: ctrl.staleList.value,
				onYear: (year) => {
					void ctrl.pickYear(year);
				},
				onAdd: ctrl.openAdd,
				onEdit: ctrl.openEdit,
				onField: ctrl.setField,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onGoToField: ctrl.goToField,
				onToggle: (id, bought) => {
					void ctrl.toggleBought(id, bought);
				},
				onAskRemove: ctrl.askRemove,
				onCancelRemove: ctrl.cancelRemove,
				onRemove: (id) => {
					void ctrl.remove(id);
				},
				onBudgetBuyer: ctrl.setBudgetBuyer,
				onBudgetAmount: ctrl.setBudgetAmount,
				onSaveBudget: () => {
					void ctrl.saveBudget();
				},
				onAskClose: ctrl.askClose,
				onCancelClose: ctrl.cancelClose,
				onClose: () => {
					void ctrl.close();
				},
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

/** Christmas: both people read and write it; the admin closes a year. The season comes from the data source and every figure and sentence from core. */
export function ChristmasPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createChristmasController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="christmas">
			<h1 class="page-title">{W.title}</h1>
			<img class="christmas-bob" src="/brand/bob-christmas.png" alt="" width="286" height="416" />
			<p class="christmas-muted">{W.intro}</p>
			<ChristmasBody ctrl={ctrl} />
		</div>
	);
}
