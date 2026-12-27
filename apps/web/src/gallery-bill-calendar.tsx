/**
 * The Bill calendar's states for `/gallery`: each is the pure `BillCalendarView` on core's own `billCalendar` over a few made-up
 * bills (so the words and levels are the real ones), plus loading and an error. The wide table shows only where the page is wide
 * enough for it (as the real page does), so a narrow gallery shows the list of weeks in its place. Nothing here is real data.
 */

import {
	billCalendar,
	parseIsoDate,
	weekAhead,
	weekAheadCard,
	PRIVATE_DESCRIPTION,
	type ForecastEntry,
	type ForecastRecurring,
	type PartnerSnapshot,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { LoadStatus } from "./components/LoadStatus.tsx";
import { BillCalendarView, TABLE_FROM_REM } from "./pages/bill-calendar/BillCalendarPage.tsx";
import { BILL_CALENDAR_WORDS as W } from "./pages/bill-calendar/bill-calendar-words.ts";
import { WeekAheadCardView } from "./pages/dashboard/week-ahead-widget.tsx";
import { useRemWide } from "./use-match-media.ts";

const d = parseIsoDate;
// Thu Dec 3 2026, 10:00 in New York.
const NOW = new Date("2026-12-03T15:00:00Z");

const monthly = (id: string, name: string, day: number, amountCents: number): ForecastRecurring => ({
	id,
	name,
	amountCents,
	schedule: { unit: "month", every: 1, day, start: d("2026-01-01"), shift: "none" },
});
const planned = (id: string, date: string, amountCents: number, note: string): ForecastEntry => ({
	id,
	date: d(date),
	amountCents,
	status: "planned",
	note,
	parts: [],
});

const snapshot = (openingCents: number, withBills = true): PartnerSnapshot => ({
	viewerId: "sample-b",
	people: [
		{ id: "sample-a", name: "Sample 1", role: "admin", avatar: null },
		{ id: "sample-b", name: "Sample 2", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 50_000,
	freshness: { trouble: false, lastLiveOkAt: NOW.getTime() },
	tagVocabulary: { envelopes: [], owners: [] },
	ledger: {
		openingCents,
		entries: withBills
			? [
					planned("e1", "2026-12-08", -4_500, "Garden gate"),
					planned("e2", "2026-12-12", -12_000, PRIVATE_DESCRIPTION),
					planned("e3", "2026-12-18", -8_000, "Late fee from last month"),
					planned("e4", "2026-12-22", 30_000, "Refund"),
				]
			: [],
		recurring: withBills
			? [
					monthly("r1", "Power", 5, -21_000),
					monthly("r2", "Water", 5, -6_500),
					monthly("r3", "Mortgage", 15, -140_000),
					monthly("r4", "Pay", 1, 300_000),
					monthly("r5", "Pay", 15, 300_000),
					monthly("r6", "Insurance", 28, -9_800),
				]
			: [],
		moves: [],
		envelopes: [],
	},
});

/** The table where the page is wide, the list of weeks where it is not (the same choice the page makes). */
function Auto({ month, opening, bills = true }: { month?: string; opening: number; bills?: boolean }) {
	const wide = useRemWide(TABLE_FROM_REM);
	const calendar = billCalendar(snapshot(opening, bills), NOW, month);
	return (
		<BillCalendarView calendar={calendar} layout={wide ? "table" : "agenda"} onMonth={() => undefined} />
	);
}

function Agenda({ month, opening, bills = true }: { month?: string; opening: number; bills?: boolean }) {
	const calendar = billCalendar(snapshot(opening, bills), NOW, month);
	return <BillCalendarView calendar={calendar} layout="agenda" onMonth={() => undefined} />;
}

const frame = (children: ComponentChildren): ComponentChildren => (
	<div class="bcal">
		<h2>{W.title}</h2>
		{children}
	</div>
);

/** One captioned state from `billCalendarStates`. */
export interface CalendarState {
	readonly title: string;
	readonly node: ComponentChildren;
}

/** The dashboard's This week card over the same made-up bills (a card box, as on the dashboard). */
const weekCard = (
	opening: number,
	bills = true,
	extra: readonly ForecastRecurring[] = [],
): ComponentChildren => {
	const base = snapshot(opening, bills);
	const week = weekAhead(
		{ ...base, ledger: { ...base.ledger, recurring: [...base.ledger.recurring, ...extra] } },
		NOW,
	);
	return (
		<div class="dash-w">
			<WeekAheadCardView card={weekAheadCard(week)} />
		</div>
	);
};

/**
 * Every `/gallery` state of the Bill calendar (loading, error, months as a table or a list of weeks) and of the
 * dashboard's This week card.
 */
export function billCalendarStates(): readonly CalendarState[] {
	const none = (): void => undefined;
	return [
		{
			title: "Bill calendar: loading",
			node: frame(<LoadStatus state="loading" title={W.loadTitle} message={W.loadMessage} onRetry={none} />),
		},
		{
			title: "Bill calendar: error with Try again",
			node: frame(<LoadStatus state="error" title={W.loadTitle} message={W.loadMessage} onRetry={none} />),
		},
		{ title: "Bill calendar: this month (list of weeks)", node: frame(<Agenda opening={400_000} />) },
		{ title: "Bill calendar: this month (table when wide)", node: frame(<Auto opening={400_000} />) },
		{
			title: "Bill calendar: a month with a day under the cushion and one below zero",
			node: frame(<Auto opening={-20_000} />),
		},
		{
			title: "Bill calendar: the same month as a list of weeks",
			node: frame(<Agenda opening={-20_000} />),
		},
		{
			title: "Bill calendar: next month, nothing due",
			node: frame(<Agenda month="2027-01" opening={400_000} bills={false} />),
		},
		{
			title: "Bill calendar: a month that ends where the forecast ends",
			node: frame(<Agenda month="2027-03" opening={400_000} />),
		},
		{
			title: "Bill calendar: a month beyond the forecast",
			node: frame(<Agenda month="2027-04" opening={400_000} />),
		},
		{ title: "This week card: bills, balance above the cushion", node: weekCard(400_000) },
		{ title: "This week card: a day under the cushion and one below zero", node: weekCard(-20_000) },
		{ title: "This week card: nothing due", node: weekCard(400_000, false) },
		{
			title: "This week card: more bills than it lists",
			node: weekCard(400_000, true, [
				monthly("x1", "Phone", 4, -5_000),
				monthly("x2", "Internet", 6, -7_000),
				monthly("x3", "Streaming", 7, -1_500),
				monthly("x4", "Gym", 8, -3_000),
			]),
		},
	];
}
