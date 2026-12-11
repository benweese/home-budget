import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Chip } from "../../src/components/Chip.tsx";
import { CompactRow, DataList, type ListColumn } from "../../src/components/DataList.tsx";
import { ErrorSummary } from "../../src/components/ErrorSummary.tsx";
import { ListSplit } from "../../src/components/ListSplit.tsx";
import { EmptyState, ListCounts, NoMatch } from "../../src/components/ListStates.tsx";
import { ListToolbar } from "../../src/components/ListToolbar.tsx";
import { SummaryList } from "../../src/components/SummaryList.tsx";
import { mount } from "./render.tsx";

/** Made-up rows (not any page's). */
interface Row {
	readonly id: string;
	readonly name: string;
	readonly place: string;
}
const ROWS: readonly Row[] = [
	{ id: "r1", name: "Maple", place: "Market" },
	{ id: "r2", name: "Pine", place: "Shop" },
];
const COLUMNS: readonly ListColumn<Row>[] = [
	{ id: "name", header: "Name", rowHeader: true, cell: (row) => row.name },
	{ id: "place", header: "Place", cell: (row) => row.place },
	{
		id: "actions",
		header: "Actions",
		headerHidden: true,
		cell: (row) => <button type="button">{`Edit ${row.name}`}</button>,
	},
];
const list = (extra?: (row: Row) => ComponentChildren, layout?: "table" | "list") => (
	<DataList
		rows={ROWS}
		rowKey={(row) => row.id}
		caption="Things, by name"
		columns={COLUMNS}
		compact={(row) => (
			<CompactRow
				title={row.name}
				facts={row.place}
				chips={<Chip>Plain</Chip>}
				actions={<button type="button">{`Edit ${row.name}`}</button>}
			/>
		)}
		{...(extra === undefined ? {} : { extra })}
		{...(layout === undefined ? {} : { layout })}
	/>
);

// ---------------------------------------------------------------------------------------------------------------
// DataList: one list, two renderings, one at a time

test("DataList on a phone is a compact list of two-line rows and has no table", async () => {
	await page.viewport(390, 844);
	const root = mount(list());
	await expect.element(page.getByText("Maple", { exact: true })).toBeVisible();
	expect(root.querySelector("table")).toBeNull();
	const first = root.querySelector(".hb-row");
	expect(first?.querySelector(".hb-row-title")?.textContent).toBe("Maple");
	expect(first?.querySelector(".hb-row-facts")?.textContent).toBe("Market");
	expect(first?.querySelector(".hb-chip")?.textContent).toBe("Plain");
	expect(root.querySelectorAll("li.hb-row")).toHaveLength(2);
});

test("a compact row's title is a level-3 heading, so heading navigation lists the rows", async () => {
	await page.viewport(390, 844);
	const root = mount(list());
	const titles = root.querySelectorAll("li.hb-row > h3.hb-row-title");
	expect([...titles].map((h) => h.textContent)).toEqual(["Maple", "Pine"]);
	// It is drawn as plain bold text, not as a big heading.
	const title = titles.item(0);
	expect(getComputedStyle(title).fontSize).toBe(
		getComputedStyle(root.querySelector(".hb-row-facts") ?? title).fontSize,
	);
	expect(getComputedStyle(title).fontWeight).toBe("700");
	await expect.element(page.getByRole("heading", { level: 3, name: "Pine" })).toBeVisible();
});

test("DataList from 56rem is a real table with a caption, column headers and row headers, and no compact list", async () => {
	await page.viewport(1280, 900);
	const root = mount(list());
	await expect.element(page.getByRole("table", { name: "Things, by name" })).toBeVisible();
	expect(root.querySelector(".hb-rows")).toBeNull();
	expect(
		page
			.getByRole("columnheader")
			.elements()
			.map((el) => el.textContent),
	).toEqual(["Name", "Place", "Actions"]);
	expect(
		page
			.getByRole("rowheader")
			.elements()
			.map((el) => el.textContent),
	).toEqual(["Maple", "Pine"]);
	// The last header is for a screen reader only; the buttons keep their names.
	expect(root.querySelector("thead th:last-child .visually-hidden")?.textContent).toBe("Actions");
	await expect.element(page.getByRole("button", { name: "Edit Pine" })).toBeVisible();
});

