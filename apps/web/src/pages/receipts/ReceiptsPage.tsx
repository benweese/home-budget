import {
	RECEIPT_LINE_TEXT_MAX,
	RECEIPT_NUMBER_MAX,
	RECEIPT_STORE_MAX,
	receiptCanMarkGifts,
	receiptChargeOptions,
	parseIsoDate,
	receiptFormGapText,
	type IsoDate,
	type ReceiptCharge,
	type ReceiptRowView,
	type ReceiptsPage as ReceiptsPageView,
} from "@home-budget/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppLink } from "../../components/AppLink.tsx";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
import type { GiftsPanel } from "./receipt-gifts-controller.ts";
import { ReceiptGiftsView } from "./ReceiptGifts.tsx";
import {
	createReceiptsController,
	type FocusTarget,
	type Notice,
	type ReceiptForm,
	type ReceiptsController,
} from "./receipts-controller.ts";
import { RECEIPTS_WORDS as W } from "./receipts-words.ts";

/** What the view shows besides the list, and what a press does. */
export interface ReceiptsUi {
	readonly form: ReceiptForm | undefined;
	readonly adding: boolean;
	readonly saving: boolean;
	readonly notice: Notice | undefined;
	readonly confirmingRemove: string | undefined;
	/** The receipt whose remove is on its way. */
	readonly busyId: string | undefined;
	readonly stale: boolean;
	/** The panel marking gifts from one receipt, when open. */
	readonly gifts: GiftsPanel | undefined;
	readonly marking: boolean;
	readonly onGifts: (id: string) => void;
	readonly onGiftPick: (line: number, part: "giftId" | "price", value: string) => void;
	readonly onGiftsMark: () => void;
	readonly onGiftsRetry: () => void;
	readonly onGiftsClose: () => void;
	readonly onFile: (file: File) => void;
	readonly onType: () => void;
	readonly onCheck: (id: string) => void;
	readonly onReadAgain: (id: string) => void;
	readonly onField: ReceiptsController["setField"];
	readonly onLine: ReceiptsController["setLine"];
	readonly onAddLine: () => void;
	readonly onRemoveLine: (index: number) => void;
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onGoToField: (field: string) => void;
	readonly onAskRemove: (id: string) => void;
	readonly onCancelRemove: (id: string) => void;
	readonly onRemove: (id: string) => void;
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
	if (tone === undefined) return <p class="receipts-working">{notice.title}</p>;
	return (
		<Banner tone={tone} title={notice.title}>
			{notice.christmas && (
				<AppLink href={PATHS.christmas} class="receipts-download">
					{W.christmasLink}
				</AppLink>
			)}
		</Banner>
	);
}

function Picture({ picture }: { picture: ReceiptForm["picture"] }) {
	if (picture.kind === "none") return null;
	if (picture.kind === "loading") return <p class="receipts-muted">{W.pictureLoading}</p>;
	if (picture.kind === "failed") return <p class="receipts-muted">{W.pictureFailed}</p>;
	if (picture.type === "application/pdf") {
		return (
			<p>
				<a href={picture.url} download="receipt.pdf" class="receipts-download">
					{W.pdfLink}
				</a>
			</p>
		);
	}
	return <img class="receipts-picture" src={picture.url} alt={W.pictureAlt} />;
}

/** The mistakes in the order the form shows their fields, each line's saying which item it is. */
function errorItems(form: ReceiptForm, idOf: (field: string) => string) {
	const keys = [
		"store",
		"number",
		"date",
		"total",
		"tax",
		...form.input.lines.flatMap((_, i) => [`line-${String(i)}-description`, `line-${String(i)}-amount`]),
		"lines",
		"gap",
		"entry",
	];
	return keys.flatMap((key) => {
		const message = form.errors[key];
		if (message === undefined) return [];
		const line = /^line-(\d+)-/.exec(key)?.[1];
		const words = line === undefined ? message : `${W.item} ${String(Number(line) + 1)}: ${message}`;
		return [{ key, fieldId: idOf(key), message: words }];
	});
}

