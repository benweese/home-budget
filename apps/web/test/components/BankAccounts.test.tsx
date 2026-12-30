import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { bankAccountsView, NO_BANK_ACCOUNTS, type BankAccountFacts } from "@home-budget/core";
import { AccountTiles, AccountTrouble } from "../../src/pages/reconcile/BankAccounts.tsx";
import { mount } from "./render.tsx";

// The Bank page's connected accounts: the tiles and the accounts in trouble, in every state.

const account = (over: Partial<BankAccountFacts> = {}): BankAccountFacts => ({
	id: "a",
	name: "Checking",
	institution: "Nevermore Credit Union",
	last4: "1101",
	balanceCents: 421_863,
	balanceAt: "2026-12-29T09:00:00Z",
	state: "ok",
	stuckSince: null,
	...over,
});
const FINE = [
	account(),
	account({ id: "s", name: "Savings", last4: "7702", balanceCents: 840_000 }),
	account({ id: "r", name: "Retirement", last4: null, balanceCents: 62_310_000 }),
];
const TROUBLE = [
	account({
		id: "card",
		name: "Raven card",
		institution: "Crypt Bank",
		last4: "4404",
		balanceCents: -61_240,
		state: "needs-login",
		stuckSince: "2026-12-23T09:00:00Z",
	}),
	account({
		id: "col",
		name: "College fund",
		balanceAt: "2026-12-23T09:00:00Z",
		state: "stuck",
		stuckSince: "2026-12-23T09:00:00Z",
	}),
	...FINE,
];

function show(accounts: readonly BankAccountFacts[], pullFailed = false) {
	const bank = bankAccountsView(accounts, {
		now: new Date("2026-12-29T15:00:00Z"),
		timeZone: "America/Chicago",
		mode: "live",
		pullFailed,
	});
	return mount(
		<main>
			<AccountTiles bank={bank} />
			<AccountTrouble bank={bank} />
		</main>,
	);
}
const tiles = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(".bank-tile")];

test("all fine: a tile for each account with its balance, date and status, and no trouble section", () => {
	const root = show(FINE);
	expect(tiles(root)).toHaveLength(3);
	const first = tiles(root).at(0)?.textContent ?? "";
	expect(first).toContain("Checking");
	expect(first).toContain("ending 1101");
	expect(first).toContain("$4,218.63");
	expect(first).toContain("Up to date");
	expect(first).toContain("As of today, 3:00 AM");
	expect(tiles(root).at(2)?.textContent).not.toContain("ending");
	expect(root.textContent).toContain("All 3 are up to date.");
	expect(root.querySelector(".bank-trouble")).toBeNull();
	expect(root.querySelector("a")).toBeNull();
});

test("money owed wears the minus and says it", () => {
	const root = show(TROUBLE);
	const card = tiles(root).at(0)?.querySelector(".hb-money--out");
	expect(card?.textContent).toBe("−minus $612.40");
});

test("in trouble: the tile says so in words, and the section below says what to do", async () => {
	const root = show(TROUBLE);
	expect(tiles(root).at(0)?.textContent).toContain("Needs a new login");
	expect(tiles(root).at(1)?.textContent).toContain("Stopped updating");
	const headings = [...root.querySelectorAll("h2, h3")].map((h) => h.textContent);
	expect(headings).toEqual([
		"Accounts",
		"Accounts in trouble",
		"Raven card ··4404ending 4404",
		"College fund ··1101ending 1101",
	]);
	expect([...root.querySelectorAll("ol li")].map((li) => li.textContent)).toEqual([
		"Open SimpleFIN Bridge.",
		"Sign in to Crypt Bank again.",
		"Come back and press Pull now.",
	]);
	const links = page.getByRole("link", { name: "Open SimpleFIN Bridge (opens in a new tab)" });
	await expect.element(links.first()).toHaveAttribute("href", "https://beta-bridge.simplefin.org/");
	await expect.element(links.first()).toHaveAttribute("rel", "noreferrer");
	for (const link of root.querySelectorAll("a")) {
		expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	}
});

test("a failed pull: every healthy tile says it was not checked", () => {
	const root = show(FINE, true);
	expect(tiles(root).map((t) => t.textContent.includes("Not checked"))).toEqual([true, true, true]);
	expect(root.textContent).toContain("None checked this time.");
});

test("no accounts yet: says so, with no tiles", () => {
	const root = show([]);
	expect(root.textContent).toContain(NO_BANK_ACCOUNTS);
	expect(root.querySelector("ul")).toBeNull();
});

test("two tiles across on a 402px phone, one at 300% on 320px, figures whole and no sideways scroll", async () => {
	for (const [width, fontPx, across] of [
		[402, 17, 2],
		[402, 32, 1],
		[320, 48, 1],
	] as const) {
		await page.viewport(width, 874);
		document.documentElement.style.setProperty("font-size", `${String(fontPx)}px`, "important");
		const root = show(TROUBLE);
		try {
			const tops = tiles(root).map((t) => Math.round(t.getBoundingClientRect().top));
			expect(tops.filter((top) => top === tops.at(0))).toHaveLength(across);
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
			for (const figure of root.querySelectorAll<HTMLElement>(".bank-balance .hb-money")) {
				// The minus and the digits are two boxes on the same line: one top, never two.
				expect(new Set([...figure.getClientRects()].map((r) => Math.round(r.top))).size).toBe(1);
			}
		} finally {
			document.documentElement.style.removeProperty("font-size");
			root.remove();
		}
	}
});
