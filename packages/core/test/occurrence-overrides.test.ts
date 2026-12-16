import { describe, expect, it } from "vitest";
import {
	applyOccurrencePlan,
	buildForecast,
	occurrenceEditCheck,
	occurrenceForm,
	occurrenceRestoreCheck,
	occurrenceSkipCheck,
	overrideProblem,
	OCCURRENCE_ONLY_THIS,
	type ForecastEntry,
	type ForecastRecurring,
	type LedgerSnapshot,
	type OccurrenceOverride,
	type RecurringLine,
	type Schedule,
} from "../src/index.ts";
import { ledgerColumn, ledgerContext } from "../src/ledger-columns.ts";
import { d, entry, ledgerOf, now, today } from "./ledger-fixture.ts";

// Thu Dec 3 2026 is today. The crypt insurance falls on the 20th of each month, no shift: Dec 20, Jan 20, Feb 20.
const monthly: Schedule = { unit: "month", every: 1, day: 20, start: d("2026-01-20"), shift: "none" };
const crypt: ForecastRecurring = {
	id: "crypt",
	name: "Crypt insurance",
	amountCents: -12_000,
	schedule: monthly,
};
const pay: ForecastRecurring = {
	id: "pay",
	name: "Gallery pay",
	amountCents: 145_000,
	schedule: { unit: "month", every: 1, day: 15, start: d("2026-01-15"), shift: "none" },
	paycheck: "paycheck",
};

const forecastOf = (
	overrides: readonly OccurrenceOverride[] | undefined,
	recurring = [crypt, pay],
	entries: readonly ForecastEntry[] = [],
) =>
	buildForecast({
		today,
		openingCents: 100_000,
		entries,
		recurring,
		envelopes: [],
		moves: [],
		...(overrides === undefined ? {} : { overrides }),
	});

const linesOf = (f: ReturnType<typeof forecastOf>, itemId: string) =>
	f.days.flatMap((day) =>
		day.lines.flatMap((l) =>
			l.kind === "recurring" && l.itemId === itemId ? [{ date: day.date, line: l }] : [],
		),
	);

const skip = (itemId: string, scheduled: string): OccurrenceOverride => ({
	itemId,
	scheduled: d(scheduled),
	action: "skip",
});
const change = (
	itemId: string,
	scheduled: string,
	rest: Partial<OccurrenceOverride>,
): OccurrenceOverride => ({
	itemId,
	scheduled: d(scheduled),
	action: "override",
	...rest,
});

