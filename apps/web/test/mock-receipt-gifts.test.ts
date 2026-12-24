import { christmasBasis, christmasFieldsOf } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

const mock = () => createMockDataSource({ as: "member", receipts: "list", christmas: "list" });

const pressOf = async (source: ReturnType<typeof mock>, requestId: string, giftId = "xmas-2") => {
	const read = await source.receiptGifts("receipt-toys");
	if (read.kind !== "ready") throw new Error(read.message);
	return {
		requestId,
		basis: read.data.basis,
		picks: [
			{ line: 0, giftId, basis: read.data.gifts.find((g) => g.id === giftId)?.basis ?? "?", cents: 100 },
		],
	};
};

describe("the mock of marking gifts from a receipt", () => {
	it("answers a repeat the same and refuses the id for something else", async () => {
		const source = mock();
		const press = await pressOf(source, "one");
		expect(await source.markReceiptGifts("receipt-toys", press)).toEqual({ kind: "marked", count: 1 });
		expect(await source.markReceiptGifts("receipt-toys", press)).toEqual({ kind: "marked", count: 1 });
		await expect(source.markReceiptGifts("receipt-toys", { ...press, basis: "other" })).rejects.toMatchObject(
			{ status: 409 },
		);
	});

	it("is gone for a receipt that isn't there, and refuses or goes stale without writing", async () => {
		const source = mock();
		expect(await source.receiptGifts("nope")).toMatchObject({ kind: "gone" });
		const press = await pressOf(source, "two");
		expect(await source.markReceiptGifts("nope", press)).toMatchObject({ kind: "gone" });
		expect(await source.markReceiptGifts("receipt-toys", { ...press, basis: "older" })).toMatchObject({
			kind: "stale",
		});
		expect((await source.christmas()).gifts.find((g) => g.id === "xmas-2")?.purchasedOn).toBeUndefined();
	});

	it("forgets the receipt when the gift is un-ticked", async () => {
		const source = mock();
		await source.markReceiptGifts("receipt-toys", await pressOf(source, "three"));
		const bought = (await source.christmas()).gifts.find((g) => g.id === "xmas-2");
		if (bought === undefined) throw new Error("no gift");
		await source.saveChristmasGift({
			requestId: "untick",
			id: "xmas-2",
			basis: christmasBasis(bought),
			...christmasFieldsOf(bought),
			links: [...bought.links],
			purchasedOn: null,
			actualCents: null,
		});
		const read = await source.receiptGifts("receipt-toys");
		expect(read.kind === "ready" && read.data.gifts.some((g) => g.id === "xmas-2")).toBe(true);
	});
});
