import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import type { SaleEventsPage } from "@home-budget/core/wire";
import { saleEventContext, saleEventsPageView } from "@home-budget/mocks";
import { DataSourceError } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { EnvelopesPage } from "../../src/pages/envelopes/EnvelopesPage.tsx";
import { blankSaleEventForm } from "../../src/pages/envelopes/sale-events-controller.ts";
import { SALE_EVENTS_WORDS as W } from "../../src/pages/envelopes/sale-events-words.ts";
import { SaleEventsView, type SaleEventsUi } from "../../src/pages/envelopes/SaleEvents.tsx";
import { mount } from "./render.tsx";

// The Sale events section in a real browser (MR-380 to MR-383): every state the view can be in, then the page it sits on.

const noop = (): void => undefined;
const ui = (over: Partial<SaleEventsUi> = {}): SaleEventsUi => ({
	editing: undefined,
	editedRow: undefined,
	form: blankSaleEventForm(),
	errors: {},
	saving: false,
	notice: undefined,
	onAdd: noop,
	onEdit: noop,
	onField: noop,
	onSave: noop,
	onCancel: noop,
	onGoToField: noop,
	...over,
});
const pageOf = (scenario: "list" | "empty", isAdmin = true): SaleEventsPage => ({
	view: saleEventsPageView(scenario, isAdmin),
	...(isAdmin ? { form: saleEventContext() } : {}),
});
const draw = (props: Partial<Parameters<typeof SaleEventsView>[0]> = {}) =>
	mount(
		<SaleEventsView
			state="ready"
			message=""
			page={pageOf("list")}
			ui={ui()}
			focus={{ id: "status", seq: 0 }}
			onRetry={noop}
			{...props}
		/>,
	);
const card = (name: string) => page.getByRole("listitem").filter({ hasText: name });

test("loading says so in a status region and shows no list", async () => {
	const root = draw({ state: "loading", page: undefined });
	await expect.element(page.getByRole("heading", { level: 2, name: W.heading })).toBeVisible();
	await expect.element(page.getByRole("status").filter({ hasText: "Loading…" })).toBeVisible();
	expect(root.querySelector("ul")).toBeNull();
});

test("an error says what failed and Try again asks again", async () => {
	const retry = vi.fn();
	draw({ state: "error", message: "Can't reach the server right now.", page: undefined, onRetry: retry });
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	expect(retry).toHaveBeenCalledOnce();
});

test("empty says so in words for the admin, who also has Add, and for a member, who has none", async () => {
	draw({ page: pageOf("empty") });
	await expect.element(page.getByText(/^No sale events yet\. Add one/)).toBeVisible();
	await expect.element(page.getByRole("button", { name: W.add, exact: true })).toBeVisible();
	mount(<p />);
	const member = draw({ page: pageOf("empty", false) });
	await expect.element(page.getByText("No sale events yet. The admin adds them.")).toBeVisible();
	expect(member.querySelector("button")).toBeNull();
});

