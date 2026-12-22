/**
 * The "This week" dashboard card: the bills due in the next seven days, day by day, and where the balance is lowest.
 * Everything it says comes from core's `weekAheadCard` (itself cut from the week-ahead reading Ask Bob and the morning brief
 * use), so this file only draws: no money is added or compared here. A private bill shows its amount and day and no name.
 * States: nothing due and the bills, each with the lowest balance unless there is nothing to judge; it reads the dashboard's own snapshot, so it never loads.
 */

import { widgetTitle, type WeekAheadCard } from "@home-budget/core";
import { useId } from "preact/hooks";
import { Icon } from "../../components/Icon.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { WEEK_WORDS } from "./week-ahead-words.ts";

/** The card for a week: the pure view (the gallery and the tests draw each state with it). */
export function WeekAheadCardView({ card }: { readonly card: WeekAheadCard }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const { lowest } = card;
	return (
		<section class="card dash-week" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{widgetTitle("week-ahead")}</h2>
			{card.state === "quiet" ? (
				<p class="dash-week-quiet">{WEEK_WORDS.nothingDue}</p>
			) : (
				<>
					<p class="dash-week-total">
						<span>{WEEK_WORDS.dueInAll}</span> <Money cents={card.dueCents} plain />
					</p>
					<ul class="dash-week-days" role="list">
						{card.days.map((day) => (
							<li key={day.date}>
								<h3 class="dash-week-day">{day.label}</h3>
								<ul class="dash-week-bills" role="list">
									{day.bills.map((bill) => (
										<li key={bill.key}>
											<span class="dash-week-name">
												{bill.name}
												{bill.wasDue !== undefined && <span class="dash-week-was"> ({bill.wasDue})</span>}
											</span>
											<Money cents={bill.amountCents} flow />
										</li>
									))}
								</ul>
							</li>
						))}
					</ul>
					{card.more > 0 && <p class="dash-week-more">{WEEK_WORDS.more(card.more)}</p>}
				</>
			)}
			{lowest !== undefined && (
				<p class={`dash-week-low${lowest.level === "ok" ? "" : " dash-week-low--warn"}`}>
					{lowest.level !== "ok" && <Icon name="alert" />}
					<span>
						{WEEK_WORDS.lowest}, {lowest.label}: <Money cents={lowest.cents} />. {lowest.words}.
					</span>
				</p>
			)}
		</section>
	);
}
