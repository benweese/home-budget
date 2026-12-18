import { afterEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { LINE_NOTE_WORDS, SAVINGS_IN_REASON_WORDS } from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { LineNote } from "../../src/pages/ledger/LineNote.tsx";
import { mount } from "./render.tsx";

// A person's note on a Ledger line (MR-270 to MR-272): its own group in the Edit transaction form, its own Save note button and
// status line, a "Note:" line under the Ledger line, on a bank line, a locked line and (for either person) every line they can read.

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

async function open(source: DataSource = createMockDataSource({ as: "admin" }), width = 414) {
	await page.viewport(width, 900);
	const root = mount(<LedgerPage source={source} />);
	root.style.paddingInline = "var(--hb-gutter)";
	await expect.element(page.getByRole("button", { name: "Add a transaction", exact: true })).toBeVisible();
	return root;
}
async function showDay(day: string) {
	await page.getByLabelText("Pick a day").fill(day);
	await userEvent.click(page.getByRole("button", { name: "Show this day" }));
}
const entryButton = (name: string) => page.getByRole("button", { name: new RegExp(`^(Edit|View) ${name}`) }); // eslint-disable-line security/detect-non-literal-regexp -- fixed names in this file
const group = () => page.getByRole("group", { name: LINE_NOTE_WORDS.legend });
const box = () => page.getByRole("textbox", { name: LINE_NOTE_WORDS.label });
const status = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-line-note-status]");
const lineNotes = (root: HTMLElement) =>
	[...root.querySelectorAll("[data-line-note-text]")].map((e) => e.textContent);

