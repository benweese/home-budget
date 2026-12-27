import {
	ledgerCanMove,
	ledgerCanReorder,
	LEDGER_MOVE_SHORTCUTS,
	LEDGER_PLACE_WORDS,
	LEDGER_REORDER_SHORTCUTS,
	type LedgerEntryView,
	type LedgerPlaceForm,
} from "@home-budget/core";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Money } from "../../components/Money.tsx";
import { EntryFlag } from "../flags/EntryFlag.tsx";
import { TagChips } from "./TagChips.tsx";
import { LineNoteText } from "./LineNote.tsx";
import { handleProps, pointerHandleProps, stepOfKey, type DragState } from "../../move/drag-move.ts";
import { PlaceFormView, type PlaceActions } from "./PlaceForm.tsx";

/** A comma that only a screen reader hears, between the chips of one entry (they are spans inside a button). */
const Gap = () => <span class="visually-hidden">, </span>;

/** The marks beside the amount: a lock on a bank-confirmed Posted entry, a clock on a Pending one (both have words). */
function Marks({ entry }: { entry: LedgerEntryView }) {
	return (
		<>
			{entry.lock && (
				<span class="ledger-mark">
					<Icon name="lock" />
					<span class="visually-hidden">Locked. </span>
				</span>
			)}
			{entry.clock && (
				<span class="ledger-mark">
					<Icon name="pending" />
					<span class="visually-hidden">Pending. </span>
				</span>
			)}
		</>
	);
}

/** Everything one entry says: the name and the signed amount, then the tags that apply. */
function EntryContent({ entry }: { entry: LedgerEntryView }) {
	const chips: { key: string; node: preact.ComponentChildren; extra?: string }[] = [
		{
			key: "status",
			extra: " ledger-chip--status",
			node: (
				<>
					<Icon name={entry.status} />
					{entry.statusWord}
				</>
			),
		},
		// What kind of line it is, in words (MR-195): part of the line's name for a screen reader, like the other chips, with a visually
		// hidden "Kind: " in front so "Other" or "Transfer" isn't read as a stray word.
		...(entry.kind === undefined
			? []
			: [
					{
						key: "kind",
						node: (
							<>
								<span class="visually-hidden">Kind: </span>
								{entry.kind.label}
							</>
						),
					},
				]),
		...(entry.awaitingBank ? [{ key: "awaiting", node: "Awaiting the bank" }] : []),
		...(entry.unlocked
			? [
					{
						key: "unlocked",
						node: (
							<>
								<Icon name="unlock" />
								Unlocked
							</>
						),
					},
				]
			: []),
		...(entry.fromBank ? [{ key: "bank", node: "From the bank" }] : []),
		...(entry.postedNote === undefined
			? []
			: [
					{
						key: "posted",
						extra: " ledger-chip--posted",
						node: (
							<>
								<Icon name="calendar" />
								{entry.postedNote}
							</>
						),
					},
				]),
		...(entry.recurring
			? [
					{
						key: "recurring",
						node: (
							<>
								<Icon name="recurring" />
								Recurring
							</>
						),
					},
				]
			: []),
		...(entry.foldedTag === undefined
			? []
			: [
					{
						key: "folded",
						node: (
							<>
								<Icon name="calendar" />
								{entry.foldedTag}
							</>
						),
					},
				]),
		...(entry.private
			? [
					{
						key: "private",
						extra: " ledger-chip--private",
						node: (
							<>
								<Icon name="eye-off" />
								Private
							</>
						),
					},
				]
			: []),
		...(entry.envelope === undefined ? [] : [{ key: "envelope", node: entry.envelope }]),
		...(entry.owner === undefined ? [] : [{ key: "owner", node: entry.owner.name }]),
		...(entry.needsNote
			? [
					{
						key: "note",
						extra: " ledger-chip--attention",
						node: (
							<>
								<Icon name="info" />
								Needs a note
							</>
						),
					},
				]
			: []),
	];
	return (
		<>
			<span class="ledger-entry-l1">
				<span class="ledger-entry-name">{entry.name}</span>
				<span class="ledger-entry-money">
					<Marks entry={entry} />
					<Money cents={entry.amountCents} flow />
				</span>
			</span>
			{entry.amountChanged !== undefined && <span class="ledger-entry-was">{entry.amountChanged.text}</span>}
			{entry.occurrence?.changedWords !== undefined && (
				<span class="ledger-entry-was">{entry.occurrence.changedWords}</span>
			)}
			{entry.occurrence?.lastChargeWords !== undefined && (
				<span class="ledger-entry-was">{entry.occurrence.lastChargeWords}</span>
			)}
			<span class="ledger-entry-l2">
				{chips.map((chip, i) => (
					<span key={chip.key} class="ledger-chip-wrap">
						{i > 0 && <Gap />}
						<span class={`ledger-chip${chip.extra ?? ""}`}>{chip.node}</span>
					</span>
				))}
			</span>
		</>
	);
}

