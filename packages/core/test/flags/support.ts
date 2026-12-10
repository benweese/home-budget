/** Builders for the flag rule tests: one household day (Thu Dec 3 2026) and small entries, bills and envelopes. */

import {
	addDays,
	parseIsoDate,
	type Envelope,
	type FlagEntry,
	type FlagRecurring,
	type FlagsInput,
	type IsoDate,
} from "../../src/index.ts";

export const d = parseIsoDate;
export const TODAY: IsoDate = d("2026-12-03");

let counter = 0;
export const resetIds = (): void => {
	counter = 0;
};

/** Money out that happened. `cents` is positive. */
export function charge(
	date: string | IsoDate,
	cents: number,
	note: string,
	over: Partial<FlagEntry> = {},
): FlagEntry {
	counter += 1;
	return {
		id: `e${String(counter).padStart(3, "0")}`,
		date: d(date),
		amountCents: -cents,
		status: "posted",
		note,
		parts: [],
		...over,
	};
}

/** `days` days before `from`, as a date. */
export const ago = (days: number, from: IsoDate = TODAY): IsoDate => addDays(from, -days);

export const bill = (
	id: string,
	name: string,
	cents: number,
	over: Partial<FlagRecurring> = {},
): FlagRecurring => ({
	id,
	name,
	amountCents: -cents,
	schedule: { unit: "month", every: 1, day: 20, start: d("2026-01-01"), shift: "none" },
	kind: "fixed",
	...over,
});

export const weekly = (
	id: string,
	name: string,
	cents: number,
	amounts: readonly [string, number][] = [["2026-01-01", cents]],
	over: Partial<Envelope> = {},
): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: amounts.map(([from, c]) => ({ from: d(from), cents: c })) },
	private: false,
	createdBy: "gomez",
	builtIn: false,
	...over,
});

export const input = (over: Partial<FlagsInput> = {}): FlagsInput => ({
	today: TODAY,
	entries: [],
	recurring: [],
	envelopes: [],
	moves: [],
	...over,
});

/** Several earlier charges at one store, spread over the weeks before `before`. */
export function history(
	note: string,
	amounts: readonly number[],
	before: IsoDate = TODAY,
	gap = 9,
): FlagEntry[] {
	return amounts.map((cents, i) => charge(ago(gap * (amounts.length - i) + 2, before), cents, note));
}
