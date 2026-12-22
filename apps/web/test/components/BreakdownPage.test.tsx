import { demoNow, RECEIPT_PICTURE } from "@home-budget/mocks";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { breakdownStates } from "../../src/gallery-breakdown.tsx";
import { BreakdownPage } from "../../src/pages/breakdown/BreakdownPage.tsx";
import { BREAKDOWN_PAGE_WORDS as W } from "../../src/pages/breakdown/breakdown-words.ts";
import { BreakdownRoute } from "../../src/routes.tsx";
import { mount, unmountAll } from "./render.tsx";

afterEach(async () => {
	unmountAll();
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

async function open(as: Role = "member", width = 402) {
	await page.viewport(width, 874);
	const source = createMockDataSource({ as, now: demoNow });
	const added = await source.addTransaction({
		direction: "out",
		amountText: "30.00",
		note: "Toy stall #fester",
		date: "2026-12-03",
		private: false,
		requestId: crypto.randomUUID(),
	});
	expect(added.ok).toBe(true);
	const root = mount(<BreakdownPage source={source} />);
	await expect.element(page.getByRole("combobox", { name: W.pick })).toBeVisible();
	return { root, source };
}

const pick = async (label: string) => {
	await userEvent.selectOptions(page.getByRole("combobox", { name: W.pick }), label);
};

test("loading, then an error with Try again that reads it again", async () => {
	await page.viewport(402, 874);
	let tries = 0;
	const source = createMockDataSource({ as: "member", now: demoNow });
	const flaky: DataSource = {
		...source,
		breakdown: (query) => {
			tries += 1;
			return tries === 1 ? Promise.reject(new DataSourceError("Down.")) : source.breakdown(query);
		},
	};
	mount(<BreakdownPage source={flaky} />);
	await expect.element(page.getByText("Down.")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("combobox", { name: W.pick })).toBeVisible();
	expect(tries).toBe(2);
});

test("the route says Loading until the data source is ready, and has one h1", async () => {
	const root = mount(<BreakdownRoute load={() => new Promise<DataSource>(() => undefined)} />);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
});

test("pick a fund, make the PDF and get a download link named for it", async () => {
	const { root } = await open();
	await pick("Fund: Uncle Fester's gift");
	await expect.element(page.getByRole("heading", { level: 2, name: W.preview })).toBeVisible();
	await expect.element(page.getByText("Toy stall")).toBeVisible();
	expect(root.textContent).not.toContain("#fester");
	await expect.element(page.getByRole("textbox", { name: W.heading })).toHaveValue("Uncle Fester's gift");
	await page.getByRole("button", { name: W.make }).click();
	const link = page.getByRole("link", { name: W.download });
	await expect.element(link).toBeVisible();
	await expect.element(link).toHaveAttribute("download", "uncle-fester-s-gift-2026-12-03.pdf");
	const href = link.element().getAttribute("href") ?? "";
	expect(href.startsWith("blob:")).toBe(true);
	const bytes = new Uint8Array(await (await fetch(href)).arrayBuffer());
	expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
	await expect.element(page.getByText(W.ready(1))).toBeVisible();
});

test("changing the heading takes the made PDF away", async () => {
	await open("admin");
	await pick("Fund: Uncle Fester's gift");
	await page.getByRole("button", { name: W.make }).click();
	await expect.element(page.getByRole("link", { name: W.download })).toBeVisible();
	await page.getByRole("textbox", { name: W.heading }).fill("Holiday money");
	await expect.element(page.getByRole("link", { name: W.download })).not.toBeInTheDocument();
});

test("a cleared heading says why the PDF can't be made", async () => {
	await open("admin");
	await pick("Fund: Uncle Fester's gift");
	await page.getByRole("textbox", { name: W.heading }).fill("");
	const make = page.getByRole("button", { name: W.make });
	await expect.element(make).toHaveAttribute("aria-disabled", "true");
	await expect.element(make).toHaveAccessibleDescription(W.headingEmpty);
});

test("receipts are listed by line, ticked unless they show more, and go in the PDF", async () => {
	await page.viewport(320, 700);
	const from = createMockDataSource({ as: "member", now: demoNow });
	const added = await from.addTransaction({
		direction: "out",
		amountText: "30.00",
		note: "Toy stall #fester",
		date: "2026-12-03",
		private: false,
		requestId: crypto.randomUUID(),
	});
	expect(added.ok).toBe(true);
	const source: DataSource = {
		...from,
		breakdown: async (query) => {
			const read = await from.breakdown(query);
			const line = read.report?.lines.at(0);
			if (read.report === undefined || line === undefined) return read;
			const receipt = {
				lineId: line.id,
				name: line.name,
				dayText: line.dayText,
				amountCents: line.amountCents,
				showsMore: false,
			};
			return {
				...read,
				report: {
					...read.report,
					receipts: [
						{ ...receipt, id: "a", file: "image/png" as const },
						{ ...receipt, id: "b", file: "image/png" as const, showsMore: true },
						{ ...receipt, id: "c", file: null },
					],
				},
			};
		},
		receiptFile: () => Promise.resolve({ type: "image/png", data: RECEIPT_PICTURE }),
	};
	const root = mount(<BreakdownPage source={source} />);
	await expect.element(page.getByRole("combobox", { name: W.pick })).toBeVisible();
	await pick("Fund: Uncle Fester's gift");
	const boxes = page.getByRole("checkbox", { name: /^Attach receipt for / });
	await expect.element(boxes.first()).toBeChecked();
	await expect.element(boxes.nth(1)).not.toBeChecked();
	expect(boxes.elements()).toHaveLength(2);
	await expect.element(page.getByText(W.showsMore)).toBeVisible();
	await expect.element(page.getByText(W.typedReceipt)).toBeVisible();
	await expect.element(page.getByText(W.attaching(1))).toBeVisible();
	expect(root.scrollWidth).toBeLessThanOrEqual(320);
	await page.getByRole("button", { name: W.make }).click();
	await expect.element(page.getByText(W.ready(2))).toBeVisible();
});

test("days the wrong way round say so on the last day and hide the report", async () => {
	await open();
	await pick("Fund: Uncle Fester's gift");
	await page.getByLabelText(W.from).fill("2026-12-03");
	await page.getByLabelText(W.to).fill("2026-12-01");
	await expect.element(page.getByText(W.badRange)).toBeVisible();
	await expect.element(page.getByRole("button", { name: W.make })).not.toBeInTheDocument();
});

test("fits 320px at 100% and 300% text without scrolling sideways, and keeps heading order", async () => {
	const { root } = await open("member", 320);
	await pick("Fund: Uncle Fester's gift");
	await expect.element(page.getByText("Toy stall")).toBeVisible();
	await page.getByRole("button", { name: W.make }).click();
	await expect.element(page.getByRole("link", { name: W.download })).toBeVisible();
	for (const size of ["100%", "300%"]) {
		document.documentElement.style.fontSize = size;
		expect(document.documentElement.scrollWidth, size).toBeLessThanOrEqual(window.innerWidth);
	}
	const levels = [...root.querySelectorAll("h1, h2, h3")].map((h) => Number(h.tagName.slice(1)));
	levels.forEach((level, i) => {
		expect(level - (levels[i - 1] ?? 0)).toBeLessThanOrEqual(1);
	});
});

test("every gallery state draws", () => {
	for (const { title, node } of breakdownStates()) {
		const root = mount(<div>{node}</div>);
		expect(root.querySelector("h1")?.textContent, title).toBe(W.title);
		unmountAll();
	}
});
