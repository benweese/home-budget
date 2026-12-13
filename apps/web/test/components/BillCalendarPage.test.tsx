import {
	billCalendar,
	parseIsoDate as d,
	PRIVATE_DESCRIPTION,
	type PartnerSnapshot,
} from "@home-budget/core";
import { partnerSnapshot } from "@home-budget/mocks";
import { afterEach, describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { BillCalendarPage, BillCalendarView } from "../../src/pages/bill-calendar/BillCalendarPage.tsx";
import { mount } from "./render.tsx";

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

const NOW = new Date("2026-12-03T15:00:00Z");

/** The Addams snapshot with the opening balance lowered by `cents` and, optionally, one private planned bill. */
function snapshotWith(cents: number, privateBill = false): PartnerSnapshot {
	const base = partnerSnapshot("morticia");
	return {
		...base,
		ledger: {
			...base.ledger,
			openingCents: base.ledger.openingCents - cents,
			entries: privateBill
				? [
						...base.ledger.entries,
						{
							id: "secret-1",
							date: d("2026-12-09"),
							amountCents: -4_321,
							status: "planned",
							note: PRIVATE_DESCRIPTION,
							parts: [],
						},
					]
				: base.ledger.entries,
		},
	};
}

function view(
	layout: "agenda" | "table",
	month?: string,
	snapshot = snapshotWith(0),
	onMonth = () => undefined,
) {
	return mount(
		<BillCalendarView calendar={billCalendar(snapshot, NOW, month)} layout={layout} onMonth={onMonth} />,
	);
}

describe("the list of weeks (a phone)", () => {
	test("is a list of weeks of days, only the days the forecast covers, with today marked in words", async () => {
		await page.viewport(402, 844);
		const root = view("agenda");
		expect(root.querySelector("table")).toBeNull();
		await expect.element(page.getByRole("heading", { level: 2, name: "December 2026" })).toBeVisible();
		// Dec 3 to Dec 31 is five weeks of the month's rows.
		expect(root.querySelectorAll(".bcal-week")).toHaveLength(5);
		expect(root.querySelectorAll(".bcal-day")).toHaveLength(29);
		const today = root.querySelector("[aria-current='date']");
		expect(today?.textContent).toContain("Thu, Dec 3");
		expect(today?.textContent).toContain("Today");
		expect(root.textContent).toContain("Days before today are left out of this list");
		expect(root.textContent).not.toContain("marked Passed");
	});

	test("shows each bill with its amount as money out, and money in as money in", async () => {
		await page.viewport(402, 844);
		const root = view("agenda");
		const dec4 = [...root.querySelectorAll(".bcal-day")].find((el) => el.textContent.includes("Fri, Dec 4"));
		expect(dec4?.textContent).toContain("Mortgage set-aside");
		expect(dec4?.textContent).toContain("Money out");
		expect(dec4?.textContent).toContain("Gomez's dividends");
		expect(dec4?.textContent).toContain("Money in");
		expect(dec4?.querySelector(".hb-money--in")?.textContent).toContain("$3,100.00");
		expect(dec4?.querySelector(".hb-money--out")?.textContent).toContain("$725.00");
	});

	test("totals the month and names its lowest day", async () => {
		await page.viewport(402, 844);
		const root = view("agenda");
		const figures = root.querySelector(".bcal-figures")?.textContent ?? "";
		expect(figures).toContain("11 bills");
		expect(figures).toContain("$2,596.50");
		expect(figures).toContain("$10,750.00");
		expect(figures).toContain("Thu, Dec 3");
	});

	test("marks a day under the cushion and a day below zero with an icon and words", async () => {
		await page.viewport(402, 844);
		const bad = view("agenda", undefined, snapshotWith(560_000));
		const below = bad.querySelectorAll(".bcal-ends--below-zero");
		expect(below).toHaveLength(1);
		expect(below[0]?.textContent).toContain("Below zero");
		expect(below[0]?.querySelector("svg")).not.toBeNull();
		expect(bad.querySelector(".bcal-figures")?.textContent).toContain("Below zero");
		const tight = view("agenda", undefined, snapshotWith(540_000));
		const under = tight.querySelectorAll(".bcal-ends--under-cushion");
		expect(under).toHaveLength(1);
		expect(under[0]?.textContent).toContain("Under the cushion");
		expect(under[0]?.querySelector("svg")).not.toBeNull();
	});

	test("shows a private bill as an amount with no name", async () => {
		await page.viewport(402, 844);
		const root = view("agenda", undefined, snapshotWith(0, true));
		const day = [...root.querySelectorAll(".bcal-day")].find((el) => el.textContent.includes("Wed, Dec 9"));
		expect(day?.textContent).toContain("Private bill");
		expect(day?.textContent).toContain("$43.21");
		expect(root.textContent).not.toContain(PRIVATE_DESCRIPTION);
	});

	test("says a month beyond the forecast has no numbers, and shows no days", async () => {
		await page.viewport(402, 844);
		const root = view("agenda", "2027-04");
		expect(root.textContent).toContain("past the forecast");
		expect(root.textContent).toContain("90 days");
		expect(root.querySelector(".bcal-day")).toBeNull();
		expect(root.querySelector(".bcal-figures")).toBeNull();
	});

	test("says in the table that the days outside the forecast are shown as passed or no forecast", async () => {
		await page.viewport(1280, 900);
		const early = view("table");
		expect(early.textContent).toContain("Days before today are marked Passed");
		expect(early.textContent).not.toContain("left out of this list");
		const late = view("table", "2027-03");
		expect(late.textContent).toContain("Days after that are marked No forecast");
		expect(late.textContent).not.toContain("left out of this list");
	});

	test("says a month that ends where the forecast ends is covered only as far as it goes", async () => {
		await page.viewport(402, 844);
		const root = view("agenda", "2027-03");
		expect(root.textContent).toContain("Days after that are left out of this list");
		expect(root.textContent).not.toContain("marked No forecast");
		expect(root.querySelectorAll(".bcal-day")).toHaveLength(2);
	});

	test("says so when nothing is due", async () => {
		await page.viewport(402, 844);
		const empty: PartnerSnapshot = {
			...snapshotWith(0),
			ledger: { ...snapshotWith(0).ledger, entries: [], recurring: [] },
		};
		const root = view("agenda", "2027-01", empty);
		expect(root.textContent).toContain("No bills are due in January 2027.");
		expect(root.textContent).toContain("Nothing due");
	});
});

describe("the table (a wide page)", () => {
	test("is a real table with weekday column headers, a caption and today marked", async () => {
		await page.viewport(1280, 900);
		const root = view("table");
		expect(root.querySelector(".bcal-agenda")).toBeNull();
		const table = root.querySelector("table");
		expect(table?.querySelector("caption")?.textContent).toContain("December 2026");
		expect([...root.querySelectorAll("th[scope='col']")].map((th) => th.textContent)).toEqual([
			"Sunday",
			"Monday",
			"Tuesday",
			"Wednesday",
			"Thursday",
			"Friday",
			"Saturday",
		]);
		expect(root.querySelectorAll("tbody tr")).toHaveLength(5);
		expect(root.querySelectorAll("tbody tr:first-child td")).toHaveLength(7);
		expect(root.querySelector("td[aria-current='date']")?.textContent).toContain("Today");
		expect(root.querySelector("td[aria-current='date']")?.textContent).toContain("Thu, Dec 3");
	});

	test("keeps a past day to a quiet word and a day with bills to its bills and balance", async () => {
		await page.viewport(1280, 900);
		const root = view("table");
		const cells = [...root.querySelectorAll("td.bcal-cell")];
		expect(cells.at(0)?.textContent).toContain("Passed");
		const dec4 = cells.find((el) => el.textContent.includes("Fri, Dec 4"));
		expect(dec4?.textContent).toContain("Mortgage set-aside");
		expect(dec4?.textContent).toContain("Ends the day at");
	});
});

describe("the page", () => {
	test.each(["member", "admin"] as const)("loads for the %s and reads the same month", async (as) => {
		await page.viewport(402, 844);
		const root = mount(<BillCalendarPage source={createMockDataSource({ as })} />);
		await expect.element(page.getByRole("heading", { level: 1, name: "Bill calendar" })).toBeVisible();
		await expect.element(page.getByRole("heading", { level: 2, name: "December 2026" })).toBeVisible();
		expect(root.querySelector(".bcal-figures")?.textContent).toContain("11 bills");
	});

	test("steps to the next month and back, keeping focus on the button; Previous says why it can't go before this month", async () => {
		await page.viewport(402, 844);
		const root = mount(<BillCalendarPage source={createMockDataSource({ as: "member" })} />);
		await expect.element(page.getByRole("heading", { level: 2, name: "December 2026" })).toBeVisible();
		const previous = page.getByRole("button", { name: "Previous month" });
		expect(previous.element().getAttribute("aria-disabled")).toBe("true");
		expect(root.textContent).toContain("This is the current month");
		const next = page.getByRole("button", { name: "Next month" });
		await userEvent.click(next);
		await expect.element(page.getByRole("heading", { level: 2, name: "January 2027" })).toBeVisible();
		expect(document.activeElement).toBe(next.element());
		expect(
			page.getByRole("button", { name: "Previous month" }).element().getAttribute("aria-disabled"),
		).toBeNull();
		expect(root.querySelector("[role='status']")?.textContent).toBe("Showing January 2027");
		await userEvent.click(page.getByRole("button", { name: "Previous month" }));
		await expect.element(page.getByRole("heading", { level: 2, name: "December 2026" })).toBeVisible();
	});

	test("keeps one status line mounted across months, updates it on Previous and Next, and keeps focus on the pressed button", async () => {
		await page.viewport(402, 844);
		const root = mount(<BillCalendarPage source={createMockDataSource({ as: "member" })} />);
		await expect.element(page.getByRole("heading", { level: 2, name: "December 2026" })).toBeVisible();
		const status = root.querySelector("[role='status']");
		expect(status?.textContent).toBe("Showing December 2026");
		expect(root.querySelectorAll("[role='status']")).toHaveLength(1);
		const next = page.getByRole("button", { name: "Next month" });
		await userEvent.click(next);
		await expect.element(page.getByRole("heading", { level: 2, name: "January 2027" })).toBeVisible();
		expect(root.querySelector("[role='status']")).toBe(status);
		expect(status?.textContent).toBe("Showing January 2027");
		expect(document.activeElement).toBe(next.element());
		const previous = page.getByRole("button", { name: "Previous month" });
		await userEvent.click(previous);
		await expect.element(page.getByRole("heading", { level: 2, name: "December 2026" })).toBeVisible();
		expect(root.querySelector("[role='status']")).toBe(status);
		expect(status?.textContent).toBe("Showing December 2026");
		expect(document.activeElement).toBe(previous.element());
	});

	test("walks to the first month beyond the forecast and then can't go further", async () => {
		await page.viewport(402, 844);
		const root = mount(<BillCalendarPage source={createMockDataSource({ as: "admin" })} />);
		await expect.element(page.getByRole("heading", { level: 2, name: "December 2026" })).toBeVisible();
		for (const label of ["January 2027", "February 2027", "March 2027", "April 2027"]) {
			await userEvent.click(page.getByRole("button", { name: "Next month" }));
			await expect.element(page.getByRole("heading", { level: 2, name: label })).toBeVisible();
		}
		expect(root.textContent).toContain("past the forecast");
		expect(page.getByRole("button", { name: "Next month" }).element().getAttribute("aria-disabled")).toBe(
			"true",
		);
	});

	test("says so when the read fails, and Try again reads it again", async () => {
		await page.viewport(402, 844);
		const real = createMockDataSource({ as: "member" });
		let fail = true;
		const source = {
			...real,
			partnerSnapshot: () => (fail ? Promise.reject(new Error("offline")) : real.partnerSnapshot()),
			now: () => real.now(),
		};
		mount(<BillCalendarPage source={source} />);
		await expect.element(page.getByText("Couldn't load the bill calendar")).toBeVisible();
		fail = false;
		await userEvent.click(page.getByRole("button", { name: "Try again" }));
		await expect.element(page.getByRole("heading", { level: 2, name: "December 2026" })).toBeVisible();
	});

	test("buttons are at least 44px", async () => {
		await page.viewport(402, 844);
		mount(<BillCalendarPage source={createMockDataSource({ as: "member" })} />);
		await expect.element(page.getByRole("button", { name: "Next month" })).toBeVisible();
		for (const name of ["Previous month", "Next month"]) {
			const box = page.getByRole("button", { name }).element().getBoundingClientRect();
			expect(box.height).toBeGreaterThanOrEqual(44);
			expect(box.width).toBeGreaterThanOrEqual(44);
		}
	});
});

describe("it never scrolls sideways", () => {
	const SIZES = ["100%", "200%", "300%"] as const;
	test.each([320, 402] as const)("at %ipx, in every month and text size", async (width) => {
		await page.viewport(width, 844);
		for (const size of SIZES) {
			document.documentElement.style.setProperty("font-size", size, "important");
			for (const [month, snapshot] of [
				[undefined, snapshotWith(560_000, true)],
				["2027-01", snapshotWith(0)],
				["2027-03", snapshotWith(0)],
				["2027-04", snapshotWith(0)],
			] as const) {
				const root = view("agenda", month, snapshot);
				root.style.paddingInline = "var(--hb-gutter)";
				await expect.element(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
				expect(
					document.documentElement.scrollWidth,
					`${String(width)}px ${size} ${month ?? "this month"}`,
				).toBeLessThanOrEqual(document.documentElement.clientWidth);
			}
		}
	});

	test("the table at 1280px and 200% text is replaced by the list on the page itself", async () => {
		await page.viewport(1280, 900);
		document.documentElement.style.setProperty("font-size", "200%", "important");
		const root = mount(<BillCalendarPage source={createMockDataSource({ as: "member" })} />);
		await expect.element(page.getByRole("heading", { level: 2, name: "December 2026" })).toBeVisible();
		expect(root.querySelector("table")).toBeNull();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	});
});
