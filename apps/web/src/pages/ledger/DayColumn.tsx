import {
	ledgerLinePlace,
	LEDGER_ORDER_WORDS,
	type IsoDate,
	type LedgerDay,
	type LedgerEntryView,
	type OccurrenceRef,
} from "@home-budget/core";
import { useId } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { placeProps } from "../../move/drag-move.ts";
import { dayTarget, EntryButton, type EntryMover, type EntryReorder } from "./EntryButton.tsx";

/** One day of the Lynx Ledger and what can be done on it. */
export interface DayColumnProps {
	day: LedgerDay;
	/** The column the page is on: a phone shows only this one, and focus goes to its heading. */
	focused: boolean;
	/** Opens the "Add a transaction" form on this day. */
	onAdd: (date: IsoDate) => void;
	/** Opens an entry's edit form. Without it entries are plain text. */
	onOpenEntry?: ((entry: LedgerEntryView) => void) | undefined;
	/** Opens the Edit this one panel of a planned date of a recurring item (MR-251). Without it such a line is plain text. */
	onOpenOccurrence?: ((entry: LedgerEntryView) => void) | undefined;
	/** Puts a skipped planned date back (MR-252). Without it the day's skipped dates are listed with no button. */
	onPutBack?: ((ref: OccurrenceRef) => void) | undefined;
	/** The entry whose form is open: it gets the brand outline. */
	openEntryId?: string | undefined;
	/** Moving entries between days: drag onto this day, or Shift and an arrow on an entry. Without it, nothing moves. */
	mover?: (EntryMover & { readonly onDrop: (entryId: string, dayKey: IsoDate) => void }) | undefined;
	/** Set while the lines are being put in order: each line gets its bar, and the day its "Back to the usual order". */
	reorder?:
		| (Omit<EntryReorder, "dayKey" | "where" | "canStep" | "place"> & {
				readonly onReset: (dayKey: IsoDate) => void;
				/** The "Move to a day" form: open on one line at a time. */
				readonly place: EntryReorder["place"] & { readonly openId: string | undefined };
		  })
		| undefined;
}