describe("the forecast with an occurrence override (MR-251)", () => {
	it("reads the same with no override as with an empty list", () => {
		expect(forecastOf([])).toEqual(forecastOf(undefined));
		expect(forecastOf(undefined).skipped).toEqual([]);
	});

	it("skips only the named date: the rule's other dates still come", () => {
		const f = forecastOf([skip("crypt", "2026-12-20")]);
		const dates = linesOf(f, "crypt").map((x) => x.date);
		expect(dates).toEqual(["2027-01-20", "2027-02-20"]);
		expect(f.skipped).toEqual([
			{
				itemId: "crypt",
				name: "Crypt insurance",
				scheduled: "2026-12-20",
				actual: "2026-12-20",
				amountCents: -12_000,
			},
		]);
		// The balance is $120.00 higher from Dec 20 until the next one.
		const plain = forecastOf([]);
		const at = (x: typeof f, day: string) => x.days.find((y) => y.date === day)?.endingCents;
		expect((at(f, "2026-12-25") ?? 0) - (at(plain, "2026-12-25") ?? 0)).toBe(12_000);
		expect((at(f, "2027-01-25") ?? 0) - (at(plain, "2027-01-25") ?? 0)).toBe(12_000);
		expect(at(f, "2026-12-19")).toBe(at(plain, "2026-12-19"));
	});

	it("changes only the named date's amount and name, and says what the rule says", () => {
		const f = forecastOf([
			change("crypt", "2026-12-20", { amountCents: -15_500, name: "Crypt insurance (renewal)" }),
		]);
		const [dec, jan] = linesOf(f, "crypt");
		expect(dec?.line).toMatchObject({
			amountCents: -15_500,
			name: "Crypt insurance (renewal)",
			scheduled: "2026-12-20",
			rule: { name: "Crypt insurance", amountCents: -12_000, actual: "2026-12-20" },
		});
		expect(jan?.line).toMatchObject({ amountCents: -12_000, name: "Crypt insurance" });
		expect(jan?.line.rule).toBeUndefined();
	});

	it("moves a date to another day (an exact day: no shift on top)", () => {
		const f = forecastOf([change("crypt", "2026-12-20", { day: d("2026-12-28") })]);
		const [dec] = linesOf(f, "crypt");
		expect(dec?.date).toBe("2026-12-28");
		expect(dec?.line.scheduled).toBe("2026-12-20");
		expect(dec?.line.rule?.actual).toBe("2026-12-20");
	});

	it("finds a date moved later when its scheduled day has already passed", () => {
		// Today is Dec 3; the Nov 25 occurrence of a bill moved to Dec 5 is still ahead.
		const nov: ForecastRecurring = {
			...crypt,
			id: "nov",
			schedule: { ...monthly, day: 25 },
		};
		const f = forecastOf([change("nov", "2026-11-25", { day: d("2026-12-05"), amountCents: -9_900 })], [nov]);
		const [first] = linesOf(f, "nov");
		expect(first?.date).toBe("2026-12-05");
		expect(first?.line.amountCents).toBe(-9_900);
	});

	it("shows nothing for a date moved before today, and none from outside the window", () => {
		const f = forecastOf([change("crypt", "2026-12-20", { day: d("2026-12-01") })]);
		expect(linesOf(f, "crypt").map((x) => x.date)).toEqual(["2027-01-20", "2027-02-20"]);
		expect(f.skipped).toEqual([]);
	});

	it("moves a payday with the override", () => {
		const f = forecastOf([change("pay", "2026-12-15", { day: d("2026-12-17") })]);
		expect(f.days.find((x) => x.date === "2026-12-15")?.flags.payday).toBe(false);
		expect(f.days.find((x) => x.date === "2026-12-17")?.flags.payday).toBe(true);
	});

	it("ignores an override once an entry stands for the occurrence (the entry's own values rule)", () => {
		const stands = entry("2026-12-21", -13_000, {
			status: "pending",
			recurring: { itemId: "crypt", scheduled: d("2026-12-20") },
		});
		const f = forecastOf([skip("crypt", "2026-12-20")], [crypt], [stands]);
		expect(f.skipped).toEqual([]);
		expect(linesOf(f, "crypt").map((x) => x.date)).toEqual(["2027-01-20", "2027-02-20"]);
		expect(f.days.find((x) => x.date === "2026-12-21")?.lines.map((l) => l.kind)).toEqual(["entry"]);
	});

	it("doesn't touch an override for another item or another date", () => {
		const f = forecastOf([skip("pay", "2026-12-15"), skip("crypt", "2026-11-20")]);
		expect(linesOf(f, "crypt").map((x) => x.date)).toEqual(["2026-12-20", "2027-01-20", "2027-02-20"]);
		expect(linesOf(f, "pay").map((x) => x.date)).toEqual(["2027-01-15", "2027-02-15"]);
	});

	it("rejects an amount that isn't whole cents", () => {
		expect(() => forecastOf([change("crypt", "2026-12-20", { amountCents: -12.5 })])).toThrow(RangeError);
	});

	it("checks an override's pieces", () => {
		expect(overrideProblem(skip("crypt", "2026-12-20"))).toBeUndefined();
		expect(overrideProblem({ ...skip("crypt", "2026-12-20"), amountCents: -1 })).toMatch(/nothing else/);
		expect(overrideProblem(change("crypt", "2026-12-20", {}))).toMatch(/amount, the name or the day/);
		expect(overrideProblem(change("crypt", "2026-12-20", { amountCents: 0 }))).toMatch(/\$0\.00/);
		expect(overrideProblem(change("crypt", "2026-12-20", { amountCents: 1.5 }))).toMatch(/whole cents/);
		expect(overrideProblem(change("crypt", "2026-12-20", { name: " " }))).toMatch(/name/);
		expect(overrideProblem(change("crypt", "2026-12-20", { name: "x".repeat(101) }))).toMatch(/name/);
		expect(overrideProblem(change("crypt", "2026-12-20", { name: "x".repeat(100) }))).toBeUndefined();
		expect(overrideProblem(change("crypt", "2026-12-20", { day: d("2026-12-22") }))).toBeUndefined();
	});
});

