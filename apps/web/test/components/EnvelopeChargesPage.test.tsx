import {
	MINUS,
	parseIsoDate as d,
	type ForecastEntry,
	type LedgerEntryFacts,
	type LedgerSnapshot,
} from "@home-budget/core";
import { ledgerSnapshot } from "@home-budget/mocks";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { App } from "../../src/App.tsx";
import type { DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import {
	EnvelopeChargesBody,
	EnvelopeChargesPage,
} from "../../src/pages/envelope-charges/EnvelopeChargesPage.tsx";
import { navigate } from "../../src/router.ts";
import { mount } from "./render.tsx";

afterEach(async () => {
	history.replaceState(null, "", "/");
	await page.viewport(414, 800);
});

const NOW = new Date("2026-12-03T15:00:00Z");

/** The page for one envelope, as the admin or the member, in a mock state. `wrap` changes what the source does. */
async function open(
	envelopeId: string,
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
): Promise<HTMLElement> {
	await page.viewport(390, 844);
	return mount(
		<EnvelopeChargesPage
			source={wrap(createMockDataSource({ as: "admin", ...options }))}
			envelopeId={envelopeId}
		/>,
	);
}
const heading = (name: string) => page.getByRole("heading", { level: 1, name });

/** A snapshot with one more typed entry. */
function withLine(
	snapshot: LedgerSnapshot,
	line: ForecastEntry,
	facts: Omit<LedgerEntryFacts, "entryId" | "source" | "confirmed"> = {},
): LedgerSnapshot {
	return {
		...snapshot,
		ledger: { ...snapshot.ledger, entries: [...snapshot.ledger.entries, line] },
		entryFacts: [...snapshot.entryFacts, { entryId: line.id, source: "typed", confirmed: false, ...facts }],
	};
}
const charge = (
	id: string,
	date: string,
	cents: number,
	note: string,
	extra: Partial<ForecastEntry> = {},
) => ({
	id,
	date: d(date),
	amountCents: -cents,
	status: "charged" as const,
	note,
	parts: [{ envelopeId: "groceries", cents }],
	...extra,
});
const body = (snapshot: LedgerSnapshot, envelopeId = "groceries", at: Date = NOW) =>
	mount(
		<div class="envc">
			<EnvelopeChargesBody snapshot={snapshot} now={at} envelopeId={envelopeId} />
		</div>,
	);
const rowsOf = (root: HTMLElement): string[] =>
	[...root.querySelectorAll(".envc-line")].map((li) => li.textContent.replace(/\s+/g, " ").trim());

// ---------------------------------------------------------------------------------------------------------------
// The states

test("an envelope's charges: its name, the week, the lines counted, and the totals the card shows", async () => {
	const root = await open("groceries");
	await expect.element(heading("Groceries")).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: /This week/ })).toBeVisible();
	expect(root.querySelector(".envc-period")?.textContent).toBe("Tue Dec 1 to Mon Dec 7");
	expect(root.querySelector(".envc-left")?.textContent.trim()).toBe("$137.60 left");
	expect(rowsOf(root)).toEqual(["Tue Dec 1Graveside GrocerMorticiaPosted" + `Money out: ${MINUS}$87.40`]);
	expect(root.querySelector(".envc-figures")?.textContent).toContain("Set aside$225.00");
});

test("nothing counted: says so, and the week still has its buttons", async () => {
	const snapshot = ledgerSnapshot("gomez");
	const root = body(
		{
			...snapshot,
			ledger: { ...snapshot.ledger, entries: snapshot.ledger.entries.filter((e) => e.parts.length === 0) },
		},
		"groceries",
	);
	await expect.element(page.getByText("Nothing is counted against Groceries in this week.")).toBeVisible();
	expect(root.querySelectorAll(".envc-line")).toHaveLength(0);
	await expect.element(page.getByRole("button", { name: "Previous week" })).toBeVisible();
});

test("loading, then the page", async () => {
	let calls = 0;
	let release: (() => void) | undefined;
	const root = await open("groceries", {}, (source) => ({
		...source,
		ledgerSnapshot: () => {
			calls += 1;
			return new Promise((resolve) => {
				release = () => void source.ledgerSnapshot().then(resolve);
			});
		},
	}));
	await expect.element(page.getByText("Loading…")).toBeVisible();
	await expect.element(heading("Envelope")).toBeVisible();
	expect(root.querySelector(".envc-line")).toBeNull();
	await expect.poll(() => calls).toBe(1);
	release?.();
	await expect.element(heading("Groceries")).toBeVisible();
});

