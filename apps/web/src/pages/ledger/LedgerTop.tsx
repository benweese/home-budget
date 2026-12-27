import type { LedgerView } from "@home-budget/core";
import type { Ref } from "preact";
import { useId } from "preact/hooks";
import { Icon } from "../../components/Icon.tsx";
import { LinkButton } from "../../components/LinkButton.tsx";
import { Money, MoneyParts } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { EnvelopeCards } from "../spend/EnvelopeCards.tsx";
import { PATHS } from "../../paths.ts";
import { lowestLine } from "./lowest-line.ts";

/** "Checking today": the forecast's end-of-day balance with words and an icon, the lowest day ahead, the Updated line. */
export function CheckingCard({ view }: { view: LedgerView }) {
	const { header } = view;
	const tone = header.checking.tone;
	const lowest = lowestLine(header.lowest.parts);
	return (
		<div class="card ledger-checking">
			<p class="ledger-label" aria-hidden="true">
				{header.label}
			</p>
			<p class="ledger-checking-amount">
				<span class="visually-hidden">{header.label} </span>
				<Money cents={header.checking.cents} />
			</p>
			<p class={`ledger-status ledger-tone--${tone}`}>
				<Icon name={header.checking.icon} />
				{header.statusText}
			</p>
			<p class="ledger-small ledger-lowest">
				<span class="ledger-lowest-label">{lowest.label}</span>{" "}
				<span class="ledger-lowest-part ledger-lowest-amount">
					{lowest.amount !== undefined && <MoneyParts parts={[lowest.amount]} />}
				</span>{" "}
				<span class="ledger-lowest-part ledger-lowest-day">{lowest.day}</span>
			</p>
			<p class="ledger-small ledger-muted">{header.updatedText}</p>
		</div>
	);
}

/** The card of Ledger actions above the days. */
export interface ActionsCardProps {
	view: LedgerView;
	/** Whether the "Add a transaction" form is on the page (the button says so with aria-expanded). */
	addOpen: boolean;
	/** The id of the form the Add button controls. */
	addId: string;
	onJump: () => void;
	onToggleAdd: () => void;
	addRef?: Ref<HTMLButtonElement> | undefined;
	/** The admin's "Find and fix" button (MR-180): given only where the panel can open. */
	find?: FindButton | undefined;
}

/** The admin's button that opens Find and fix. */
export interface FindButton {
	readonly open: boolean;
	readonly id: string;
	readonly onToggle: () => void;
	readonly buttonRef?: Ref<HTMLButtonElement> | undefined;
}

/**
 * The Danger zone button (yellow, or red when a listed day is below zero, with dark text, 6:1 or better), the days it lists
 * in words, "Add a transaction" and the payday line. With no day under the cushion the button is hidden and a line with a
 * check says so.
 */
export function ActionsCard({ view, addOpen, addId, onJump, onToggleAdd, addRef, find }: ActionsCardProps) {
	const { danger } = view;
	return (
		<div class="card ledger-actions">
			<div class="ledger-buttons">
				{!danger.hidden && (
					<button
						type="button"
						class={`hb-button ledger-danger ledger-danger--${danger.tone}`}
						onClick={onJump}
					>
						<Icon name="alert" /> Danger zone
					</button>
				)}
				<button
					type="button"
					class="hb-button hb-button--primary"
					aria-expanded={addOpen}
					aria-controls={addId}
					{...(addRef === undefined ? {} : { ref: addRef })}
					onClick={onToggleAdd}
				>
					<Icon name="plus" /> Add a transaction
				</button>
				{find !== undefined && (
					<button
						type="button"
						class="hb-button hb-button--secondary"
						aria-expanded={find.open}
						aria-controls={find.id}
						{...(find.buttonRef === undefined ? {} : { ref: find.buttonRef })}
						onClick={find.onToggle}
					>
						Find and fix
					</button>
				)}
				<LinkButton href={PATHS.ledgerSearch} internal>
					Search
				</LinkButton>
			</div>
			{danger.hidden ? (
				<p class="ledger-line ledger-tone--ok">
					<Icon name="check" />
					<span>{danger.clearText}</span>
				</p>
			) : (
				<div class={`ledger-danger-list ledger-tone--${danger.tone === "red" ? "below" : "under"}`}>
					<p class="ledger-line">
						<Icon name="alert" />
						<span>{danger.headline}:</span>
					</p>
					<ul>
						{danger.items.flatMap((item) =>
							item.days.map((day) => <li key={`${item.columnKey}${day.date}`}>{day.text}</li>),
						)}
					</ul>
				</div>
			)}
			<p class="ledger-line ledger-muted">
				<Icon name="info" />
				<span>
					<MoneyParts parts={view.header.paydayParts} />
				</span>
			</p>
		</div>
	);
}

/**
 * "Envelopes this week": the shared cards, as the dashboard shows them. The widget owns the heading and the phone-only
 * collapse; the page names its section by the widget's heading (`titleId`) and passes core's Open total as money.
 */
export function EnvelopesCard({ view, adminName }: { view: LedgerView; adminName: string }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const { envelopes } = view;
	const home = {
		envelopes: { cards: envelopes.cards, more: envelopes.more, openCents: envelopes.open.cents },
		admin: { name: adminName },
		freshness: {},
	};
	return (
		<section class="card ledger-envelopes" aria-labelledby={labelledBy}>
			<EnvelopeCards home={home} titleId={titleId} />
			<p class="spend-asof">{envelopes.weekText}</p>
		</section>
	);
}
