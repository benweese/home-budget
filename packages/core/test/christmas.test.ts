import { describe, expect, it } from "vitest";
import {
	activeGifts,
	CHRISTMAS_MAX_CENTS,
	CHRISTMAS_MAX_GIFTS,
	christmasBasis,
	christmasBlankForm,
	christmasBudgetCheck,
	christmasBudgetText,
	christmasCloseCheck,
	christmasDay,
	christmasFormCheck,
	christmasFormFor,
	christmasPage,
	christmasTickRequest,
	christmasRemoveCheck,
	christmasSaveCheck,
	daysUntilChristmas,
	daysUntilChristmasAt,
	daysUntilChristmasText,
	giftCostCents,
	isChristmasYear,
	parseIsoDate,
	tidyChristmasText,
	upcomingChristmasYear,
	type ChristmasData,
	type ChristmasFormInput,
	type ChristmasGift,
	type ChristmasSeasonRows,
	builtInChristmasBuyers,
} from "../src/index.ts";

const ids = new Set(builtInChristmasBuyers().map((b) => b.id));

const d = parseIsoDate;
const today = d("2026-12-03");

const gift = (over: Partial<ChristmasGift> & { id: string }): ChristmasGift => ({
	year: 2026,
	recipient: "Wednesday",
	item: "Crossbow kit",
	plannedCents: 5_000,
	buyer: "santa",
	links: [],
	wrapped: false,
	sent: false,
	archived: false,
	...over,
});

const form = (over: Partial<ChristmasFormInput> = {}): ChristmasFormInput => ({
	...christmasBlankForm(),
	recipient: "Wednesday",
	item: "Crossbow kit",
	plannedText: "50",
	buyer: "santa",
	...over,
});

const season = (gifts: ChristmasGift[], closed = false): ChristmasSeasonRows => ({
	year: 2026,
	closed,
	gifts,
});

describe("days till Christmas (MR-493)", () => {
	it("counts to Dec 25 of this year until the day is over", () => {
		expect(daysUntilChristmas(d("2026-12-03"))).toBe(22);
		expect(daysUntilChristmas(d("2026-12-24"))).toBe(1);
		expect(daysUntilChristmas(d("2026-12-25"))).toBe(0);
		expect(daysUntilChristmas(d("2026-01-01"))).toBe(358);
	});
	it("counts to next year's after Christmas, and across a leap day", () => {
		expect(daysUntilChristmas(d("2026-12-26"))).toBe(364);
		expect(daysUntilChristmas(d("2027-12-26"))).toBe(365);
		expect(daysUntilChristmas(d("2027-12-25"))).toBe(0);
		expect(daysUntilChristmas(d("2028-02-28"))).toBe(301);
		expect(daysUntilChristmas(d("2028-03-01"))).toBe(299);
	});
	it("names the next Christmas' year", () => {
		expect(upcomingChristmasYear(d("2026-12-25"))).toBe(2026);
		expect(upcomingChristmasYear(d("2026-12-26"))).toBe(2027);
		expect(christmasDay(2026)).toBe("2026-12-25");
	});
	it("reads a moment on the household's clock", () => {
		const instant = new Date("2026-12-25T03:00:00Z");
		expect(daysUntilChristmasAt(instant, "America/Chicago")).toBe(1);
		expect(daysUntilChristmasAt(instant, "Europe/London")).toBe(0);
	});
	it("says it in words", () => {
		expect(daysUntilChristmasText(0)).toBe("Christmas is today");
		expect(daysUntilChristmasText(1)).toBe("1 day till Christmas");
		expect(daysUntilChristmasText(22)).toBe("22 days till Christmas");
	});
});