test("an error says so, with Try again, and trying again loads it", async () => {
	let fail = true;
	await open("groceries", {}, (source) => ({
		...source,
		ledgerSnapshot: () => (fail ? Promise.reject(new Error("down")) : source.ledgerSnapshot()),
	}));
	await expect.element(page.getByText("Couldn't load this envelope")).toBeVisible();
	fail = false;
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(heading("Groceries")).toBeVisible();
});

test("over budget: red, with the alert icon and the words", async () => {
	const root = await open("groceries", { scenario: "over" });
	await expect.element(page.getByText("$12.40 over")).toBeVisible();
	const left = root.querySelector(".envc-left");
	expect(left?.querySelector("svg")).not.toBeNull();
	expect(left?.classList.contains("envc-left--over")).toBe(true);
	expect(rowsOf(root).some((row) => row.includes("Cobweb Mart") && row.includes(`${MINUS}$150.00`))).toBe(
		true,
	);
});

test("an unknown envelope, an archived one: friendly not-found, no lines", async () => {
	for (const id of ["nope", "halloween", ""]) {
		const root = await open(id);
		await expect.element(heading("Envelope not found")).toBeVisible();
		await expect.element(page.getByText(/That envelope isn't here/)).toBeVisible();
		expect(root.querySelector(".envc-line")).toBeNull();
		await expect.element(page.getByRole("link", { name: "See all envelopes" })).toBeVisible();
		document.body.replaceChildren();
	}
});

test("another person's private envelope: totals only, no lines, and who made it", async () => {
	await page.viewport(390, 844);
	const root = mount(
		<EnvelopeChargesPage source={createMockDataSource({ as: "member" })} envelopeId="private-1" />,
	);
	await expect.element(heading("Private")).toBeVisible();
	await expect.element(page.getByText("$400.00 left")).toBeVisible();
	await expect.element(page.getByText(/Gomez made this envelope private/)).toBeVisible();
	expect(root.querySelector(".envc-line")).toBeNull();
	expect(page.getByRole("heading", { level: 2, name: "Counted" }).elements()).toHaveLength(0);
});

test("a fund: paid back as money in, with no sign; spent and given back as money out", async () => {
	const snapshot = withLine(
		withLine(
			ledgerSnapshot("gomez"),
			{
				id: "f-spend",
				date: d("2026-11-20"),
				amountCents: -6_400,
				status: "posted",
				note: "Fund gift",
				parts: [{ envelopeId: "fester", cents: 6_400 }],
			},
			{ ownerId: "gomez" },
		),
		{
			id: "f-back",
			date: d("2026-11-21"),
			amountCents: 10_000,
			status: "posted",
			note: "Fund paid back",
			parts: [{ envelopeId: "fester", cents: 10_000 }],
		},
		{ ownerId: "gomez" },
	);
	const root = body(snapshot, "fester");
	await expect.element(page.getByRole("heading", { level: 2, name: "Money in and out" })).toBeVisible();
	const text = rowsOf(root);
	expect(text.some((row) => row.includes("Money in: $100.00") && row.includes("Paid back"))).toBe(true);
	expect(text.some((row) => row.includes(`Money out: ${MINUS}$64.00`))).toBe(true);
	expect(root.querySelector(".envc-left")?.textContent.trim()).toBe("$186.00 left");
	const figures = [...root.querySelectorAll(".envc-figure")].map((f) =>
		f.textContent.replace(/\s+/g, " ").trim(),
	);
	expect(figures.map((f) => f.replace(/Money (in|out): /, ""))).toEqual([
		"Started with$250.00",
		`Spent${MINUS}$64.00`,
		"Given back$0.00",
		"Paid back$100.00",
		"Checking is ahead by$36.00",
	]);
	expect(root.querySelector(".envc-week")).toBeNull();
	expect(page.getByRole("button", { name: "Previous week" }).elements()).toHaveLength(0);
});

test("a refund on a weekly envelope and a line dated later are listed apart, each with why, and are not in the totals", async () => {
	const snapshot = withLine(
		withLine(
			ledgerSnapshot("gomez"),
			{
				id: "refund",
				date: d("2026-12-02"),
				amountCents: 1_500,
				status: "posted",
				note: "Grocer refund",
				parts: [{ envelopeId: "groceries", cents: 1_500 }],
			},
			{ ownerId: "gomez" },
		),
		charge("later", "2026-12-05", 2_000, "Planned run", { status: "planned" }),
	);
	const root = body(snapshot);
	await expect.element(page.getByRole("heading", { level: 2, name: "Not counted" })).toBeVisible();
	const apart = [...root.querySelectorAll(".envc-line--apart")].map((li) =>
		li.textContent.replace(/\s+/g, " "),
	);
	expect(apart).toHaveLength(2);
	expect(
		apart.some(
			(t) =>
				t.includes("Grocer refund") &&
				t.includes("Money in: $15.00") &&
				t.includes("a refund doesn't give a weekly envelope its money back"),
		),
	).toBe(true);
	expect(apart.some((t) => t.includes("Planned run") && t.includes("dated after today"))).toBe(true);
	expect(root.querySelector(".envc-left")?.textContent.trim()).toBe("$137.60 left");
	// Dashed outline: not counted is drawn differently as well as worded.
	expect(getComputedStyle(root.querySelector(".envc-line--apart") ?? document.body).borderStyle).toBe(
		"dashed",
	);
});

test("a rolled line counts in the week it was spent: this week leaves it out, last week has it with a note", async () => {
	const snapshot = withLine(
		ledgerSnapshot("gomez"),
		charge("rolled", "2026-12-01", 4_000, "Friday run", { spentOn: d("2026-11-30") }),
		{ ownerId: "gomez" },
	);
	const root = body(snapshot);
	expect(rowsOf(root).some((row) => row.includes("Friday run"))).toBe(false);
	await page.getByRole("button", { name: "Previous week" }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: /Last week/ })).toBeVisible();
	const line = rowsOf(root).find((row) => row.includes("Friday run"));
	expect(line).toContain("Mon Nov 30");
	expect(line).toContain("It counts on Mon Nov 30, the day it was spent. It now sits on Tue Dec 1.");
});

