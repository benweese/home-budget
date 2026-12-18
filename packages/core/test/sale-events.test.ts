import { describe, expect, it } from "vitest";
import {
	SALE_EVENT_LIMITS,
	parseIsoDate,
	saleEventBasis,
	saleEventFormCheck,
	saleEventPickerTags,
	saleEventSaveCheck,
	saleEventSpend,
	saleEventStatus,
	saleEventsView,
	type PickerTag,
	type SaleEvent,
	type SaleEventContext,
	type SaleEventEntry,
	type SaleEventFormInput,
	type TagWord,
} from "../src/index.ts";

const day = parseIsoDate;

const friday: SaleEvent = {
	id: "sale-1",
	name: "Black Friday",
	tag: "black-friday",
	start: day("2026-11-27"),
	end: day("2026-11-30"),
	budgetCents: 20000,
};

const line = (date: string, amountCents: number, note: string, hidden = false): SaleEventEntry => ({
	date: day(date),
	amountCents,
	note,
	hidden,
});

describe("saleEventStatus (MR-441)", () => {
	it("is upcoming before the first day, active from it to the last day, closed the day after", () => {
		expect(saleEventStatus(friday, day("2026-11-26"))).toBe("upcoming");
		expect(saleEventStatus(friday, day("2026-11-27"))).toBe("active");
		expect(saleEventStatus(friday, day("2026-11-30"))).toBe("active");
		expect(saleEventStatus(friday, day("2026-12-01"))).toBe("closed");
	});

	it("reads a one-day event as active on that day", () => {
		const one = { ...friday, end: friday.start };
		expect(saleEventStatus(one, day("2026-11-27"))).toBe("active");
		expect(saleEventStatus(one, day("2026-11-28"))).toBe("closed");
	});
});

describe("saleEventSpend (MR-441)", () => {
	it("adds the money out of every line that carries the event's word, both end days included", () => {
		const spend = saleEventSpend(friday, [
			line("2026-11-26", -999, "Too early #black-friday"),
			line("2026-11-27", -1500, "Toaster #black-friday"),
			line("2026-11-30", -2500, "Lamp #black-friday"),
			line("2026-12-01", -777, "Too late #black-friday"),
		]);
		expect(spend).toEqual({ spentCents: 4000, lineCount: 2 });
	});

	it("reads the word the way notes always do: any case, `_` and `-`, with a split amount after a colon", () => {
		const spend = saleEventSpend(friday, [
			line("2026-11-28", -100, "A #Black_Friday"),
			line("2026-11-28", -200, "B #blackfriday:2.00"),
			line("2026-11-28", -400, "C #black-friday"),
		]);
		expect(spend).toEqual({ spentCents: 700, lineCount: 3 });
	});

	it("ignores a line without the word, a longer word that only starts with it and a word inside another", () => {
		const spend = saleEventSpend(friday, [
			line("2026-11-28", -100, "Plain"),
			line("2026-11-28", -100, "Longer #black-friday-extra"),
			line("2026-11-28", -100, "Inside black-friday#x"),
			line("2026-11-28", -100, "Not a tag black-friday"),
		]);
		expect(spend).toEqual({ spentCents: 0, lineCount: 0 });
	});

	it("takes money back in off the total, and never goes below nothing", () => {
		expect(
			saleEventSpend(friday, [
				line("2026-11-28", -3000, "A #black-friday"),
				line("2026-11-29", 1200, "Refund #black-friday"),
			]),
		).toEqual({ spentCents: 1800, lineCount: 2 });
		expect(
			saleEventSpend(friday, [
				line("2026-11-28", -500, "A #black-friday"),
				line("2026-11-29", 1200, "Refund #black-friday"),
			]),
		).toEqual({ spentCents: 0, lineCount: 2 });
	});

	it("leaves out a line the viewer may not read", () => {
		const spend = saleEventSpend(friday, [
			line("2026-11-28", -3000, "Secret #black-friday", true),
			line("2026-11-28", -100, "Open #black-friday"),
		]);
		expect(spend).toEqual({ spentCents: 100, lineCount: 1 });
	});
});

