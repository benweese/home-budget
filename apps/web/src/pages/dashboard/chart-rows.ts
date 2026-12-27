/** The balance chart as a table of days: the same facts as the picture, in words, one row per day. */

import { formatDay, formatMoney, signedMoney, type BalanceChart, type IsoDate } from "@home-budget/core";

/** One row of the balance chart's table form. */
export interface DayRow {
	readonly date: IsoDate;
	/** "Thu, Dec 3". */
	readonly day: string;
	/** The balance at the end of the day: "$6,124.00", or "−$136.32" below zero (MR-160). */
	readonly balance: string;
	/** The same balance in cents: the table draws it red or green. */
	readonly balanceCents: number;
	/** What marks the day, in words: Today, Weekend, a holiday's name, Payday, Below zero, Under the cushion. */
	readonly notes: readonly string[];
	readonly belowZero: boolean;
}

/** One row per chart day, in order, with every flag the chart draws said as a note. */
export function dayRows(chart: BalanceChart): DayRow[] {
	return chart.points.map((point, index): DayRow => {
		const notes: string[] = [];
		if (index === chart.todayIndex) notes.push("Today");
		for (const band of chart.bands) {
			if (index < band.firstIndex || index > band.lastIndex) continue;
			notes.push(band.kind === "holiday" ? `Bank holiday: ${band.name}` : band.name);
		}
		for (const payday of chart.paydays) {
			if (payday.index !== index) continue;
			const label = payday.mortgage ? "Mortgage payday" : "Payday";
			const checks = payday.checks > 1 ? ` (${String(payday.checks)} checks)` : "";
			notes.push(payday.cents > 0 ? `${label} ${formatMoney(payday.cents)}${checks}` : label);
		}
		if (point.belowZero) notes.push("Below zero");
		else if (point.underCushion) notes.push("Under the cushion");
		return {
			date: point.date,
			day: formatDay(point.date),
			balance: signedMoney(point.cents).text,
			balanceCents: point.cents,
			notes,
			belowZero: point.belowZero,
		};
	});
}
