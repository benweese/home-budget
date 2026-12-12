import { FLAG_SEVERITY_WORDS, parseIsoDate, type FlagsView } from "@home-budget/core";
import { afterEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { createFlagsController, type FlagsController } from "../../src/pages/flags/flags-controller.ts";
import { FlagsCard } from "../../src/pages/flags/FlagsCard.tsx";
import { mount } from "./render.tsx";

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

async function open(source: DataSource, width = 414) {
	await page.viewport(width, 900);
	const flags = createFlagsController(source);
	const root = mount(<FlagsCard flags={flags} />);
	root.style.paddingInline = "var(--hb-gutter)";
	void flags.start();
	return { root, flags };
}
const admin = () => createMockDataSource({ as: "admin" });
const dismissButtons = () => page.getByRole("button", { name: /^Dismiss: / });
const waitForList = async (root: HTMLElement) => {
	await vi.waitFor(() => {
		expect(root.querySelectorAll(".flag-item").length).toBeGreaterThan(0);
	});
};
const viewOf = (flags: FlagsController): FlagsView => {
	const state = flags.load.value;
	if (state.kind !== "ready") throw new Error("not ready");
	return state.view;
};
const emptied = (source: DataSource): DataSource => ({
	...source,
	flagsSnapshot: async () => ({ ...(await source.flagsSnapshot()), flags: [], moreCount: 0 }),
});

describe("a flag about no money", () => {
	test("a canary flag shows no $0.00 and its Dismiss name carries none either", async () => {
		const source = admin();
		const canary: FlagsView["flags"][number] = {
			id: "flag-canary-hit-0a1b2c3d4e5",
			rule: "canary-hit",
			severity: "high",
			title: "A canary token was caught",
			chip: "Flag: canary token caught",
			reason:
				'Bob stopped 1 model call because it held a canary token (it starts "fak") on Thu, Dec 3. Nothing was sent to the model.',
			amountCents: 0,
			date: parseIsoDate("2026-12-03"),
			subject: { entryIds: [] },
			facts: { rule: "canary-hit", count: 1, prefixes: ["fak"] },
			name: "Canary token",
			hidden: false,
		};
		const only: DataSource = {
			...source,
			flagsSnapshot: async () => ({ ...(await source.flagsSnapshot()), flags: [canary], moreCount: 0 }),
		};
		const { root } = await open(only);
		await waitForList(root);
		expect(root.textContent).toContain("Check soon");
		expect(root.textContent).not.toContain("$0.00");
		expect(root.querySelector(".flag-amount")).toBeNull();
		await expect
			.element(page.getByRole("button", { name: "Dismiss: A canary token was caught, Thu, Dec 3" }))
			.toBeVisible();
	});
});

describe("each state", () => {
	test("loading says so in a status, then the list replaces it", async () => {
		const { root } = await open(admin());
		await expect.element(page.getByRole("heading", { name: "Flags", level: 2 })).toBeVisible();
		await waitForList(root);
		expect(root.textContent).not.toContain("Checking for flags");
	});

	test("the loading scenario stays on 'Checking for flags…'", async () => {
		const { root } = await open(createMockDataSource({ scenario: "loading" }));
		await expect.element(page.getByText("Checking for flags…")).toBeVisible();
		expect(root.querySelector(".flag-item")).toBeNull();
	});

	test("an error says what happened and Try again reads again", async () => {
		const good = admin();
		let down = true;
		const source: DataSource = {
			...good,
			flagsSnapshot: () =>
				down
					? Promise.reject(new DataSourceError("Can't reach the server right now."))
					: good.flagsSnapshot(),
		};
		const { root } = await open(source);
		await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
		down = false;
		await page.getByRole("button", { name: "Try again" }).click();
		await waitForList(root);
	});

	test("nothing raised: 'Nothing looks off.' and when it was checked", async () => {
		await open(emptied(admin()));
		await expect.element(page.getByText("Nothing looks off.")).toBeVisible();
		await expect.element(page.getByText("Checked today, 10:00 AM.")).toBeVisible();
		expect(dismissButtons().elements()).toHaveLength(0);
	});

	test("a list: each flag says how much it matters in words, what it is, why, how much, and has its own Dismiss", async () => {
		const { root, flags } = await open(admin());
		await waitForList(root);
		const items = [...root.querySelectorAll(".flag-item")];
		expect(items).toHaveLength(viewOf(flags).flags.length);
		for (const [i, flag] of viewOf(flags).flags.entries()) {
			const item = items.at(i);
			expect(item?.textContent).toContain(FLAG_SEVERITY_WORDS[flag.severity]);
			expect(item?.querySelector(".flag-title")?.textContent).toBe(flag.title);
			expect(item?.querySelector(".flag-reason")?.textContent).toBe(flag.reason);
			// The amount is drawn by Money: money out has its minus, a screen reader hears "Money out".
			expect(item?.querySelector(".hb-money")).not.toBeNull();
			expect(item?.querySelector(".flag-title")?.tagName).toBe("H3");
		}
		expect(dismissButtons().elements()).toHaveLength(items.length);
	});
});

describe("Dismiss and Undo", () => {
	test("Dismiss takes the flag off, says so in a status, and focus lands on that flag's Undo", async () => {
		const { root, flags } = await open(admin());
		await waitForList(root);
		const first = viewOf(flags).flags.at(0);
		if (first === undefined) throw new Error("no flag");
		const before = root.querySelectorAll(".flag-item").length;
		await dismissButtons().first().click();
		await vi.waitFor(() => {
			expect(root.querySelectorAll(".flag-item")).toHaveLength(before - 1);
		});
		await expect.element(page.getByText(`Dismissed: ${first.title}.`).first()).toBeVisible();
		expect(root.querySelector("[role='status']:not(:empty)")?.textContent).toContain("Dismissed");
		await vi.waitFor(() => {
			expect(document.activeElement?.getAttribute("data-flag-undo")).toBe(first.id);
		});
		expect(document.activeElement?.textContent).toBe("Undo");
	});

	test("Undo brings it back in its place and focus returns to its Dismiss", async () => {
		const { root, flags } = await open(admin());
		await waitForList(root);
		const first = viewOf(flags).flags.at(0);
		if (first === undefined) throw new Error("no flag");
		const before = root.querySelectorAll(".flag-item").length;
		await dismissButtons().first().click();
		await page.getByRole("button", { name: /^Undo/ }).click();
		await vi.waitFor(() => {
			expect(root.querySelectorAll(".flag-item")).toHaveLength(before);
		});
		expect(root.querySelector(".flag-undo")).toBeNull();
		expect(root.querySelector(".flag-item .flag-title")?.textContent).toBe(first.title);
		await vi.waitFor(() => {
			expect(document.activeElement?.getAttribute("data-flag-item")).toBe(first.id);
		});
	});

	test("dismissing every flag ends on 'Nothing looks off.' with the Undo lines still there", async () => {
		const { root } = await open(admin());
		await waitForList(root);
		let guard = 0;
		while (root.querySelector(".flag-item") !== null && guard++ < 20) {
			await dismissButtons().first().click();
			await vi.waitFor(() => {
				expect(document.activeElement?.getAttribute("data-flag-undo")).not.toBeNull();
			});
		}
		await expect.element(page.getByText("Nothing looks off.")).toBeVisible();
		expect(root.querySelectorAll(".flag-undo").length).toBeGreaterThan(3);
	});

	test("a Dismiss that can't reach the server leaves the flag and says so", async () => {
		const good = admin();
		const source: DataSource = {
			...good,
			dismissFlag: () => Promise.reject(new DataSourceError("Can't reach the server right now.")),
		};
		const { root } = await open(source);
		await waitForList(root);
		const before = root.querySelectorAll(".flag-item").length;
		await dismissButtons().first().click();
		await expect.element(page.getByRole("alert")).toHaveTextContent("Can't reach the server right now.");
		expect(root.querySelectorAll(".flag-item")).toHaveLength(before);
	});
});

describe("what is private to someone else", () => {
	test("Gomez sees Morticia's Private flag with its amount and no name; Morticia sees the name", async () => {
		const { root } = await open(admin());
		await waitForList(root);
		const text = root.textContent;
		expect(text).not.toContain("Hemlock");
		expect(text).toContain("210.00");
		root.remove();
		const member = await open(createMockDataSource({ as: "member" }));
		await waitForList(member.root);
		expect(member.root.textContent).toContain("Hemlock");
	});
});

describe("looks and reach", () => {
	test("every Dismiss and Undo is at least 44px by 44px", async () => {
		const { root } = await open(admin());
		await waitForList(root);
		await dismissButtons().first().click();
		await vi.waitFor(() => {
			expect(root.querySelector(".flag-undo")).not.toBeNull();
		});
		for (const button of root.querySelectorAll("button")) {
			const box = button.getBoundingClientRect();
			expect(box.height, button.textContent).toBeGreaterThanOrEqual(44);
			expect(box.width, button.textContent).toBeGreaterThanOrEqual(44);
		}
	});

	test("each Dismiss starts its name with the visible word and tells flags of one kind apart", async () => {
		const { root, flags } = await open(admin());
		await waitForList(root);
		const names = [...root.querySelectorAll(".flag-actions button")].map(
			(b) => b.getAttribute("aria-label") ?? "",
		);
		expect(names).toHaveLength(viewOf(flags).flags.length);
		for (const name of names) expect(name.startsWith("Dismiss")).toBe(true);
		expect(new Set(names).size).toBe(names.length);
	});

	test.each([320, 402] as const)(
		"at %ipx and 100%, 200% and 300% text it does not scroll sideways",
		async (width) => {
			for (const size of ["100%", "200%", "300%"]) {
				document.documentElement.style.setProperty("font-size", size, "important");
				const { root } = await open(admin(), width);
				await waitForList(root);
				expect(document.documentElement.scrollWidth, `${String(width)}px ${size}`).toBeLessThanOrEqual(
					document.documentElement.clientWidth,
				);
				root.remove();
			}
		},
	);

	test("nothing in the card animates", async () => {
		const { root } = await open(admin());
		await waitForList(root);
		for (const el of root.querySelectorAll("*")) {
			const style = getComputedStyle(el);
			expect(style.animationName).toBe("none");
			expect(style.transitionDuration === "0s" || style.transitionDuration === "").toBe(true);
		}
		await userEvent.tab();
	});
});