test("DataList columns are told apart by their id, so two columns may share a header", async () => {
	await page.viewport(1280, 900);
	const root = mount(
		<DataList
			rows={ROWS}
			rowKey={(row) => row.id}
			caption="Things"
			columns={[
				{ id: "first", header: "Name", rowHeader: true, cell: (row) => row.name },
				{ id: "second", header: "Name", cell: (row) => row.place },
			]}
			compact={(row) => <CompactRow title={row.name} facts={row.place} />}
		/>,
	);
	expect(root.querySelectorAll("thead th")).toHaveLength(2);
	expect([...root.querySelectorAll("tbody tr")].map((tr) => tr.textContent)).toEqual([
		"MapleMarket",
		"PineShop",
	]);
});

test("DataList's table sits in a wrapper that scrolls on its own, so a table too wide for its card never scrolls the page (and adds no landmark)", async () => {
	await page.viewport(1280, 900);
	const root = mount(list());
	const wrap = root.querySelector<HTMLElement>(".hb-table-wrap");
	expect(wrap?.querySelector("table")).not.toBeNull();
	expect(wrap?.hasAttribute("role")).toBe(false);
	expect(getComputedStyle(wrap ?? document.body).overflowX).toBe("auto");
	expect(root.querySelector("[role=region]")).toBeNull();
});

test("DataList follows the width as it changes: one rendering at a time, never both", async () => {
	await page.viewport(1280, 900);
	const root = mount(list());
	await expect.element(page.getByRole("table")).toBeVisible();
	await page.viewport(390, 844);
	await expect.poll(() => root.querySelector("table")).toBeNull();
	expect(root.querySelectorAll(".hb-rows")).toHaveLength(1);
	await page.viewport(1280, 900);
	await expect.poll(() => root.querySelector(".hb-rows")).toBeNull();
	expect(root.querySelectorAll("table")).toHaveLength(1);
});

test("DataList's layout prop draws either look at any width (for the gallery)", async () => {
	await page.viewport(390, 844);
	const root = mount(list(undefined, "table"));
	await expect.element(page.getByRole("table")).toBeVisible();
	expect(root.querySelector(".hb-rows")).toBeNull();
});

test("DataList draws a row's extra under it in both looks", async () => {
	const extra = (row: Row) => (row.id === "r2" ? <p>Remove Pine?</p> : undefined);
	await page.viewport(390, 844);
	const compact = mount(list(extra));
	await expect.element(page.getByText("Remove Pine?")).toBeVisible();
	expect(compact.querySelectorAll(".hb-row")[1]?.textContent).toContain("Remove Pine?");
	expect(compact.querySelectorAll(".hb-row")[0]?.textContent).not.toContain("Remove");
	await page.viewport(1280, 900);
	await expect.poll(() => compact.querySelector("table")).not.toBeNull();
	const extraRow = compact.querySelector("tr.hb-table-extra");
	expect(extraRow?.textContent).toBe("Remove Pine?");
	expect(extraRow?.previousElementSibling?.textContent).toContain("Pine");
	expect(extraRow?.querySelector("td")?.getAttribute("colspan")).toBe("3");
});

// ---------------------------------------------------------------------------------------------------------------
// Toolbar

type Pick = "all" | "fixing";
function Toolbar({
	onAdd = () => {},
	onShow = () => {},
}: {
	onAdd?: () => void;
	onShow?: (v: Pick) => void;
}) {
	const [find, setFind] = useState("");
	const [show, setShow] = useState<Pick>("all");
	return (
		<ListToolbar
			findLabel="Find a thing"
			find={find}
			onFind={setFind}
			show={{
				legend: "Show",
				options: [
					{ value: "all", label: "All" },
					{ value: "fixing", label: "Needs fixing" },
				],
				value: show,
				onChange: (v) => {
					setShow(v);
					onShow(v);
				},
			}}
			addLabel="Add a thing"
			onAdd={onAdd}
			attrs={{
				find: { "data-test-focus": "find" },
				show: { "data-test-focus": "show" },
				add: { "data-test-focus": "add" },
			}}
		/>
	);
}