function ReceiptFormView({
	ui,
	charges,
	today,
}: {
	ui: ReceiptsUi;
	charges: readonly ReceiptCharge[];
	today: IsoDate;
}) {
	const titleId = useId();
	const linesId = useId();
	const labelledBy = useLabelledBy(titleId);
	const form = ui.form;
	if (form === undefined) return null;
	const { input, errors, status } = form;
	const idOf = (field: string): string => `${titleId}-${field}`;
	const heading =
		status === undefined ? W.typeHeading : status === "review" ? W.checkHeading : W.changeHeading;
	const saveWords = status === undefined ? W.saveTyped : status === "review" ? W.save : W.saveChanges;
	const gapText = receiptFormGapText(input);
	return (
		<section class="card card--form receipts-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-receipts-focus="form-heading">
				{heading}
			</h2>
			<Picture picture={form.picture} />
			<form
				class="receipts-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSave();
				}}
			>
				<ErrorSummary
					level={3}
					items={errorItems(form, idOf)}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-receipts-focus": "summary" }}
				/>
				<div data-receipts-focus="field:store">
					<TextField
						id={idOf("store")}
						label={W.store}
						value={input.store}
						maxLength={RECEIPT_STORE_MAX}
						error={errors["store"]}
						onInput={(value) => {
							ui.onField("store", value);
						}}
					/>
				</div>
				<div data-receipts-focus="field:number">
					<TextField
						id={idOf("number")}
						label={W.number}
						hint={W.numberHint}
						value={input.number}
						maxLength={RECEIPT_NUMBER_MAX}
						error={errors["number"]}
						onInput={(value) => {
							ui.onField("number", value);
						}}
					/>
				</div>
				<div data-receipts-focus="field:date">
					<DateField
						id={idOf("date")}
						label={W.date}
						value={input.date}
						error={errors["date"]}
						onInput={(value) => {
							ui.onField("date", value);
						}}
					/>
				</div>
				{/* The text keyboard, not the number pad: a return or a discount needs a minus sign. */}
				<div data-receipts-focus="field:total">
					<TextField
						id={idOf("total")}
						label={W.total}
						hint={W.totalHint}
						value={input.total}
						inputMode="text"
						error={errors["total"]}
						onInput={(value) => {
							ui.onField("total", value);
						}}
					/>
				</div>
				<div data-receipts-focus="field:tax">
					<TextField
						id={idOf("tax")}
						label={W.tax}
						hint={W.taxHint}
						value={input.tax}
						inputMode="decimal"
						error={errors["tax"]}
						onInput={(value) => {
							ui.onField("tax", value);
						}}
					/>
				</div>
				<h3 id={linesId}>{W.linesHeading}</h3>
				{input.lines.length === 0 && <p class="receipts-muted">{W.noLines}</p>}
				{input.lines.map((line, index) => {
					const number = String(index + 1);
					const description = `line-${String(index)}-description`;
					const amount = `line-${String(index)}-amount`;
					return (
						<fieldset class="receipts-line" key={index}>
							<legend>{`${W.item} ${number}`}</legend>
							<div data-receipts-focus={`field:${description}`}>
								<TextField
									id={idOf(description)}
									label={W.lineText}
									value={line.description}
									maxLength={RECEIPT_LINE_TEXT_MAX}
									error={errors[description]}
									onInput={(value) => {
										ui.onLine(index, "description", value);
									}}
								/>
							</div>
							<div data-receipts-focus={`field:${amount}`}>
								<TextField
									id={idOf(amount)}
									label={W.linePrice}
									hint={W.lineHint}
									value={line.amount}
									inputMode="text"
									error={errors[amount]}
									onInput={(value) => {
										ui.onLine(index, "amount", value);
									}}
								/>
							</div>
							<Button
								variant="secondary"
								onPress={() => {
									ui.onRemoveLine(index);
								}}
							>
								{`${W.removeLine} ${number}`}
							</Button>
						</fieldset>
					);
				})}
				<div data-receipts-focus="field:lines">
					<span data-receipts-focus="add-line">
						<Button variant="secondary" onPress={ui.onAddLine}>
							{W.addLine}
						</Button>
					</span>
					{errors["lines"] !== undefined && <Banner tone="caution" title={errors["lines"]} />}
				</div>
				<div role="status" class="receipts-gap" id={idOf("gap-text")}>
					{gapText !== undefined && (
						<p class="receipts-flag">
							<Icon name="alert" />
							{gapText}
						</p>
					)}
				</div>
				{(gapText !== undefined || errors["gap"] !== undefined) && (
					<div data-receipts-focus="field:gap">
						<CheckboxField
							id={idOf("gap")}
							label={W.gapAccept}
							checked={input.acceptGap}
							error={errors["gap"]}
							onChange={(value) => {
								ui.onField("acceptGap", value);
							}}
						/>
					</div>
				)}
				<div data-receipts-focus="field:entry">
					<SelectField
						id={idOf("entry")}
						label={W.charge}
						hint={W.chargeHint}
						value={input.entryId}
						options={receiptChargeOptions(input, charges, today)}
						error={errors["entry"]}
						onChange={(value) => {
							ui.onField("entryId", value);
						}}
					/>
				</div>
				<div class="receipts-actions">
					<Button submit busy={ui.saving}>
						{saveWords}
					</Button>
					<Button variant="secondary" busy={ui.saving} onPress={ui.onCancel}>
						{W.cancel}
					</Button>
				</div>
			</form>
		</section>
	);
}