test("a Private line keeps its amount, day and owner but not its description", () => {
	const snapshot = withLine(
		ledgerSnapshot("morticia"),
		charge("secret", "2026-12-02", 4_500, "Secret gift"),
		{ ownerId: "gomez", privateBy: "gomez" },
	);
	// The Worker withholds the note before the snapshot leaves it; the page shows what it is given, and core masks by the facts too.
	const root = body(snapshot);
	const line = rowsOf(root).find((row) => row.includes("Private transaction"));
	expect(line).toContain(`${MINUS}$45.00`);
	expect(line).toContain("Gomez");
	expect(rowsOf(root).some((row) => row.includes("Secret gift"))).toBe(false);
});

// ---------------------------------------------------------------------------------------------------------------
// Money display: the sign carries the meaning, the colour is the second signal

test("money out is red with a real minus sign; money in is green with none", () => {
	const fund = body(
		withLine(
			ledgerSnapshot("gomez"),
			{
				id: "f-back",
				date: d("2026-11-21"),
				amountCents: 25_000,
				status: "posted",
				note: "Fund paid back",
				parts: [{ envelopeId: "fester", cents: 25_000 }],
			},
			{ ownerId: "gomez" },
		),
		"fester",
	);
	const inAmount = fund.querySelector(".envc-line .envc-money--in");
	expect(inAmount?.textContent).toContain("$250.00");
	expect(inAmount?.textContent).not.toMatch(/[+−-]/);
	const out = body(ledgerSnapshot("gomez"));
	const outAmount = [...out.querySelectorAll(".envc-line .envc-money--out")].at(0);
	expect(outAmount?.textContent).toContain(`${MINUS}$87.40`);
	expect(outAmount?.textContent).not.toContain("-");
	const probe = (cls: string, token: string): string => {
		const el = document.createElement("span");
		el.style.color = `var(${token})`;
		document.body.append(el);
		const wanted = getComputedStyle(el).color;
		el.remove();
		return cls === "" ? wanted : wanted;
	};
	expect(getComputedStyle(outAmount ?? document.body).color).toBe(probe("", "--hb-color-bad"));
	expect(getComputedStyle(inAmount ?? document.body).color).toBe(probe("", "--hb-color-good"));
});

// ---------------------------------------------------------------------------------------------------------------
// The week buttons

test("Previous week and Next week step between weeks; at this week Next says why it can't", async () => {
	const root = await open("groceries");
	await expect.element(heading("Groceries")).toBeVisible();
	const prev = page.getByRole("button", { name: "Previous week" });
	const next = page.getByRole("button", { name: "Next week" });
	await expect.element(next).toHaveAttribute("aria-disabled", "true");
	await expect.element(page.getByText("This is the latest week.")).toBeVisible();
	await prev.click();
	await expect.element(page.getByRole("heading", { level: 2, name: /Last week/ })).toBeVisible();
	expect(root.querySelector(".envc-period")?.textContent).toBe("Tue Nov 24 to Mon Nov 30");
	await expect.element(next).not.toHaveAttribute("aria-disabled");
	// A live line says where it went, and focus stays on the button that was pressed.
	expect(root.querySelector("[role=status]")?.textContent).toBe("Tue Nov 24 to Mon Nov 30");
	expect(document.activeElement?.textContent).toBe("Previous week");
	await next.click();
	await expect.element(page.getByRole("heading", { level: 2, name: /This week/ })).toBeVisible();
});

