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
	{ header: "Name", rowHeader: true, cell: (row) => row.name },
	{ header: "Place", cell: (row) => row.place },
	{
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

function Toolbar({
	onAdd = () => {},
	onShow = () => {},
}: {
	onAdd?: () => void;
	onShow?: (v: string) => void;
}) {
	const [find, setFind] = useState("");
	const [show, setShow] = useState("all");
	return (
		<ListToolbar
			findLabel="Find a thing"
			findHint="Type a name."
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
			addAttrs={{ "data-test-focus": "add" }}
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
});

test("the toolbar's Find field has the search keyboard and its hint, and Show is a native radio group the arrows move through", async () => {
	await page.viewport(390, 844);
	const onShow = vi.fn();
	mount(<Toolbar onShow={onShow} />);
	const find = page.getByRole("textbox", { name: "Find a thing" });
	expect(find.element().getAttribute("inputmode")).toBe("search");
	await expect.element(page.getByText("Type a name.")).toBeVisible();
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
	// One row: the Add button sits to the right of the Find field and level with its input (the same top edge).
	expect(add.left).toBeGreaterThan(find.right);
	expect(Math.abs(add.top - find.top)).toBeLessThanOrEqual(2);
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
			problemLabel="Show the ones that need fixing"
			onShowProblems={press}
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
		<ListCounts countText="2 things." problemText="" problemLabel="Show them" onShowProblems={() => {}} />,
	);
	expect(root.querySelector(".hb-list-problem")).toBeNull();
	expect(root.querySelector("button")).toBeNull();
});

test("an empty list says why it is empty, what the page is for and has one button", async () => {
	await page.viewport(390, 844);
	const add = vi.fn();
	const root = mount(
		<EmptyState
			title="No things yet"
			addLabel="Add a thing"
			onAdd={add}
			addAttrs={{ "data-test-focus": "add" }}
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
				{ key: "name", message: "Enter a name." },
				{ key: "place", message: "Pick a place." },
			]}
			onPick={pick}
			focusAttrs={{ "data-test-focus": "summary" }}
		/>,
	);
	await expect.element(page.getByRole("heading", { level: 4, name: "There is a problem" })).toBeVisible();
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
	const one = mount(<ErrorSummary items={[{ key: "name", message: "Enter a name." }]} onPick={() => {}} />);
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
	await page.viewport(1280, 900);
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
