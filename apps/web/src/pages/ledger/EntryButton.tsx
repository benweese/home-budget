import { ledgerCanMove, LEDGER_MOVE_SHORTCUTS, type LedgerEntryView } from "@home-budget/core";
import { Icon } from "../../components/Icon.tsx";
import { handleProps, stepOfKey, type DragState } from "../../move/drag-move.ts";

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
				<span class={`ledger-entry-money hb-amount ledger-entry-money--${entry.direction}`}>
					<Marks entry={entry} />
					<span class="visually-hidden">{entry.directionWords} </span>
					{entry.amountText}
				</span>
			</span>
			{entry.amountChanged !== undefined && <span class="ledger-entry-was">{entry.amountChanged.text}</span>}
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

export interface EntryButtonProps {
	entry: LedgerEntryView;
	/**
	 * Opens the entry's edit form. Without it the entry is read-only text, not a button: a button that
	 * does nothing would only mislead. With it the entry is one native button whose first words, for a screen reader, are
	 * "Edit" (or "View" when it is locked, or Private and someone else's).
	 */
	onOpen?: ((entry: LedgerEntryView) => void) | undefined;
	/** The entry whose form is open: it gets the brand outline. */
	open?: boolean;
	/** Without it the entry can't be moved from here. */
	mover?: EntryMover | undefined;
}

/** One entry on a day: amount colour and sign, status as outline + icon + word, lock, clock and tags. */
export function EntryButton({ entry, onOpen, open = false, mover }: EntryButtonProps) {
	const movable = mover !== undefined && ledgerCanMove(entry);
	const held = movable && mover.drag.dragging.value === entry.id;
	const cls = `ledger-entry ledger-entry--${entry.status}${open ? " ledger-entry--open" : ""}${held ? " ledger-entry--held" : ""}`;
	// A recurring occurrence no entry row stands for yet has nothing to open.
	if (onOpen === undefined || entry.virtual) {
		return (
			<li class={cls}>
				<div class="ledger-entry-body">
					<EntryContent entry={entry} />
				</div>
			</li>
		);
	}
	const handle = movable ? handleProps(mover.drag, entry.id, !mover.off) : undefined;
	return (
		<li class={cls} {...handle}>
			<button
				type="button"
				class="ledger-entry-body ledger-entry-button"
				data-entry-id={entry.id}
				aria-expanded={open ? "true" : undefined}
				aria-keyshortcuts={movable ? LEDGER_MOVE_SHORTCUTS : undefined}
				onClick={() => {
					onOpen(entry);
				}}
				onKeyDown={(event) => {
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
		</li>
	);
}
