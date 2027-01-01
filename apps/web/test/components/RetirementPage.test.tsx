import { BANK_LINES_WORDS as BANK } from "../../src/components/BankLines.tsx";
import { afterEach, describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { RetirementPage } from "../../src/pages/retirement/RetirementPage.tsx";
import { RETIREMENT_WORDS as W } from "../../src/pages/retirement/retirement-words.ts";
import { RetirementRoute } from "../../src/routes.tsx";
import { mount, spokenText, unmountAll } from "./render.tsx";

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

/** The page as `as`, in a mock state. `wrap` changes what the source does. */
async function open(
	options: MockOptions = {},
	as: Role = "admin",
	width = 402,
	wrap: (source: DataSource) => DataSource = (s) => s,
) {
	await page.viewport(width, 874);
	const mock = createMockDataSource({ ...options, as });
	const root = mount(<RetirementPage source={wrap(mock)} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.assumptionsHeading })).toBeVisible();
	return { root, source: mock };
}

const button = (name: string) => page.getByRole("button", { name, exact: true });
const slider = (name: string) => page.getByRole("slider", { name: W.sliderLabel(name) });
const section = (root: HTMLElement, id: string): HTMLElement => {
	const found = root.querySelector<HTMLElement>(`[data-person="${id}"]`);
	if (found === null) throw new Error(`no section for ${id}`);
	return found;
};
const headline = (root: HTMLElement, id: string) =>
	spokenText(section(root, id).querySelector(".retirement-headline") ?? root);

