/**
 * Putting a day's lines in the order the household chose (MR-155). Pure, and imports nothing, so the day's column can use it.
 *
 * The order is display only. It decides which line is drawn first and nothing else: no balance, total, lock, forecast or
 * envelope reads it, and a day's end-of-day balance is the same whatever order its lines are in.
 *
 * A line may carry a `sortOrder` (0, 1, 2 ...). Lines that have one come first, by that number (the usual order breaks a tie);
 * lines that have none (new ones, and planned occurrences with no row yet) follow in the usual order. So a new line never
 * lands among the ones somebody placed, and a day nobody has ordered is exactly as it was.
 */

/** The most lines one day's order can hold (a request with more is refused; the database holds fewer than this). */
export const LEDGER_ORDER_MAX_LINES = 200;

/** `defaults` (already in the usual order) with the lines that have a place put first, by place. Never changes the lines. */
export function orderWithin<T>(defaults: readonly T[], placeOf: (line: T) => number | undefined): T[] {
	const placed = defaults.flatMap((line) => {
		const place = placeOf(line);
		return place === undefined ? [] : [{ line, place }];
	});
	// A stable sort: two lines with the same place stay in the usual order.
	placed.sort((a, b) => a.place - b.place);
	const rest = defaults.filter((line) => placeOf(line) === undefined);
	return [...placed.map((p) => p.line), ...rest];
}