describe("the form (MR-491)", () => {
	it("tidies and accepts a gift", () => {
		const checked = christmasFormCheck(
			form({ recipient: "  Pugsley   Addams ", plannedText: "$1,200.50", note: " wrap it " }),
			2026,
			today,
		);
		expect(checked).toMatchObject({
			ok: true,
			request: {
				year: 2026,
				recipient: "Pugsley Addams",
				plannedCents: 120_050,
				purchasedOn: null,
				actualCents: null,
				note: "wrap it",
				fundId: null,
			},
		});
	});
	it("puts each mistake on its field, in the form's order", () => {
		const checked = christmasFormCheck(
			form({ recipient: " ", item: "", plannedText: "x", note: "x".repeat(201) }),
			2026,
			today,
		);
		expect(checked).toMatchObject({
			ok: false,
			first: "recipient",
			errors: {
				recipient: "Enter who the gift is for.",
				item: "Enter what the gift is.",
				planned: "Enter an amount in dollars and cents, like 12.50.",
				note: "Use at most 200 characters.",
			},
		});
	});
	it("bounds the words and the prices", () => {
		const bad = (over: Partial<ChristmasFormInput>) => {
			const r = christmasFormCheck(form(over), 2026, today);
			return r.ok ? undefined : r.errors;
		};
		expect(christmasFormCheck(form({ recipient: "x".repeat(60) }), 2026, today).ok).toBe(true);
		expect(bad({ recipient: "x".repeat(61) })?.recipient).toBe("Use at most 60 characters.");
		expect(christmasFormCheck(form({ item: "x".repeat(120) }), 2026, today).ok).toBe(true);
		expect(bad({ item: "x".repeat(121) })?.item).toBe("Use at most 120 characters.");
		expect(bad({ item: "a\u0007b" })?.item).toBe("Use plain letters, numbers and punctuation.");
		expect(bad({ plannedText: "0" })?.planned).toBe("Enter more than $0.00.");
		expect(bad({ plannedText: "1.234" })?.planned).toBe("Enter an amount in dollars and cents, like 12.50.");
		expect(christmasFormCheck(form({ plannedText: "1000000" }), 2026, today).ok).toBe(true);
		expect(bad({ plannedText: "1000000.01" })?.planned).toBe("The most is $1,000,000.00.");
		expect(CHRISTMAS_MAX_CENTS).toBe(100_000_000);
	});
	it("takes the fund only for a Fund gift", () => {
		expect(christmasFormCheck(form({ fundId: "env-1" }), 2026, today)).toMatchObject({
			ok: false,
			errors: { fund: "Only a Fund gift is paid from a fund." },
		});
		expect(christmasFormCheck(form({ buyer: "fund", fundId: "env-1" }), 2026, today)).toMatchObject({
			ok: true,
			request: { fundId: "env-1" },
		});
	});
	it("buys today by default, never in the future, and the price only once bought", () => {
		expect(christmasFormCheck(form({ purchased: true }), 2026, today)).toMatchObject({
			request: { purchasedOn: "2026-12-03" },
		});
		expect(christmasFormCheck(form({ purchased: true, date: "2026-12-04" }), 2026, today)).toMatchObject({
			ok: false,
			errors: { date: "Pick today or an earlier day." },
		});
		expect(christmasFormCheck(form({ purchased: true, date: "2026-12-03" }), 2026, today).ok).toBe(true);
		expect(christmasFormCheck(form({ purchased: true, date: "2026-02-31" }), 2026, today)).toMatchObject({
			errors: { date: "Pick a real day." },
		});
		expect(christmasFormCheck(form({ actualText: "40" }), 2026, today)).toMatchObject({
			ok: false,
			errors: { actual: "Tick purchased before adding what it cost." },
		});
		expect(christmasFormCheck(form({ purchased: true, actualText: "40.25" }), 2026, today)).toMatchObject({
			request: { actualCents: 4_025 },
		});
		expect(christmasFormCheck(form({ purchased: true, actualText: "0" }), 2026, today)).toMatchObject({
			errors: { actual: "Enter more than $0.00." },
		});
		// A day typed without "bought" is ignored.
		expect(christmasFormCheck(form({ date: "2026-12-01" }), 2026, today)).toMatchObject({
			request: { purchasedOn: null },
		});
	});
	it("refuses a year outside the range", () => {
		expect(christmasFormCheck(form(), 1999, today).ok).toBe(false);
		expect(isChristmasYear(2020)).toBe(true);
		expect(isChristmasYear(2019)).toBe(false);
		expect(isChristmasYear(2100)).toBe(true);
		expect(isChristmasYear(2101)).toBe(false);
		expect(isChristmasYear(2026.5)).toBe(false);
	});
	it("tidies text", () => {
		expect(tidyChristmasText("  a   b\tc ")).toBe("a b c");
	});
});

