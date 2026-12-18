import { describe, expect, it } from "vitest";
import {
	buildForecast,
	parseIsoDate,
	plannedBasis,
	plannedFormCheck,
	plannedFormFor,
	plannedNeedsOf,
	plannedRemoveCheck,
	plannedSaveCheck,
	wantAnswer,
	PLANNED_MAX_ACTIVE,
	type PlannedCost,
	type PlannedFormInput,
	type PlannedSaveRequest,
	type WantContext,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03");
const gomez = { id: "gomez", role: "admin" } as const;
const morticia = { id: "morticia", role: "member" } as const;

const cost = (over: Partial<PlannedCost> = {}): PlannedCost => ({
	id: "p1",
	name: "Gargoyle repair",
	amountCents: 25_000,
	kind: "need",
	date: d("2026-12-10"),
	addedBy: "morticia",
	...over,
});

const form = (over: Partial<PlannedFormInput> = {}): PlannedFormInput => ({
	name: "  Gargoyle   repair ",
	amountText: "$250.00",
	kind: "need",
	date: "2026-12-10",
	event: "",
	...over,
});

describe("plannedNeedsOf", () => {
	it("keeps only needs that have a day", () => {
		const eventOnly: PlannedCost = {
			id: "e",
			name: "Sale",
			amountCents: 100,
			kind: "need",
			event: "Spring sale",
			addedBy: "gomez",
		};
		const list: PlannedCost[] = [cost(), cost({ id: "w", kind: "want" }), eventOnly];
		expect(plannedNeedsOf(list)).toEqual([
			{ id: "p1", name: "Gargoyle repair", costCents: 25_000, date: "2026-12-10" },
		]);
	});
});

describe("plannedFormFor", () => {
	it("writes the amount in dollars and cents from whole cents", () => {
		expect(plannedFormFor(cost({ amountCents: 25_000 })).amountText).toBe("250.00");
		expect(plannedFormFor(cost({ amountCents: 5 })).amountText).toBe("0.05");
		expect(plannedFormFor(cost({ amountCents: 123_456 })).amountText).toBe("1234.56");
		expect(plannedFormFor(cost({ amountCents: 100_000_000 })).amountText).toBe("1000000.00");
	});
});

describe("plannedFormCheck", () => {
	it("tidies a good form into a request", () => {
		expect(plannedFormCheck(form(), today)).toEqual({
			ok: true,
			request: {
				name: "Gargoyle repair",
				amountCents: 25_000,
				kind: "need",
				date: "2026-12-10",
				event: null,
			},
		});
	});

	it("accepts an event with no day, and both", () => {
		const a = plannedFormCheck(form({ date: "", event: " Spring sale " }), today);
		expect(a.ok && [a.request.date, a.request.event]).toEqual([null, "Spring sale"]);
		const b = plannedFormCheck(form({ event: "Spring sale" }), today);
		expect(b.ok && [b.request.date, b.request.event]).toEqual(["2026-12-10", "Spring sale"]);
	});

	it("says each mistake on its own field and focuses the first", () => {
		const bad = plannedFormCheck(
			form({ name: " ", amountText: "abc", kind: "", date: "", event: "" }),
			today,
		);
		expect(bad.ok).toBe(false);
		if (bad.ok) return;
		expect(bad.first).toBe("name");
		expect(Object.keys(bad.errors)).toEqual(["name", "amount", "kind", "date"]);
		expect(bad.errors.date).toBe("Give a day, or the event it waits for.");
	});

	it("bounds the name, the event and the amount", () => {
		const long = (n: number) => "x".repeat(n);
		expect(plannedFormCheck(form({ name: long(100) }), today).ok).toBe(true);
		const tooLong = plannedFormCheck(form({ name: long(101), event: long(61) }), today);
		expect(!tooLong.ok && [tooLong.errors.name, tooLong.errors.event]).toEqual([
			"Use at most 100 characters.",
			"Use at most 60 characters.",
		]);
		expect(plannedFormCheck(form({ event: long(60) }), today).ok).toBe(true);
		expect(plannedFormCheck(form({ amountText: "0" }), today).ok).toBe(false);
		expect(plannedFormCheck(form({ amountText: "1000000.00" }), today).ok).toBe(true);
		const over = plannedFormCheck(form({ amountText: "1000000.01" }), today);
		expect(!over.ok && over.errors.amount).toBe("Enter an amount of $1,000,000.00 or less.");
		expect(plannedFormCheck(form({ amountText: "0.01" }), today).ok).toBe(true);
	});

	it("refuses line breaks and look-alike control characters", () => {
		const bad = plannedFormCheck(form({ name: "a\u0007b", event: "c\u200Bd" }), today);
		expect(!bad.ok && [bad.errors.name, bad.errors.event]).toEqual([
			"Use plain text, with no line breaks.",
			"Use plain text, with no line breaks.",
		]);
	});

	it("takes today, refuses yesterday, and two years but not a day more", () => {
		expect(plannedFormCheck(form({ date: "2026-12-03" }), today).ok).toBe(true);
		const past = plannedFormCheck(form({ date: "2026-12-02" }), today);
		expect(!past.ok && past.errors.date).toBe("Pick today or a later day.");
		expect(plannedFormCheck(form({ date: "2028-12-02" }), today).ok).toBe(true);
		const far = plannedFormCheck(form({ date: "2028-12-03" }), today);
		expect(!far.ok && far.errors.date).toBe("Pick a day within two years.");
		const fake = plannedFormCheck(form({ date: "2026-02-30" }), today);
		expect(!fake.ok && fake.errors.date).toBe("Pick a real day.");
	});

	it("lets a row keep a day that has gone by", () => {
		const old = cost({ date: d("2026-11-20") });
		expect(plannedFormCheck(form({ date: "2026-11-20" }), today, old).ok).toBe(true);
		expect(plannedFormCheck(form({ date: "2026-11-21" }), today, old).ok).toBe(false);
	});
});

describe("plannedSaveCheck", () => {
	const request = (over: Partial<PlannedSaveRequest> = {}): PlannedSaveRequest => ({
		name: "Gargoyle repair",
		amountCents: 25_000,
		kind: "need",
		date: d("2026-12-10"),
		event: null,
		...over,
	});

	it("creates", () => {
		const r = plannedSaveCheck([], morticia, request(), today);
		expect(r.ok).toBe(true);
		expect(r.ok && r.plan.kind).toBe("create");
		expect(r.ok && r.plan.kind === "create" ? r.plan.fields.name : undefined).toBe("Gargoyle repair");
	});

	it("refuses a new row at the limit but allows a change", () => {
		const full = Array.from({ length: PLANNED_MAX_ACTIVE }, (_, i) => cost({ id: `p${String(i)}` }));
		expect(plannedSaveCheck(full, gomez, request(), today)).toMatchObject({ ok: false, kind: "full" });
		const row = full.at(0) ?? cost();
		const edit = request({ id: row.id, basis: plannedBasis(row), name: "Other" });
		expect(plannedSaveCheck(full.slice(0, PLANNED_MAX_ACTIVE - 1), gomez, edit, today).ok).toBe(true);
		expect(plannedSaveCheck(full.slice(0, PLANNED_MAX_ACTIVE - 1), gomez, request(), today).ok).toBe(true);
	});

	it("tidies the words again, so a blank or padded one never gets through", () => {
		expect(plannedSaveCheck([], morticia, request({ name: "   " }), today)).toMatchObject({
			ok: false,
			first: "name",
		});
		expect(plannedSaveCheck([], morticia, request({ event: "  " }), today)).toMatchObject({
			ok: false,
			first: "event",
		});
		const padded = plannedSaveCheck([], morticia, request({ name: "  A   B ", event: " Sale  day " }), today);
		expect(padded).toMatchObject({ ok: true, plan: { fields: { name: "A B", event: "Sale day" } } });
	});

	it("re-checks the fields on the server's side", () => {
		const r = plannedSaveCheck([], morticia, request({ amountCents: 0 }), today);
		expect(r).toMatchObject({ ok: false, kind: "refused", first: "amount" });
	});

	it("lets the adder and the admin change a row, and not another member", () => {
		const row = cost();
		const edit = request({ id: "p1", basis: plannedBasis(row), amountCents: 30_000 });
		for (const who of [morticia, gomez]) expect(plannedSaveCheck([row], who, edit, today).ok).toBe(true);
		const other = { id: "wednesday", role: "member" } as const;
		expect(plannedSaveCheck([row], other, edit, today)).toMatchObject({ ok: false, kind: "not yours" });
	});

	it("says gone, stale and same", () => {
		const row = cost();
		const edit = request({ id: "p1", basis: plannedBasis(row), amountCents: 30_000 });
		expect(plannedSaveCheck([], gomez, edit, today)).toMatchObject({ ok: false, kind: "gone" });
		const moved = { ...row, amountCents: 1 };
		expect(plannedSaveCheck([moved], gomez, edit, today)).toMatchObject({ ok: false, kind: "stale" });
		const same = request({ id: "p1", basis: plannedBasis(row) });
		expect(plannedSaveCheck([row], gomez, same, today)).toEqual({
			ok: true,
			plan: { kind: "same", id: "p1" },
		});
		const kind = request({ id: "p1", basis: plannedBasis(row), kind: "want" });
		expect(plannedSaveCheck([row], gomez, kind, today)).toMatchObject({ ok: true, plan: { kind: "edit" } });
	});
});

describe("plannedRemoveCheck", () => {
	it("follows the same people and basis rules", () => {
		const row = cost();
		const basis = plannedBasis(row);
		expect(plannedRemoveCheck([row], morticia, { id: "p1", basis })).toMatchObject({ ok: true });
		expect(plannedRemoveCheck([row], gomez, { id: "p1", basis })).toMatchObject({ ok: true });
		expect(plannedRemoveCheck([row], { id: "x", role: "member" }, { id: "p1", basis })).toMatchObject({
			kind: "not yours",
		});
		expect(plannedRemoveCheck([row], gomez, { id: "nope", basis })).toMatchObject({ kind: "gone" });
		expect(plannedRemoveCheck([row], gomez, { id: "p1", basis: "old" })).toMatchObject({ kind: "stale" });
	});
});

describe("wantAnswer", () => {
	const ctx = (
		over: { openingCents?: number; needs?: PlannedCost[]; stale?: boolean } = {},
	): WantContext => ({
		forecast: buildForecast({
			today,
			openingCents: over.openingCents ?? 100_000,
			entries: [],
			recurring: [],
			envelopes: [],
			moves: [],
			plannedCosts: plannedNeedsOf(over.needs ?? []),
		}),
		today,
		cushionCents: 20_000,
		stale: over.stale ?? false,
		adminName: "Gomez",
	});
	const want = (amountCents: number, date: PlannedCost["date"] | null = d("2026-12-10")): PlannedCost => {
		const { id, name, kind, addedBy } = cost({ id: "w1", kind: "want", amountCents });
		const rest = { id, name, amountCents, kind, addedBy };
		return date === null ? rest : { ...rest, date };
	};

	it("says Yes when the balance stays at the cushion, exactly at it included", () => {
		const exact = wantAnswer(want(80_000), ctx());
		expect(exact.answer).toBe("yes");
		expect(exact.reason).toContain("$200.00 on");
		expect(wantAnswer(want(79_999), ctx()).answer).toBe("yes");
	});

	it("says No one cent under the cushion inside the lock window or Ask outside", () => {
		const answer = wantAnswer(want(80_001), ctx());
		expect(["no", "ask"]).toContain(answer.answer);
		expect(answer.answer).not.toBe("yes");
	});

	it("counts the needs first: the same want flips from Yes to not Yes", () => {
		const need = cost({ id: "n1", amountCents: 40_000, date: d("2026-12-05") });
		expect(wantAnswer(want(50_000), ctx()).answer).toBe("yes");
		expect(wantAnswer(want(50_000), ctx({ needs: [need] })).answer).not.toBe("yes");
		// A need dated after the check day still counts, since the balance must hold to the horizon.
		const later = cost({ id: "n2", amountCents: 40_000, date: d("2026-12-12") });
		expect(wantAnswer(want(50_000), ctx({ needs: [later] })).answer).not.toBe("yes");
	});

	it("says No in the lock window, No when the pot can't cover it, and Ask when only the pot can", () => {
		const base = ctx();
		const open = { shifts: new Map(), paydays: [d("2026-12-01"), d("2026-12-20")] };
		const locked = wantAnswer(want(90_000), {
			...base,
			forecast: { ...base.forecast, mortgage: { entries: [], ...open, paydays: [] } },
		});
		expect(locked.answer).toBe("no");
		expect(locked.reason).toBe(
			"Not right now. It would leave the account under the $200.00 cushion on Thu, Dec 10, while the mortgage money is locked.",
		);
		const thin = wantAnswer(want(90_000), {
			...base,
			forecast: { ...base.forecast, mortgage: { entries: [], ...open } },
		});
		expect(thin.answer).toBe("no");
		expect(thin.reason).toContain("The mortgage pot can't cover it on");
		const pot = {
			entries: [{ date: d("2026-12-01"), amountCents: -500_000, kind: "set-aside" as const }],
			...open,
		};
		const ask = wantAnswer(want(90_000), { ...base, forecast: { ...base.forecast, mortgage: pot } });
		expect(ask).toMatchObject({ answer: "ask", headline: "Ask Gomez" });
		expect(ask.reason).toBe("It would need $100.00 from the mortgage pot by Thu, Dec 10. Ask Gomez first.");
	});

	it("asks the admin about old numbers whatever the forecast says", () => {
		const a = wantAnswer(want(100), ctx({ stale: true }));
		expect(a).toMatchObject({
			answer: "ask",
			headline: "Ask Gomez",
			reason: "Numbers may be out of date. Ask Gomez.",
		});
	});

	it("needs a day, checks a past day for today, and can't tell far ahead", () => {
		expect(wantAnswer(want(100, null), ctx())).toMatchObject({ answer: "undated", headline: "Needs a day" });
		expect(wantAnswer(want(100, d("2026-11-01")), ctx())).toMatchObject({ answer: "yes", checkedFor: today });
		expect(wantAnswer(want(100, d("2027-12-01")), ctx())).toMatchObject({
			answer: "unknown",
			headline: "Can't tell yet",
		});
	});
});
