import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { CheckboxField } from "../../src/components/CheckboxField.tsx";
import { ChoiceField } from "../../src/components/ChoiceField.tsx";
import { DateField } from "../../src/components/DateField.tsx";
import { SelectField } from "../../src/components/SelectField.tsx";
import { TextField } from "../../src/components/TextField.tsx";
import { mount } from "./render.tsx";

test("a text field is labelled, describes its hint, and reports typing", async () => {
	const onInput = vi.fn();
	mount(<TextField label="Note" hint="Optional." value="" onInput={onInput} />);
	const input = page.getByRole("textbox", { name: "Note" });
	await expect.element(input).toHaveAccessibleDescription("Optional.");
	await expect.element(input).not.toHaveAttribute("aria-invalid");
	await userEvent.type(input, "ab");
	expect(onInput).toHaveBeenLastCalledWith("ab");
});

test("an error sets aria-invalid, is part of the description, and sits in a live region", async () => {
	mount(<TextField label="Store" value="" onInput={() => {}} error="Type a store name." />);
	const input = page.getByRole("textbox", { name: "Store" });
	await expect.element(input).toHaveAttribute("aria-invalid", "true");
	await expect.element(input).toHaveAccessibleDescription("Type a store name.");
	const message = page.getByText("Type a store name.");
	await expect.element(message).toBeVisible();
	expect(message.element().closest("[aria-live='polite']")).not.toBeNull();
});

test("the live region exists before an error appears, so the error is announced", () => {
	const root = mount(<TextField label="Store" value="" onInput={() => {}} />);
	expect(root.querySelector("[aria-live='polite']")).not.toBeNull();
});

test("a select is a native, labelled combobox and reports changes", async () => {
	const onChange = vi.fn();
	mount(
		<SelectField
			label="How often"
			hint="Pick the closest."
			value="weekly"
			onChange={onChange}
			options={[
				{ value: "weekly", label: "Every week" },
				{ value: "monthly", label: "Every month" },
			]}
		/>,
	);
	const select = page.getByRole("combobox", { name: "How often" });
	await expect.element(select).toHaveAccessibleDescription("Pick the closest.");
	expect(select.element().tagName).toBe("SELECT");
	await userEvent.selectOptions(select, "monthly");
	expect(onChange).toHaveBeenCalledWith("monthly");
});

const PICKS = [
	{ value: "", label: "Pick one" },
	{ value: "a", label: "A" },
];

test("a select's live region exists before an error appears, and it isn't marked invalid until then", () => {
	const root = mount(<SelectField label="From" value="" options={PICKS} onChange={() => {}} />);
	expect(root.querySelector("[aria-live='polite']")).not.toBeNull();
	expect(root.querySelector("select")?.hasAttribute("aria-invalid")).toBe(false);
});

test("a select with an error is marked invalid and described by the hint and the error", () => {
	const root = mount(
		<SelectField
			label="To"
			hint="Where it goes."
			value=""
			options={PICKS}
			onChange={() => {}}
			error="Pick one."
		/>,
	);
	const select = root.querySelector("select");
	expect(select?.getAttribute("aria-invalid")).toBe("true");
	const described = (select?.getAttribute("aria-describedby") ?? "")
		.split(" ")
		.map((id) => document.getElementById(id)?.textContent);
	expect(described).toEqual(["Where it goes.", "Pick one."]);
	expect(root.querySelector("[aria-live='polite']")?.textContent).toBe("Pick one.");
});

/** True when `a` comes before `b` in the page's reading order. */
const before = (a: Element | null, b: Element | null): boolean =>
	a !== null && b !== null && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