describe("a gift's cost (MR-491)", () => {
	it("is the real price when known, else the planned one", () => {
		expect(giftCostCents(gift({ id: "a", plannedCents: 5_000 }))).toBe(5_000);
		expect(giftCostCents(gift({ id: "a", plannedCents: 5_000, actualCents: 4_000 }))).toBe(4_000);
	});
});

describe("saving a gift (MR-495)", () => {
	const funds = new Set(["env-fund"]);
	const stored = gift({ id: "g1" });
	const edit = (over: Record<string, unknown> = {}) => ({
		id: "g1",
		basis: christmasBasis(stored),
		year: 2026,
		recipient: "Wednesday",
		item: "Crossbow kit",
		links: [],
		plannedCents: 5_000,
		actualCents: null,
		buyer: "santa" as const,
		store: null,
		wrapped: false,
		sent: false,
		purchasedOn: null,
		note: null,
		fundId: null,
		...over,
	});
	const newGift = (over: Record<string, unknown> = {}) => ({
		year: 2026,
		recipient: "Wednesday",
		item: "Crossbow kit",
		links: [],
		plannedCents: 5_000,
		actualCents: null,
		buyer: "santa" as const,
		store: null,
		wrapped: false,
		sent: false,
		purchasedOn: null,
		note: null,
		fundId: null,
		...over,
	});
	it("creates a new gift", () => {
		const fresh = newGift();
		const checked = christmasSaveCheck(season([]), funds, ids, fresh, today);
		expect(checked).toMatchObject({ ok: true, plan: { kind: "create", fields: { item: "Crossbow kit" } } });
	});
	it("edits, says same when nothing changed, and refuses a stale page", () => {
		expect(
			christmasSaveCheck(season([stored]), funds, ids, edit({ plannedCents: 6_000 }), today),
		).toMatchObject({
			ok: true,
			plan: { kind: "edit", id: "g1", before: { plannedCents: 5_000 }, fields: { plannedCents: 6_000 } },
		});
		expect(christmasSaveCheck(season([stored]), funds, ids, edit(), today)).toMatchObject({
			ok: true,
			plan: { kind: "same", id: "g1" },
		});
		expect(christmasSaveCheck(season([stored]), funds, ids, edit({ basis: "old" }), today)).toMatchObject({
			ok: false,
			kind: "stale",
		});
	});
	it("says gone for a gift that is missing, removed or in another year", () => {
		expect(christmasSaveCheck(season([]), funds, ids, edit(), today)).toMatchObject({ kind: "gone" });
		expect(
			christmasSaveCheck(season([{ ...stored, archived: true }]), funds, ids, edit(), today),
		).toMatchObject({
			kind: "gone",
		});
		expect(christmasSaveCheck(season([stored]), funds, ids, edit({ year: 2025 }), today)).toMatchObject({
			kind: "gone",
		});
	});
	it("is read-only in a closed year", () => {
		expect(
			christmasSaveCheck(season([stored], true), funds, ids, edit({ plannedCents: 1 }), today),
		).toMatchObject({
			ok: false,
			kind: "closed",
			message: "This year is closed, so its list can't be changed.",
		});
	});
	it("refuses a bad field with core's words", () => {
		expect(christmasSaveCheck(season([stored]), funds, ids, edit({ recipient: " " }), today)).toMatchObject({
			ok: false,
			kind: "refused",
			first: "recipient",
		});
	});
	it("knows the funds a gift may use", () => {
		const fresh = newGift({ buyer: "fund", fundId: "env-fund" });
		expect(christmasSaveCheck(season([]), funds, ids, fresh, today).ok).toBe(true);
		expect(
			christmasSaveCheck(season([]), funds, ids, { ...fresh, fundId: "env-other" }, today),
		).toMatchObject({
			ok: false,
			kind: "refused",
			first: "fund",
		});
		// A gift keeps a fund the viewer can't pick (another person's private one).
		const kept = gift({ id: "g2", buyer: "fund", fundId: "private-1" });
		expect(
			christmasSaveCheck(
				season([kept]),
				funds,
				ids,
				edit({
					id: "g2",
					basis: christmasBasis(kept),
					buyer: "fund",
					fundId: "private-1",
					plannedCents: 100,
				}),
				today,
			).ok,
		).toBe(true);
	});
	it("holds at most 300 gifts, and an edit is not a new one", () => {
		const many = Array.from({ length: CHRISTMAS_MAX_GIFTS }, (_, i) => gift({ id: `m${String(i)}` }));
		const fresh = newGift();
		expect(christmasSaveCheck(season(many), funds, ids, fresh, today)).toMatchObject({
			ok: false,
			kind: "full",
		});
		expect(christmasSaveCheck(season([...many.slice(1)]), funds, ids, fresh, today).ok).toBe(true);
		const one = many.at(0) ?? stored;
		expect(
			christmasSaveCheck(
				season(many),
				funds,
				ids,
				edit({ id: one.id, basis: christmasBasis(one), plannedCents: 1 }),
				today,
			).ok,
		).toBe(true);
		// Archived gifts do not count toward the limit.
		const archived = many.map((g) => ({ ...g, archived: true }));
		expect(christmasSaveCheck(season(archived), funds, ids, fresh, today).ok).toBe(true);
	});
	it("builds the Mark purchased press", () => {
		const bought = christmasTickRequest(stored, "bought", true, today);
		expect(bought).toMatchObject({ id: "g1", purchasedOn: "2026-12-03", actualCents: null });
		const had = gift({ id: "g3", purchasedOn: d("2026-11-20"), actualCents: 4_000 });
		expect(christmasTickRequest(had, "bought", true, today)).toMatchObject({
			purchasedOn: "2026-11-20",
			actualCents: 4_000,
		});
		expect(christmasTickRequest(had, "bought", false, today)).toMatchObject({
			purchasedOn: null,
			actualCents: null,
		});
		expect(christmasSaveCheck(season([stored]), funds, ids, bought, today).ok).toBe(true);
	});
	it("fills the form from a gift", () => {
		const f = christmasFormFor(
			gift({ id: "g4", purchasedOn: d("2026-11-20"), actualCents: 4_005, note: "n" }),
		);
		expect(f).toMatchObject({
			plannedText: "50.00",
			actualText: "40.05",
			purchased: true,
			date: "2026-11-20",
			note: "n",
		});
	});
});

