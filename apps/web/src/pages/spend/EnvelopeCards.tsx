import type { EnvelopeCard } from "@home-budget/core";
import { useId, useState } from "preact/hooks";
import { AppLink } from "../../components/AppLink.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Money, MoneyParts } from "../../components/Money.tsx";
import { envelopeChargesPath } from "../../paths.ts";
import { ENVELOPES_WIDE, useMatchMedia } from "../../use-match-media.ts";

/**
 * One envelope as a sentence in reading order: "Groceries, $127.60 left of $245.00". A weekly envelope closed for the week reads
 * "Shopping, Closed this week, $12.00 spent" with a padlock: it holds nothing back, so no "left" is promised (MR-184). Its name is a link to the envelope's
 * charges; the link's box is stretched over the whole card (CSS), so the card is the target.
 */
function Card({ card, asOf }: { card: EnvelopeCard; asOf: string | undefined }) {
	const over = card.status === "over";
	const unset = card.status === "not set up";
	// Closed for the week (MR-184), and not over: a padlock beside the words "Closed this week" (never only a colour).
	const closed = card.status === "closed";
	return (
		<li
			class={`spend-envelope${card.dimmed ? " spend-envelope--dimmed" : ""}${over ? " spend-envelope--over" : ""}${closed ? " spend-envelope--closed" : ""}`}
		>
			<p>
				<span class="spend-envelope-name">
					<AppLink href={envelopeChargesPath(card.id)} class="spend-envelope-link">
						{card.name}
						<span class="visually-hidden">, see the charges</span>
					</AppLink>
				</span>
				<span class="visually-hidden">, </span>
				{card.private && card.name !== "Private" && <span class="spend-tag">Private</span>}
				<span class={`spend-envelope-big hb-amount${over ? " spend-over" : ""}`}>
					{over && <Icon name="alert" />}
					{closed && <Icon name="lock" />}
					{over && <span class="visually-hidden">Over budget, </span>}
					<MoneyParts parts={card.bigParts} />
				</span>{" "}
				<span class={`spend-envelope-small${unset ? "" : " hb-amount"}`}>{card.small}</span>
				{asOf !== undefined && <span class="spend-envelope-asof">{asOf}</span>}
			</p>
		</li>
	);
}

/** What the cards need of a page's view model: both Partner's page and the dashboard have it. */
export interface EnvelopeCardsHome {
	readonly envelopes: {
		readonly cards: readonly EnvelopeCard[];
		readonly more: readonly EnvelopeCard[];
		/** What the forecast still holds back for these cards, in cents: core's Open total (the page draws it as money). */
		readonly openCents: number;
	};
	readonly admin: { readonly name: string };
	readonly freshness: { readonly asOfText?: string };
}

/** The "Envelopes this week" cards on the spend page, the dashboard and the Lynx Ledger. */
export interface EnvelopeCardsViewProps {
	readonly home: EnvelopeCardsHome;
	/** The id of the "Envelopes this week" heading (the page's section is named by it). */
	readonly titleId: string;
	/** On a phone: start open (Partner's page, where the envelopes are the main answer). Default: collapsed. */
	readonly startOpen?: boolean;
	/** A phone width (below 60rem): the cards collapse behind a toggle. From 60rem there is no toggle. */
	readonly narrow: boolean;
}

/**
 * The weekly envelopes, then the open custom ones behind a native "More envelopes" control, under their own heading.
 *
 * **Phone only (`narrow`):** the heading holds one native toggle button (`aria-expanded`, a written label, 44px).
 * Collapsed, the cards are `hidden` and the Open total (core's `openCents`: what the forecast still holds back) shows as
 * text under the heading (read once, after the heading: the button is not described by it). When the numbers may be out of date it is dimmed like the cards. **From 60rem there is no toggle:** a plain heading and the
 * cards, always. Only one of the two headings is ever rendered (a screen reader hears one), and nothing animates.
 * Whether it is open is this mount's own state (`startOpen`), not saved. A household with no envelopes has nothing to
 * collapse: the same note at every width, no toggle.
 */
export function EnvelopeCardsView({ home, titleId, startOpen = false, narrow }: EnvelopeCardsViewProps) {
	const [open, setOpen] = useState(startOpen);
	const bodyId = useId();
	const { cards, more, openCents } = home.envelopes;
	const asOf = home.freshness.asOfText;
	const none = cards.length === 0 && more.length === 0;
	const toggles = narrow && !none;
	const collapsed = toggles && !open;
	return (
		<>
			{toggles ? (
				<h2 id={titleId} class="spend-env-heading">
					<button
						type="button"
						class="spend-env-toggle"
						aria-expanded={open}
						aria-controls={bodyId}
						onClick={() => {
							setOpen(!open);
						}}
					>
						<Icon name={open ? "chevron-up" : "chevron-down"} />
						<span>Envelopes this week</span>
					</button>
				</h2>
			) : (
				<h2 id={titleId}>Envelopes this week</h2>
			)}
			{asOf !== undefined && <p class="spend-asof">{asOf}</p>}
			{collapsed && (
				<p class={`spend-env-open${asOf !== undefined ? " spend-env-open--dimmed" : ""}`}>
					Open{" "}
					<strong>
						<Money cents={openCents} />
					</strong>
					<span class="visually-hidden"> held back for this week's envelopes</span>
				</p>
			)}
			{none ? (
				<p>No envelopes are set up yet. Ask {home.admin.name} to add them.</p>
			) : (
				<div id={bodyId} hidden={collapsed}>
					<ul class="spend-envelopes">
						{cards.map((c) => (
							<Card key={c.id} card={c} asOf={asOf} />
						))}
					</ul>
					{more.length > 0 && (
						<details class="spend-more">
							<summary>{`More envelopes (${String(more.length)})`}</summary>
							<ul class="spend-envelopes">
								{more.map((c) => (
									<Card key={c.id} card={c} asOf={asOf} />
								))}
							</ul>
						</details>
					)}
				</div>
			)}
		</>
	);
}

/** The shared widget on a page: the phone/desktop choice is read from the screen (`useMatchMedia`, no flash). */
export function EnvelopeCards({
	home,
	titleId,
	startOpen,
}: {
	home: EnvelopeCardsHome;
	titleId: string;
	startOpen?: boolean;
}) {
	const wide = useMatchMedia(ENVELOPES_WIDE);
	return (
		<EnvelopeCardsView home={home} titleId={titleId} narrow={!wide} {...(startOpen ? { startOpen } : {})} />
	);
}