test("the toolbar is Find, then the Show radio group, then one Add button, in that order for Tab", async () => {
	await page.viewport(390, 844);
	const root = mount(<Toolbar />);
	await expect.element(page.getByRole("textbox", { name: "Find a thing" })).toBeVisible();
	const order = [...root.querySelectorAll("input, button")].map(
		(el) => `${el.getAttribute("type") ?? ""}:${el.getAttribute("value") ?? el.textContent}`,
	);
	expect(order).toEqual(["text:", "radio:all", "radio:fixing", "button:Add a thing"]);
	expect(page.getByRole("group", { name: "Show" }).elements()).toHaveLength(1);
	expect(page.getByRole("radio").elements()).toHaveLength(2);
	expect(root.querySelector("[data-test-focus=add] button")?.textContent).toBe("Add a thing");
	// The page can find each part to send focus back to it.
	expect(root.querySelector("[data-test-focus=find] input")?.getAttribute("type")).toBe("text");
	expect(root.querySelectorAll("[data-test-focus=show] input[type=radio]")).toHaveLength(2);
});

test("the toolbar draws no Add button when the page keeps its own (both left out)", async () => {
	await page.viewport(390, 844);
	const root = mount(
		<ListToolbar
			findLabel="Find a thing"
			find=""
			onFind={() => {}}
			show={{ legend: "Show", options: [{ value: "all", label: "All" }], value: "all", onChange: () => {} }}
		/>,
	);
	await expect.element(page.getByRole("textbox", { name: "Find a thing" })).toBeVisible();
	expect(root.querySelector(".hb-toolbar-add")).toBeNull();
	expect(page.getByRole("button").elements()).toHaveLength(0);
});

test("the toolbar's Find field has the search keyboard and no hint under it, and Show is a native radio group the arrows move through", async () => {
	await page.viewport(390, 844);
	const onShow = vi.fn();
	const mounted = mount(<Toolbar onShow={onShow} />);
	const find = page.getByRole("textbox", { name: "Find a thing" });
	expect(find.element().getAttribute("inputmode")).toBe("search");
	expect(mounted.querySelector(".hb-hint")).toBeNull();
	await page.getByRole("radio", { name: "All" }).click();
	await userEvent.keyboard("{ArrowRight}");
	expect(onShow).toHaveBeenLastCalledWith("fixing");
	await expect.element(page.getByRole("radio", { name: "Needs fixing" })).toBeChecked();
});

test("the toolbar's one button fires once; every control is at least 44px", async () => {
	await page.viewport(390, 844);
	const onAdd = vi.fn();
	mount(<Toolbar onAdd={onAdd} />);
	await page.getByRole("button", { name: "Add a thing" }).click();
	expect(onAdd).toHaveBeenCalledTimes(1);
	for (const el of [
		page.getByRole("textbox", { name: "Find a thing" }),
		page.getByRole("radio", { name: "All" }),
		page.getByRole("button", { name: "Add a thing" }),
	]) {
		const box = el.element().getBoundingClientRect();
		expect(box.height, "height").toBeGreaterThanOrEqual(44);
	}
});

test("the toolbar is one row from 56rem and stacked on a phone", async () => {
	await page.viewport(1280, 900);
	mount(<Toolbar />);
	const top = (name: string) => page.getByRole("button", { name }).element().getBoundingClientRect();
	const find = page.getByRole("textbox", { name: "Find a thing" }).element().getBoundingClientRect();
	const add = top("Add a thing");
	// One row: the Add button sits to the right of the Find field, its bottom edge level with the bottom of the input.
	expect(add.left).toBeGreaterThan(find.right);
	expect(Math.abs(add.bottom - find.bottom)).toBeLessThanOrEqual(2);
	// And with the bottom of the Show choices.
	const radio = page.getByRole("radio", { name: "All" }).element().getBoundingClientRect();
	expect(Math.abs(add.bottom - radio.bottom)).toBeLessThanOrEqual(2);
	await page.viewport(390, 844);
	await expect
		.poll(() => page.getByRole("button", { name: "Add a thing" }).element().getBoundingClientRect().top)
		.toBeGreaterThan(find.bottom);
});

// ---------------------------------------------------------------------------------------------------------------
// Counts, empty and no-match states

test("ListCounts reads the whole list in a polite live line, and the problem button shows just the rows that need fixing", async () => {
	await page.viewport(390, 844);
	const press = vi.fn();
	const root = mount(
		<ListCounts
			countText="10 things."
			problemText="3 need fixing."
			problems={{ label: "Show the ones that need fixing", onPress: press }}
		/>,
	);
	expect(root.querySelector(".hb-list-count")?.getAttribute("aria-live")).toBe("polite");
	expect(root.querySelector(".hb-list-count")?.textContent).toBe("10 things.3 need fixing.");
	expect(root.querySelector(".hb-list-problem svg[aria-hidden=true]")).not.toBeNull();
	await page.getByRole("button", { name: "Show the ones that need fixing" }).click();
	expect(press).toHaveBeenCalledTimes(1);
	expect(
		page.getByRole("button", { name: "Show the ones that need fixing" }).element().getBoundingClientRect()
			.height,
	).toBeGreaterThanOrEqual(44);
});