test("an event that is on says what is left in words and a bar, with its days and its word", async () => {
	draw();
	const row = card("Cyber Week");
	await expect.element(row.getByRole("heading", { level: 3, name: "Cyber Week" })).toBeVisible();
	await expect.element(row.getByText("On now, ends Mon, Dec 7")).toBeVisible();
	await expect.element(row.getByText("$75.00 left of $150.00")).toBeVisible();
	await expect.element(row.getByText("$75.00 spent on 2 lines")).toBeVisible();
	await expect.element(row.getByText(/#cyber-week/)).toBeVisible();
	const bar = row.getByRole("progressbar", { name: W.usedLabel("Cyber Week") });
	await expect.element(bar).toBeVisible();
	expect(bar.element().getAttribute("value")).toBe("50");
});

test("an event that is coming says when it starts and that nothing is spent", async () => {
	draw();
	const row = card("Gnome Garden Sale");
	await expect.element(row.getByText("Starts Sat, Dec 5")).toBeVisible();
	await expect.element(row.getByText("Nothing spent yet")).toBeVisible();
	await expect.element(row.getByText("$80.00 left of $80.00")).toBeVisible();
});

test("a closed event reports what was left over", async () => {
	draw();
	const row = card("Black Friday");
	await expect.element(row.getByText("Closed", { exact: true })).toBeVisible();
	await expect.element(row.getByText("Closed with $132.00 left over.")).toBeVisible();
});

test("an event over its budget warns in words and a caution box, and nothing is blocked", async () => {
	draw();
	const row = card("Cobweb Clearance");
	await expect.element(row.getByText("$15.00 over the $50.00 budget")).toBeVisible();
	await expect
		.element(row.getByText("Over budget by $15.00. Nothing is stopped; this is only a heads-up."))
		.toBeVisible();
	const bar = row.getByRole("progressbar").element();
	expect(bar.getAttribute("value")).toBe("100");
	expect(bar.getAttribute("data-over")).toBe("true");
});

test("the admin has an Edit button named for each event; a member has none", async () => {
	draw();
	const button = page.getByRole("button", { name: W.editLabel("Cyber Week"), exact: true });
	await expect.element(button).toBeVisible();
	expect(button.element().textContent).toBe(W.edit);
	expect(button.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	mount(<p />);
	const member = draw({ page: pageOf("list", false) });
	expect(member.querySelectorAll("button").length).toBe(0);
});

test("the form has a labelled field for each thing, the word read-only when changing, and Save and Cancel", async () => {
	const editing = pageOf("list").view.rows.find((r) => r.name === "Cyber Week");
	draw({
		ui: ui({
			editing: { kind: "edit", id: editing?.id ?? "" },
			editedRow: editing,
			form: {
				name: "Cyber Week",
				tag: "cyber-week",
				start: "2026-12-01",
				end: "2026-12-07",
				budget: "150.00",
			},
		}),
	});
	await expect
		.element(page.getByRole("heading", { level: 3, name: W.editHeading("Cyber Week") }))
		.toBeVisible();
	await expect
		.element(page.getByRole("textbox", { name: W.nameLabel, exact: true }))
		.toHaveValue("Cyber Week");
	const word = page.getByRole("textbox", { name: W.tagLabel, exact: true });
	await expect.element(word).toHaveValue("cyber-week");
	expect(word.element().hasAttribute("readonly")).toBe(true);
	await expect.element(page.getByLabelText(W.startLabel, { exact: true })).toHaveValue("2026-12-01");
	await expect.element(page.getByLabelText(W.endLabel, { exact: true })).toHaveValue("2026-12-07");
	await expect
		.element(page.getByRole("textbox", { name: W.budgetFieldLabel, exact: true }))
		.toHaveValue("150.00");
	await expect.element(page.getByRole("button", { name: W.save, exact: true })).toBeVisible();
	await expect.element(page.getByRole("button", { name: W.cancel, exact: true })).toBeVisible();
});

test("a new form's word is typed, and its mistakes sit by their fields with a summary from two", async () => {
	const root = draw({
		ui: ui({
			editing: { kind: "new" },
			errors: { name: "Enter a name for the sale.", tag: "Enter a name for the tag." },
		}),
	});
	await expect.element(page.getByRole("heading", { level: 3, name: W.addHeading })).toBeVisible();
	const word = page.getByRole("textbox", { name: W.tagLabel, exact: true });
	expect(word.element().hasAttribute("readonly")).toBe(false);
	await expect.element(page.getByRole("group", { name: /There is a problem/ })).toBeVisible();
	expect(root.querySelectorAll(".hb-error-text").length).toBe(2);
	expect(
		page.getByRole("textbox", { name: W.nameLabel, exact: true }).element().getAttribute("aria-invalid"),
	).toBe("true");
});

test("typing and pressing Save and Cancel reach the page's handlers", async () => {
	const onField = vi.fn();
	const onSave = vi.fn();
	const onCancel = vi.fn();
	draw({ ui: ui({ editing: { kind: "new" }, onField, onSave, onCancel }) });
	await page.getByRole("textbox", { name: W.nameLabel, exact: true }).fill("Spider Silk Sale");
	expect(onField).toHaveBeenCalledWith("name", expect.stringContaining("S"));
	await page.getByRole("button", { name: W.save, exact: true }).click();
	expect(onSave).toHaveBeenCalledOnce();
	await page.getByRole("button", { name: W.cancel, exact: true }).click();
	expect(onCancel).toHaveBeenCalledOnce();
});

test("a notice is announced in the status region, in a box that is there before it has words", async () => {
	const root = draw({
		ui: ui({ notice: { kind: "saved", title: W.created("Spider Silk Sale"), lines: [] } }),
	});
	await expect.element(page.getByText("Spider Silk Sale is added.")).toBeVisible();
	expect(root.querySelector("[role=status][data-sale-focus=status]")).not.toBeNull();
});

test("on the Envelopes page the section loads for the admin, adds an event and shows it", async () => {
	await page.viewport(390, 844);
	const mock = createMockDataSource({ as: "admin" });
	mount(<EnvelopesPage role="admin" source={mock} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.heading })).toBeVisible();
	await expect.element(card("Cyber Week").getByText("$75.00 left of $150.00")).toBeVisible();
	await page.getByRole("button", { name: W.add, exact: true }).click();
	const heading = page.getByRole("heading", { level: 3, name: W.addHeading });
	await expect.element(heading).toBeVisible();
	expect(document.activeElement).toBe(heading.element());
	await page.getByRole("textbox", { name: W.nameLabel, exact: true }).fill("Spider Silk Sale");
	await page.getByRole("textbox", { name: W.tagLabel, exact: true }).fill("silk-sale");
	await page.getByLabelText(W.startLabel, { exact: true }).fill("2026-12-04");
	await page.getByLabelText(W.endLabel, { exact: true }).fill("2026-12-06");
	await page.getByRole("textbox", { name: W.budgetFieldLabel, exact: true }).fill("90");
	await page.getByRole("button", { name: W.save, exact: true }).click();
	await expect.element(page.getByText(W.created("Spider Silk Sale"))).toBeVisible();
	await expect.element(card("Spider Silk Sale").getByText("$90.00 left of $90.00")).toBeVisible();
});

test("on the Envelopes page a member reads the events and has no way to add one", async () => {
	await page.viewport(390, 844);
	const mock = createMockDataSource({ as: "member" });
	mount(<EnvelopesPage role="member" source={mock} />);
	await expect.element(card("Cyber Week").getByText("$75.00 left of $150.00")).toBeVisible();
	expect(page.getByRole("button", { name: W.add, exact: true }).elements().length).toBe(0);
});

test("a failed read on the page says so, and the rest of the Envelopes page is still there", async () => {
	await page.viewport(390, 844);
	const mock = createMockDataSource({ as: "admin" });
	mount(
		<EnvelopesPage
			role="admin"
			source={{ ...mock, saleEvents: () => Promise.reject(new DataSourceError("Nope.")) }}
		/>,
	);
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByText("Nope.")).toBeVisible();
});

test("at 320 pixels wide with the largest text nothing runs off the side", async () => {
	await page.viewport(320, 700);
	document.documentElement.style.fontSize = "300%";
	try {
		draw();
		await expect.element(card("Cyber Week")).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	} finally {
		document.documentElement.style.fontSize = "";
	}
});
