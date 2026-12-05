import type { LedgerEntryView } from "@home-budget/core";
import { Icon } from "../../components/Icon.tsx";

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
}

/** One entry on a day: amount colour and sign, status as outline + icon + word, lock, clock and tags. */
export function EntryButton({ entry, onOpen, open = false }: EntryButtonProps) {
	const cls = `ledger-entry ledger-entry--${entry.status}${open ? " ledger-entry--open" : ""}`;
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
	return (
		<li class={cls}>
			<button
				type="button"
				class="ledger-entry-body ledger-entry-button"
				data-entry-id={entry.id}
				aria-expanded={open ? "true" : undefined}
				onClick={() => {
					onOpen(entry);
				}}
			>
				<span class="visually-hidden">{entry.lock || entry.withheld ? "View " : "Edit "}</span>
				<EntryContent entry={entry} />
			</button>
		</li>
	);
}