describe("saleEventsView (MR-441, MR-442)", () => {
	const entries = [
		line("2026-11-27", -4500, "Toaster #black-friday"),
		line("2026-11-28", -3000, "Lamp #black-friday"),
	];
	const view = (today: string, events: readonly SaleEvent[] = [friday], isAdmin = true, list = entries) =>
		saleEventsView({ today: day(today), isAdmin, events, entries: list });

	it("is empty with no events, and says who adds one", () => {
		const admin = view("2026-11-28", [], true);
		expect(admin.state).toBe("empty");
		expect(admin.rows).toEqual([]);
		expect(admin.canEdit).toBe(true);
		expect(admin.emptyText).toBe(
			"No sale events yet. Add one, like Black Friday, to see how much of its budget is left.",
		);
		const member = view("2026-11-28", [], false);
		expect(member.canEdit).toBe(false);
		expect(member.emptyText).toBe("No sale events yet. The admin adds them.");
	});

	it("says what is left while the event is on", () => {
		const row = view("2026-11-28").rows.at(0);
		expect(row).toMatchObject({
			id: "sale-1",
			name: "Black Friday",
			tagText: "#black-friday",
			status: "active",
			statusText: "On now, ends Mon, Nov 30",
			datesText: "Fri, Nov 27 to Mon, Nov 30, 2026",
			budgetCents: 20000,
			spentCents: 7500,
			remainingCents: 12500,
			over: false,
			usedPercent: 37,
			lineCount: 2,
			figuresText: "$125.00 left of $200.00",
			spentText: "$75.00 spent on 2 lines",
		});
		expect(row?.warningText).toBeUndefined();
		expect(row?.leftoverText).toBeUndefined();
	});

	it("says the last day on the last day", () => {
		expect(view("2026-11-30").rows.at(0)?.statusText).toBe("On now, last day today");
	});

	it("says when it starts, with nothing spent yet", () => {
		const row = view("2026-11-20").rows.at(0);
		expect(row).toMatchObject({
			status: "upcoming",
			statusText: "Starts Fri, Nov 27",
			spentCents: 7500,
		});
	});

	it("warns, never blocks, when the spending is over the budget", () => {
		const row = view("2026-11-29", [{ ...friday, budgetCents: 5000 }]).rows.at(0);
		expect(row).toMatchObject({
			over: true,
			remainingCents: -2500,
			usedPercent: 100,
			figuresText: "$25.00 over the $50.00 budget",
			warningText: "Over budget by $25.00. Nothing is stopped; this is only a heads-up.",
		});
	});

	it("is not over when the spending is exactly the budget", () => {
		const row = view("2026-11-29", [{ ...friday, budgetCents: 7500 }]).rows.at(0);
		expect(row).toMatchObject({ over: false, remainingCents: 0, usedPercent: 100 });
		expect(row?.figuresText).toBe("$0.00 left of $75.00");
		expect(row?.warningText).toBeUndefined();
	});

	it("reports the leftover once it has closed", () => {
		const row = view("2026-12-01").rows.at(0);
		expect(row).toMatchObject({
			status: "closed",
			statusText: "Closed",
			remainingCents: 12500,
			leftoverText: "Closed with $125.00 left over.",
			figuresText: "$125.00 left of $200.00",
		});
	});

	it("reports nothing left over and an overspend after it closed", () => {
		const exact = view("2026-12-01", [{ ...friday, budgetCents: 7500 }]).rows.at(0);
		expect(exact?.leftoverText).toBe("Closed with nothing left over.");
		const over = view("2026-12-01", [{ ...friday, budgetCents: 5000 }]).rows.at(0);
		expect(over?.leftoverText).toBe("Closed $25.00 over the $50.00 budget.");
		expect(over?.warningText).toBe("Over budget by $25.00. Nothing is stopped; this is only a heads-up.");
	});

	it("says one line, not one lines, and no lines when nothing carries the word", () => {
		expect(
			view("2026-11-28", [friday], true, [entries[0] ?? line("2026-11-27", 0, "")]).rows.at(0)?.spentText,
		).toBe("$45.00 spent on 1 line");
		expect(view("2026-11-28", [friday], true, []).rows.at(0)?.spentText).toBe("Nothing spent yet");
	});

	it("writes a one-day event's day once", () => {
		const one = { ...friday, end: friday.start };
		expect(view("2026-11-27", [one]).rows.at(0)?.datesText).toBe("Fri, Nov 27, 2026");
	});

	it("lists what is on now first (ends soonest), then what is coming (starts soonest), then what closed (latest first)", () => {
		const mk = (id: string, start: string, end: string): SaleEvent => ({
			...friday,
			id,
			name: id,
			tag: `tag-${id.replace(/\d/g, "")}`,
			start: day(start),
			end: day(end),
		});
		const rows = view("2026-11-28", [
			mk("closed-old", "2026-10-01", "2026-10-05"),
			mk("later", "2026-12-20", "2026-12-26"),
			mk("on-long", "2026-11-20", "2026-12-05"),
			mk("closed-new", "2026-11-01", "2026-11-10"),
			mk("soon", "2026-12-01", "2026-12-03"),
			mk("on-short", "2026-11-27", "2026-11-29"),
		]).rows.map((r) => r.id);
		expect(rows).toEqual(["on-short", "on-long", "soon", "later", "closed-new", "closed-old"]);
	});

	it("breaks a tie by name, then by id", () => {
		const a = { ...friday, id: "z-first", name: "Alpha", tag: "alpha" };
		const b = { ...friday, id: "a-second", name: "Bravo", tag: "bravo" };
		expect(view("2026-11-28", [b, a]).rows.map((r) => r.id)).toEqual(["z-first", "a-second"]);
		const twin = { ...friday, id: "a-twin", tag: "twin" };
		const other = { ...friday, id: "b-twin", tag: "other" };
		expect(view("2026-11-28", [other, twin]).rows.map((r) => r.id)).toEqual(["a-twin", "b-twin"]);
	});

	it("names both years when a sale runs over New Year's", () => {
		const turn = { ...friday, start: day("2026-12-30"), end: day("2027-01-02") };
		expect(view("2026-12-31", [turn]).rows.at(0)?.datesText).toBe("Wed, Dec 30, 2026 to Sat, Jan 2, 2027");
	});

	it("keeps its limits as the Worker's checks and the database's CHECKs have them", () => {
		expect(SALE_EVENT_LIMITS).toEqual({ name: 40, maxCents: 10_000_000, maxDays: 60, maxEvents: 200 });
	});

	it("gives the form what it needs to edit a row", () => {
		const row = view("2026-11-28").rows.at(0);
		expect(row?.fields).toEqual({
			name: "Black Friday",
			tag: "black-friday",
			start: day("2026-11-27"),
			end: day("2026-11-30"),
			budgetCents: 20000,
		});
		expect(row?.basis).toBe(saleEventBasis(friday));
	});

	it("keeps the percent used whole and between 0 and 100", () => {
		const row = view("2026-11-28", [{ ...friday, budgetCents: 30000 }]).rows.at(0);
		expect(row?.usedPercent).toBe(25);
		expect(view("2026-11-28", [friday], true, []).rows.at(0)?.usedPercent).toBe(0);
	});
});