test("ListCounts with nothing to fix says only the count and offers no button", async () => {
	await page.viewport(390, 844);
	const root = mount(
		<ListCounts countText="2 things." problemText="" problems={{ label: "Show them", onPress: () => {} }} />,
	);
	expect(root.querySelector(".hb-list-problem")).toBeNull();
	expect(root.querySelector("button")).toBeNull();
});

test("ListCounts with problems but no button (they are already the ones shown) says the words and offers none", async () => {
	await page.viewport(390, 844);
	const root = mount(<ListCounts countText="Showing 3 of 10." problemText="3 need fixing." />);
	expect(root.querySelector(".hb-list-problem")?.textContent).toBe("3 need fixing.");
	expect(root.querySelector("button")).toBeNull();
});

test("an empty list says why it is empty, what the page is for and has one button", async () => {
	await page.viewport(390, 844);
	const add = vi.fn();
	const root = mount(
		<EmptyState
			title="No things yet"
			add={{ label: "Add a thing", onPress: add, attrs: { "data-test-focus": "add" } }}
		>
			A thing is something the page keeps.
		</EmptyState>,
	);
	await expect.element(page.getByRole("heading", { name: "No things yet" })).toBeVisible();
	await expect.element(page.getByText("A thing is something the page keeps.")).toBeVisible();
	expect(root.querySelectorAll("button")).toHaveLength(1);
	await page.getByRole("button", { name: "Add a thing" }).click();
	expect(add).toHaveBeenCalledTimes(1);
	expect(root.querySelector("[data-test-focus=add] button")).not.toBeNull();
});

test("an empty list with no add button (the form is already open) says why and has no button", async () => {
	await page.viewport(390, 844);
	const root = mount(<EmptyState title="No things yet">A thing is something the page keeps.</EmptyState>);
	await expect.element(page.getByRole("heading", { name: "No things yet" })).toBeVisible();
	expect(root.querySelectorAll("button")).toHaveLength(0);
});

test("a search that finds nothing is a different message with its own button", async () => {
	await page.viewport(390, 844);
	const clear = vi.fn();
	const root = mount(
		<NoMatch text="No match. No thing has those words." clearLabel="Clear the search" onClear={clear} />,
	);
	await expect.element(page.getByText("No match. No thing has those words.")).toBeVisible();
	expect(root.querySelector("h3")).toBeNull();
	await page.getByRole("button", { name: "Clear the search" }).click();
	expect(clear).toHaveBeenCalledTimes(1);
});

// ---------------------------------------------------------------------------------------------------------------
// Error summary, summary list, chips, split

test("the error summary shows from two mistakes: a heading, a link for each field, focusable by the page", async () => {
	await page.viewport(390, 844);
	const pick = vi.fn();
	const root = mount(
		<ErrorSummary
			items={[
				{ key: "name", fieldId: "field-name", message: "Enter a name." },
				{ key: "place", fieldId: "field-place", message: "Pick a place." },
			]}
			onPick={pick}
			focusAttrs={{ "data-test-focus": "summary" }}
		/>,
	);
	await expect.element(page.getByRole("heading", { level: 4, name: "There is a problem" })).toBeVisible();
	// What focus reads: the heading's words and how many fields need fixing.
	expect(
		page.getByRole("group", { name: "There is a problem 2 fields need fixing." }).elements(),
	).toHaveLength(1);
	// A link points at its field, as well as telling the page.
	expect(page.getByRole("link", { name: "Pick a place." }).element().getAttribute("href")).toBe(
		"#field-place",
	);
	const box = root.querySelector<HTMLElement>("[data-test-focus=summary]");
	expect(box?.getAttribute("tabindex")).toBe("-1");
	expect(box?.getAttribute("role")).toBe("group");
	expect(box?.getAttribute("aria-labelledby")).not.toBeNull();
	box?.focus();
	expect(document.activeElement).toBe(box);
	await page.getByRole("link", { name: "Pick a place." }).click();
	expect(pick).toHaveBeenCalledWith("place");
	await userEvent.keyboard("{Tab}");
	await page.getByRole("link", { name: "Enter a name." }).click();
	expect(pick).toHaveBeenLastCalledWith("name");
	// Each link is a 44px target.
	expect(
		page.getByRole("link", { name: "Enter a name." }).element().getBoundingClientRect().height,
	).toBeGreaterThanOrEqual(44);
});