describe("the note group in the Edit transaction form", () => {
	test("is one labelled group with a visible label, a hint, a native box and one 44px Save note button", async () => {
		const root = await open();
		await userEvent.click(entryButton("Lurch Hardware"));
		await expect.element(group()).toBeVisible();
		await expect.element(box()).toBeVisible();
		expect(box().element().getAttribute("maxlength")).toBe("200");
		await expect.element(page.getByText(LINE_NOTE_WORDS.hint)).toBeVisible();
		const button = page.getByRole("button", { name: "Save note: Lurch Hardware" });
		expect(button.element().textContent).toBe("Save note");
		expect(button.element().getAttribute("type")).toBe("button");
		expect(button.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		expect(status(root)?.getAttribute("role")).toBe("status");
		expect(status(root)?.textContent).toBe("");
		expect(lineNotes(root)).toEqual([]);
	});

	test("Save note keeps the note, says so, shows it under the line, leaves the form's own fields alone and keeps focus", async () => {
		const root = await open();
		await userEvent.click(entryButton("Lurch Hardware"));
		const amountBefore = (page.getByLabelText("Amount").element() as HTMLInputElement).value;
		await userEvent.fill(box(), "  Bolts for the   crypt door #xmas ");
		const button = page.getByRole("button", { name: "Save note: Lurch Hardware" });
		button.element().focus();
		await userEvent.click(button);
		await vi.waitFor(() => {
			expect(status(root)?.textContent).toContain(LINE_NOTE_WORDS.saved);
		});
		expect((box().element() as HTMLInputElement).value).toBe("Bolts for the crypt door #xmas");
		expect(document.activeElement?.textContent).toBe("Save note");
		await vi.waitFor(() => {
			expect(lineNotes(root)).toEqual(["Note: Bolts for the crypt door #xmas"]);
		});
		expect((page.getByLabelText("Amount").element() as HTMLInputElement).value).toBe(amountBefore);
		// The line's own name is still its name, and the note is outside the line's button.
		const li = root.querySelector(".ledger-entry--open");
		expect(li?.querySelector(".ledger-entry-button")?.textContent).toContain("Lurch Hardware");
		expect(li?.querySelector(".ledger-entry-button [data-line-note-text]")).toBeNull();
	});

	test("Enter in the box saves the note and does not save the form", async () => {
		const root = await open();
		await userEvent.click(entryButton("Lurch Hardware"));
		await userEvent.fill(box(), "Enter saves me");
		await userEvent.keyboard("{Enter}");
		await vi.waitFor(() => {
			expect(status(root)?.textContent).toContain(LINE_NOTE_WORDS.saved);
		});
		// The form is still open: no "Saved." line from Save changes.
		await expect.element(group()).toBeVisible();
		expect(root.textContent).not.toContain("Saved. Lurch Hardware");
	});

	test("an empty box takes the note off, and the same note again says nothing changed", async () => {
		const root = await open();
		await userEvent.click(entryButton("Lurch Hardware"));
		await userEvent.fill(box(), "Temporary");
		await userEvent.click(page.getByRole("button", { name: "Save note: Lurch Hardware" }));
		await vi.waitFor(() => {
			expect(lineNotes(root)).toEqual(["Note: Temporary"]);
		});
		await userEvent.click(page.getByRole("button", { name: "Save note: Lurch Hardware" }));
		await vi.waitFor(() => {
			expect(status(root)?.textContent).toContain(LINE_NOTE_WORDS.same);
		});
		await userEvent.fill(box(), "");
		await userEvent.click(page.getByRole("button", { name: "Save note: Lurch Hardware" }));
		await vi.waitFor(() => {
			expect(status(root)?.textContent).toContain(LINE_NOTE_WORDS.cleared);
		});
		await vi.waitFor(() => {
			expect(lineNotes(root)).toEqual([]);
		});
	});

	test("works on a locked bank line (the Member too) and changes nothing about the line", async () => {
		const root = await open(createMockDataSource({ as: "member" }));
		await showDay("2026-12-02");
		await userEvent.click(entryButton("Nevermore Pharmacy"));
		await expect.element(page.getByText(/Locked/).first()).toBeVisible();
		await expect.element(group()).toBeVisible();
		await userEvent.fill(box(), "Prescription for the cat");
		await userEvent.click(page.getByRole("button", { name: "Save note: Nevermore Pharmacy" }));
		await vi.waitFor(() => {
			expect(lineNotes(root)).toEqual(["Note: Prescription for the cat"]);
		});
		await expect.element(page.getByText(/Locked/).first()).toBeVisible();
	});

	test("is not offered on someone else's Private line", async () => {
		await open();
		await showDay("2026-12-04");
		await userEvent.click(entryButton("Private transaction"));
		await expect.element(page.getByText("Private transaction").first()).toBeVisible();
		expect(group().elements()).toHaveLength(0);
	});

	test("a failed save keeps what was typed, says so with an icon's words, and a retry writes once", async () => {
		const base = createMockDataSource({ as: "admin" });
		let failNext = true;
		const seen: string[] = [];
		const source: DataSource = {
			...base,
			saveLineNote: (request) => {
				seen.push(request.requestId);
				if (failNext) {
					failNext = false;
					return Promise.reject(new DataSourceError("", { status: 500 }));
				}
				return base.saveLineNote(request);
			},
		};
		const root = await open(source);
		await userEvent.click(entryButton("Lurch Hardware"));
		await userEvent.fill(box(), "Try twice");
		await userEvent.click(page.getByRole("button", { name: "Save note: Lurch Hardware" }));
		await vi.waitFor(() => {
			expect(status(root)?.textContent).toContain("Couldn't save the note");
		});
		expect(status(root)?.className).toContain("failed");
		expect((box().element() as HTMLInputElement).value).toBe("Try twice");
		await userEvent.click(page.getByRole("button", { name: "Save note: Lurch Hardware" }));
		await vi.waitFor(() => {
			expect(status(root)?.textContent).toContain(LINE_NOTE_WORDS.saved);
		});
		// The retry of the same press carried the same request id.
		expect(new Set(seen).size).toBe(1);
	});
});

describe("the pure group", () => {
	test("draws a refusal in words with the alert icon", () => {
		const root = mount(
			<LineNote
				form={{
					entryId: "x",
					legend: LINE_NOTE_WORDS.legend,
					label: LINE_NOTE_WORDS.label,
					hint: LINE_NOTE_WORDS.hint,
					value: "",
					maxLength: 200,
					saveLabel: LINE_NOTE_WORDS.save,
				}}
				text="a"
				busy={false}
				status={LINE_NOTE_WORDS.tooLong}
				failed
				lineName="Gloom Coffee"
				onInput={() => undefined}
				onSave={() => undefined}
			/>,
		);
		expect(status(root)?.textContent).toBe(LINE_NOTE_WORDS.tooLong);
		expect(status(root)?.querySelector("svg")).not.toBeNull();
	});
});

describe.each([320, 402] as const)("at %ipx", (width) => {
	test.each(["100%", "200%", "300%"] as const)(
		"and %s text, a long note and the group stay inside the screen",
		async (size) => {
			document.documentElement.style.setProperty("font-size", size, "important");
			const root = await open(createMockDataSource({ as: "admin" }), width);
			await userEvent.click(entryButton("Lurch Hardware"));
			await userEvent.fill(
				box(),
				"Averyveryverylongwordwithoutanybreaksatallsothatitwouldpushthepagewide and some more words after it",
			);
			await userEvent.click(page.getByRole("button", { name: "Save note: Lurch Hardware" }));
			await vi.waitFor(() => {
				expect(lineNotes(root)).toHaveLength(1);
			});
			for (const selector of ["[data-line-note]", "[data-line-note-text]"]) {
				const el = root.querySelector<HTMLElement>(selector);
				expect(el?.getBoundingClientRect().right ?? 0).toBeLessThanOrEqual(window.innerWidth + 1);
				for (const inner of el?.querySelectorAll<HTMLElement>("*") ?? []) {
					expect(inner.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth + 1);
				}
			}
		},
	);
});

describe("the reason box on a line that pulled money from savings (MR-382)", () => {
	const form = {
		entryId: "pull",
		legend: SAVINGS_IN_REASON_WORDS.legend,
		label: SAVINGS_IN_REASON_WORDS.label,
		hint: SAVINGS_IN_REASON_WORDS.hint,
		value: "",
		maxLength: 200,
		saveLabel: SAVINGS_IN_REASON_WORDS.save,
	};
	const props = {
		form,
		text: "",
		busy: false,
		status: "",
		failed: false,
		lineName: "Transfer from savings",
		onInput: () => undefined,
		onSave: () => undefined,
	};

	test("asks why in its own words, says it can be skipped, and keeps a 44px Save reason button", async () => {
		const root = mount(<LineNote {...props} />);
		await expect
			.element(page.getByRole("group", { name: "Why did you pull this from savings?" }))
			.toBeVisible();
		await expect.element(page.getByRole("textbox", { name: "Reason (optional)" })).toBeVisible();
		await expect.element(page.getByText(/You can skip it/)).toBeVisible();
		const button = page.getByRole("button", { name: "Save reason: Transfer from savings" });
		expect(button.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		expect(root.querySelector("[data-line-note-status]")?.textContent).toBe("");
	});

	test("shows the reason that is kept, and the status line says what a press did", async () => {
		const root = mount(
			<LineNote {...props} form={{ ...form, value: "Car repair" }} text="Car repair" status="Note saved." />,
		);
		await expect.element(page.getByRole("textbox", { name: "Reason (optional)" })).toHaveValue("Car repair");
		expect(root.querySelector("[data-line-note-status]")?.textContent).toBe("Note saved.");
	});

	test("a failed save is said and not hidden", () => {
		const root = mount(<LineNote {...props} status="That did not save. Try again." failed />);
		expect(root.querySelector("[data-line-note-status]")?.textContent).toBe("That did not save. Try again.");
	});
});
