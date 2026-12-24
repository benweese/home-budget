import { parseIsoDate, RECEIPT_GIFT_WORDS } from "@home-budget/core";
import type { ReceiptGiftsBody, ReceiptGiftsSaveResult } from "@home-budget/core/wire";
import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createReceiptsController } from "../src/pages/receipts/receipts-controller.ts";
import { RECEIPTS_WORDS as W } from "../src/pages/receipts/receipts-words.ts";

const counter = () => {
	let n = 0;
	return () => `request-${String((n += 1)).padStart(4, "0")}`;
};

async function ready(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	const mock = createMockDataSource({ as: "member", receipts: "list", christmas: "list", ...options });
	const ctrl = createReceiptsController(wrap(mock), counter());
	await ctrl.start();
	return { ctrl, mock };
}
type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];

const panel = (ctrl: Ctrl) => {
	const current = ctrl.gifts.panel.value;
	if (current === undefined) throw new Error("no panel");
	return current;
};
const open = (ctrl: Ctrl) => {
	const current = panel(ctrl);
	if (current.kind !== "ready") throw new Error(`not ready: ${current.kind}`);
	return current;
};
const giftOf = async (mock: DataSource, id: string) =>
	(await mock.christmas()).gifts.find((g) => g.id === id);

/** A source whose press answers `result` once, keeping what each press sent. */
const answering = (
	result: ReceiptGiftsSaveResult | Error,
	sent: ReceiptGiftsBody[],
): ((source: DataSource) => DataSource) => {
	let first = true;
	return (source) => ({
		...source,
		markReceiptGifts: (id, body) => {
			sent.push(body);
			if (!first) return source.markReceiptGifts(id, body);
			first = false;
			return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
		},
	});
};