test("the error summary shows nothing for none or for one mistake (that one keeps focus on its field)", async () => {
	await page.viewport(390, 844);
	const none = mount(<ErrorSummary items={[]} onPick={() => {}} />);
	expect(none.textContent).toBe("");
	const one = mount(
		<ErrorSummary
			items={[{ key: "name", fieldId: "field-name", message: "Enter a name." }]}
			onPick={() => {}}
		/>,
	);
	expect(one.textContent).toBe("");
});

test("the summary list is a native description list: a key and a value for each row", async () => {
	await page.viewport(390, 844);
	const root = mount(
		<SummaryList
			items={[
				{ term: "Name", value: "Maple" },
				{ term: "Place", value: "Market" },
			]}
		/>,
	);
	expect([...root.querySelectorAll("dt")].map((el) => el.textContent)).toEqual(["Name", "Place"]);
	expect([...root.querySelectorAll("dd")].map((el) => el.textContent)).toEqual(["Maple", "Market"]);
	expect(root.querySelectorAll("dl > div")).toHaveLength(2);
	// Wide: the key and its value share a line.
	await page.viewport(1280, 900);
	const dt = root.querySelector("dt")?.getBoundingClientRect() ?? new DOMRect();
	const dd = root.querySelector("dd")?.getBoundingClientRect() ?? new DOMRect();
	await expect
		.poll(() => (root.querySelector("dd")?.getBoundingClientRect().left ?? 0) > dt.right - 1)
		.toBe(true);
	expect(dd.width).toBeGreaterThan(0);
});

test("a chip says its words, with an icon and a visible outline in the caution tone, never colour alone", async () => {
	await page.viewport(390, 844);
	const root = mount(
		<>
			<Chip>Card payment</Chip>
			<Chip tone="caution" icon="alert">
				Needs fixing
			</Chip>
		</>,
	);
	const chips = [...root.querySelectorAll(".hb-chip")];
	expect(chips.map((c) => c.textContent)).toEqual(["Card payment", "Needs fixing"]);
	expect(chips[0]?.querySelector("svg")).toBeNull();
	expect(chips[1]?.querySelector("svg[aria-hidden=true]")).not.toBeNull();
	for (const chip of chips) expect(getComputedStyle(chip).borderTopWidth).toBe("1px");
});

test("the split puts the panel beside the list from 56rem and under it on a phone; with no panel the list has the width", async () => {
	await page.viewport(1400, 900);
	const root = mount(
		<ListSplit panel={<p>The panel</p>}>
			<p>The list</p>
		</ListSplit>,
	);
	const box = (text: string) =>
		[...root.querySelectorAll("p")].find((p) => p.textContent === text)?.getBoundingClientRect() ??
		new DOMRect();
	expect(box("The panel").left).toBeGreaterThan(box("The list").right);
	expect(root.querySelector(".hb-panel")?.textContent).toBe("The panel");
	await page.viewport(390, 844);
	await expect.poll(() => box("The panel").top).toBeGreaterThan(box("The list").bottom);
	const alone = mount(
		<ListSplit panel={undefined}>
			<p>Only the list</p>
		</ListSplit>,
	);
	expect(alone.querySelector(".hb-panel")).toBeNull();
	expect(alone.querySelector(".hb-split--open")).toBeNull();
});

test("the split keeps the list its width: the panel is under the list from 56rem to 70rem and beside it from 70rem to 74rem and from 85rem (the sidebar's 15rem later)", async () => {
	await page.viewport(900, 900);
	const root = mount(
		<ListSplit panel={<p>The panel</p>}>
			<p>The list</p>
		</ListSplit>,
	);
	const box = (text: string) =>
		[...root.querySelectorAll("p")].find((p) => p.textContent === text)?.getBoundingClientRect() ??
		new DOMRect();
	expect(box("The panel").top).toBeGreaterThan(box("The list").bottom - 1);
	const list = root.querySelector(".hb-split-list")?.getBoundingClientRect() ?? new DOMRect();
	expect(list.width).toBeGreaterThan(800);
	// Just under 70rem (1120px): still under. At 70rem: beside.
	await page.viewport(1100, 900);
	await expect.poll(() => box("The panel").top).toBeGreaterThan(box("The list").bottom - 1);
	await page.viewport(1120, 900);
	await expect.poll(() => box("The panel").left).toBeGreaterThan(box("The list").right);
	// From 74rem the sidebar takes 15rem of the screen, so the page is under 70rem wide again: under until 85rem.
	await page.viewport(1184, 900);
	await expect.poll(() => box("The panel").top).toBeGreaterThan(box("The list").bottom - 1);
	await page.viewport(1359, 900);
	await expect.poll(() => box("The panel").top).toBeGreaterThan(box("The list").bottom - 1);
	await page.viewport(1360, 900);
	await expect.poll(() => box("The panel").left).toBeGreaterThan(box("The list").right);
});

