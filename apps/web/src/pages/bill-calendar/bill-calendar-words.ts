/** The Bill calendar page's fixed words. Sentences that hold a day or a figure are built here from core's facts. */

import {
	FORECAST_DAYS,
	formatDay,
	formatMoney,
	type BalanceLevel,
	type BillCalendar,
	type CalendarDay,
	type IsoDate,
} from "@home-budget/core";

/** "Thu, Dec 3" without its weekday: "Dec 3". */
export const shortDay = (date: IsoDate): string => formatDay(date).split(", ").at(1) ?? "";

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

export const BILL_CALENDAR_WORDS = {
	title: "Bill calendar",
	intro: "What is due each day, what comes in, and where the balance ends the day.",
	previous: "Previous month",
	next: "Next month",
	monthGroup: "Choose a month",
	previousReason: "This is the current month. Days before today are in the Lynx Ledger.",
	nextReason: "There is no forecast past this month.",
	summaryTitle: "This month",
	billsDue: "Bills due",
	moneyIn: "Money in",
	lowestDay: "Lowest day",
	noLowest: "No forecast days",
	today: "Today",
	lowestMark: "Lowest day of the month",
	nothingDue: "Nothing due",
	privateBill: "Private bill",
	privateIncome: "Private money in",
	ends: "Ends the day at",
	passed: "Passed",
	noForecast: "No forecast",
	agendaTitle: "Day by day",
	tableCaption: (label: string) => `${label}: bills due, money in and the balance at the end of each day`,
	weekHeading: (from: IsoDate, to: IsoDate) =>
		from === to ? shortDay(from) : `${shortDay(from)} to ${shortDay(to)}`,
	wasDue: (date: IsoDate) => `was due ${formatDay(date)}`,
	loadTitle: "Couldn't load the bill calendar",
	loadMessage: "Check the connection and try again.",
	emptyMonth: (label: string) => `No bills are due in ${label}.`,
	partTitle: "Part of this month",
	noForecastTitle: "No forecast",
	shown: (label: string) => `Showing ${label}`,
	count: (n: number) => plural(n, "bill", "bills"),
} as const;

/** The words a day's balance level wears beside its icon ("Above the cushion" says nothing is wrong). */
export const LEVEL_WORDS: Readonly<Record<BalanceLevel, string>> = {
	ok: "Above the cushion",
	"under-cushion": "Under the cushion",
	"below-zero": "Below zero",
};

/** What the forecast does and doesn't cover, said for the month shown; none when it covers all of it. */
export function coverageNote(
	calendar: BillCalendar,
	layout: "table" | "agenda" = "table",
): string | undefined {
	const limit = `${formatDay(calendar.forecastTo)}, ${calendar.forecastTo.slice(0, 4)}`;
	switch (calendar.coverage) {
		case "full":
			return undefined;
		case "partial":
			return calendar.days.some((day) => day.state === "beyond")
				? `The forecast covers ${String(FORECAST_DAYS)} days, through ${limit}. ${
						layout === "agenda"
							? "Days after that are left out of this list: they have no bills or balances yet."
							: "Days after that are marked No forecast: they have no bills or balances yet."
					}`
				: `${
						layout === "agenda"
							? "Days before today are left out of this list."
							: "Days before today are marked Passed."
					} The Lynx Ledger has what already happened.`;
		case "beyond":
			return `${calendar.label} is past the forecast, which covers ${String(FORECAST_DAYS)} days from today, through ${limit}. No bills or balances are shown for it, because they would only be guesses.`;
		case "past":
			return `${calendar.label} is over. The Lynx Ledger has what happened.`;
	}
}

/** The lowest-day line: "Thu, Dec 3, $1,000.00, under the $500.00 cushion". */
export function lowestWords(calendar: BillCalendar): string | undefined {
	const low = calendar.lowest;
	if (low === undefined) return undefined;
	const cushion = formatMoney(calendar.cushionCents);
	const how =
		low.level === "below-zero"
			? "below zero"
			: low.level === "under-cushion"
				? `under the ${cushion} cushion`
				: "";
	return how === "" ? formatDay(low.date) : `${formatDay(low.date)}, ${how}`;
}

/** A day's name in the table, for a screen reader. */
export const dayName = (day: CalendarDay): string => formatDay(day.date);