const ref = { itemId: "crypt", scheduled: d("2026-12-20") };
const snapshot = (overrides?: readonly OccurrenceOverride[]): LedgerSnapshot => {
	const s = ledgerOf({ recurring: [crypt] });
	return overrides === undefined ? s : { ...s, ledger: { ...s.ledger, overrides } };
};
const typed = { ...ref, amountText: "120.00", name: "Crypt insurance", date: "2026-12-20" };

describe("Edit this one, Skip this one and Put it back (MR-252)", () => {
	it("words the form: only this date, the schedule's own words, the direction", () => {
		const form = occurrenceForm(snapshot(), ref, now);
		expect(form).toMatchObject({
			title: "Edit this one: Crypt insurance",
			dayText: "Planned for Sun Dec 20.",
			onlyThis: OCCURRENCE_ONLY_THIS,
			direction: "out",
			directionWords: "Money out",
			values: { amountText: "120.00", name: "Crypt insurance", date: "2026-12-20" },
			minDate: "2026-12-03",
			maxDate: "2027-03-02",
			scheduleWords: "The schedule says Crypt insurance, \u2212$120.00 on Sun Dec 20.",
			changed: false,
			saveLabel: "Save for this date only",
			skipLabel: "Skip this one",
		});
		expect(OCCURRENCE_ONLY_THIS).toContain("only this date");
	});

	it("has no form for a date that isn't there, a mortgage transfer or a skipped date", () => {
		expect(occurrenceForm(snapshot(), { ...ref, scheduled: d("2026-12-21") }, now)).toBeUndefined();
		expect(
			occurrenceForm(snapshot(), { itemId: "mortgage-transfer", scheduled: ref.scheduled }, now),
		).toBeUndefined();
		expect(occurrenceForm(snapshot([skip("crypt", "2026-12-20")]), ref, now)).toBeUndefined();
	});

	it("plans an edit that stores only what differs, keeping the way the money goes", () => {
		const result = occurrenceEditCheck(snapshot(), { ...typed, amountText: "$155.50" }, now);
		expect(result).toMatchObject({
			ok: true,
			plan: {
				kind: "edit",
				override: { itemId: "crypt", scheduled: "2026-12-20", action: "override", amountCents: -15_550 },
				confirmation:
					"Changed Crypt insurance for Sun Dec 20 only. The recurring item and every other date are unchanged.",
				audit: "Changed one planned date",
			},
		});
		const plan = result.ok ? result.plan : undefined;
		expect(plan?.override).not.toHaveProperty("name");
		expect(plan?.override).not.toHaveProperty("day");
	});

	it("plans a new name and a new day", () => {
		const result = occurrenceEditCheck(
			snapshot(),
			{ ...typed, name: "  Crypt insurance, annual  ", date: "2026-12-23" },
			now,
		);
		expect(result.ok && result.plan.override).toEqual({
			itemId: "crypt",
			scheduled: "2026-12-20",
			action: "override",
			name: "Crypt insurance, annual",
			day: "2026-12-23",
		});
	});

	it("says one problem per field, in the form's order, and where to look first", () => {
		const result = occurrenceEditCheck(
			snapshot(),
			{ ...typed, amountText: "twelve", name: " ", date: "2026-12-02" },
			now,
		);
		expect(result).toEqual({
			ok: false,
			kind: "fields",
			problems: [
				{ field: "amount", message: "Enter an amount in dollars and cents, like 12.50." },
				{ field: "name", message: "Say what it is." },
				{ field: "day", message: "Pick today or a day ahead." },
			],
			firstField: "amount",
			summary: "Nothing was saved. Fix the 3 marked fields and try again.",
		});
	});

	it("refuses $0.00, a huge amount, a long name and days out of reach", () => {
		const problem = (patch: Partial<typeof typed>) => {
			const r = occurrenceEditCheck(snapshot(), { ...typed, ...patch }, now);
			return r.ok || r.kind !== "fields" ? undefined : r.problems.at(0)?.message;
		};
		expect(problem({ amountText: "0" })).toBe("Enter an amount above $0.00.");
		expect(problem({ amountText: "10000000.01" })).toBe("That number is too large to work with.");
		expect(problem({ amountText: "10000000.00" })).toBeUndefined();
		expect(problem({ name: "x".repeat(101) })).toBe("Keep the name under 100 characters.");
		expect(problem({ date: "soon" })).toBe("Pick a day.");
		expect(problem({ date: "2027-03-03" })).toBe("That day is past what the Ledger plans ahead.");
		expect(problem({ date: "2027-01-21" })).toBe("A planned date can move up to 31 days from Sun Dec 20.");
		expect(problem({ date: "2027-01-20" })).toBeUndefined();
		expect(problem({ date: "2026-12-03" })).toBeUndefined();
		expect(problem({ date: "2026-11-19" })).toBe("Pick today or a day ahead.");
	});

	it("says so when nothing differs from the schedule", () => {
		expect(occurrenceEditCheck(snapshot(), typed, now)).toEqual({
			ok: false,
			kind: "same",
			message: "That is what the schedule says already, so nothing was saved.",
		});
	});

	it("typing the schedule's own values back on a changed date puts it back", () => {
		const changed = snapshot([change("crypt", "2026-12-20", { amountCents: -15_550 })]);
		const result = occurrenceEditCheck(changed, typed, now);
		expect(result).toMatchObject({
			ok: true,
			plan: { kind: "restore", audit: "Put one planned date back" },
		});
		expect(result.ok && result.plan.override).toBeUndefined();
	});

	it("offers the schedule's words on a changed date", () => {
		const changed = snapshot([change("crypt", "2026-12-20", { amountCents: -15_550, day: d("2026-12-22") })]);
		expect(occurrenceForm(changed, ref, now)).toMatchObject({
			changed: true,
			dayText: "Planned for Tue Dec 22.",
			values: { amountText: "155.50", date: "2026-12-22" },
			scheduleWords: "The schedule says Crypt insurance, \u2212$120.00 on Sun Dec 20.",
		});
	});

	it("plans a skip, and says it is only this date", () => {
		expect(occurrenceSkipCheck(snapshot(), ref, now)).toEqual({
			ok: true,
			plan: {
				ref,
				kind: "skip",
				override: { itemId: "crypt", scheduled: "2026-12-20", action: "skip" },
				confirmation:
					"Skipped Crypt insurance for Sun Dec 20 only. Later dates still come. Put it back any time.",
				audit: "Skipped one planned date",
			},
		});
	});

	it("refuses to skip or edit a date that isn't there", () => {
		const gone = { ...ref, scheduled: d("2026-12-21") };
		expect(occurrenceSkipCheck(snapshot(), gone, now)).toMatchObject({ ok: false, kind: "gone" });
		expect(occurrenceEditCheck(snapshot(), { ...typed, ...gone }, now)).toMatchObject({
			ok: false,
			kind: "gone",
		});
		const stands = entry("2026-12-20", -12_000, { recurring: ref });
		const placed = ledgerOf({ recurring: [crypt], entries: [stands] });
		expect(occurrenceSkipCheck(placed, ref, now)).toMatchObject({ ok: false, kind: "gone" });
	});

	it("puts a skipped or a changed date back, and refuses when there is nothing to put back", () => {
		const skipped = snapshot([skip("crypt", "2026-12-20")]);
		expect(occurrenceRestoreCheck(skipped, ref, now)).toMatchObject({
			ok: true,
			plan: {
				kind: "restore",
				confirmation: "Crypt insurance is back on Sun Dec 20, as the schedule says.",
				audit: "Put one planned date back",
			},
		});
		const changed = snapshot([change("crypt", "2026-12-20", { day: d("2026-12-22") })]);
		expect(occurrenceRestoreCheck(changed, ref, now)).toMatchObject({
			ok: true,
			plan: { confirmation: "Crypt insurance is back on Sun Dec 20, as the schedule says." },
		});
		expect(occurrenceRestoreCheck(snapshot(), ref, now)).toEqual({
			ok: false,
			kind: "gone",
			message: "There is nothing to put back there. Reload the page.",
		});
	});

	it("applies a plan to the stored list: replace, add, or take away", () => {
		const a = change("crypt", "2026-12-20", { amountCents: -1 });
		const b = skip("pay", "2026-12-15");
		const edit = occurrenceEditCheck(snapshot(), { ...typed, amountText: "99" }, now);
		if (!edit.ok) throw new Error("expected ok");
		expect(applyOccurrencePlan([a, b], edit.plan)).toEqual([b, edit.plan.override]);
		const restore = occurrenceRestoreCheck(snapshot([a]), ref, now);
		if (!restore.ok) throw new Error("expected ok");
		expect(applyOccurrencePlan([a, b], restore.plan)).toEqual([b]);
	});
});