describe("removing a gift (MR-495)", () => {
	const stored = gift({ id: "g1" });
	it("archives a gift that is as the page read it", () => {
		expect(christmasRemoveCheck(season([stored]), { id: "g1", basis: christmasBasis(stored) })).toMatchObject(
			{
				ok: true,
			},
		);
	});
	it("says gone, closed or stale", () => {
		expect(christmasRemoveCheck(season([]), { id: "g1", basis: "x" })).toMatchObject({ kind: "gone" });
		expect(
			christmasRemoveCheck(season([{ ...stored, archived: true }]), {
				id: "g1",
				basis: christmasBasis(stored),
			}),
		).toMatchObject({ kind: "gone" });
		expect(
			christmasRemoveCheck(season([stored], true), { id: "g1", basis: christmasBasis(stored) }),
		).toMatchObject({
			kind: "closed",
		});
		expect(christmasRemoveCheck(season([stored]), { id: "g1", basis: "x" })).toMatchObject({ kind: "stale" });
	});
});

describe("budgets (MR-492)", () => {
	it("reads typed text, allowing $0.00", () => {
		expect(christmasBudgetText("300")).toEqual({ cents: 30_000 });
		expect(christmasBudgetText("0")).toEqual({ cents: 0 });
		expect(christmasBudgetText("")).toEqual({ problem: "Enter a budget, like 300.00, or 0 for none." });
		expect(christmasBudgetText("abc")).toEqual({
			problem: "Enter an amount in dollars and cents, like 12.50.",
		});
		expect(christmasBudgetText("1000000")).toEqual({ cents: 100_000_000 });
		expect(christmasBudgetText("1000000.01")).toEqual({ problem: "The most is $1,000,000.00." });
	});
	it("checks a write", () => {
		const open = { year: 2026, closed: false };
		const have = [{ buyer: "santa" as const, cents: 100 }];
		expect(christmasBudgetCheck(open, have, ids, "santa", 100)).toEqual({ ok: true, same: true });
		expect(christmasBudgetCheck(open, have, ids, "santa", 200)).toEqual({ ok: true, same: false });
		expect(christmasBudgetCheck(open, have, ids, "family", 100)).toEqual({ ok: true, same: false });
		expect(christmasBudgetCheck(open, have, ids, "family", 0)).toEqual({ ok: true, same: false });
		expect(christmasBudgetCheck(open, have, ids, "family", 100_000_000).ok).toBe(true);
		expect(christmasBudgetCheck(open, have, ids, "family", 100_000_001)).toMatchObject({ kind: "refused" });
		expect(christmasBudgetCheck(open, have, ids, "family", -1)).toMatchObject({ kind: "refused" });
		expect(christmasBudgetCheck(open, have, ids, "family", 1.5)).toMatchObject({ kind: "refused" });
		expect(christmasBudgetCheck({ year: 2026, closed: true }, have, ids, "family", 5)).toMatchObject({
			kind: "closed",
		});
	});
});