describe("saleEventPickerTags (MR-443)", () => {
	const closed = {
		...friday,
		id: "sale-0",
		name: "Old sale",
		tag: "old-sale",
		end: day("2026-10-02"),
		start: day("2026-10-01"),
	};
	it("offers the events that are on or coming, by their words and names, and not the closed ones", () => {
		const coming = {
			...friday,
			id: "sale-2",
			name: "Cyber Monday",
			tag: "cyber-monday",
			start: day("2026-12-05"),
			end: day("2026-12-06"),
		};
		expect(saleEventPickerTags([friday, closed, coming], day("2026-11-28"))).toEqual([
			{ id: "sale-sale-1", name: "black-friday", label: "Black Friday", archived: false },
			{ id: "sale-sale-2", name: "cyber-monday", label: "Cyber Monday", archived: false },
		]);
	});

	it("offers a word reused across years once, for the event that is on or next", () => {
		const next = {
			...friday,
			id: "sale-9",
			name: "Black Friday 2027",
			start: day("2027-11-26"),
			end: day("2027-11-29"),
		};
		expect(saleEventPickerTags([friday, next], day("2026-11-28")).map((t) => t.label)).toEqual([
			"Black Friday",
		]);
		expect(saleEventPickerTags([friday, next], day("2026-12-10")).map((t) => t.label)).toEqual([
			"Black Friday 2027",
		]);
	});

	it("prefers the one on now whichever is listed first, and the earlier start between two that are coming", () => {
		const next = {
			...friday,
			id: "sale-9",
			name: "Black Friday 2027",
			start: day("2027-11-26"),
			end: day("2027-11-29"),
		};
		expect(saleEventPickerTags([next, friday], day("2026-11-28")).map((t) => t.label)).toEqual([
			"Black Friday",
		]);
		const soon = { ...next, id: "sale-8", name: "Soon", start: day("2026-12-05"), end: day("2026-12-06") };
		const late = { ...next, id: "sale-7", name: "Late", start: day("2026-12-20"), end: day("2026-12-21") };
		expect(saleEventPickerTags([late, soon], day("2026-12-01")).map((t) => t.label)).toEqual(["Soon"]);
		expect(saleEventPickerTags([soon, late], day("2026-12-01")).map((t) => t.label)).toEqual(["Soon"]);
	});
});