/** One day: its date, tags, end-of-day balance with words, In and Out, the entries and its own Add button. */
export function DayColumn({
	day,
	focused,
	onAdd,
	onOpenEntry,
	onOpenOccurrence,
	onPutBack,
	openEntryId,
	mover,
	reorder,
}: DayColumnProps) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const tone = day.end?.tone ?? "ok";
	// A day takes a dragged entry unless it is locked (no Add either), or the entry is already in it.
	const place =
		mover === undefined || mover.off
			? undefined
			: placeProps(
					mover.drag,
					day.key,
					(held) => day.add.available && !day.entries.some((e) => e.id === held),
					(held) => {
						mover.onDrop(held, day.key);
					},
				);
	// Every line that can be picked up gets its bar; a day with fewer than two lines to move has nothing to step through, so its
	// bars have no Move up or Move down, and no "Back to the usual order".
	const ordering = reorder !== undefined;
	const canStep = day.order.movable.length >= 2;
	const dropping =
		(mover !== undefined && mover.drag.over.value === day.key) ||
		(reorder !== undefined && reorder.drag.over.value === dayTarget(day.key));
	return (
		<section
			{...place}
			class={`ledger-day ledger-day--bar-${day.bar}${day.isToday ? " ledger-day--today" : ""}${focused ? " ledger-day--focus" : ""}${dropping ? " ledger-day--drop" : ""}`}
			aria-labelledby={labelledBy}
			aria-current={day.isToday ? "date" : undefined}
			data-ledger-day={day.key}
			data-ledger-open={day.add.available ? "true" : "false"}
		>
			<div class="ledger-day-top">
				<h2 id={headingId} tabIndex={-1} data-ledger-focus={focused ? "" : undefined}>
					<span class="ledger-dow">{day.weekdayText}</span> {day.dateText}
				</h2>
				{day.tags.length > 0 && (
					<ul class="ledger-tags">
						{day.tags.map((tag) => (
							<li key={tag.kind + tag.text} class={`ledger-tag ledger-tag--${tag.kind}`}>
								{tag.kind === "locked" && <Icon name="lock" />}
								{tag.kind === "payday" && <Icon name="check" />}
								{tag.text}
							</li>
						))}
					</ul>
				)}
				{day.foldNote !== undefined && <p class="ledger-note">{day.foldNote}</p>}
			</div>
			<div class="ledger-eod">
				<p class="ledger-eod-label">
					End of day
					{day.locked && (
						<>
							{" "}
							<Icon name="lock" />
							<span class="visually-hidden">(locked)</span>
						</>
					)}
				</p>
				{day.end === undefined ? (
					<p class="ledger-eod-none">{day.endWords}</p>
				) : (
					<>
						<p class="ledger-eod-amount">
							<span class="visually-hidden">Balance </span>
							<Money cents={day.end.cents} />
						</p>
						<p class={`ledger-eod-words ledger-tone--${tone}`}>
							<Icon name={day.end.icon} />
							{day.end.words}
						</p>
					</>
				)}
				{day.dipNote !== undefined && <p class="ledger-note">{day.dipNote}</p>}
				<p class="ledger-io hb-amount">
					In <Money cents={day.totals.inCents} /> · Out <Money cents={-day.totals.outCents} />
					{day.heldCents > 0 && (
						<>
							{" "}
							· Held for envelopes <Money cents={-day.heldCents} />
						</>
					)}
				</p>
			</div>
			<ul class="ledger-entries">
				{day.entries.map((entry) => (
					<EntryButton
						key={entry.id}
						entry={entry}
						onOpen={onOpenEntry}
						onOpenOccurrence={onOpenOccurrence}
						open={entry.id === openEntryId}
						mover={mover}
						reorder={
							ordering
								? {
										drag: reorder.drag,
										onStep: reorder.onStep,
										onOnto: reorder.onOnto,
										onDay: reorder.onDay,
										dayKey: day.key,
										where: ledgerLinePlace(day, entry.id) ?? "",
										canStep,
										place: {
											onOpen: reorder.place.onOpen,
											onDay: reorder.place.onDay,
											onPosition: reorder.place.onPosition,
											onMove: reorder.place.onMove,
											onCancel: reorder.place.onCancel,
											error: reorder.place.error,
											form: reorder.place.openId === entry.id ? reorder.place.form : undefined,
										},
									}
								: undefined
						}
					/>
				))}
				{day.skipped.map((skipped) => (
					<li key={skipped.id} class="ledger-skipped-line" data-entry-id={skipped.id} tabIndex={-1}>
						<p>
							<strong>{skipped.name}</strong> <span class="hb-amount">{skipped.amountText}</span>
						</p>
						<p class="hb-hint">{skipped.words}</p>
						{onPutBack !== undefined && (
							<Button
								variant="secondary"
								label={`Put it back: ${skipped.name}, ${day.weekdayText} ${day.dateText}`}
								onPress={() => {
									onPutBack({ itemId: skipped.itemId, scheduled: skipped.scheduled });
								}}
							>
								Put it back
							</Button>
						)}
					</li>
				))}
			</ul>
			{day.emptyText !== "" && <p class="ledger-empty">{day.emptyText}</p>}
			<div class="ledger-day-foot">
				{ordering && canStep && (
					<Button
						variant="secondary"
						label={`${LEDGER_ORDER_WORDS.reset}, ${day.weekdayText} ${day.dateText}`}
						onPress={() => {
							reorder.onReset(day.key);
						}}
						{...(day.order.custom ? {} : { unavailableReason: "Already in the usual order." })}
					>
						{LEDGER_ORDER_WORDS.reset}
					</Button>
				)}
				{day.add.available ? (
					<Button
						variant="secondary"
						label={`${day.add.label}${day.add.hiddenSuffix}`}
						onPress={() => {
							onAdd(day.add.defaultDate);
						}}
					>
						<Icon name="plus" /> {day.add.label}
						<span class="visually-hidden">{day.add.hiddenSuffix}</span>
					</Button>
				) : (
					day.add.reason !== undefined && <p class="ledger-note">{day.add.reason}</p>
				)}
			</div>
		</section>
	);
}