/** How an entry can be moved to another day: dragged, or with Shift and an arrow on its button. */
export interface EntryMover {
	readonly drag: DragState;
	/** Moves are off (an edit form is open, or a move is out): nothing is draggable; the keys still ask the page, which says why not. */
	readonly off: boolean;
	/** Shift and the left (-1) or right (1) arrow on the entry. */
	readonly onStep: (entryId: string, step: -1 | 1) => void;
}

/** What a line says and does while a day's lines are being put in order (MR-155). */
export interface EntryReorder {
	readonly drag: DragState;
	/** The day's key: a drop only counts on a line of the same day. */
	readonly dayKey: string;
	/** Where the line sits in its day: "2 of 5". */
	readonly where: string;
	/** Move up (-1) or down (1). `target` is what gets focus afterwards: the button pressed, or the line (a key). */
	readonly onStep: (entryId: string, step: -1 | 1, target: "up" | "down" | "entry") => void;
	/** The line was dropped on another line's place (a line of its own day, or of another: then it lands there). */
	readonly onOnto: (entryId: string, ontoId: string) => void;
	/** The line was dropped on another day, away from its lines: it goes to the end of that day. */
	readonly onDay: (entryId: string, dayKey: string) => void;
	/** The day has two or more lines to move: Move up and Move down mean something. */
	readonly canStep: boolean;
	/** The "Move to a day" button and its form (the way that needs no drag). */
	readonly place: EntryPlace;
}

/** The "Move to a day" button on a line's bar and, while it is open for this line, its form. */
export interface EntryPlace extends PlaceActions {
	readonly onOpen: (entryId: string) => void;
	/** Core's form when it is open on THIS line; none otherwise. */
	readonly form: LedgerPlaceForm | undefined;
	readonly error: string;
}

/** What a drop on a day (rather than on one of its lines) is called while dragging: `drag.over` holds it. */
export const dayTarget = (dayKey: string): string => `day:${dayKey}`;

/**
 * Where a held line would land if it were let go at this point: the id of a line of its own day (it takes that place), the id of
 * a line of another day that takes it (an open day; the line lands there in that line's place), or `day:<key>` for the empty part of
 * another open day (the end of it). `crossDay` is false for a line that can't leave its day. Anything else is nowhere. Reads the page
 * (`data-reorder-*`, `data-ledger-day`, `data-ledger-open`), so a hidden day, which a phone has, is never hit.
 */
export function dropTargetAt(ownDay: string, crossDay: boolean, x: number, y: number): string | undefined {
	for (const element of document.elementsFromPoint(x, y)) {
		if (!(element instanceof HTMLElement)) continue;
		const { reorderId, reorderDay, ledgerDay, ledgerOpen } = element.dataset;
		if (reorderId !== undefined && reorderDay !== undefined) {
			if (reorderDay === ownDay) return reorderId;
			const section = element.closest<HTMLElement>("[data-ledger-day]");
			return crossDay && section?.dataset.ledgerOpen === "true" ? reorderId : undefined;
		}
		if (ledgerDay !== undefined) {
			return crossDay && ledgerDay !== ownDay && ledgerOpen === "true" ? dayTarget(ledgerDay) : undefined;
		}
	}
	return undefined;
}

