import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { MAX_CHANGE_TOASTS } from "@home-budget/core";
import { signal } from "@preact/signals";
import { ToastHost, tooTall } from "../../src/toast/ToastHost.tsx";
import { announceChange, changeToasts, clearToasts } from "../../src/toast/toasts.ts";
import { mount } from "./render.tsx";

afterEach(clearToasts);

const host = (): HTMLElement => {
	const found = document.querySelector<HTMLElement>(".toast-host");
	if (found === null) throw new Error("no toast host");
	return found;
};

test("empty: a polite status region that is already in the page, with no box and no words", () => {
	mount(<ToastHost />);
	const el = host();
	expect(el.getAttribute("role")).toBe("status");
	expect(el.textContent).toBe("");
	expect(el.getBoundingClientRect().height).toBe(0);
	expect(document.documentElement.style.getPropertyValue("--hb-toast-h")).toBe("0px");
});

test("saved: says what was saved with an Undo button of at least 44px, named for the change", async () => {
	mount(<ToastHost />);
	announceChange("saved", "#bill", () => Promise.resolve({ kind: "undone", message: "Back as it was." }));
	await expect.element(page.getByText("Saved #bill.")).toBeVisible();
	const undo = page.getByRole("button", { name: "Undo: Saved #bill." });
	await expect.element(undo).toBeVisible();
	const box = undo.element().getBoundingClientRect();
	expect(box.height).toBeGreaterThanOrEqual(44);
	expect(box.width).toBeGreaterThanOrEqual(44);
	// The visible word is the start of the accessible name (WCAG 2.5.3).
	expect(undo.element().textContent).toBe("Undo");
	// The host takes the room: the page publishes it to keep clear of it.
	await vi.waitFor(() => {
		expect(parseFloat(document.documentElement.style.getPropertyValue("--hb-toast-h"))).toBeGreaterThan(0);
	});
});

test("deleted: says Deleted", async () => {
	mount(<ToastHost />);
	announceChange("deleted", "Lurch Hardware", () =>
		Promise.resolve({ kind: "undone", message: "It's back." }),
	);
	await expect.element(page.getByText("Deleted Lurch Hardware.")).toBeVisible();
});

test("a change that can't be undone says so in words and has no Undo button, greyed out or not", async () => {
	mount(<ToastHost />);
	announceChange("deleted", "Crypt insurance", { cant: "It has entries tied to it." });
	await expect
		.element(page.getByText(/^Deleted Crypt insurance\. It can't be undone\. It has entries tied to it\.$/))
		.toBeVisible();
	expect(host().querySelector("button[aria-label^='Undo']")).toBeNull();
	await expect.element(page.getByRole("button", { name: /^Dismiss/ })).toBeVisible();
});

test("undone: Undo runs the way back, says Undone with its words, leaves only Dismiss and puts focus there", async () => {
	mount(<ToastHost />);
	const way = vi.fn(() => Promise.resolve({ kind: "undone" as const, message: "#bill is back as it was." }));
	announceChange("saved", "#bill", way);
	await page.getByRole("button", { name: "Undo: Saved #bill." }).click();
	await expect.element(page.getByText("Undone. #bill is back as it was.")).toBeVisible();
	expect(way).toHaveBeenCalledTimes(1);
	expect(host().querySelector("button[aria-label^='Undo']")).toBeNull();
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("aria-label")).toBe(
			"Dismiss: Undone. #bill is back as it was.",
		);
	});
});

test("undoing: while it works the button says so and a second press does nothing", async () => {
	mount(<ToastHost />);
	let finish: (() => void) | undefined;
	const way = vi.fn(
		() =>
			new Promise<{ kind: "undone"; message: string }>((resolve) => {
				finish = () => {
					resolve({ kind: "undone", message: "Done." });
				};
			}),
	);
	announceChange("saved", "#bill", way);
	const undo = page.getByRole("button", { name: "Undo: Saved #bill." });
	await undo.click();
	await expect.element(page.getByText("Undoing…")).toBeVisible();
	const busy = page.getByRole("button", { name: "Undo: Undoing…" });
	expect(busy.element().getAttribute("aria-disabled")).toBe("true");
	await busy.click({ force: true });
	expect(way).toHaveBeenCalledTimes(1);
	finish?.();
	await expect.element(page.getByText("Undone. Done.")).toBeVisible();
});

test("undo failed, refused: the reason is written, nothing can be pressed again", async () => {
	mount(<ToastHost />);
	announceChange("saved", "#bill", () =>
		Promise.resolve({ kind: "refused", message: "Someone changed it since." }),
	);
	await page.getByRole("button", { name: "Undo: Saved #bill." }).click();
	await expect.element(page.getByText("Couldn't undo. Someone changed it since.")).toBeVisible();
	expect(host().querySelector("button[aria-label^='Undo']")).toBeNull();
});