describe("the Ledger column with overrides (MR-252)", () => {
	const column = (s: LedgerSnapshot, key: string) => ledgerColumn(ledgerContext(s, now), d(key));
	const lineOn = (s: LedgerSnapshot) => column(s, "2026-12-20").entries.find((e) => e.virtual);

	it("marks a planned line with the date it stands for, and says what changed", () => {
		const plain = lineOn(snapshot());
		expect(plain).toMatchObject({
			virtual: true,
			occurrence: { itemId: "crypt", scheduled: "2026-12-20", changed: false },
		});
		const changed = lineOn(
			snapshot([change("crypt", "2026-12-20", { amountCents: -15_550, name: "Crypt insurance, annual" })]),
		);
		expect(changed).toMatchObject({
			name: "Crypt insurance, annual",
			amountCents: -15_550,
			occurrence: {
				changed: true,
				changedWords: "Changed for this date only. Usually \u2212$120.00. Usually called Crypt insurance.",
			},
		});
	});

	it("says a moved day in the words", () => {
		const moved = column(
			snapshot([change("crypt", "2026-12-20", { day: d("2026-12-23") })]),
			"2026-12-23",
		).entries.find((e) => e.virtual);
		expect(moved?.occurrence?.changedWords).toBe("Changed for this date only. Usually on Sun Dec 20.");
	});

	it("lists a skipped date apart from the lines, counting nothing", () => {
		const day = column(snapshot([skip("crypt", "2026-12-20")]), "2026-12-20");
		expect(day.entries.filter((e) => e.virtual)).toEqual([]);
		expect(day.totals.outCents).toBe(0);
		expect(day.skipped).toEqual([
			{
				id: "skipped:crypt:2026-12-20",
				itemId: "crypt",
				scheduled: "2026-12-20",
				date: "2026-12-20",
				name: "Crypt insurance",
				amountText: "−$120.00",
				words: "Skipped for Sun Dec 20 only. The rest of the schedule is unchanged.",
			},
		]);
		expect(column(snapshot([skip("crypt", "2026-12-20")]), "2026-12-22").skipped).toEqual([]);
	});

	it("keeps a line with no override free of occurrence changes, and a real entry has none", () => {
		const real = entry("2026-12-21", -5_000, { status: "planned" });
		const s = ledgerOf({ recurring: [crypt], entries: [real] });
		const lines = column(s, "2026-12-21").entries;
		expect(lines.find((e) => !e.virtual)?.occurrence).toBeUndefined();
	});
});

// The type of a forecast line stays usable without the new field.
export type _Line = RecurringLine;
