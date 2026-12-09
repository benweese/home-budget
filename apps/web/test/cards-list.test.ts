import { cardsPage } from "@home-budget/core";
import { cardsSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { cardsList } from "../src/pages/cards/cards-list.ts";

const listFor = (
	scenario: Parameters<typeof cardsSnapshot>[0],
	show: "all" | "fixing" | "ended",
	options: { filter?: string; showEnded?: boolean } = {},
) => {
	const snapshot = cardsSnapshot(scenario);
	const page = cardsPage(snapshot, options);
	return { page, list: cardsList(page, show, snapshot.cards.length) };
};

describe("the list the Cards page draws", () => {
	it("draws core's rows and says core's count under Show: All", () => {
		const { list, page } = listFor("list", "all");
		expect(list.kind).toBe("rows");
		expect(list.rows).toEqual(page.rows);
		expect(list.rows.map((r) => r.last4)).toEqual(["1031", "1313"]);
		expect(list.countText).toBe("2 cards.");
		expect(list.searching).toBe(false);
	});

	it("narrows to the rows that need fixing and counts them against the open cards", () => {
		const { list, page } = listFor("problems", "fixing");
		expect(list.kind).toBe("rows");
		expect(list.rows.length).toBeGreaterThan(0);
		expect(list.rows.every((row) => row.problems.length > 0)).toBe(true);
		// 4 rows need fixing, one of them ended: against the open cards (the same base as "All"), 3 of 4.
		expect(list.rows).toHaveLength(4);
		expect(list.countText).toBe("Showing 3 of 4.");
		expect(listFor("problems", "all").list.countText).toBe("4 cards.");
		// The whole-table line is core's and is never narrowed.
		expect(page.problemText).toBe("4 need fixing.");
	});

	it("says none-fixing when the table has rows and none needs fixing", () => {
		const { list } = listFor("list", "fixing");
		expect(list.kind).toBe("none-fixing");
		expect(list.rows).toEqual([]);
		expect(list.countText).toBe("Showing 0 of 2.");
		expect(list.searching).toBe(false);
	});

	it("says none-fixing and searching when a search leaves rows and none of them needs fixing", () => {
		const { list } = listFor("list", "fixing", { filter: "1031" });
		expect(list.kind).toBe("none-fixing");
		expect(list.searching).toBe(true);
	});

	it("shows only the ended cards under Ended, counted against the ended ones", () => {
		const { list } = listFor("list", "ended", { showEnded: true });
		expect(list.kind).toBe("rows");
		expect(list.rows.map((r) => r.last4)).toEqual(["0666"]);
		expect(list.countText).toBe("Showing 1 of 1 ended card.");
		expect(list.searching).toBe(false);
	});

	it("says none-ended when a search finds no ended card, and that it is searching", () => {
		const { list } = listFor("list", "ended", { showEnded: true, filter: "1313" });
		expect(list.kind).toBe("none-ended");
		expect(list.countText).toBe("Showing 0 of 1 ended card.");
		expect(list.searching).toBe(true);
	});

	it("says none-ended when no card has ended", () => {
		const full = cardsSnapshot("list");
		const snapshot = { ...full, cards: full.cards.filter((card) => card.last4 !== "0666") };
		const page = cardsPage(snapshot, { showEnded: true });
		const list = cardsList(page, "ended", snapshot.cards.length);
		expect(list.kind).toBe("none-ended");
		expect(list.searching).toBe(false);
		expect(list.countText).toBe("Showing 0 of 0 ended cards.");
	});

	it("keeps core's empty and no-match states whatever Show says", () => {
		const empty = listFor("empty", "fixing");
		expect(empty.list.kind).toBe("empty");
		expect(empty.list.countText).toBe(empty.page.countText);
		const none = listFor("list", "ended", { filter: "zzzz" });
		expect(none.list.kind).toBe("no-match");
		expect(none.list.searching).toBe(true);
		expect(listFor("list", "all", { filter: "zzzz" }).list.kind).toBe("no-match");
	});

	it("is not searching when only the ended cards are hidden", () => {
		const { list } = listFor("list", "fixing");
		expect(list.searching).toBe(false);
	});

	it("keeps the ended cards that have a problem in the Needs fixing rows", () => {
		const snapshot = cardsSnapshot("problems");
		const ended = {
			id: "card-ended",
			last4: "9",
			owner: "gomez",
			to: snapshot.today,
			from: snapshot.today,
			notes: "",
		};
		const page = cardsPage({ ...snapshot, cards: [...snapshot.cards, ended] });
		const list = cardsList(page, "fixing", snapshot.cards.length + 1);
		expect(list.rows.some((r) => r.id === "card-ended")).toBe(true);
	});
});
