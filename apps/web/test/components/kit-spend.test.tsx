import { createRef } from "preact";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { AnswerCard } from "../../src/components/AnswerCard.tsx";
import { Banner } from "../../src/components/Banner.tsx";
import { Button } from "../../src/components/Button.tsx";
import { ChoiceField } from "../../src/components/ChoiceField.tsx";
import { DateField } from "../../src/components/DateField.tsx";
import { LoadStatus } from "../../src/components/LoadStatus.tsx";
import { LinkButton } from "../../src/components/LinkButton.tsx";
import { TextField } from "../../src/components/TextField.tsx";
import { mount } from "./render.tsx";

test("a neutral answer card says Unknown in words with a question-mark icon", async () => {
	const root = mount(<AnswerCard tone="neutral" heading="Unknown" />);
	await expect.element(page.getByRole("heading", { level: 2, name: "Unknown" })).toBeVisible();
	expect(root.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(root.querySelector("svg path")?.getAttribute("d")).toContain("a2.4 2.4");
});

test("an answer card's icon can differ from its tone's, and its heading can take focus from script only", () => {
	const ref = createRef<HTMLHeadingElement>();
	const root = mount(<AnswerCard tone="tight" icon="question" heading="Ask Gomez" headingRef={ref} />);
	expect(root.querySelector("svg path")?.getAttribute("d")).toContain("a2.4 2.4");
	expect(ref.current?.getAttribute("tabindex")).toBe("-1");
	ref.current?.focus();
	expect(document.activeElement).toBe(ref.current);
});

test("a good banner has words and a check icon", async () => {
	const root = mount(<Banner tone="good" title="Saved" />);
	await expect.element(page.getByText("Saved")).toBeVisible();
	expect(root.querySelector(".hb-banner--good svg")).not.toBeNull();
});

test("a submit button submits its form on click and Enter, and calls no handler; an unavailable one doesn't", async () => {
	const onSubmit = vi.fn((event: Event) => {
		event.preventDefault();
	});
	mount(
		<form onSubmit={onSubmit}>
			<input aria-label="Name" />
			<Button submit>Check</Button>
		</form>,
	);
	await page.getByRole("button", { name: "Check" }).click();
	await userEvent.type(page.getByRole("textbox", { name: "Name" }), "x{Enter}");
	expect(onSubmit).toHaveBeenCalledTimes(2);
});

test("an unavailable submit button never submits", async () => {
	const onSubmit = vi.fn((event: Event) => {
		event.preventDefault();
	});
	mount(
		<form onSubmit={onSubmit}>
			<Button submit unavailableReason="Not yet.">
				Check
			</Button>
		</form>,
	);
	await page.getByRole("button", { name: "Check" }).click({ force: true });
	expect(onSubmit).not.toHaveBeenCalled();
});

test("a longer accessible name replaces the visible words only when it starts with them", async () => {
	mount(
		<Button label="Save note for Venmo" onPress={() => {}}>
			Save
		</Button>,
	);
	await expect.element(page.getByRole("button", { name: "Save note for Venmo" })).toBeVisible();
});

test("a link button is a real link at least 44px tall", async () => {
	mount(<LinkButton href="sms:?&body=Hello">Text Gomez</LinkButton>);
	const link = page.getByRole("link", { name: "Text Gomez" });
	await expect.element(link).toHaveAttribute("href", "sms:?&body=Hello");
	expect(link.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test("a text field can limit its length", async () => {
	mount(<TextField label="Note" value="" onInput={() => {}} maxLength={5} />);
	await expect.element(page.getByRole("textbox", { name: "Note" })).toHaveAttribute("maxlength", "5");
});

test("a choice field is a labelled radio group: arrow keys move, each choice is a 44px target", async () => {
	const onChange = vi.fn();
	mount(
		<ChoiceField
			legend="When?"
			value="today"
			options={[
				{ value: "today", label: "Today" },
				{ value: "pick", label: "Pick a day" },
			]}
			onChange={onChange}
		/>,
	);
	const group = page.getByRole("group", { name: "When?" });
	await expect.element(group).toBeVisible();
	const today = page.getByRole("radio", { name: "Today" });
	const pick = page.getByRole("radio", { name: "Pick a day" });
	await expect.element(today).toBeChecked();
	await expect.element(pick).not.toBeChecked();
	for (const radio of [today, pick]) {
		// The input itself (what a target-size check measures) fills the whole choice, checked or not.
		const box = radio.element().getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(44);
		expect(box.width).toBeGreaterThanOrEqual(44);
	}
	today.element().focus();
	await userEvent.keyboard("{ArrowRight}");
	expect(onChange).toHaveBeenCalledWith("pick");
});

test("a date field is a native, labelled date input with its limits and an error in words", async () => {
	mount(
		<DateField
			label="Which day?"
			value="2026-12-03"
			onInput={() => {}}
			min="2026-11-05"
			max="2027-04-02"
			error="Pick a day."
		/>,
	);
	const input = page.getByLabelText("Which day?");
	await expect.element(input).toHaveAttribute("type", "date");
	await expect.element(input).toHaveAttribute("min", "2026-11-05");
	await expect.element(input).toHaveAttribute("max", "2027-04-02");
	await expect.element(input).toHaveAttribute("aria-invalid", "true");
	await expect.element(input).toHaveAccessibleDescription("Pick a day.");
	expect(input.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test("a load status is a polite status region even when empty; loading is a plain line, an error has words and Try again", async () => {
	const onRetry = vi.fn();
	const root = mount(
		<LoadStatus state="ready" title="Couldn't load" message="Check the connection." onRetry={onRetry} />,
	);
	const box = root.querySelector("[role='status']");
	expect(box?.textContent).toBe("");
	mount(<LoadStatus state="loading" title="Couldn't load" message="x" onRetry={onRetry} />);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	mount(<LoadStatus state="error" title="Couldn't load" message="Check the connection." onRetry={onRetry} />);
	await expect.element(page.getByText("Couldn't load")).toBeVisible();
	await expect.element(page.getByText("Check the connection.")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	expect(onRetry).toHaveBeenCalledTimes(1);
});