test("the panel is a raised surface with an outline and no shadow", async () => {
	await page.viewport(1280, 900);
	const root = mount(
		<ListSplit panel={<p>The panel</p>}>
			<p>The list</p>
		</ListSplit>,
	);
	const style = getComputedStyle(root.querySelector(".hb-panel") ?? document.body);
	expect(style.boxShadow).toBe("none");
	expect(style.borderTopWidth).toBe("1px");
	expect(style.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
});

// A compact row with a button on its title's line, and the dense look (one row, divider lines instead of boxes)

test("a compact row's trailing button sits on the title's line, after the title in the page order, and the title stays a heading", async () => {
	await page.viewport(390, 844);
	const root = mount(
		<DataList
			rows={ROWS}
			rowKey={(row) => row.id}
			caption="Things, by name"
			columns={COLUMNS}
			dense
			compact={(row) => (
				<CompactRow
					title={row.name}
					facts={row.place}
					trailing={<button type="button">{`Edit ${row.name}`}</button>}
				/>
			)}
		/>,
	);
	await expect.element(page.getByRole("button", { name: "Edit Maple" })).toBeVisible();
	const row = root.querySelector(".hb-row");
	const title = row?.querySelector("h3.hb-row-title");
	const edit = row?.querySelector("button");
	expect(title?.textContent).toBe("Maple");
	// Same line: the button's top is inside the title's box, and the facts are below both.
	const t = title?.getBoundingClientRect();
	const b = edit?.getBoundingClientRect();
	const f = row?.querySelector(".hb-row-facts")?.getBoundingClientRect();
	if (t === undefined || b === undefined || f === undefined) throw new Error("no boxes");
	expect(b.top).toBeLessThan(t.bottom);
	expect(b.left).toBeGreaterThan(t.left);
	expect(f.top).toBeGreaterThanOrEqual(Math.max(t.bottom, b.bottom) - 1);
	// The page order is the picture's: the title, then the button, then the facts.
	expect(title?.compareDocumentPosition(edit ?? title) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
	// The title and the button share one head box.
	expect(row?.querySelector(".hb-row-head")).not.toBeNull();
});

test("the dense list has no box round each row: a divider line between rows, so a row is about a line and a half shorter", async () => {
	await page.viewport(390, 844);
	const dense = mount(
		<DataList
			rows={ROWS}
			rowKey={(row) => row.id}
			caption="Things, by name"
			columns={COLUMNS}
			dense
			compact={(row) => <CompactRow title={row.name} facts={row.place} />}
		/>,
	);
	await expect.element(page.getByText("Maple", { exact: true })).toBeVisible();
	const row = dense.querySelector(".hb-row");
	if (row === null) throw new Error("no row");
	const style = getComputedStyle(row);
	expect(style.borderTopWidth).toBe("0px");
	expect(style.borderBottomWidth).toBe("1px");
	expect(style.backgroundColor).toBe("rgba(0, 0, 0, 0)");
	expect(dense.querySelector("ul")?.classList.contains("hb-rows--dense")).toBe(true);
});

test("the default list keeps its boxes (nothing changes for the pages that do not ask for dense)", async () => {
	await page.viewport(390, 844);
	const root = mount(list());
	await expect.element(page.getByText("Maple", { exact: true })).toBeVisible();
	const row = root.querySelector(".hb-row");
	if (row === null) throw new Error("no row");
	expect(getComputedStyle(row).borderTopWidth).toBe("1px");
	expect(root.querySelector(".hb-row-head")).toBeNull();
	expect(root.querySelector("ul")?.classList.contains("hb-rows--dense")).toBe(false);
});