/**
 * The bar under a line while reordering: a handle to drag by (44px, pointer and touch), the line's place, and the Move up and
 * Move down buttons that do the same without dragging (SC 2.5.7). Shift with the up or down arrow on a button moves too. A
 * button's name says the line and its place ("Move up, Coffee, 2 of 5") so two lines with one name are told apart, and it
 * starts with the visible words (SC 2.5.3).
 */
function ReorderBar({ entry, reorder }: { entry: LedgerEntryView; reorder: EntryReorder }) {
	const crossDay = ledgerCanMove(entry);
	const grip = pointerHandleProps(
		reorder.drag,
		entry.id,
		true,
		(x, y) => dropTargetAt(reorder.dayKey, crossDay, x, y),
		(held, place) => held !== place,
		(held, place) => {
			if (place.startsWith("day:")) reorder.onDay(held, place.slice("day:".length));
			else reorder.onOnto(held, place);
		},
	);
	return (
		<>
			<div
				class="ledger-reorder-bar"
				role="group"
				aria-label={`${entry.name}, ${reorder.where}`}
				data-reorder-bar={entry.id}
				onKeyDown={(event) => {
					const step = stepOfKey(event, "vertical");
					if (step === undefined) return;
					event.preventDefault();
					// Holding the keys down is one move, not a run to the end of the day.
					if (event.repeat) return;
					const buttons = [...event.currentTarget.querySelectorAll("button")];
					reorder.onStep(
						entry.id,
						step,
						buttons.findIndex((b) => b === document.activeElement) === 1 ? "down" : "up",
					);
				}}
			>
				<span class="ledger-grip" aria-hidden="true" {...grip}>
					<Icon name="grip" />
				</span>
				<span class="ledger-reorder-place">{reorder.where}</span>
				{reorder.canStep && (
					<>
						<Button
							variant="secondary"
							label={`Move up, ${entry.name}, ${reorder.where}`}
							onPress={() => {
								reorder.onStep(entry.id, -1, "up");
							}}
						>
							Move up
						</Button>
						<Button
							variant="secondary"
							label={`Move down, ${entry.name}, ${reorder.where}`}
							onPress={() => {
								reorder.onStep(entry.id, 1, "down");
							}}
						>
							Move down
						</Button>
					</>
				)}
				<span class="ledger-place-open" data-place-button={entry.id}>
					<Button
						variant="secondary"
						label={`${LEDGER_PLACE_WORDS.open}, ${entry.name}, ${reorder.where}`}
						onPress={() => {
							reorder.place.onOpen(entry.id);
						}}
					>
						{LEDGER_PLACE_WORDS.open}
					</Button>
				</span>
			</div>
			{reorder.place.form !== undefined && (
				<PlaceFormView
					form={reorder.place.form}
					error={reorder.place.error}
					actions={reorder.place}
					name={entry.name}
				/>
			)}
		</>
	);
}

/** One line in a Ledger day. */
export interface EntryButtonProps {
	entry: LedgerEntryView;
	/**
	 * Opens the entry's edit form. Without it the entry is read-only text, not a button: a button that
	 * does nothing would only mislead. With it the entry is one native button whose first words, for a screen reader, are
	 * "Edit" (or "View" when it is locked, or Private and someone else's).
	 */
	onOpen?: ((entry: LedgerEntryView) => void) | undefined;
	/**
	 * Opens the Edit this one panel of a planned date of a recurring item (a line no entry stands for yet, MR-251). Without it such a
	 * line is plain text.
	 */
	onOpenOccurrence?: ((entry: LedgerEntryView) => void) | undefined;
	/** The entry whose form is open: it gets the brand outline. */
	open?: boolean;
	/** Without it the entry can't be moved from here. */
	mover?: EntryMover | undefined;
	/** Set while the day's lines are being put in order, for a line that can be moved in its day. */
	reorder?: EntryReorder | undefined;
}