test("the keyboard does the same: Tab to a week button, Enter", async () => {
	await open("groceries");
	await expect.element(heading("Groceries")).toBeVisible();
	await userEvent.tab();
	expect(document.activeElement?.textContent).toBe("Previous week");
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByRole("heading", { level: 2, name: /Last week/ })).toBeVisible();
});

test("going back stops where the page's data stops, and says why", async () => {
	await open("groceries");
	await expect.element(heading("Groceries")).toBeVisible();
	const prev = page.getByRole("button", { name: "Previous week" });
	for (let i = 0; i < 12; i += 1) {
		if (prev.element().getAttribute("aria-disabled") === "true") break;
		await prev.click();
	}
	await expect.element(prev).toHaveAttribute("aria-disabled", "true");
	await expect.element(page.getByText("Older weeks aren't loaded on this page.")).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// Reaching it: the address, the cards, the keyboard

function shell(path: string, search = "?as=admin"): HTMLElement {
	history.replaceState(null, "", `${path}${search}`);
	navigate(path, { replace: true });
	return mount(<App />);
}

test("/envelopes/<id> is the page, titled as one, and is not in the menu", async () => {
	const root = shell("/envelopes/groceries");
	await expect.element(heading("Groceries")).toBeVisible();
	await expect.poll(() => document.title).toBe("Envelope charges – Budget Bob");
	await expect.poll(() => root.querySelector(".site-person button") !== null).toBe(true);
	await page.getByRole("button", { name: "Menu", exact: true }).click();
	const links = [...root.querySelectorAll("nav[aria-label='Switch page'] a")].map((a) => a.textContent);
	expect(links).not.toContain("Envelope charges");
	expect(links).toContain("Envelopes");
});

test("a broken or wrong address is the not-found page, never a crash", async () => {
	shell("/envelopes/%E0%A4%A");
	await expect.element(heading("Envelope not found")).toBeVisible();
	document.body.replaceChildren();
	shell("/envelopes/groceries/extra");
	await expect.element(heading("Page not found")).toBeVisible();
});

test("the Envelopes page itself is still its own page", async () => {
	shell("/envelopes");
	await expect.element(page.getByRole("heading", { level: 1, name: "Envelopes" })).toBeVisible();
});

/** The envelopes load folded on a phone: press the toggle on Partner's page (if it is there) so the cards can be reached. */
async function openEnvelopeCards() {
	const toggle = page.getByRole("button", { name: "Envelopes this week" });
	await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
	await toggle.click();
	await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
}

test("an envelope card on Partner's page is a link to it: click, and Enter from the keyboard", async () => {
	shell("/spend");
	await openEnvelopeCards();
	const link = page.getByRole("link", { name: /^Groceries.*see the charges$/ });
	await expect.element(link).toBeVisible();
	expect(link.element().getAttribute("href")).toBe("/envelopes/groceries?as=admin");
	await link.click();
	await expect.element(heading("Groceries")).toBeVisible();
	expect(location.pathname).toBe("/envelopes/groceries");
	expect(location.search).toBe("?as=admin");
});

test("keyboard: Tab onto the card's link and Enter opens it, focus lands on the page's main", async () => {
	shell("/spend");
	await openEnvelopeCards();
	const link = page.getByRole("link", { name: /^Groceries.*see the charges$/ });
	await expect.element(link).toBeVisible();
	link.element().focus();
	await userEvent.keyboard("{Enter}");
	await expect.element(heading("Groceries")).toBeVisible();
	expect(document.activeElement?.id).toBe("main");
});

// ---------------------------------------------------------------------------------------------------------------
// Fits the screen

test("a phone at large text: nothing runs off the side", async () => {
	await page.viewport(320, 700);
	document.documentElement.style.fontSize = "200%";
	try {
		const root = body(ledgerSnapshot("gomez"), "shopping");
		await expect.element(page.getByRole("heading", { level: 1, name: "Shopping" })).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		for (const li of root.querySelectorAll(".envc-line")) {
			expect(li.scrollWidth).toBeLessThanOrEqual(li.clientWidth + 1);
		}
	} finally {
		document.documentElement.style.fontSize = "";
	}
});

test("a line is one row from 40rem and a stack under it", async () => {
	await page.viewport(1280, 800);
	const wide = body(ledgerSnapshot("gomez"), "shopping");
	await expect.element(page.getByRole("heading", { level: 1, name: "Shopping" })).toBeVisible();
	const cells = [...(wide.querySelector(".envc-line")?.children ?? [])].filter(
		(c) => !c.matches(".envc-who:empty, .envc-notes"),
	);
	const day = cells.at(0)?.getBoundingClientRect();
	// One row: every cell starts above where the first one ends (their baselines line up, so their tops can differ a little).
	for (const cell of cells) expect(cell.getBoundingClientRect().top).toBeLessThan(day?.bottom ?? 0);
	wide.remove();
	await page.viewport(390, 800);
	const narrow = body(ledgerSnapshot("gomez"), "shopping");
	await expect.element(page.getByRole("heading", { level: 1, name: "Shopping" })).toBeVisible();
	const dayTop = narrow.querySelector(".envc-line .envc-day")?.getBoundingClientRect().top ?? 0;
	const nameTop = narrow.querySelector(".envc-line .envc-name")?.getBoundingClientRect().top ?? 0;
	expect(dayTop).toBeGreaterThan(nameTop);
});

test("the week buttons are 44px targets", async () => {
	await open("groceries");
	await expect.element(heading("Groceries")).toBeVisible();
	for (const button of document.querySelectorAll(".envc button")) {
		const box = button.getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(44);
		expect(box.width).toBeGreaterThanOrEqual(44);
	}
});

// ---------------------------------------------------------------------------------------------------------------
// A fund's correction of what is left (MR-138)

/** The mock ledger with a correction on the fund: $50.00 taken off what is left, on Nov 22. */
function withCorrection(snapshot: LedgerSnapshot): LedgerSnapshot {
	return {
		...snapshot,
		ledger: {
			...snapshot.ledger,
			envelopes: snapshot.ledger.envelopes.map((e) =>
				e.id === "fester"
					? {
							...e,
							corrections: [
								{ id: "fcor-1", date: d("2026-11-22"), cents: 5_000, note: "Mis-typed a move", by: "gomez" },
							],
						}
					: e,
			),
		},
	};
}

test("a fund's correction is a line of its own with a Corrected figure, and only the admin's page offers Undo", async () => {
	const corrected = withCorrection(ledgerSnapshot("gomez"));
	const root = body(corrected, "fester");
	await expect.element(page.getByText("Correction: Mis-typed a move")).toBeVisible();
	const text = rowsOf(root);
	expect(
		text.some(
			(row) => row.includes("Correction: Mis-typed a move") && row.includes(`Money out: ${MINUS}$50.00`),
		),
	).toBe(true);
	const figures = [...root.querySelectorAll(".envc-figure")].map((f) =>
		f.textContent
			.replace(/\s+/g, " ")
			.trim()
			.replace(/Money (in|out): /, ""),
	);
	expect(figures).toContain(`Corrected${MINUS}$50.00`);
	expect(page.getByRole("button", { name: /^Undo/ }).elements()).toHaveLength(0);
});

test("Undo on a correction line asks the source once, says what it did and reads the page again", async () => {
	let corrected = true;
	const asked: string[] = [];
	await open("fester", {}, (source) => ({
		...source,
		ledgerSnapshot: async () => {
			const snapshot = await source.ledgerSnapshot();
			return corrected ? withCorrection(snapshot) : snapshot;
		},
		undoFundCorrection: (id, correctionId, undoBody) => {
			asked.push(`${id}|${correctionId}|${undoBody.requestId === "" ? "no id" : "id"}`);
			corrected = false;
			return Promise.resolve({ kind: "undone", message: "The correction is undone." });
		},
	}));
	await expect.element(page.getByText("Correction: Mis-typed a move")).toBeVisible();
	await userEvent.click(
		page.getByRole("button", { name: "Undo Correction: Mis-typed a move on Sun Nov 22" }),
	);
	await expect.element(page.getByText("The correction is undone.")).toBeVisible();
	await expect.poll(() => page.getByText("Correction: Mis-typed a move").elements().length).toBe(0);
	expect(asked).toEqual(["fester|fcor-1|id"]);
});

test("a member's page has no Undo even when a correction is there", async () => {
	await open("fester", { as: "member" }, (source) => ({
		...source,
		ledgerSnapshot: async () => withCorrection(await source.ledgerSnapshot()),
	}));
	await expect.element(page.getByText("Correction: Mis-typed a move")).toBeVisible();
	expect(page.getByRole("button", { name: /^Undo/ }).elements()).toHaveLength(0);
});
