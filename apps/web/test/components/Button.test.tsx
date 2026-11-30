import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Button } from "../../src/components/Button.tsx";
import { mount } from "./render.tsx";

test("click, Enter and Space all press an available button", async () => {
	const onPress = vi.fn();
	mount(<Button onPress={onPress}>Save</Button>);
	const button = page.getByRole("button", { name: "Save" });
	await button.click();
	button.element().focus();
	await userEvent.keyboard("{Enter}");
	await userEvent.keyboard(" ");
	expect(onPress).toHaveBeenCalledTimes(3);
});

test("an unavailable button never calls its handler: click, Enter or Space", async () => {
	const onPress = vi.fn();
	mount(
		<Button onPress={onPress} unavailableReason="Fill in a name first.">
			Add it
		</Button>,
	);
	const button = page.getByRole("button", { name: "Add it" });
	await button.click({ force: true });
	button.element().focus();
	await userEvent.keyboard("{Enter}");
	await userEvent.keyboard(" ");
	expect(onPress).not.toHaveBeenCalled();
});

test("an unavailable button stays focusable, is aria-disabled and has its reason linked and visible", async () => {
	mount(
		<Button onPress={() => {}} unavailableReason="Fill in a name first.">
			Add it
		</Button>,
	);
	const button = page.getByRole("button", { name: "Add it" });
	await expect.element(button).toHaveAttribute("aria-disabled", "true");
	await expect.element(button).not.toHaveAttribute("disabled");
	await expect.element(button).toHaveAccessibleDescription("Fill in a name first.");
	await expect.element(page.getByText("Fill in a name first.")).toBeVisible();
	button.element().focus();
	expect(document.activeElement).toBe(button.element());
});

test("an available button has no aria-disabled and no description", async () => {
	mount(<Button onPress={() => {}}>Save</Button>);
	const button = page.getByRole("button", { name: "Save" });
	await expect.element(button).not.toHaveAttribute("aria-disabled");
	await expect.element(button).not.toHaveAttribute("aria-describedby");
});

test("an empty unavailableReason counts as available (no aria-disabled, presses work)", async () => {
	const onPress = vi.fn();
	mount(
		<Button onPress={onPress} unavailableReason="">
			Save
		</Button>,
	);
	const button = page.getByRole("button", { name: "Save" });
	await expect.element(button).not.toHaveAttribute("aria-disabled");
	await button.click();
	expect(onPress).toHaveBeenCalledTimes(1);
});

test("a busy button says so (aria-disabled), shows no reason, and ignores presses", () => {
	const onPress = vi.fn();
	const root = mount(
		<Button busy onPress={onPress}>
			Adding…
		</Button>,
	);
	const button = root.querySelector("button");
	expect(button?.getAttribute("aria-disabled")).toBe("true");
	expect(button?.getAttribute("aria-describedby")).toBeNull();
	expect(root.querySelector(".hb-button-reason")).toBeNull();
	button?.click();
	expect(onPress).not.toHaveBeenCalled();
});

test("a button that is not busy has no aria-disabled", () => {
	const root = mount(<Button busy={false}>Go</Button>);
	expect(root.querySelector("button")?.getAttribute("aria-disabled")).toBeNull();
});