describe("closing a season (MR-494)", () => {
	it("keeps bought gifts and archives the rest", () => {
		const gifts = [
			gift({ id: "a", purchasedOn: d("2026-11-20") }),
			gift({ id: "b" }),
			gift({ id: "c" }),
			gift({ id: "d", archived: true }),
		];
		expect(christmasCloseCheck(season(gifts))).toEqual({
			ok: true,
			archiveIds: ["b", "c"],
			keptCount: 1,
			archivedCount: 2,
			words: "2026 is wrapped up. 1 gift bought kept, 2 gifts not bought archived.",
		});
		expect(christmasCloseCheck(season([])).ok).toBe(true);
		expect(christmasCloseCheck(season(gifts, true))).toMatchObject({ ok: false, kind: "closed" });
	});
	it("lists only the active gifts", () => {
		expect(activeGifts([gift({ id: "a" }), gift({ id: "b", archived: true })]).map((g) => g.id)).toEqual([
			"a",
		]);
	});
});

describe("the page (MR-492, MR-493)", () => {
	const data = (over: Partial<ChristmasData> = {}): ChristmasData => ({
		buyers: builtInChristmasBuyers(),
		today,
		year: 2026,
		years: [2026, 2025],
		people: [],
		cards: [],
		plans: [],
		gifts: [
			gift({
				id: "1",
				recipient: "Wednesday",
				item: "Crossbow kit",
				plannedCents: 8_000,
				actualCents: 7_500,
				purchasedOn: d("2026-11-27"),
			}),
			gift({ id: "2", recipient: "wednesday", item: "Black dress", plannedCents: 6_000 }),
			gift({
				id: "3",
				recipient: "Pugsley",
				item: "Chess set",
				plannedCents: 4_000,
				buyer: "family",
				purchasedOn: d("2026-11-28"),
			}),
			gift({
				id: "4",
				recipient: "Grandmama",
				item: "Tea",
				plannedCents: 2_500,
				buyer: "fund",
				fundName: "Gift fund",
			}),
			gift({ id: "5", recipient: "Pugsley", item: "Old toy", plannedCents: 900, archived: true }),
		],
		budgets: [
			{ buyer: "santa", cents: 7_500 },
			{ buyer: "family", cents: 10_000 },
			{ buyer: "fund", cents: 2_500 },
		],
		funds: [],
		viewerRole: "admin",
		...over,
	});
	it("shows budget against what was bought, by category", () => {
		const page = christmasPage(data());
		const by = Object.fromEntries(page.categories.map((c) => [c.buyer, c]));
		expect(by["santa"]).toMatchObject({
			spentCents: 7_500,
			plannedCents: 14_000,
			state: "on",
			text: "Right on budget: $75.00 of $75.00",
		});
		expect(by["family"]).toMatchObject({ spentCents: 4_000, state: "under", text: "$60.00 left of $100.00" });
		expect(by["fund"]).toMatchObject({ spentCents: 0, state: "under", text: "$25.00 left of $25.00" });
		expect(by["secret_santa"]).toMatchObject({ state: "none", text: "No budget set", spentCents: 0 });
		expect(page.dashboard).toMatchObject({ budgetCents: 20_500, spentCents: 11_500, leftCents: 9_000 });
		expect(page.categories.at(0)?.detailText).toBe("1 of 2 gifts bought, $140.00 planned in all.");
	});
	it("says over budget in plain words", () => {
		const page = christmasPage(data({ budgets: [{ buyer: "santa", cents: 7_000 }] }));
		expect(page.categories.at(0)).toMatchObject({
			state: "over",
			text: "Over budget by $5.00 ($75.00 of $70.00)",
		});
	});
	it("uses the planned price for a gift bought with no real price", () => {
		const page = christmasPage(
			data({ gifts: [gift({ id: "x", plannedCents: 1_234, purchasedOn: d("2026-11-01") })] }),
		);
		expect(page.categories.at(0)?.spentCents).toBe(1_234);
	});
	it("counts bought of all, groups by recipient and keeps archived apart", () => {
		const page = christmasPage(data());
		expect(page.progressText).toBe("2 of 4 gifts bought");
		expect(page.purchasedCount).toBe(2);
		expect(page.totalCount).toBe(4);
		expect(page.groups.map((g) => [g.recipient, g.text])).toEqual([
			["Grandmama", "0 of 1 gift bought"],
			["Pugsley", "1 of 1 gift bought"],
			["Wednesday", "1 of 2 gifts bought"],
		]);
		expect(page.groups.at(2)?.gifts.map((g) => g.item)).toEqual(["Black dress", "Crossbow kit"]);
		expect(page.archived.map((g) => g.item)).toEqual(["Old toy"]);
		expect(page.archived.at(0)?.canChange).toBe(false);
		const row = page.groups.at(2)?.gifts.at(1);
		expect(row).toMatchObject({
			statusText: "Bought Fri, Nov 27",
			costCents: 7_500,
			canChange: true,
			buyerLabel: "Santa",
		});
		expect(page.groups.at(0)?.gifts.at(0)?.fundName).toBe("Gift fund");
		expect(page.groups.at(2)?.gifts.at(0)?.statusText).toBe("Not bought yet");
	});
	it("counts the days only for the Christmas that is next", () => {
		expect(christmasPage(data()).daysText).toBe("22 days till Christmas");
		expect(christmasPage(data()).dashboard.daysUntil).toBe(22);
		expect(christmasPage(data({ year: 2025 })).daysText).toBeUndefined();
		expect(christmasPage(data({ today: d("2026-12-26"), year: 2027 })).daysText).toBe(
			"364 days till Christmas",
		);
	});
	it("is read-only when closed, and only the admin closes", () => {
		const open = christmasPage(data());
		expect(open).toMatchObject({ canEdit: true, canClose: true, closed: false });
		expect(christmasPage(data({ viewerRole: "member" }))).toMatchObject({ canEdit: true, canClose: false });
		const closed = christmasPage(data({ closedOn: d("2026-12-26") }));
		expect(closed).toMatchObject({
			canEdit: false,
			canClose: false,
			closed: true,
			closedText: "Closed Sat, Dec 26. This year is read-only.",
		});
		expect(closed.groups.flatMap((g) => g.gifts).every((g) => !g.canChange)).toBe(true);
	});
	it("says so when empty, and when full", () => {
		const empty = christmasPage(data({ gifts: [], budgets: [] }));
		expect(empty).toMatchObject({ empty: true, full: false, progressText: "0 of 0 gifts bought" });
		expect(empty.dashboard).toMatchObject({ budgetCents: 0, spentCents: 0, over: false });
		expect(empty.emptyText).toBe(
			"Nothing under the tree yet. Add the first gift and the list will start to jingle.",
		);
		const many = Array.from({ length: CHRISTMAS_MAX_GIFTS }, (_, i) => gift({ id: `m${String(i)}` }));
		expect(christmasPage(data({ gifts: many })).full).toBe(true);
		expect(christmasPage(data({ gifts: many.slice(1) })).full).toBe(false);
	});
	it("offers the years it was given", () => {
		expect(christmasPage(data()).yearOptions).toEqual([
			{ year: 2026, label: "2026" },
			{ year: 2025, label: "2025" },
		]);
	});
});