/** One entry on a day: amount colour and sign, status as outline + icon + word, lock, clock and tags. */
export function EntryButton({
	entry,
	onOpen,
	onOpenOccurrence,
	open = false,
	mover,
	reorder,
}: EntryButtonProps) {
	const movable = mover !== undefined && ledgerCanMove(entry);
	const reorderHere = reorder !== undefined && ledgerCanReorder(entry) ? reorder : undefined;
	const ordering = reorderHere !== undefined;
	const held =
		(movable && mover.drag.dragging.value === entry.id) || reorderHere?.drag.dragging.value === entry.id;
	const over = reorderHere?.drag.over.value === entry.id;
	const cls = `ledger-entry ledger-entry--${entry.status}${open ? " ledger-entry--open" : ""}${held ? " ledger-entry--held" : ""}${over ? " ledger-entry--over" : ""}`;
	// A planned date of a recurring item with no entry row behind it: its own panel changes this one date only (MR-251).
	if (entry.virtual && entry.occurrence !== undefined && onOpenOccurrence !== undefined) {
		return (
			<li class={cls}>
				<button
					type="button"
					class="ledger-entry-body ledger-entry-button"
					data-entry-id={entry.id}
					aria-expanded={open ? "true" : undefined}
					onClick={() => {
						onOpenOccurrence(entry);
					}}
				>
					<span class="visually-hidden">Edit this one: </span>
					<EntryContent entry={entry} />
				</button>
				<EntryFlag entryId={entry.id} />
			</li>
		);
	}
	// Any other recurring occurrence no entry row stands for yet has nothing to open.
	if (onOpen === undefined || entry.virtual) {
		return (
			<li class={cls}>
				<div class="ledger-entry-body">
					<EntryContent entry={entry} />
				</div>
				<TagChips chips={entry.tagChips ?? []} />
				<EntryFlag entryId={entry.id} />
				<LineNoteText note={entry.userNote} />
			</li>
		);
	}
	// While reordering, the line is dragged by its own handle (below), not as a whole to another day.
	const shortcuts = [movable ? LEDGER_MOVE_SHORTCUTS : "", ordering ? LEDGER_REORDER_SHORTCUTS : ""]
		.filter((part) => part !== "")
		.join(" ");
	const handle = movable && !ordering ? handleProps(mover.drag, entry.id, !mover.off) : undefined;
	const line =
		reorderHere === undefined
			? undefined
			: { "data-reorder-id": entry.id, "data-reorder-day": reorderHere.dayKey };
	return (
		<li class={cls} {...handle} {...line}>
			<button
				type="button"
				class="ledger-entry-body ledger-entry-button"
				data-entry-id={entry.id}
				aria-expanded={open ? "true" : undefined}
				aria-keyshortcuts={shortcuts === "" ? undefined : shortcuts}
				onClick={() => {
					onOpen(entry);
				}}
				onKeyDown={(event) => {
					// While reordering Shift with the up or down arrow moves the line within its day.
					const inDay = reorderHere === undefined ? undefined : stepOfKey(event, "vertical");
					if (reorderHere !== undefined && inDay !== undefined) {
						event.preventDefault();
						// Holding the keys down is one move, not a run to the end of the day.
						if (event.repeat) return;
						reorderHere.onStep(entry.id, inDay, "entry");
						return;
					}
					const step = stepOfKey(event);
					if (step === undefined || mover === undefined) return;
					event.preventDefault();
					// Holding the keys down is one move, not a walk across the week.
					if (event.repeat) return;
					// The page decides: while a form is open or a move is out, it says so (or waits) instead of moving.
					mover.onStep(entry.id, step);
				}}
			>
				<span class="visually-hidden">{entry.lock || entry.withheld ? "View " : "Edit "}</span>
				<EntryContent entry={entry} />
			</button>
			<TagChips chips={entry.tagChips ?? []} />
			<EntryFlag entryId={entry.id} />
			<LineNoteText note={entry.userNote} />
			{reorderHere !== undefined && <ReorderBar entry={entry} reorder={reorderHere} />}
		</li>
	);
}