/** One receipt: the store, the day and total, what needs a look, and what can be done with it. */
function ReceiptCard({ row, ui }: { row: ReceiptRowView; ui: ReceiptsUi }) {
	const headingId = useId();
	const name = `${row.title}, ${row.dateText}, ${row.totalText}`;
	const review = row.receipt.status === "review";
	const unread = review && row.file !== null && row.receipt.store === null && row.receipt.totalCents === null;
	const confirming = ui.confirmingRemove === row.id;
	return (
		<li class="card receipts-card" aria-labelledby={headingId}>
			<h3 id={headingId} class="receipts-text">
				{row.title}
			</h3>
			<p>
				<strong>{row.totalText}</strong>, {row.dateText}
			</p>
			{row.numberText !== undefined && <p class="receipts-muted receipts-text">{row.numberText}</p>}
			{row.flags.map((flag) => (
				<p key={flag} class="receipts-flag">
					<Icon name="alert" />
					{flag}
				</p>
			))}
			<p class="receipts-muted receipts-text">{row.chargeText}</p>
			{confirming ? (
				<div>
					<p>
						<strong>{W.removeAsk}</strong> {W.removeWords}
					</p>
					<div class="receipts-actions">
						<span data-receipts-focus={`keep:${row.id}`}>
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
							busy={ui.busyId === row.id}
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
				<div class="receipts-actions">
					<span data-receipts-focus={`check:${row.id}`}>
						<Button
							variant={review ? "primary" : "secondary"}
							busy={ui.adding}
							label={`${review ? W.check : W.change}: ${name}`}
							onPress={() => {
								ui.onCheck(row.id);
							}}
						>
							{review ? W.check : W.change}
						</Button>
					</span>
					{unread && (
						<Button
							variant="secondary"
							busy={ui.adding}
							label={`${W.readAgain}: ${name}`}
							onPress={() => {
								ui.onReadAgain(row.id);
							}}
						>
							{W.readAgain}
						</Button>
					)}
					{receiptCanMarkGifts(row.receipt) && (
						<span data-receipts-focus={`gifts:${row.id}`}>
							<Button
								variant="secondary"
								busy={ui.adding}
								label={`${W.gifts}: ${name}`}
								onPress={() => {
									ui.onGifts(row.id);
								}}
							>
								{W.gifts}
							</Button>
						</span>
					)}
					<span data-receipts-focus={`remove:${row.id}`}>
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
			)}
		</li>
	);
}

function Section({
	heading,
	rows,
	none,
	ui,
}: {
	heading: string;
	rows: readonly ReceiptRowView[];
	none: string;
	ui: ReceiptsUi;
}) {
	const id = useId();
	const labelledBy = useLabelledBy(id);
	return (
		<section class="receipts-section" aria-labelledby={labelledBy}>
			<h2 id={id}>{heading}</h2>
			{rows.length === 0 ? (
				<p class="receipts-muted">{none}</p>
			) : (
				<ul class="receipts-list">
					{rows.map((row) => (
						<ReceiptCard key={row.id} row={row} ui={ui} />
					))}
				</ul>
			)}
		</section>
	);
}

/** The file picker and "Type one in". */
function AddReceipt({ storage, ui }: { storage: boolean; ui: ReceiptsUi }) {
	const titleId = useId();
	const fileId = useId();
	const hintId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card receipts-add" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.addHeading}</h2>
			{storage ? (
				<div class="hb-field">
					<label class="hb-label" for={fileId}>
						{W.file}
					</label>
					<input
						id={fileId}
						class="hb-input receipts-file"
						type="file"
						accept="image/*,application/pdf"
						aria-describedby={hintId}
						onChange={(event) => {
							const field = event.currentTarget;
							const file = field.files?.item(0);
							// Cleared so the same file can be picked again after a mistake.
							if (file !== null && file !== undefined) {
								ui.onFile(file);
								field.value = "";
							}
						}}
					/>
					<p class="hb-hint" id={hintId}>
						{ui.adding ? W.stillWorking : W.fileHint}
					</p>
				</div>
			) : (
				<p>{W.noStorage}</p>
			)}
			<div data-receipts-focus="type">
				<Button variant="secondary" busy={ui.adding} onPress={ui.onType}>
					{W.type}
				</Button>
			</div>
		</section>
	);
}