test("undo failed, no connection: the words are written and Undo can be pressed again", async () => {
	mount(<ToastHost />);
	const way = vi
		.fn<() => Promise<{ kind: "undone"; message: string }>>()
		.mockRejectedValueOnce(new Error("offline"))
		.mockResolvedValueOnce({ kind: "undone", message: "Back." });
	announceChange("saved", "#bill", way);
	await page.getByRole("button", { name: "Undo: Saved #bill." }).click();
	await expect.element(page.getByText("Couldn't undo. No connection. Try again.")).toBeVisible();
	await page.getByRole("button", { name: /^Undo: Couldn't undo/ }).click();
	await expect.element(page.getByText("Undone. Back.")).toBeVisible();
	expect(way).toHaveBeenCalledTimes(2);
});

test("dismissed: the notice goes, and focus moves to the next one, or to the page when none is left", async () => {
	mount(
		<>
			<main id="main" tabIndex={-1} />
			<ToastHost />
		</>,
	);
	announceChange("saved", "A", { cant: "" });
	announceChange("saved", "B", { cant: "" });
	await page.getByRole("button", { name: /^Dismiss: Saved A\./ }).click();
	await expect.element(page.getByText("Saved A.")).not.toBeInTheDocument();
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Dismiss: Saved B\./);
	});
	await page.getByRole("button", { name: /^Dismiss: Saved B\./ }).click();
	await vi.waitFor(() => {
		expect(document.activeElement?.id).toBe("main");
	});
	expect(host().querySelector(".toast")).toBeNull();
});

test("several in a row: they stack newest last, and the oldest goes when there are too many", async () => {
	mount(<ToastHost />);
	for (const name of ["A", "B", "C", "D"])
		announceChange("saved", name, () => Promise.resolve({ kind: "undone", message: name }));
	await expect.element(page.getByText("Saved D.")).toBeVisible();
	const texts = [...host().querySelectorAll(".toast-text")].map((p) => p.textContent);
	expect(texts).toEqual(["Saved B.", "Saved C.", "Saved D."]);
	expect(texts).toHaveLength(MAX_CHANGE_TOASTS);
	// Undoing one leaves the others alone.
	await page.getByRole("button", { name: "Undo: Saved C." }).click();
	await expect.element(page.getByText("Undone. C")).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Undo: Saved B." })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Undo: Saved D." })).toBeVisible();
});

test("no timer: a notice is still there long after it appeared", async () => {
	mount(<ToastHost />);
	announceChange("saved", "#bill", () => Promise.resolve({ kind: "undone", message: "x" }));
	await expect.element(page.getByText("Saved #bill.")).toBeVisible();
	vi.useFakeTimers();
	try {
		vi.advanceTimersByTime(10 * 60 * 1000);
		expect(changeToasts.value.toasts).toHaveLength(1);
		expect(host().querySelector(".toast")).not.toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

test("the controls are native buttons and the text is words with an icon that is hidden from a screen reader", async () => {
	mount(<ToastHost />);
	announceChange("saved", "#bill", () => Promise.resolve({ kind: "undone", message: "x" }));
	await expect.element(page.getByText("Saved #bill.")).toBeVisible();
	for (const b of host().querySelectorAll("button")) expect(b.tagName).toBe("BUTTON");
	expect(host().querySelector(".toast-text .hb-icon")?.getAttribute("aria-hidden")).toBe("true");
});

test("too tall for the screen (the largest text): the notice joins the end of the page and reserves no room", async () => {
	const real = window.innerHeight;
	Object.defineProperty(window, "innerHeight", { configurable: true, value: 40 });
	try {
		mount(<ToastHost />);
		announceChange("saved", "#bill", () => Promise.resolve({ kind: "undone", message: "x" }));
		await expect.element(page.getByText("Saved #bill.")).toBeVisible();
		await vi.waitFor(() => {
			expect(host().classList.contains("toast-host--inline")).toBe(true);
		});
		expect(getComputedStyle(host()).position).toBe("static");
		expect(document.documentElement.style.getPropertyValue("--hb-toast-h")).toBe("0px");
	} finally {
		Object.defineProperty(window, "innerHeight", { configurable: true, value: real });
	}
});

test("the inline flip has hysteresis: it flips at a third of the screen and flips back only under a quarter", () => {
	expect(tooTall(100, 600, false)).toBe(false);
	expect(tooTall(201, 600, false)).toBe(true);
	// Inline already: the same height that did not flip it on does not flip it off.
	expect(tooTall(190, 600, true)).toBe(true);
	expect(tooTall(150, 600, true)).toBe(false);
	// Not inline: 190 is under a third, so it stays fixed.
	expect(tooTall(190, 600, false)).toBe(false);
});

test("Undo still works after the page that made the change is gone (the host is the app's, not the page's)", async () => {
	const onPage = signal(true);
	const Shell = () => (
		<>
			{onPage.value && <p>The Tags page</p>}
			<ToastHost />
		</>
	);
	mount(<Shell />);
	let undone = false;
	announceChange("saved", "#bill", () => {
		undone = true;
		return Promise.resolve({ kind: "undone", message: "Back." });
	});
	await expect.element(page.getByText("Saved #bill.")).toBeVisible();
	onPage.value = false;
	await expect.element(page.getByText("The Tags page")).not.toBeInTheDocument();
	await page.getByRole("button", { name: /^Undo/ }).click();
	await expect.element(page.getByText("Undone. Back.")).toBeVisible();
	expect(undone).toBe(true);
});