describe("saleEventFormCheck (MR-440)", () => {
	const words: TagWord[] = [
		{ tag: "groceries", kind: "envelope" },
		{ tag: "gomez", kind: "owner" },
		{ tag: "birthday", kind: "fund" },
	];
	const defined: PickerTag[] = [{ id: "tag-1", name: "gift", label: "Gift card", archived: false }];
	const ctx: SaleEventContext = { events: [friday], words, defined };
	const good: SaleEventFormInput = {
		name: "  Cyber   Monday ",
		tag: "#Cyber-Monday",
		start: "2026-11-30",
		end: "2026-12-01",
		budget: "$150",
	};
	const check = (input: Partial<SaleEventFormInput>, context = ctx, editing?: SaleEvent) =>
		saleEventFormCheck(context, { ...good, ...input }, editing);

	it("tidies a good form into the fields to save", () => {
		expect(check({})).toEqual({
			ok: true,
			fields: {
				name: "Cyber Monday",
				tag: "cyber-monday",
				start: day("2026-11-30"),
				end: day("2026-12-01"),
				budgetCents: 15000,
			},
		});
	});

	it("needs a name of 1 to 40 characters", () => {
		expect(check({ name: "  " })).toMatchObject({
			ok: false,
			first: "name",
			errors: { name: "Enter a name for the sale." },
		});
		expect(check({ name: "x".repeat(40) }).ok).toBe(true);
		expect(check({ name: "x".repeat(41) })).toMatchObject({
			ok: false,
			errors: { name: "Use at most 40 characters." },
		});
	});

	it("needs a word that is only letters and hyphens", () => {
		expect(check({ tag: "" })).toMatchObject({ ok: false, errors: { tag: "Enter a name for the tag." } });
		expect(check({ tag: "sale2" })).toMatchObject({ ok: false, first: "tag" });
		expect(check({ tag: "x".repeat(31) })).toMatchObject({ ok: false, first: "tag" });
	});

	it("refuses a word that already means something in notes", () => {
		expect(check({ tag: "groceries" })).toMatchObject({
			ok: false,
			errors: { tag: "#groceries is already an envelope's tag, and that meaning stays. Pick another word." },
		});
		expect(check({ tag: "gomez" })).toMatchObject({ ok: false, first: "tag" });
		expect(check({ tag: "birthday" })).toMatchObject({ ok: false, first: "tag" });
		expect(check({ tag: "none" })).toMatchObject({ ok: false, first: "tag" });
	});

	it("refuses a word the tag list already has, by its name or its label", () => {
		expect(check({ tag: "gift" })).toMatchObject({
			ok: false,
			errors: { tag: "#gift is already on the tag list. Pick another word." },
		});
		expect(check({ tag: "gift-card" })).toMatchObject({ ok: false, first: "tag" });
	});

	it("lets a word be used again once the days no longer overlap, and not before", () => {
		const again = { tag: "black-friday", name: "Black Friday 2027" };
		expect(check({ ...again, start: "2027-11-26", end: "2027-11-29" }).ok).toBe(true);
		expect(check({ ...again, start: "2026-11-30", end: "2026-12-02" })).toMatchObject({
			ok: false,
			first: "tag",
			errors: {
				tag: "#black-friday is already Black Friday's word for some of those days. Pick other days or another word.",
			},
		});
		expect(check({ ...again, start: "2026-11-20", end: "2026-11-27" }).ok).toBe(false);
		expect(check({ ...again, start: "2026-11-20", end: "2026-11-26" }).ok).toBe(true);
		expect(check({ ...again, start: "2026-12-01", end: "2026-12-02" }).ok).toBe(true);
	});

	it("does not clash with itself when edited, and the word can't change", () => {
		const edited = check(
			{ tag: "black-friday", name: "BF", start: "2026-11-27", end: "2026-11-30", budget: "200" },
			ctx,
			friday,
		);
		expect(edited.ok).toBe(true);
		expect(check({ tag: "other-word" }, ctx, friday)).toMatchObject({
			ok: false,
			errors: { tag: "The word can't change once the sale is saved: notes already use it." },
		});
	});

	it("needs real days, the end on or after the start, and at most 60 days", () => {
		expect(check({ start: "" })).toMatchObject({
			ok: false,
			first: "start",
			errors: { start: "Pick the first day." },
		});
		expect(check({ end: "" })).toMatchObject({ ok: false, errors: { end: "Pick the last day." } });
		expect(check({ start: "2026-02-30" })).toMatchObject({
			ok: false,
			errors: { start: "Pick the first day." },
		});
		expect(check({ start: "2026-12-02", end: "2026-12-01" })).toMatchObject({
			ok: false,
			first: "end",
			errors: { end: "The last day can't be before the first day." },
		});
		expect(check({ start: "2026-12-01", end: "2026-12-01" }).ok).toBe(true);
		expect(check({ start: "2026-12-01", end: "2026-12-30" }).ok).toBe(true);
		expect(check({ start: "2026-12-01", end: "2027-01-29" }).ok).toBe(true);
		expect(check({ start: "2026-12-01", end: "2027-01-30" })).toMatchObject({
			ok: false,
			errors: {
				end: `A sale event runs at most ${String(SALE_EVENT_LIMITS.maxDays)} days. Use the first and last day of this one sale.`,
			},
		});
	});

	it("needs a budget above nothing and at most $100,000.00", () => {
		expect(check({ budget: "" })).toMatchObject({ ok: false, first: "budget" });
		expect(check({ budget: "abc" })).toMatchObject({
			ok: false,
			errors: { budget: "Enter an amount in dollars and cents, like 12.50." },
		});
		expect(check({ budget: "0" })).toMatchObject({
			ok: false,
			errors: { budget: "The budget must be more than $0.00." },
		});
		expect(check({ budget: "0.01" }).ok).toBe(true);
		expect(check({ budget: "100000" }).ok).toBe(true);
		expect(check({ budget: "100000.01" })).toMatchObject({
			ok: false,
			errors: { budget: "The budget can be at most $100,000.00." },
		});
	});

	it("names the first field with a problem in the form's order, and keeps every message", () => {
		const bad = check({ name: "", tag: "", start: "", end: "", budget: "" });
		expect(bad).toMatchObject({ ok: false, first: "name" });
		if (!bad.ok) expect(Object.keys(bad.errors)).toEqual(["name", "tag", "start", "end", "budget"]);
	});
});

