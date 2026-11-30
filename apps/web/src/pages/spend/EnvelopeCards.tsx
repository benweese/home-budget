import type { EnvelopeCard } from "@home-budget/core";
import { Icon } from "../../components/Icon.tsx";

/** One envelope as a sentence in reading order: "Groceries, $127.60 left of $245.00". */
function Card({ card, asOf }: { card: EnvelopeCard; asOf: string | undefined }) {
	const over = card.status === "over";
	const unset = card.status === "not set up";
	return (
		<li
			class={`spend-envelope${card.dimmed ? " spend-envelope--dimmed" : ""}${over ? " spend-envelope--over" : ""}`}
		>
			<p>
				<span class="spend-envelope-name">{card.name}</span>
				<span class="visually-hidden">, </span>
				{card.private && card.name !== "Private" && <span class="spend-tag">Private</span>}
				<span class={`spend-envelope-big hb-amount${over ? " spend-over" : ""}`}>
					{over && <Icon name="alert" />}
					{card.big}
				</span>{" "}
				<span class={`spend-envelope-small${unset ? "" : " hb-amount"}`}>{card.small}</span>
				{asOf !== undefined && <span class="spend-envelope-asof">{asOf}</span>}
			</p>
		</li>
	);
}

/** What the cards need of a page's view model: both Partner's page and the dashboard have it. */
export interface EnvelopeCardsHome {
	readonly envelopes: { readonly cards: readonly EnvelopeCard[]; readonly more: readonly EnvelopeCard[] };
	readonly admin: { readonly name: string };
	readonly freshness: { readonly asOfText?: string };
}

/** The three weekly envelopes, then the open custom ones behind a native "More envelopes" control. */
export function EnvelopeCards({ home }: { home: EnvelopeCardsHome }) {
	const { cards, more } = home.envelopes;
	const asOf = home.freshness.asOfText;
	if (cards.length === 0 && more.length === 0) {
		return <p>No envelopes are set up yet. Ask {home.admin.name} to add them.</p>;
	}
	return (
		<>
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
		</>
	);
}