test("the hint sits below the input, then the error: label, field, hint, error (every field kind)", () => {
	const roots = [
		mount(<TextField label="Amount" hint="Like 12.50." value="" onInput={() => {}} error="Type it." />),
		mount(<DateField label="Day" hint="Pick a day." value="" onInput={() => {}} error="Pick one." />),
		mount(
			<SelectField
				label="From"
				hint="Where it comes from."
				value=""
				options={PICKS}
				onChange={() => {}}
				error="Pick one."
			/>,
		),
	];
	for (const root of roots) {
		const label = root.querySelector("label");
		const control = root.querySelector("input, select");
		const hint = root.querySelector(".hb-hint");
		const error = root.querySelector(".hb-error-text");
		expect(before(label, control)).toBe(true);
		expect(before(control, hint)).toBe(true);
		expect(before(hint, error)).toBe(true);
		// The wiring is unchanged: the input is described by the hint, then the error.
		expect(control?.getAttribute("aria-describedby")).toBe([hint?.id, error?.id].join(" "));
	}
});

test("a date input fits its box: no native look, text at the start, never wider than the field", () => {
	const root = mount(
		<div style={{ width: "10rem" }}>
			<DateField label="Day" value="2026-12-01" onInput={() => {}} />
		</div>,
	);
	const input = root.querySelector("input");
	const field = root.querySelector(".hb-field");
	if (!input || !field) throw new Error("the field is not there");
	expect(input.getBoundingClientRect().width).toBeLessThanOrEqual(field.getBoundingClientRect().width);
	const style = getComputedStyle(input);
	expect(style.appearance).toBe("none");
	expect(style.textAlign).toBe("start");
	expect(style.minWidth).toBe("0px");
});

test("a day that can't change is read-only text, never a date input (iOS Safari ignores readonly on one)", () => {
	const root = mount(
		<DateField
			label="Which day?"
			hint="The bank's day stays."
			value="2026-12-01"
			readOnly
			onInput={() => {}}
			error="Nope."
		/>,
	);
	const input = root.querySelector("input");
	if (!input) throw new Error("the field is not there");
	expect(root.querySelector('input[type="date"]')).toBeNull();
	expect(input.type).toBe("text");
	expect(input.value).toBe("Dec 1, 2026");
	expect(input.readOnly).toBe(true);
	expect(input.getAttribute("aria-readonly")).toBe("true");
	expect(input.getAttribute("aria-invalid")).toBe("true");
	// Named by its label, described by the hint and the error, in that order.
	expect(root.querySelector("label")?.getAttribute("for")).toBe(input.id);
	expect(input.getAttribute("aria-describedby")?.split(" ")).toHaveLength(2);
	// Typing changes nothing (the box is read-only), and a value that is not a day is shown as it came.
	const odd = mount(<DateField label="Day" value="soon" readOnly onInput={() => {}} />);
	expect(odd.querySelector("input")?.value).toBe("soon");
});

test("a day that can change is a date input with its picker's limits", () => {
	const root = mount(
		<DateField label="Day" value="2026-12-01" min="2026-11-01" max="2027-01-01" onInput={() => {}} />,
	);
	const input = root.querySelector("input");
	expect(input?.type).toBe("date");
	expect(input?.readOnly).toBe(false);
	expect(input?.min).toBe("2026-11-01");
	expect(input?.max).toBe("2027-01-01");
});

test("a muted line that is not a field's hint (a warning in an answer) keeps the body size", () => {
	const root = mount(
		<div>
			<TextField label="Amount" hint="Like 12.50." value="" onInput={() => {}} />
			<p class="hb-hint">A warning line.</p>
		</div>,
	);
	const fieldHint = root.querySelector(".hb-field .hb-hint");
	const loose = root.querySelector(":scope > div > .hb-hint");
	if (!fieldHint || !loose) throw new Error("both hints should be there");
	expect(parseFloat(getComputedStyle(fieldHint).fontSize)).toBeLessThan(
		parseFloat(getComputedStyle(loose).fontSize),
	);
	expect(getComputedStyle(loose).marginTop).toBe("0px");
});

test("an empty error line adds no gap under the field, so fields keep one rhythm", () => {
	const root = mount(<TextField label="One" value="" onInput={() => {}} />);
	const field = root.querySelector(".hb-field");
	const input = root.querySelector("input");
	expect(field?.getBoundingClientRect().bottom).toBeCloseTo(input?.getBoundingClientRect().bottom ?? 0, 0);
});