/** What the Receipts page is drawn from. */
export interface ReceiptsViewProps {
	readonly state: "loading" | "error" | "ready";
	readonly message: string;
	readonly view: ReceiptsPageView | undefined;
	readonly charges: readonly ReceiptCharge[];
	/** The household's day. */
	readonly today: IsoDate;
	/** Whether a photo or PDF can be kept. */
	readonly storage: boolean;
	readonly ui: ReceiptsUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function ReceiptsView({
	state,
	message,
	view,
	charges,
	today,
	storage,
	ui,
	focus,
	onRetry,
}: ReceiptsViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const focusOn = (name: string): boolean => {
		const target = Array.from(
			root.current?.querySelectorAll<HTMLElement>("[data-receipts-focus]") ?? [],
		).find((el) => el.dataset["receiptsFocus"] === name);
		if (target === undefined) return false;
		const own = target.hasAttribute("tabindex");
		(own ? target : (target.querySelector<HTMLElement>("input, select, button, textarea") ?? target)).focus();
		return true;
	};
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const id = focus.id;
		const fallbacks = /^(check|remove|keep|gifts):|^type$/.test(id) ? ["type", "status"] : [];
		[id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	const covering = ui.form !== undefined || ui.gifts !== undefined;
	const giftsFor =
		view === undefined || ui.gifts === undefined
			? undefined
			: view.saved.find((r) => r.id === ui.gifts?.receiptId);
	const empty = view !== undefined && view.toCheck.length === 0 && view.saved.length === 0;
	return (
		<div class="receipts-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="receipts-notice-box" data-receipts-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					{ui.stale && (
						<div class="receipts-stale">
							<Banner tone="caution" title={W.staleList} />
							<Button variant="secondary" onPress={ui.onRefresh}>
								{W.refreshList}
							</Button>
						</div>
					)}
					<ReceiptFormView ui={ui} charges={charges} today={today} />
					<ReceiptGiftsView ui={ui} row={giftsFor} />
					<div class="receipts-main" hidden={covering}>
						<AddReceipt storage={storage} ui={ui} />
						{empty ? (
							<div class="card receipts-empty">
								<h2>{W.emptyTitle}</h2>
								<p>{W.emptyWords}</p>
							</div>
						) : (
							<>
								<Section heading={W.toCheck} rows={view.toCheck} none={W.noneToCheck} ui={ui} />
								<Section heading={W.saved} rows={view.saved} none={W.noneSaved} ui={ui} />
							</>
						)}
					</div>
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function ReceiptsBody({ ctrl }: { ctrl: ReceiptsController }) {
	const state = ctrl.load.value;
	return (
		<ReceiptsView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			charges={state.kind === "ready" ? state.data.charges : []}
			// Only read once the list is there; the fallback is never shown.
			today={state.kind === "ready" ? state.data.today : parseIsoDate("2000-01-01")}
			storage={state.kind === "ready" && state.data.storage}
			focus={ctrl.focusTarget.value}
			ui={{
				form: ctrl.form.value,
				adding: ctrl.adding.value,
				saving: ctrl.saving.value,
				notice: ctrl.notice.value,
				confirmingRemove: ctrl.confirmingRemove.value,
				busyId: ctrl.busyId.value,
				stale: ctrl.staleList.value,
				gifts: ctrl.gifts.panel.value,
				marking: ctrl.gifts.marking.value,
				onGifts: (id) => {
					void ctrl.openGifts(id);
				},
				onGiftPick: ctrl.gifts.change,
				onGiftsMark: () => {
					void ctrl.gifts.mark();
				},
				onGiftsRetry: () => {
					void ctrl.gifts.retry();
				},
				onGiftsClose: ctrl.gifts.close,
				onFile: (file) => {
					void ctrl.addFile(file);
				},
				onType: ctrl.openTyped,
				onCheck: ctrl.openCheck,
				onReadAgain: (id) => {
					void ctrl.readAgain(id);
				},
				onField: ctrl.setField,
				onLine: ctrl.setLine,
				onAddLine: ctrl.addLine,
				onRemoveLine: ctrl.removeLine,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onGoToField: ctrl.goToField,
				onAskRemove: ctrl.askRemove,
				onCancelRemove: ctrl.cancelRemove,
				onRemove: (id) => {
					void ctrl.remove(id);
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

/** Receipts: both people add, check and keep them. The list comes from the data source and every sentence and number rule from core. */
export function ReceiptsPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createReceiptsController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="receipts">
			<h1 class="page-title">{W.title}</h1>
			<p class="receipts-muted">{W.intro}</p>
			<ReceiptsBody ctrl={ctrl} />
		</div>
	);
}