describe("states", () => {
	test("loading, then an error with Try again that reads it again", async () => {
		let tries = 0;
		const source = createMockDataSource({ as: "admin" });
		mount(
			<RetirementPage
				source={{
					...source,
					retirement: () => {
						tries += 1;
						return tries === 1 ? Promise.reject(new DataSourceError("Down.")) : source.retirement();
					},
				}}
			/>,
		);
		await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
		await page.getByRole("button", { name: "Try again" }).click();
		await expect.element(page.getByRole("heading", { level: 2, name: "Gomez" })).toBeVisible();
		expect(tries).toBe(2);
	});

	test("the route says Loading until the data source is ready, and has one h1", async () => {
		const root = mount(<RetirementRoute load={() => new Promise<DataSource>(() => undefined)} />);
		await expect.element(page.getByText("Loading…")).toBeVisible();
		expect(root.querySelectorAll("h1")).toHaveLength(1);
	});

	test("nothing entered: the admin is told what to add, and no figure is a made-up zero", async () => {
		const { root } = await open({ retirement: "empty" });
		await expect.element(page.getByRole("heading", { level: 2, name: W.emptyTitle })).toBeVisible();
		await expect.element(page.getByText(W.emptyAdmin)).toBeVisible();
		expect(root.textContent).not.toContain("$0.00");
		expect(root.querySelector(".retirement-headline")).toBeNull();
		await expect.element(button(W.addAccount("Gomez"))).toBeVisible();
	});

	test("nothing entered, as a Member: the Member's words and no button", async () => {
		const { root } = await open({ retirement: "empty" }, "member");
		await expect.element(page.getByText(W.emptyMember)).toBeVisible();
		expect(root.querySelectorAll("button")).toHaveLength(0);
		expect(root.textContent).not.toContain("$0.00");
	});

	test("filled: a range for each person and the two together, in today's dollars, and not advice", async () => {
		const { root } = await open();
		expect(headline(root, "gomez")).toMatch(/^\$[\d,]+\.\d\d to \$[\d,]+\.\d\d a month$/);
		expect(headline(root, "morticia")).toMatch(/^\$[\d,]+\.\d\d to \$[\d,]+\.\d\d a month$/);
		const together = page.getByRole("region", { name: W.householdHeading });
		expect(spokenText(together.element())).toContain("$6,658.68 to $9,888.54 a month");
		expect(spokenText(together.element())).toContain("Assumes both have retired");
		await expect.element(page.getByText(W.intro)).toBeVisible();
		await expect.element(page.getByText(W.notAdvice)).toBeVisible();
		await expect
			.element(page.getByRole("link", { name: W.trusteesLink }))
			.toHaveAttribute("href", "https://www.ssa.gov/oact/tr/2026/II_A_highlights.html");
		await expect.element(page.getByText(W.startingFigures)).toBeVisible();
		await expect
			.element(page.getByRole("link", { name: W.returnsLink }))
			.toHaveAttribute("href", expect.stringContaining("am.jpmorgan.com"));
		await expect
			.element(page.getByRole("link", { name: W.withdrawalLink }))
			.toHaveAttribute("href", expect.stringContaining("morningstar.com"));
		expect(root.textContent).toContain("claiming at 65");
		expect(root.textContent).toContain("Sample 403(b)");
	});

	test("a Member reads it all and can change nothing but their own view of a slider", async () => {
		const { root } = await open({}, "member");
		await expect.element(page.getByText(W.memberNote)).toBeVisible();
		expect(root.querySelectorAll("button")).toHaveLength(0);
		expect(root.textContent).not.toContain("0042");
		expect(root.textContent).not.toContain(W.lastFourTerm);
		const before = headline(root, "gomez");
		await slider("Gomez").fill("70");
		await expect.poll(() => headline(root, "gomez")).not.toBe(before);
		expect(root.querySelectorAll("button")).toHaveLength(0);
	});

	test("the January reminder shows to the admin and not to a Member", async () => {
		await open({ retirement: "due" });
		await expect.element(page.getByText("Pull Social Security estimates from ssa.gov")).toBeVisible();
		unmountAll();
		const member = await open({ retirement: "due" }, "member");
		expect(member.root.textContent).not.toContain("Pull Social Security estimates");
	});

	test("over a limit, and a stale balance, are said in words", async () => {
		const over = await open({ retirement: "over" });
		expect(over.root.textContent).toMatch(/Gomez's own 401\(k\) and 403\(b\) money comes to/);
		unmountAll();
		const stale = await open({ retirement: "stale" });
		expect(stale.root.textContent).toContain("Update this month's balance");
	});
});

describe("the sliders", () => {
	test("is a native range from 55 to 70 that says the age and month, and moves the figures without saving", async () => {
		let saves = 0;
		const { root } = await open({}, "admin", 402, (s) => ({
			...s,
			saveRetirementProfile: (id, body) => {
				saves += 1;
				return s.saveRetirementProfile(id, body);
			},
		}));
		const input = slider("Gomez");
		await expect.element(input).toHaveAttribute("min", "55");
		await expect.element(input).toHaveAttribute("max", "70");
		await expect.element(input).toHaveAttribute("aria-valuetext", "65 years old, April 2043");
		const before = headline(root, "gomez");
		(input.element() as HTMLInputElement).focus();
		await userEvent.keyboard("{ArrowRight}");
		await expect.element(input).toHaveAttribute("aria-valuetext", "66 years old, April 2044");
		expect(headline(root, "gomez")).not.toBe(before);
		expect(saves).toBe(0);
		await expect.element(page.getByText(W.targetNote(65))).toBeVisible();
		await button(W.saveTarget("Gomez", 66)).click();
		await expect.element(page.getByText("Saved.")).toBeVisible();
		await expect.element(page.getByText(W.targetNote(65))).not.toBeInTheDocument();
		expect(saves).toBe(1);
	});
});

describe("the forms", () => {
	test("adding an account: focus to the form, every mistake on its field with a summary, then saved", async () => {
		const { root } = await open();
		await button(W.addAccount("Morticia")).click();
		const heading = page.getByRole("heading", { level: 2, name: W.accountNewHeading("Morticia") });
		await expect.element(heading).toHaveFocus();
		await page.getByLabelText(W.ownPercent).fill("lots");
		await button(W.save).click();
		await expect.element(page.getByLabelText(W.accountName)).toHaveFocus();
		await expect.element(page.getByLabelText(W.accountName)).toHaveAttribute("aria-invalid", "true");
		expect(root.querySelector(".hb-error-summary")?.querySelectorAll("li")).toHaveLength(2);
		await page.getByLabelText(W.accountName).fill("Test IRA");
		await page.getByLabelText(W.kind).selectOptions("IRA");
		expect(page.getByLabelText(W.ownPercent).query()).toBeNull();
		await page.getByLabelText(W.own).fill("100");
		await page.getByLabelText(W.balanceOptional).fill("2500");
		await button(W.save).click();
		await expect.element(page.getByRole("heading", { level: 4, name: "Test IRA" })).toBeVisible();
		await expect.element(page.getByText("Saved.")).toBeVisible();
	});

	test("cancel puts focus back on the button that opened the form", async () => {
		await open();
		await button(W.setBirthMonth("Gomez")).click();
		await expect.element(page.getByLabelText(W.year)).toHaveValue("1978");
		await button(W.cancel).click();
		await expect.element(button(W.setBirthMonth("Gomez"))).toHaveFocus();
	});

	test("this month's balance replaces the figure and says where it came from", async () => {
		const { root } = await open();
		await button(`${W.addBalance}: Sample 401(k)`).click();
		await page.getByLabelText(W.balance).fill("130000");
		await button(W.save).click();
		await expect.element(page.getByText("Saved.")).toBeVisible();
		expect(root.textContent).toContain("$130,000.00");
		expect(root.textContent).toContain("typed in");
	});

	test("the estimate and assumptions forms save", async () => {
		const { root } = await open({ retirement: "due" });
		await button(W.enterEstimate("Morticia")).click();
		await expect.element(page.getByLabelText(W.at62)).toHaveValue("");
		await page.getByLabelText(W.at62).fill("1500");
		await page.getByLabelText(W.at67).fill("2100");
		await page.getByLabelText(W.at70).fill("2600");
		await button(W.save).click();
		await expect.element(page.getByText("Saved.")).toBeVisible();
		await button(W.changeAssumptions).click();
		await page.getByLabelText(W.growth).fill("4");
		await button(W.save).click();
		await expect.poll(() => root.textContent).toContain("Growth after inflation: 4%");
	});

	test("Remove asks first, Keep it leaves it, and the yes removes it", async () => {
		const { root } = await open();
		await button(`${W.remove} Example IRA`).click();
		await expect.element(button(W.removeKeep)).toHaveFocus();
		await button(W.removeKeep).click();
		await expect.element(button(`${W.remove} Example IRA`)).toHaveFocus();
		await button(`${W.remove} Example IRA`).click();
		await button(W.removeYes("Example IRA")).click();
		await expect.element(page.getByText("Removed.")).toBeVisible();
		expect(root.textContent).not.toContain("Example IRA");
	});

	test("a failed save keeps what was typed and says so", async () => {
		await open({}, "admin", 402, (s) => ({
			...s,
			saveRetirementBalance: () => Promise.reject(new DataSourceError("Down.")),
		}));
		await button(`${W.addBalance}: Example IRA`).click();
		await page.getByLabelText(W.balance).fill("7");
		await button(W.save).click();
		await expect.element(page.getByText("Down.")).toBeVisible();
		await expect.element(page.getByLabelText(W.balance)).toHaveValue("7");
	});
});

describe("layout", () => {
	const sideways = (el: HTMLElement) => el.scrollWidth - el.clientWidth;

	test("every control is 44px tall or more", async () => {
		const { root } = await open();
		for (const el of root.querySelectorAll("button, input[type=range]")) {
			expect(el.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		}
	});

	for (const width of [320, 402]) {
		for (const size of ["100%", "200%", "300%"]) {
			test(`at ${size} text on a ${String(width)}px phone nothing scrolls sideways, on the page or in a form`, async () => {
				document.documentElement.style.setProperty("font-size", size, "important");
				const { root } = await open({ retirement: "over" }, "admin", width);
				expect(sideways(root)).toBeLessThanOrEqual(0);
				await button(`${W.remove} Example IRA`).click();
				expect(sideways(root)).toBeLessThanOrEqual(0);
				await button(W.removeKeep).click();
				await button(W.addAccount("Gomez")).click();
				await button(W.save).click();
				expect(sideways(root)).toBeLessThanOrEqual(0);
			});
		}
	}
});

describe("deposits read from the bank", () => {
	test("the admin sees what goes in, the percents and salary, and the lines behind a fold", async () => {
		const { root } = await open({}, "admin", 320);
		const text = spokenText(section(root, "gomez"));
		expect(text).toContain("$1,200.00 a month, by the bank's deposits");
		expect(text).toContain("Worked out from the bank's deposits, September 2026 to November 2026.");
		expect(text).toContain("6% of pay");
		expect(text).toContain("$180,000.00 a year");
		const fold = root.querySelector<HTMLDetailsElement>(".bank-lines");
		expect(fold?.open).toBe(false);
		// The fold's name ends with its account's, so a screen reader's list of them can be told apart.
		await page.getByText(`${BANK.title(6)}, Sample 401(k)`).click();
		expect(fold?.open).toBe(true);
		await expect.element(page.getByText("Employer match").first()).toBeVisible();
		await expect.element(page.getByText(BANK.counted).first()).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
	});

	test("a Member sees the figure and where it is from, not the salary or a bank line", async () => {
		const { root } = await open({}, "member");
		expect(root.textContent).toContain("by the bank's deposits");
		expect(root.textContent).not.toContain("180,000.00 a year");
		expect(root.querySelector(".bank-lines")).toBeNull();
		expect(root.textContent).not.toContain(W.salaryTerm);
	});

	test("a workplace plan's monthly money comes from the typed percents and salary", async () => {
		const { root } = await open();
		await button(W.addAccount("Morticia")).click();
		await page.getByLabelText(W.accountName).fill("Test 401(k)");
		await page.getByLabelText(W.ownPercent).fill("9");
		await page.getByLabelText(W.employerPercent).fill("3");
		await button(W.save).click();
		await expect.element(page.getByRole("heading", { level: 4, name: "Test 401(k)" })).toBeVisible();
		const card = (): string => {
			const found = [...root.querySelectorAll<HTMLElement>(".retirement-account")].find(
				(el) => el.querySelector("h4")?.textContent === "Test 401(k)",
			);
			return spokenText(found ?? root);
		};
		expect(card()).toContain("9% of pay");
		expect(card()).toContain("the salary isn't entered");
		expect(card()).not.toContain("$0.00");
		await button(`${W.change} Test 401(k)`).click();
		await page.getByLabelText(W.employerPercent).fill("");
		await button(W.save).click();
		await expect.poll(card).not.toContain(W.employerTerm);
		await button(`${W.change} Test 401(k)`).click();
		await page.getByLabelText(W.employerPercent).fill("3");
		await page.getByLabelText(W.salary).fill("100000");
		await button(W.save).click();
		await expect.poll(card).toContain("9% of pay, $750.00 a month");
		expect(card()).toContain("3% of pay, $250.00 a month");
		expect(card()).not.toContain("isn't entered");
	});

	test("the account form holds the percents and salary for a workplace plan only", async () => {
		await open();
		await page.getByRole("button", { name: `${W.change} Sample 401(k)`, exact: true }).click();
		await expect.element(page.getByLabelText(W.salary)).toHaveValue("180000.00");
		await page.getByLabelText(W.salary).fill("190000");
		await button(W.save).click();
		await expect.element(page.getByText("Saved.")).toBeVisible();
		await page.getByRole("button", { name: `${W.change} Example IRA`, exact: true }).click();
		await expect.element(page.getByLabelText(W.accountName)).toBeVisible();
		expect(page.getByLabelText(W.salary).elements()).toHaveLength(0);
	});
});