test("choices are outlined pills of at least 44px; the chosen one has a brand outline and the same box (nothing shifts)", () => {
	const root = mount(
		<ChoiceField
			legend="When?"
			value="today"
			onChange={() => {}}
			options={[
				{ value: "today", label: "Today" },
				{ value: "pick", label: "Pick a day" },
			]}
		/>,
	);
	const [chosen, other] = [...root.querySelectorAll<HTMLElement>(".hb-choice")];
	if (!chosen || !other) throw new Error("two choices expected");
	const [on, off] = [getComputedStyle(chosen), getComputedStyle(other)];
	expect(chosen.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	expect(other.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	// Both are outlined with the same 2px line, so choosing never moves the words.
	expect(on.borderTopWidth).toBe("2px");
	expect(off.borderTopWidth).toBe("2px");
	expect(on.paddingLeft).toBe(off.paddingLeft);
	expect(on.borderTopColor).not.toBe(off.borderTopColor);
	// Rounded like the prototype's, and its words are bold.
	expect(parseFloat(on.borderTopLeftRadius)).toBeGreaterThanOrEqual(8);
	expect(on.fontWeight).toBe("700");
});

test("a checkbox is native with a visible label, describes its hint, reports a tick, and shows the tick as a shape", async () => {
	const onChange = vi.fn();
	const root = mount(
		<CheckboxField label="Private" hint="Hides what it was." checked={false} onChange={onChange} />,
	);
	const box = page.getByRole("checkbox", { name: "Private" });
	await expect.element(box).toHaveAccessibleDescription("Hides what it was.");
	await expect.element(box).not.toBeChecked();
	expect(root.querySelector(".hb-check-mark svg")).toBeNull();
	await userEvent.click(box);
	expect(onChange).toHaveBeenCalledWith(true);
	// The input itself is the target and is at least 44px tall.
	expect(box.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test("a checked checkbox draws its tick, and one without a hint has no description", async () => {
	const root = mount(<CheckboxField label="Private" checked onChange={() => {}} />);
	await expect.element(page.getByRole("checkbox", { name: "Private" })).toBeChecked();
	expect(root.querySelector(".hb-check-mark svg")).not.toBeNull();
	expect(root.querySelector("input")?.hasAttribute("aria-describedby")).toBe(false);
});

test("a checkbox with an error is invalid, describes the hint and the error, takes the id a link points at, and draws the error", async () => {
	const root = mount(
		<CheckboxField
			id="plan-box"
			label="In the plan"
			hint="Takes the plan's rate."
			error="Pick a card or a loan for the plan."
			checked={false}
			onChange={() => {}}
		/>,
	);
	const box = page.getByRole("checkbox", { name: "In the plan" });
	await expect.element(box).toBeInvalid();
	await expect
		.element(box)
		.toHaveAccessibleDescription("Takes the plan's rate. Pick a card or a loan for the plan.");
	expect(root.querySelector("input")?.id).toBe("plan-box");
	await expect.element(page.getByText("Pick a card or a loan for the plan.")).toBeVisible();
	// The error is more than colour: words and an icon, and the drawn box has the error border.
	expect(root.querySelector(".hb-error-text svg")).not.toBeNull();
	const mark = root.querySelector(".hb-check-mark");
	expect(mark === null ? "" : getComputedStyle(mark).borderTopColor).not.toBe(
		getComputedStyle(document.body).color,
	);
	const clean = mount(<CheckboxField label="Fine" checked onChange={() => {}} />);
	expect(clean.querySelector("input")?.hasAttribute("aria-invalid")).toBe(false);
});

test("a disabled select is native, disabled and still labelled with its reason", async () => {
	mount(
		<SelectField
			label="Which envelope?"
			hint="Income has no envelope."
			value=""
			options={[{ value: "", label: "No envelope" }]}
			onChange={() => {}}
			disabled
		/>,
	);
	const select = page.getByRole("combobox", { name: "Which envelope?" });
	await expect.element(select).toBeDisabled();
	await expect.element(select).toHaveAccessibleDescription("Income has no envelope.");
});
