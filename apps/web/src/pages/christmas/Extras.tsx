import type {
	ChristmasCardRowView,
	ChristmasList,
	ChristmasPageView,
	ChristmasPlanRowView,
	ChristmasReceiptRowView,
} from "@home-budget/core";
import { useId } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { Chip } from "../../components/Chip.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { ChristmasUi } from "./christmas-ui.ts";
import { CHRISTMAS_WORDS as W } from "./christmas-words.ts";
import { Confirm } from "./Gifts.tsx";

type EntryList = Exclude<ChristmasList, "person">;

/** Change and Remove for one entry, or the in-page "are you sure". */
function EntryActions({
	list,
	id,
	name,
	ui,
}: {
	list: EntryList;
	id: string;
	name: string;
	ui: ChristmasUi;
}) {
	const words = W.entries[list];
	if (ui.confirmingRemove === id) {
		return (
			<Confirm
				id={id}
				name={name}
				ask={words.ask}
				words={W.removeEntryWords}
				ui={ui}
				onYes={() => {
					ui.onRemoveEntry(list, id);
				}}
			/>
		);
	}
	return (
		<div class="christmas-actions">
			<span data-christmas-focus={`edit:${id}`}>
				<Button
					variant="secondary"
					label={`${W.edit}: ${name}`}
					onPress={() => {
						ui.onEditEntry(list, id);
					}}
				>
					{W.edit}
				</Button>
			</span>
			<span data-christmas-focus={`remove:${id}`}>
				<Button
					variant="secondary"
					label={`${W.remove}: ${name}`}
					onPress={() => {
						ui.onAskRemove(id);
					}}
				>
					{W.remove}
				</Button>
			</span>
		</div>
	);
}

function AddButton({ list, ui }: { list: EntryList; ui: ChristmasUi }) {
	return (
		<div data-christmas-focus="add">
			<Button
				onPress={() => {
					ui.onAddEntry(list);
				}}
			>
				{W.entries[list].add}
			</Button>
		</div>
	);
}

function CardItem({ row, ui }: { row: ChristmasCardRowView; ui: ChristmasUi }) {
	const headingId = useId();
	return (
		<li class="card christmas-card" aria-labelledby={headingId}>
			<h3 id={headingId} class="christmas-name">
				{row.name}
			</h3>
			<div class="christmas-chips">
				<Chip tone="neutral">{row.sent ? W.sent : W.toSend}</Chip>
				<Chip tone="neutral">{row.deliveryLabel}</Chip>
			</div>
			{row.address !== undefined && <p>{row.address}</p>}
			{row.fromLabel !== undefined && (
				<p class="christmas-muted">
					{W.fromShort} {row.fromLabel}
				</p>
			)}
			{row.note !== undefined && <p class="christmas-muted">{row.note}</p>}
			<div class="christmas-ticks">
				<CheckboxField
					label={W.sent}
					labelUnseen={row.name}
					checked={row.sent}
					onChange={(checked) => {
						ui.onTickEntry("card", row.id, checked);
					}}
				/>
			</div>
			<EntryActions list="card" id={row.id} name={row.name} ui={ui} />
		</li>
	);
}

export function Cards({ view, ui }: { view: ChristmasPageView; ui: ChristmasUi }) {
	const headingId = useId();
	const heading = useLabelledBy(headingId);
	return (
		<section class="christmas-section" aria-labelledby={heading}>
			<h2 id={headingId}>{W.cardsHeading}</h2>
			<p class="christmas-muted">{W.cardsIntro}</p>
			<p class="christmas-figure">{view.cards.summary}</p>
			<AddButton list="card" ui={ui} />
			<ul class="christmas-list">
				{view.cards.rows.map((row) => (
					<CardItem key={row.id} row={row} ui={ui} />
				))}
			</ul>
		</section>
	);
}

function ReceiptItem({
	row,
	canEdit,
	ui,
}: {
	row: ChristmasReceiptRowView;
	canEdit: boolean;
	ui: ChristmasUi;
}) {
	const headingId = useId();
	return (
		<li class="card christmas-card" aria-labelledby={headingId}>
			<h3 id={headingId} class="christmas-name">
				{row.item}
			</h3>
			<p class="christmas-figures">
				<span>
					{W.total} <Money plain cents={row.totalCents} />
				</span>
			</p>
			{row.store !== undefined && (
				<p class="christmas-muted">
					{W.store}: {row.store}
				</p>
			)}
			{row.number !== undefined && (
				<p class="christmas-muted">
					{W.receiptNumber}: {row.number}
				</p>
			)}
			{canEdit && <EntryActions list="receipt" id={row.id} name={row.item} ui={ui} />}
		</li>
	);
}

export function Receipts({ view, ui }: { view: ChristmasPageView; ui: ChristmasUi }) {
	const headingId = useId();
	const heading = useLabelledBy(headingId);
	const { rows, totalCents } = view.receipts;
	return (
		<section class="christmas-section" aria-labelledby={heading}>
			<h2 id={headingId}>{W.receiptsHeading}</h2>
			<p class="christmas-muted">{W.receiptsIntro}</p>
			<p class="christmas-figure">
				{W.receiptsTotal} <Money plain cents={totalCents} />
			</p>
			{view.canEdit && <AddButton list="receipt" ui={ui} />}
			{rows.length === 0 ? (
				<p>{W.receiptsEmpty}</p>
			) : (
				<ul class="christmas-list">
					{rows.map((row) => (
						<ReceiptItem key={row.id} row={row} canEdit={view.canEdit} ui={ui} />
					))}
				</ul>
			)}
		</section>
	);
}

function PlanItem({
	row,
	day,
	canEdit,
	ui,
}: {
	row: ChristmasPlanRowView;
	day: string;
	canEdit: boolean;
	ui: ChristmasUi;
}) {
	const headingId = useId();
	const name = `${row.what}, ${day}`;
	return (
		<li class="card christmas-card" aria-labelledby={headingId}>
			<h4 id={headingId} class="christmas-name">
				{row.what}
			</h4>
			{row.timeText !== undefined && <p class="christmas-figure">{row.timeText}</p>}
			{canEdit ? (
				<>
					<div class="christmas-ticks">
						<CheckboxField
							label={W.done}
							labelUnseen={name}
							checked={row.done}
							onChange={(checked) => {
								ui.onTickEntry("plan", row.id, checked);
							}}
						/>
					</div>
					<EntryActions list="plan" id={row.id} name={name} ui={ui} />
				</>
			) : (
				<p>
					{W.done}: {row.done ? W.yes : W.no}
				</p>
			)}
		</li>
	);
}

export function Plans({ view, ui }: { view: ChristmasPageView; ui: ChristmasUi }) {
	const headingId = useId();
	const heading = useLabelledBy(headingId);
	return (
		<section class="christmas-section" aria-labelledby={heading}>
			<h2 id={headingId}>{W.plansHeading}</h2>
			{view.canEdit && <AddButton list="plan" ui={ui} />}
			{view.plans.days.length === 0 ? (
				<p>{W.plansEmpty}</p>
			) : (
				view.plans.days.map((day) => (
					<div key={day.day} class="christmas-group">
						<h3>{day.label}</h3>
						<ul class="christmas-list">
							{day.items.map((row) => (
								<PlanItem key={row.id} row={row} day={day.label} canEdit={view.canEdit} ui={ui} />
							))}
						</ul>
					</div>
				))
			)}
		</section>
	);
}
