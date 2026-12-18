import { FLAG_SEVERITY_WORDS, parseIsoDate, type FlagsView } from "@home-budget/core";
import { afterEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { createFlagsController, type FlagsController } from "../../src/pages/flags/flags-controller.ts";
import { EntryFlag } from "../../src/pages/flags/EntryFlag.tsx";
import { FlagsContext } from "../../src/pages/flags/flags-context.ts";
import { useFlagFocus } from "../../src/pages/flags/use-flag-focus.ts";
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
const fineButtons = () => page.getByRole("button", { name: /^It's fine: / });
const remindButtons = () => page.getByRole("button", { name: /^Remind me in a week: / });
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
	test("a canary flag shows no $0.00 and its answer names carry none either", async () => {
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
			.element(page.getByRole("button", { name: "It's fine: A canary token was caught, Thu, Dec 3" }))
			.toBeVisible();
		await expect
			.element(
				page.getByRole("button", { name: "Remind me in a week: A canary token was caught, Thu, Dec 3" }),
			)
			.toBeVisible();
	});
});

describe("a big bill coming", () => {
	test("shows the bill, its day, the amount and what to set aside, with both answers named by amount and day", async () => {
		const source = admin();
		const big: FlagsView["flags"][number] = {
			id: "flag-big-bill-0a1b2c3d4e5",
			rule: "big-bill",
			severity: "low",
			title: "A big bill is coming",
			chip: "Flag: big bill coming",
			reason:
				"Hearse registration ($480.00) is due Mon, Feb 15, in 74 days: set aside $80.00 a paycheck (6 paychecks before then).",
			amountCents: -48_000,
			date: parseIsoDate("2027-02-15"),
			subject: { entryIds: [], recurringId: "hearse-registration" },
			facts: {
				rule: "big-bill",
				recurringId: "hearse-registration",
				amountCents: 48_000,
				dueDate: parseIsoDate("2027-02-15"),
				daysAway: 74,
				stage: 90,
				estimate: false,
				paychecksLeft: 6,
				perPaycheckCents: 8_000,
			},
			name: "Hearse registration",
			hidden: false,
		};
		const only: DataSource = {
			...source,
			flagsSnapshot: async () => ({ ...(await source.flagsSnapshot()), flags: [big], moreCount: 0 }),
		};
		const { root } = await open(only);
		await waitForList(root);
		expect(root.textContent).toContain("A big bill is coming");
		expect(root.textContent).toContain("Just so you know");
		expect(root.textContent).toContain("set aside $80.00 a paycheck (6 paychecks before then)");
		await expect
			.element(page.getByRole("button", { name: "It's fine: A big bill is coming, $480.00, Mon, Feb 15" }))
			.toBeVisible();
		// No update-the-recurring-amount or ask buttons: those belong to a price rise only.
		expect(root.textContent).not.toContain("update the recurring amount");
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
		expect(fineButtons().elements()).toHaveLength(0);
	});

	test("a list: each flag says how much it matters in words, what it is, why, how much, and has its own two answers", async () => {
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
		// A price that went up asks the admin a question: its "It's fine" reads "No, just this time" (MR-256).
		const noButtons = page.getByRole("button", { name: /^No, just this time: / });
		// A bill that probably ended asks too: its "It's fine" reads "No, it's still going" (MR-390).
		const stillGoing = page.getByRole("button", { name: /^No, it's still going: / });
		expect(fineButtons().elements().length + noButtons.elements().length + stillGoing.elements().length).toBe(
			items.length,
		);
		expect(remindButtons().elements()).toHaveLength(items.length);
	});
});

describe("It's fine, Remind me in a week and Undo", () => {
	test("It's fine takes the flag off, says so in a status, and focus lands on that flag's Undo", async () => {
		const { root, flags } = await open(admin());
		await waitForList(root);
		const first = viewOf(flags).flags.at(0);
		if (first === undefined) throw new Error("no flag");
		const before = root.querySelectorAll(".flag-item").length;
		await fineButtons().first().click();
		await vi.waitFor(() => {
			expect(root.querySelectorAll(".flag-item")).toHaveLength(before - 1);
		});
		await expect.element(page.getByText(`It's fine: ${first.title}.`).first()).toBeVisible();
		expect(root.querySelector("[role='status']:not(:empty)")?.textContent).toContain("It's fine");
		await vi.waitFor(() => {
			expect(document.activeElement?.getAttribute("data-flag-undo")).toBe(first.id);
		});
		expect(document.activeElement?.textContent).toBe("Undo");
	});

	test("Remind me in a week takes the flag off, says the day it comes back, and focus lands on that flag's Undo", async () => {
		const { root, flags } = await open(admin());
		await waitForList(root);
		const first = viewOf(flags).flags.at(0);
		if (first === undefined) throw new Error("no flag");
		const before = root.querySelectorAll(".flag-item").length;
		await remindButtons().first().click();
		await vi.waitFor(() => {
			expect(root.querySelectorAll(".flag-item")).toHaveLength(before - 1);
		});
		// The demo's Thursday is Dec 3: it comes back a week on.
		const words = `Reminded in a week: ${first.title}. It comes back on Thu, Dec 10.`;
		await expect.element(page.getByText(words).first()).toBeVisible();
		expect(root.querySelector("[role='status']:not(:empty)")?.textContent).toBe(words);
		await vi.waitFor(() => {
			expect(document.activeElement?.getAttribute("data-flag-undo")).toBe(first.id);
		});
		// Undo works for a reminded flag too, and focus goes back to the flag.
		await page.getByRole("button", { name: /^Undo/ }).click();
		await vi.waitFor(() => {
			expect(root.querySelectorAll(".flag-item")).toHaveLength(before);
		});
		await vi.waitFor(() => {
			expect(document.activeElement?.getAttribute("data-flag-item")).toBe(first.id);
		});
		expect(root.querySelector(".flag-undo")).toBeNull();
	});

	test("an answer gives its own words, so two Undo lines say which was which", async () => {
		const { root, flags } = await open(admin());
		await waitForList(root);
		const [first, second] = viewOf(flags).flags;
		if (first === undefined || second === undefined) throw new Error("too few flags");
		await fineButtons().first().click();
		await vi.waitFor(() => {
			expect(root.querySelectorAll(".flag-undo")).toHaveLength(1);
		});
		await remindButtons().first().click();
		await vi.waitFor(() => {
			expect(root.querySelectorAll(".flag-undo")).toHaveLength(2);
		});
		const lines = [...root.querySelectorAll(".flag-undo > span:first-child")].map((s) => s.textContent);
		expect(lines).toEqual([
			`Reminded in a week: ${second.title}. It comes back on Thu, Dec 10.`,
			`It's fine: ${first.title}.`,
		]);
	});

	test("Undo brings it back in its place and focus returns to its It's fine button", async () => {
		const { root, flags } = await open(admin());
		await waitForList(root);
		const first = viewOf(flags).flags.at(0);
		if (first === undefined) throw new Error("no flag");
		const before = root.querySelectorAll(".flag-item").length;
		await fineButtons().first().click();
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
			const noRoom = page.getByRole("button", {
				name: /^(?:It's fine|No, it's still going|No, just this time): /,
			});
			await (guard % 2 === 0 ? noRoom : remindButtons()).first().click();
			await vi.waitFor(() => {
				expect(document.activeElement?.getAttribute("data-flag-undo")).not.toBeNull();
			});
		}
		await expect.element(page.getByText("Nothing looks off.")).toBeVisible();
		expect(root.querySelectorAll(".flag-undo").length).toBeGreaterThan(3);
	});

	test("an answer that can't reach the server leaves the flag and says so", async () => {
		const good = admin();
		const source: DataSource = {
			...good,
			dismissFlag: () => Promise.reject(new DataSourceError("Can't reach the server right now.")),
		};
		const { root } = await open(source);
		await waitForList(root);
		const before = root.querySelectorAll(".flag-item").length;
		await remindButtons().first().click();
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
	test("every answer button and Undo is at least 44px by 44px", async () => {
		const { root } = await open(admin());
		await waitForList(root);
		await fineButtons().first().click();
		await vi.waitFor(() => {
			expect(root.querySelector(".flag-undo")).not.toBeNull();
		});
		for (const button of root.querySelectorAll("button")) {
			const box = button.getBoundingClientRect();
			expect(box.height, button.textContent).toBeGreaterThanOrEqual(44);
			expect(box.width, button.textContent).toBeGreaterThanOrEqual(44);
		}
	});

	test("each answer starts its name with its visible words and tells flags of one kind apart", async () => {
		const { root, flags } = await open(admin());
		await waitForList(root);
		const buttons = [...root.querySelectorAll(".flag-actions button")];
		const asked = viewOf(flags).flags.filter(
			(f) => f.rule === "price-up" || f.rule === "probably-ended",
		).length;
		expect(asked).toBeGreaterThan(0);
		expect(buttons).toHaveLength(viewOf(flags).flags.length * 2 + asked);
		for (const button of buttons) {
			const label = button.getAttribute("aria-label") ?? "";
			expect(label.startsWith(button.textContent)).toBe(true);
			expect([
				"It's fine",
				"Remind me in a week",
				"Yes, update the recurring amount",
				"No, just this time",
				"Yes, it ended",
				"No, it's still going",
			]).toContain(button.textContent);
		}
		const names = buttons.map((b) => b.getAttribute("aria-label"));
		expect(new Set(names).size).toBe(names.length);
	});

	test("the two buttons wrap on a narrow screen and at 300% text and stay at least 44px tall", async () => {
		for (const [width, size] of [
			[320, "100%"],
			[320, "300%"],
			[402, "200%"],
		] as const) {
			document.documentElement.style.setProperty("font-size", size, "important");
			const { root } = await open(admin(), width);
			await waitForList(root);
			const edge = document.documentElement.clientWidth;
			for (const button of root.querySelectorAll(".flag-actions button")) {
				const box = button.getBoundingClientRect();
				expect(box.right, `${String(width)}px ${size}`).toBeLessThanOrEqual(edge);
				expect(box.height).toBeGreaterThanOrEqual(44);
			}
			root.remove();
		}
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

describe("a price that went up asks to update the recurring amount (MR-256)", () => {
	/** A price-went-up flag for the first money-out item of the Recurring page, a charge $25.00 over its amount. */
	const higherFlag = async (source: DataSource) => {
		const snapshot = await source.recurringSnapshot().catch(() => undefined);
		const item = snapshot?.items.find((i) => i.amountCents < 0 && i.paycheck === undefined);
		const day = parseIsoDate("2026-12-03");
		const ruleCents = Math.abs(item?.amountCents ?? 10_000);
		const flag: FlagsView["flags"][number] = {
			id: "flag-price-up-0a1b2c3d4e5",
			rule: "price-up",
			severity: "low",
			title: "The price went up",
			chip: "Flag: price went up",
			reason: "The bill went up by $25.00, compared with the charge before it.",
			amountCents: -(ruleCents + 2_500),
			date: day,
			subject: { entryIds: [], recurringId: item?.id ?? "none" },
			facts: {
				rule: "price-up",
				recurringId: item?.id ?? "none",
				chargeCents: ruleCents + 2_500,
				oldCents: ruleCents,
				riseCents: 2_500,
				risePercent: 25,
				previousDate: parseIsoDate("2026-11-03"),
			},
			name: item?.name ?? "The bill",
			hidden: false,
		};
		return { flag, item, ruleCents };
	};
	const withFlag = (
		source: DataSource,
		flag: FlagsView["flags"][number],
		gone: () => boolean,
	): DataSource => ({
		...source,
		flagsSnapshot: async () => ({
			...(await source.flagsSnapshot()),
			flags: gone() ? [] : [flag],
			moreCount: 0,
		}),
	});

	test("the admin sees Yes and No, just this time; Yes saves the new amount and says so", async () => {
		const source = admin();
		const { flag, item, ruleCents } = await higherFlag(source);
		let saved: Awaited<ReturnType<DataSource["saveRecurring"]>> | undefined;
		const wrapped: DataSource = {
			...withFlag(source, flag, () => saved !== undefined),
			saveRecurring: async (body) => (saved = await source.saveRecurring(body)),
		};
		const { root } = await open(wrapped);
		await waitForList(root);
		await expect.element(page.getByRole("button", { name: /^No, just this time: / })).toBeVisible();
		const yes = page.getByRole("button", { name: /^Yes, update the recurring amount: / });
		await expect.element(yes).toBeVisible();
		// The 44px target at 414 wide.
		expect(yes.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		await yes.click();
		await vi.waitFor(() => {
			expect(saved?.kind).toBe("saved");
		});
		await expect.element(page.getByText(/is now \$.* from .*Recurring page/).first()).toBeVisible();
		// The new row starts on the charge's day (today at the earliest), at the charge's size.
		const rows = (await source.recurringSnapshot()).items.filter((i) => i.name === item?.name);
		const newest = rows.toSorted((a, b) => a.schedule.start.localeCompare(b.schedule.start)).at(-1);
		expect(Math.abs(newest?.amountCents ?? 0)).toBe(ruleCents + 2_500);
		// Focus lands on the line that says it was updated.
		await vi.waitFor(() => {
			expect(document.activeElement?.getAttribute("data-flag-rule")).toBe(flag.id);
		});
	});

	test("Yes also answers the price flag, so it leaves the card with no Undo line", async () => {
		const source = admin();
		const { flag } = await higherFlag(source);
		let answered: string | undefined;
		let saved = false;
		const wrapped: DataSource = {
			...withFlag(source, flag, () => answered !== undefined),
			saveRecurring: async (body) => {
				const result = await source.saveRecurring(body);
				saved = result.kind === "saved";
				return result;
			},
			dismissFlag: (id) => {
				answered = id;
				return Promise.resolve({ kind: "done", flagId: id, repeat: false });
			},
		};
		const { root } = await open(wrapped);
		await waitForList(root);
		await page.getByRole("button", { name: /^Yes, update the recurring amount: / }).click();
		await vi.waitFor(() => {
			expect(answered).toBe(flag.id);
		});
		expect(saved).toBe(true);
		expect(page.getByRole("button", { name: /^Undo/ }).elements()).toHaveLength(0);
	});

	test("No, just this time hides the flag like It's fine and leaves the amount alone", async () => {
		const source = admin();
		const { flag, item, ruleCents } = await higherFlag(source);
		let dismissed = false;
		const wrapped: DataSource = {
			...withFlag(source, flag, () => dismissed),
			dismissFlag: async (id, requestId, until) => {
				dismissed = true;
				return source.dismissFlag(id, requestId, until);
			},
		};
		const { root } = await open(wrapped);
		await waitForList(root);
		await page.getByRole("button", { name: /^No, just this time: / }).click();
		await vi.waitFor(() => {
			expect(dismissed).toBe(true);
		});
		const after = (await source.recurringSnapshot()).items.find((i) => i.id === item?.id);
		expect(Math.abs(after?.amountCents ?? 0)).toBe(ruleCents);
	});

	test("a Member has no Yes: the answers are the usual two", async () => {
		const member = createMockDataSource({ as: "member" });
		const { flag } = await higherFlag(admin());
		const { root } = await open(withFlag(member, flag, () => false));
		await waitForList(root);
		expect(page.getByRole("button", { name: /^Yes, update the recurring amount/ }).elements()).toHaveLength(
			0,
		);
		await expect.element(fineButtons().first()).toBeVisible();
	});

	test("a refused save says so, keeps the flag and offers the answers again", async () => {
		const source = admin();
		const { flag } = await higherFlag(source);
		const wrapped: DataSource = {
			...withFlag(source, flag, () => false),
			saveRecurring: () => Promise.resolve({ kind: "stale", message: "That item changed." }),
		};
		const { root } = await open(wrapped);
		await waitForList(root);
		await page.getByRole("button", { name: /^Yes, update the recurring amount: / }).click();
		await expect.element(page.getByRole("alert")).toBeVisible();
		await expect
			.element(page.getByRole("button", { name: /^Yes, update the recurring amount: / }))
			.toBeVisible();
	});
});

describe("a refused rule update says why, beside the flag", () => {
	test("the refusal's own words show under the flag that was answered, not only at the top", async () => {
		const source = admin();
		const snapshot = await source.recurringSnapshot();
		const item = snapshot.items.find((i) => i.amountCents < 0 && i.paycheck === undefined);
		const flag: FlagsView["flags"][number] = {
			id: "flag-price-up-0a1b2c3d4e5",
			rule: "price-up",
			severity: "low",
			title: "The price went up",
			chip: "Flag: price went up",
			reason: "The bill went up.",
			amountCents: -12_650,
			date: parseIsoDate("2026-12-03"),
			subject: { entryIds: [], recurringId: item?.id ?? "none" },
			facts: {
				rule: "price-up",
				recurringId: item?.id ?? "none",
				chargeCents: 12_650,
				oldCents: 10_540,
				riseCents: 2_110,
				risePercent: 20,
				previousDate: parseIsoDate("2026-11-06"),
			},
			name: item?.name ?? "The bill",
			hidden: false,
		};
		const wrapped: DataSource = {
			...source,
			flagsSnapshot: async () => ({ ...(await source.flagsSnapshot()), flags: [flag], moreCount: 0 }),
			saveRecurring: () =>
				Promise.resolve({
					kind: "refused",
					errors: { effective: "This item ended on Nov 6, 2026." },
					first: "effective",
				}),
		};
		const { root } = await open(wrapped);
		await waitForList(root);
		await page.getByRole("button", { name: /^Yes, update the recurring amount: / }).click();
		await expect.element(page.getByText(/This item ended on Nov 6, 2026\./).first()).toBeVisible();
		// It sits inside the flag's own card.
		const inItem = root.querySelector("li.flag-item .flag-failure");
		expect(inItem).not.toBeNull();
	});
});

describe("a Member asks the admin to update the recurring amount (MR-282)", () => {
	const member = () => createMockDataSource({ as: "member" });
	const priceFlag = (): FlagsView["flags"][number] => ({
		id: "flag-price-up-0a1b2c3d4e5",
		rule: "price-up",
		severity: "medium",
		title: "The price went up",
		chip: "Flag: price went up",
		reason:
			"Gargoyle Gazette went from $9.99 to $12.99 (up $3.00, 30%), compared with the charge on Mon, Nov 2.",
		amountCents: -1_299,
		date: parseIsoDate("2026-12-02"),
		subject: { entryIds: [], recurringId: "recurring-008" },
		facts: {
			rule: "price-up",
			recurringId: "recurring-008",
			chargeCents: 1_299,
			oldCents: 999,
			riseCents: 300,
			risePercent: 30,
			previousDate: parseIsoDate("2026-11-02"),
		},
		name: "Gargoyle Gazette",
		hidden: false,
	});
	/** A source that shows just the price flag, and the ask once it is made (as the server's flags read would say). */
	const serving = (
		source: DataSource,
		state: { asked?: { byName: string; byYou: boolean } },
		ask?: DataSource["askAdminToUpdateFlag"],
	): DataSource => ({
		...source,
		flagsSnapshot: async () => ({
			...(await source.flagsSnapshot()),
			flags: [{ ...priceFlag(), ...(state.asked === undefined ? {} : { asked: state.asked }) }],
			moreCount: 0,
		}),
		...(ask === undefined ? {} : { askAdminToUpdateFlag: ask }),
	});
	const askButton = () => page.getByRole("button", { name: /^Ask the admin to update it: / });

	test("a Member sees the ask beside the usual two answers, and no Yes", async () => {
		const { root } = await open(serving(member(), {}));
		await waitForList(root);
		await expect.element(askButton()).toBeVisible();
		await expect.element(fineButtons().first()).toBeVisible();
		await expect.element(remindButtons().first()).toBeVisible();
		expect(page.getByRole("button", { name: /^Yes, update the recurring amount/ }).elements()).toHaveLength(
			0,
		);
		// The 44px target.
		expect(askButton().element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		expect(askButton().element().getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
	});

	test("one press asks once, says so in words, takes the button away and puts focus on that line", async () => {
		const state: { asked?: { byName: string; byYou: boolean } } = {};
		const calls: string[] = [];
		const ask: DataSource["askAdminToUpdateFlag"] = (flagId, requestId) => {
			calls.push(`${flagId}|${requestId}`);
			state.asked = { byName: "Morticia", byYou: true };
			return Promise.resolve({ kind: "done", flagId, repeat: false });
		};
		const { root } = await open(serving(member(), state, ask));
		await waitForList(root);
		await askButton().click();
		await expect
			.element(page.getByText("You asked the admin to update the recurring amount.").first())
			.toBeVisible();
		expect(calls).toHaveLength(1);
		expect(askButton().elements()).toHaveLength(0);
		await vi.waitFor(() => {
			expect(document.activeElement?.getAttribute("data-flag-ask")).toBe("flag-price-up-0a1b2c3d4e5");
		});
		// Nothing was answered: the flag is still there with its usual two answers.
		await expect.element(fineButtons().first()).toBeVisible();
		expect(root.querySelector("[role=status]")?.textContent).toContain("You asked the admin");
	});

	test("no duplicates: once the flag says it was asked there is no button to press again", async () => {
		const { root } = await open(serving(member(), { asked: { byName: "Morticia", byYou: true } }));
		await waitForList(root);
		expect(askButton().elements()).toHaveLength(0);
		await expect
			.element(page.getByText("You asked the admin to update the recurring amount.").first())
			.toBeVisible();
	});

	test("another Member's ask reads with their name, and gives this Member no button either", async () => {
		const { root } = await open(serving(member(), { asked: { byName: "Wednesday", byYou: false } }));
		await waitForList(root);
		expect(askButton().elements()).toHaveLength(0);
		await expect
			.element(page.getByText("Wednesday asked the admin to update the recurring amount.").first())
			.toBeVisible();
	});

	test("the admin reads who asked, with Yes and No, just this time; no ask button", async () => {
		const { root } = await open(serving(admin(), { asked: { byName: "Morticia", byYou: false } }));
		await waitForList(root);
		await expect
			.element(page.getByText("Morticia asked you to update the recurring amount.").first())
			.toBeVisible();
		await expect
			.element(page.getByRole("button", { name: /^Yes, update the recurring amount: / }))
			.toBeVisible();
		await expect.element(page.getByRole("button", { name: /^No, just this time: / })).toBeVisible();
		expect(askButton().elements()).toHaveLength(0);
	});

	test("the admin has no ask button before anyone asks", async () => {
		const { root } = await open(serving(admin(), {}));
		await waitForList(root);
		expect(askButton().elements()).toHaveLength(0);
		expect(root.querySelector(".flag-asked")).toBeNull();
	});

	test("an ask on a flag that is not a price flag is not offered", async () => {
		const source = member();
		const others: DataSource = {
			...source,
			flagsSnapshot: async () => {
				const view = await source.flagsSnapshot();
				return { ...view, flags: view.flags.filter((f) => f.rule !== "price-up") };
			},
		};
		const { root } = await open(others);
		await waitForList(root);
		expect(askButton().elements()).toHaveLength(0);
	});

	test("a failed ask says so, keeps the button, and pressing again sends the same request id", async () => {
		const ids: string[] = [];
		let fail = true;
		const ask: DataSource["askAdminToUpdateFlag"] = (flagId, requestId) => {
			ids.push(requestId);
			if (fail) return Promise.reject(new Error("offline"));
			return Promise.resolve({ kind: "done", flagId, repeat: false });
		};
		const { root } = await open(serving(member(), {}, ask));
		await waitForList(root);
		await askButton().click();
		await expect.element(page.getByRole("alert")).toBeVisible();
		expect(root.textContent).toContain("Couldn't ask the admin, so nothing was sent. Try again.");
		await expect.element(askButton()).toBeVisible();
		fail = false;
		await askButton().click();
		await vi.waitFor(() => {
			expect(ids).toHaveLength(2);
		});
		expect(ids[1]).toBe(ids[0]);
	});

	test("a flag the server no longer raises says so in words and writes nothing", async () => {
		const ask: DataSource["askAdminToUpdateFlag"] = () =>
			Promise.resolve({ kind: "unknown", message: "That flag isn't raised any more. Nothing was changed." });
		const { root } = await open(serving(member(), {}, ask));
		await waitForList(root);
		await askButton().click();
		await vi.waitFor(() => {
			expect(root.querySelector("[role=status]")?.textContent).toContain("isn't raised any more");
		});
		expect(root.querySelector(".flag-asked")).toBeNull();
	});

	test("under a Ledger line the Member asks the same way, and the line says it was asked", async () => {
		await page.viewport(414, 900);
		const state: { asked?: { byName: string; byYou: boolean } } = {};
		const ask: DataSource["askAdminToUpdateFlag"] = (flagId) => {
			state.asked = { byName: "Morticia", byYou: true };
			return Promise.resolve({ kind: "done", flagId, repeat: false });
		};
		const source: DataSource = {
			...serving(member(), state, ask),
			flagsSnapshot: async () => {
				const view = await serving(member(), state).flagsSnapshot();
				return {
					...view,
					flags: view.flags.map((f) => ({ ...f, subject: { ...f.subject, entryIds: ["line-1"] } })),
				};
			},
		};
		const flags = createFlagsController(source);
		// A page that draws line flags calls the focus hook once (the Ledger does).
		const Host = () => {
			useFlagFocus(flags);
			return (
				<FlagsContext.Provider value={flags}>
					<EntryFlag entryId="line-1" open />
				</FlagsContext.Provider>
			);
		};
		const root = mount(<Host />);
		void flags.start();
		await expect.element(askButton()).toBeVisible();
		await askButton().click();
		await expect
			.element(page.getByText("You asked the admin to update the recurring amount.").first())
			.toBeVisible();
		expect(askButton().elements()).toHaveLength(0);
		await vi.waitFor(() => {
			expect(document.activeElement?.getAttribute("data-flag-ask")).toBe("flag-price-up-0a1b2c3d4e5");
		});
		expect(root.querySelector(".flag-asked")).not.toBeNull();
	});

	test("the demo's Member can ask (one press) and the demo's admin starts with Morticia's ask", async () => {
		const live = member();
		const { root } = await open(live);
		await waitForList(root);
		await askButton().click();
		await expect
			.element(page.getByText("You asked the admin to update the recurring amount.").first())
			.toBeVisible();
		// A second press under the same flag writes nothing new.
		const flagId = (await live.flagsSnapshot()).flags.find((f) => f.rule === "price-up")?.id ?? "";
		expect(await live.askAdminToUpdateFlag(flagId, "second-press-0001")).toEqual({
			kind: "done",
			flagId,
			repeat: true,
		});
		const theirs = await admin().flagsSnapshot();
		expect(theirs.flags.find((f) => f.rule === "price-up")?.asked).toEqual({
			byName: "Morticia",
			byYou: false,
		});
	});
});

describe("a bill that probably ended asks whether to give it a last day (MR-390)", () => {
	/** A probably-ended flag for the first money-out item of the Recurring page, its three misses starting Sep 20. */
	const endedFlag = async (source: DataSource) => {
		const snapshot = await source.recurringSnapshot();
		const item = snapshot.items.find((i) => i.amountCents < 0 && i.paycheck === undefined);
		if (item === undefined) throw new Error("the mock Recurring page has no bill");
		const flag: FlagsView["flags"][number] = {
			id: "flag-probably-ended-0a1b2c3d4e5",
			rule: "probably-ended",
			severity: "low",
			title: "Probably ended?",
			chip: "Flag: probably ended?",
			reason: "The bill hasn't shown up the last 3 times it should have. It may have ended.",
			amountCents: item.amountCents,
			date: parseIsoDate("2026-11-20"),
			subject: { entryIds: [], recurringId: item.id },
			facts: {
				rule: "probably-ended",
				recurringId: item.id,
				amountCents: Math.abs(item.amountCents),
				cycles: 3,
				firstDueDate: parseIsoDate("2026-09-20"),
				firstScheduledDate: parseIsoDate("2026-09-20"),
				lastDueDate: parseIsoDate("2026-11-20"),
				daysSinceLast: 13,
			},
			name: item.name,
			hidden: false,
		};
		return { flag, item };
	};
	const withFlag = (
		source: DataSource,
		flag: FlagsView["flags"][number],
		gone: () => boolean,
	): DataSource => ({
		...source,
		flagsSnapshot: async () => ({
			...(await source.flagsSnapshot()),
			flags: gone() ? [] : [flag],
			moreCount: 0,
		}),
	});

	test("the admin sees Yes, it ended and No, it's still going; Yes gives the item its last day and says so", async () => {
		const source = admin();
		const { flag, item } = await endedFlag(source);
		let ended: string | undefined;
		const wrapped: DataSource = {
			...withFlag(source, flag, () => ended !== undefined),
			endRecurring: async (id, requestId, basis, on) => {
				const result = await source.endRecurring(id, requestId, basis, on);
				ended = on ?? "none";
				return result;
			},
		};
		const { root } = await open(wrapped);
		await waitForList(root);
		await expect.element(page.getByRole("button", { name: /^No, it's still going: / })).toBeVisible();
		const yes = page.getByRole("button", { name: /^Yes, it ended: / });
		await expect.element(yes).toBeVisible();
		expect(yes.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		await yes.click();
		// The day before the first one it missed.
		await vi.waitFor(() => {
			expect(ended).toBe("2026-09-19");
		});
		await expect.element(page.getByText(/now ends on .*Recurring page/).first()).toBeVisible();
		const after = (await source.recurringSnapshot()).items.find((i) => i.id === item.id);
		expect(after?.schedule.end).toBe("2026-09-19");
		await vi.waitFor(() => {
			expect(document.activeElement?.getAttribute("data-flag-rule")).toBe(flag.id);
		});
	});

	test("No, it's still going is the ordinary answer and leaves the item alone", async () => {
		const source = admin();
		const { flag, item } = await endedFlag(source);
		let dismissed = false;
		const wrapped: DataSource = {
			...withFlag(source, flag, () => dismissed),
			dismissFlag: async (id, requestId, until) => {
				dismissed = true;
				return source.dismissFlag(id, requestId, until);
			},
		};
		const { root } = await open(wrapped);
		await waitForList(root);
		await page.getByRole("button", { name: /^No, it's still going: / }).click();
		await vi.waitFor(() => {
			expect(dismissed).toBe(true);
		});
		const after = (await source.recurringSnapshot()).items.find((i) => i.id === item.id);
		expect(after?.schedule.end).toBe(item.schedule.end);
	});

	test("a Member has no Yes: the answers are the usual two", async () => {
		const { flag } = await endedFlag(admin());
		const { root } = await open(withFlag(createMockDataSource({ as: "member" }), flag, () => false));
		await waitForList(root);
		expect(page.getByRole("button", { name: /^Yes, it ended/ }).elements()).toHaveLength(0);
		expect(page.getByRole("button", { name: /^No, it's still going/ }).elements()).toHaveLength(0);
		await expect.element(fineButtons().first()).toBeVisible();
	});

	test("a refused End says why, keeps the flag and offers the answers again", async () => {
		const source = admin();
		const { flag } = await endedFlag(source);
		const wrapped: DataSource = {
			...withFlag(source, flag, () => false),
			endRecurring: () => Promise.resolve({ kind: "refused", message: "It can't end before it starts." }),
		};
		const { root } = await open(wrapped);
		await waitForList(root);
		await page.getByRole("button", { name: /^Yes, it ended: / }).click();
		await expect.element(page.getByRole("alert")).toBeVisible();
		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent("Couldn't give it a last day, so nothing changed. It can't end before it starts.");
		await expect.element(page.getByRole("button", { name: /^Yes, it ended: / })).toBeVisible();
	});

	test("an item that changed says so, ends nothing and reads the flags again", async () => {
		const source = admin();
		const { flag, item } = await endedFlag(source);
		let reads = 0;
		const wrapped: DataSource = {
			...withFlag(source, flag, () => false),
			flagsSnapshot: () => {
				reads += 1;
				return withFlag(source, flag, () => false).flagsSnapshot();
			},
			endRecurring: () => Promise.resolve({ kind: "stale", message: "That item changed." }),
		};
		const { root } = await open(wrapped);
		await waitForList(root);
		const before = reads;
		await page.getByRole("button", { name: /^Yes, it ended: / }).click();
		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent(
				"That recurring item changed or is gone, so nothing was saved. The flags were checked again.",
			);
		expect(reads).toBeGreaterThan(before);
		const after = (await source.recurringSnapshot()).items.find((i) => i.id === item.id);
		expect(after?.schedule.end).toBe(item.schedule.end);
	});

	test("an item that is gone from the Recurring page says so and ends nothing", async () => {
		const source = admin();
		const { flag } = await endedFlag(source);
		let ended = false;
		const wrapped: DataSource = {
			...withFlag(source, flag, () => false),
			recurringSnapshot: async () => ({ ...(await source.recurringSnapshot()), items: [] }),
			endRecurring: () => {
				ended = true;
				return source.endRecurring("x", "y", "z", null);
			},
		};
		const { root } = await open(wrapped);
		await waitForList(root);
		await page.getByRole("button", { name: /^Yes, it ended: / }).click();
		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent(
				"That recurring item changed or is gone, so nothing was saved. The flags were checked again.",
			);
		expect(ended).toBe(false);
	});
});