describe("saleEventSaveCheck (MR-440)", () => {
	const ctx: SaleEventContext = { events: [friday], words: [], defined: [] };
	const body = {
		name: "Cyber Monday",
		tag: "cyber-monday",
		start: "2026-11-30",
		end: "2026-12-01",
		budgetCents: 15000,
	};

	it("plans a new row for a good form", () => {
		expect(saleEventSaveCheck(ctx, body)).toEqual({
			ok: true,
			plan: {
				kind: "create",
				fields: {
					name: "Cyber Monday",
					tag: "cyber-monday",
					start: day("2026-11-30"),
					end: day("2026-12-01"),
					budgetCents: 15000,
				},
			},
		});
	});

	it("refuses a bad form with the form's words", () => {
		expect(saleEventSaveCheck(ctx, { ...body, budgetCents: 0 })).toMatchObject({
			ok: false,
			kind: "refused",
			first: "budget",
			errors: { budget: "The budget must be more than $0.00." },
		});
	});

	it("plans an edit from the row as it was read, and says when nothing changed", () => {
		const edit = {
			id: "sale-1",
			basis: saleEventBasis(friday),
			name: "Black Friday",
			tag: "black-friday",
			start: "2026-11-27",
			end: "2026-11-30",
			budgetCents: 25000,
		};
		expect(saleEventSaveCheck(ctx, edit)).toMatchObject({
			ok: true,
			plan: {
				kind: "edit",
				id: "sale-1",
				before: { budgetCents: 20000 },
				fields: { budgetCents: 25000 },
			},
		});
		expect(saleEventSaveCheck(ctx, { ...edit, budgetCents: 20000 })).toEqual({
			ok: true,
			plan: { kind: "same", id: "sale-1" },
		});
	});

	it("is stale when the row changed since it was read, and gone when it isn't there", () => {
		const edit = { ...body, id: "sale-1", tag: "black-friday", basis: "old" };
		expect(saleEventSaveCheck(ctx, edit)).toMatchObject({ ok: false, kind: "stale" });
		expect(saleEventSaveCheck(ctx, { ...edit, id: "sale-404" })).toMatchObject({ ok: false, kind: "gone" });
	});

	it("refuses a new event when the list is full", () => {
		const events = Array.from({ length: SALE_EVENT_LIMITS.maxEvents }, (_, i) => ({
			...friday,
			id: `sale-${String(i)}`,
			tag: `word-${"a".repeat(i % 20)}`,
		}));
		const full = saleEventSaveCheck({ ...ctx, events }, body);
		expect(full).toMatchObject({ ok: false, kind: "refused", first: "name" });
	});

	it("takes an edit even when the list is full", () => {
		const events = Array.from({ length: SALE_EVENT_LIMITS.maxEvents - 1 }, (_, i) => ({
			...friday,
			id: `sale-${String(i + 5)}`,
			tag: `w${"a".repeat(i % 20)}`,
		}));
		const all = [...events, friday];
		const edit = {
			id: "sale-1",
			basis: saleEventBasis(friday),
			name: "Black Friday",
			tag: "black-friday",
			start: "2026-11-27",
			end: "2026-11-30",
			budgetCents: 25000,
		};
		expect(saleEventSaveCheck({ ...ctx, events: all }, edit).ok).toBe(true);
	});
});