describe("opening the panel", () => {
	it("reads what the receipt can mark, with nothing picked, and moves focus to its heading", async () => {
		const { ctrl } = await ready();
		await ctrl.openGifts("receipt-toys");
		expect(open(ctrl).data.lines.map((l) => l.paidCents)).toEqual([2_383, 867]);
		expect(open(ctrl).picks).toEqual([
			{ line: 0, giftId: "", price: "23.83" },
			{ line: 1, giftId: "", price: "8.67" },
		]);
		expect(ctrl.focusTarget.value.id).toBe("gifts-heading");
	});

	it("is not opened while a form is open, or for a receipt that isn't listed", async () => {
		const { ctrl } = await ready();
		await ctrl.openGifts("receipt-nope");
		expect(ctrl.gifts.panel.value).toBeUndefined();
		ctrl.openTyped();
		await ctrl.openGifts("receipt-toys");
		expect(ctrl.gifts.panel.value).toBeUndefined();
	});

	it("says why when the receipt can't be used", async () => {
		const { ctrl } = await ready({ christmas: "closed" });
		await ctrl.openGifts("receipt-toys");
		expect(panel(ctrl)).toMatchObject({
			kind: "refused",
			message: "Christmas 2026 is closed, so its gifts can't change.",
		});
	});

	it("says it couldn't be read, and reads again on Try again", async () => {
		let down = true;
		const { ctrl } = await ready({}, (source) => ({
			...source,
			receiptGifts: (id) =>
				down ? Promise.reject(new DataSourceError("Can't reach the server.")) : source.receiptGifts(id),
		}));
		await ctrl.openGifts("receipt-toys");
		expect(panel(ctrl)).toMatchObject({ kind: "failed", message: "Can't reach the server." });
		down = false;
		await ctrl.gifts.retry();
		expect(open(ctrl).picks).toHaveLength(2);
		// Only a failed read is tried again.
		ctrl.gifts.change(0, "giftId", "xmas-2");
		await ctrl.gifts.retry();
		expect(open(ctrl).picks.at(0)?.giftId).toBe("xmas-2");
	});

	it("has its own words for an error without any", async () => {
		const { ctrl } = await ready({}, (source) => ({
			...source,
			receiptGifts: () => Promise.reject(new Error("boom")),
		}));
		await ctrl.openGifts("receipt-toys");
		expect(panel(ctrl)).toMatchObject({ kind: "failed", message: W.unreadable });
	});

	it("stays closed when the answer comes after it was closed", async () => {
		const { ctrl } = await ready();
		const read = ctrl.openGifts("receipt-toys");
		ctrl.gifts.close();
		await read;
		expect(ctrl.gifts.panel.value).toBeUndefined();
	});

	it("closes back to the receipt's button", async () => {
		const { ctrl } = await ready();
		await ctrl.openGifts("receipt-toys");
		ctrl.gifts.close();
		expect(ctrl.gifts.panel.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("gifts:receipt-toys");
	});
});

describe("marking", () => {
	it("marks the picked gifts, closes and offers the Christmas list", async () => {
		const { ctrl, mock } = await ready();
		await ctrl.openGifts("receipt-toys");
		ctrl.gifts.change(0, "giftId", "xmas-2");
		ctrl.gifts.change(0, "price", "25.00");
		ctrl.gifts.change(1, "giftId", "xmas-4");
		await ctrl.gifts.mark();
		expect(ctrl.gifts.panel.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: "Marked 2 gifts bought.", christmas: true });
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(await giftOf(mock, "xmas-2")).toMatchObject({
			purchasedOn: "2026-12-01",
			actualCents: 2_500,
			store: "Spooky Toys",
		});
		expect(await giftOf(mock, "xmas-4")).toMatchObject({ actualCents: 867 });
		await ctrl.openGifts("receipt-toys");
		expect(open(ctrl).data.marked).toEqual([
			"Pugsley: Dynamite plunger, $8.67",
			"Wednesday: Black velvet cloak, $25.00",
		]);
		// Both items have their gift, so neither is offered again.
		expect(open(ctrl).data.lines).toEqual([]);
	});

	it("says one gift as one", async () => {
		const { ctrl } = await ready();
		await ctrl.openGifts("receipt-toys");
		ctrl.gifts.change(0, "giftId", "xmas-2");
		await ctrl.gifts.mark();
		expect(ctrl.notice.value?.title).toBe("Marked 1 gift bought.");
	});

	it("sends nothing while there is a mistake, and takes focus to it", async () => {
		const sent: ReceiptGiftsBody[] = [];
		const { ctrl } = await ready({}, answering({ kind: "marked", count: 1 }, sent));
		await ctrl.openGifts("receipt-toys");
		await ctrl.gifts.mark();
		expect(open(ctrl).errors).toEqual({ "line-0-gift": RECEIPT_GIFT_WORDS.none });
		expect(ctrl.focusTarget.value.id).toBe("field:line-0-gift");
		// Picking clears it.
		ctrl.gifts.change(0, "giftId", "xmas-2");
		expect(open(ctrl).errors).toEqual({});
		ctrl.gifts.change(1, "giftId", "xmas-2");
		ctrl.gifts.change(0, "price", "x");
		await ctrl.gifts.mark();
		expect(ctrl.focusTarget.value.id).toBe("summary");
		// A new price clears only the price's mistake; another item's stays.
		ctrl.gifts.change(0, "price", "1.00");
		expect(Object.keys(open(ctrl).errors)).toEqual(["line-1-gift"]);
		// Changing either gift answers "already picked".
		ctrl.gifts.change(0, "giftId", "xmas-4");
		expect(open(ctrl).errors).toEqual({});
		ctrl.gifts.change(0, "giftId", "xmas-2");
		expect(sent).toEqual([]);
	});

	it("after a lost answer, the same press keeps its request id, and can't be closed on the way", async () => {
		const sent: ReceiptGiftsBody[] = [];
		const { ctrl } = await ready({}, answering(new DataSourceError("Can't reach the server."), sent));
		await ctrl.openGifts("receipt-toys");
		ctrl.gifts.change(0, "giftId", "xmas-2");
		const first = ctrl.gifts.mark();
		ctrl.gifts.close();
		expect(ctrl.gifts.panel.value).not.toBeUndefined();
		void ctrl.gifts.mark();
		await first;
		expect(sent).toHaveLength(1);
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: "Can't reach the server." });
		expect(ctrl.gifts.marking.value).toBe(false);
		await ctrl.gifts.mark();
		expect(sent.at(1)?.requestId).toBe(sent.at(0)?.requestId);
		expect(ctrl.gifts.panel.value).toBeUndefined();
	});

	it("reads the gifts again when something changed, keeping what still fits", async () => {
		const sent: ReceiptGiftsBody[] = [];
		const { ctrl, mock } = await ready({}, answering({ kind: "stale", message: "It changed." }, sent));
		await ctrl.openGifts("receipt-toys");
		ctrl.gifts.change(0, "giftId", "xmas-2");
		ctrl.gifts.change(0, "price", "25.00");
		ctrl.gifts.change(1, "giftId", "xmas-4");
		// Someone removes the second gift meanwhile.
		const gone = await giftOf(mock, "xmas-4");
		if (gone === undefined) throw new Error("no gift");
		const basis = (
			await mock.receiptGifts("receipt-toys").then((r) => (r.kind === "ready" ? r.data.gifts : []))
		).find((g) => g.id === "xmas-4")?.basis;
		await mock.removeChristmasGift("xmas-4", { requestId: "remove-1", year: 2026, basis: basis ?? "" });
		await ctrl.gifts.mark();
		expect(ctrl.notice.value).toEqual({ kind: "refused", title: "It changed." });
		expect(open(ctrl).picks).toEqual([
			{ line: 0, giftId: "xmas-2", price: "25.00" },
			{ line: 1, giftId: "", price: "8.67" },
		]);
	});

	it("starts the picks over when the receipt itself changed", async () => {
		const sent: ReceiptGiftsBody[] = [];
		const { ctrl, mock } = await ready({}, answering({ kind: "stale", message: "It changed." }, sent));
		await ctrl.openGifts("receipt-toys");
		ctrl.gifts.change(0, "giftId", "xmas-2");
		const receipt = (await mock.receipts()).receipts.find((r) => r.id === "receipt-toys");
		if (receipt === undefined) throw new Error("no receipt");
		// Someone saves the receipt with its items the other way round.
		await mock.saveReceipt({
			requestId: "swap-1",
			id: receipt.id,
			basis: receipt.updatedAt,
			store: "Spooky Toys",
			receiptNumber: null,
			boughtOn: parseIsoDate("2026-12-01"),
			totalCents: 3_250,
			taxCents: 250,
			lines: receipt.lines.toReversed(),
			entryId: null,
			acceptGap: false,
		});
		await ctrl.gifts.mark();
		expect(open(ctrl).picks).toEqual([
			{ line: 0, giftId: "", price: "8.67" },
			{ line: 1, giftId: "", price: "23.83" },
		]);
	});

	it("closes when the receipt is gone", async () => {
		const sent: ReceiptGiftsBody[] = [];
		const { ctrl } = await ready({}, answering({ kind: "gone", message: "Not there." }, sent));
		await ctrl.openGifts("receipt-toys");
		ctrl.gifts.change(0, "giftId", "xmas-2");
		await ctrl.gifts.mark();
		expect(ctrl.gifts.panel.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({ kind: "refused", title: "Not there." });
	});

	it("has its own words when the press fails without any", async () => {
		const sent: ReceiptGiftsBody[] = [];
		const { ctrl } = await ready({}, answering(new Error("boom"), sent));
		await ctrl.openGifts("receipt-toys");
		ctrl.gifts.change(0, "giftId", "xmas-2");
		await ctrl.gifts.mark();
		expect(ctrl.notice.value?.title).toBe(W.problemGifts);
	});
});
