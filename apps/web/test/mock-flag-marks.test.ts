import { describe, expect, it } from "vitest";
import { DataSourceError } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

// The mock's "look at this later" marks (MR-248 to MR-250): what the demo and every component test run on.

describe("the mock's marks", () => {
	it("starts with Morticia's mark on the Nevermore Pharmacy line, for both people", async () => {
		for (const as of ["admin", "member"] as const) {
			const view = await createMockDataSource({ as }).flagsSnapshot();
			expect(view.markedEntryIds).toEqual(["led-053"]);
			const flag = view.flags.find((f) => f.rule === "look-later");
			expect(flag?.reason).toBe("Morticia marked Nevermore Pharmacy to look at later.");
			expect(flag?.severity).toBe("medium");
		}
	});

	it("a mark pressed after one was taken off is a new flag, even if the first was answered", async () => {
		const source = createMockDataSource({ as: "admin" });
		const first = (await source.flagsSnapshot()).flags.find((f) => f.rule === "look-later");
		if (first === undefined) throw new Error("no flag");
		await source.dismissFlag(first.id, "press-fine-0001");
		await source.markEntryForLater("led-053", false, "press-off-0001");
		await source.markEntryForLater("led-053", true, "press-on-0001");
		const view = await source.flagsSnapshot();
		const second = view.flags.find((f) => f.rule === "look-later");
		expect(second).toBeDefined();
		expect(second?.id).not.toBe(first.id);
		expect(second?.reason).toBe("Gomez marked Nevermore Pharmacy to look at later.");
	});

	it("every mark has an id of its own, so marking, taking it off and marking again gives a different flag each time", async () => {
		const source = createMockDataSource({ as: "admin" });
		const ids: string[] = [];
		for (let i = 0; i < 3; i += 1) {
			await source.markEntryForLater("led-055", true, `press-on-${String(i)}-0001`);
			const flag = (await source.flagsSnapshot()).flags.find((f) => f.subject.entryIds.includes("led-055"));
			ids.push(flag?.id ?? "none");
			await source.markEntryForLater("led-055", false, `press-off-${String(i)}-0001`);
		}
		expect(new Set(ids).size).toBe(3);
		expect(ids).not.toContain("none");
	});

	it("a line that is already that way writes nothing, so the flag keeps its answer", async () => {
		const source = createMockDataSource({ as: "member" });
		const first = (await source.flagsSnapshot()).flags.find((f) => f.rule === "look-later");
		if (first === undefined) throw new Error("no flag");
		await source.dismissFlag(first.id, "press-fine-0002");
		expect(await source.markEntryForLater("led-053", true, "press-on-0002")).toEqual({
			kind: "done",
			entryId: "led-053",
			marked: true,
			repeat: true,
		});
		expect((await source.flagsSnapshot()).flags.some((f) => f.rule === "look-later")).toBe(false);
	});

	it("the same request id is a repeat, and used for another press it is a 409", async () => {
		const source = createMockDataSource({ as: "admin" });
		await source.markEntryForLater("led-055", true, "press-same-0001");
		expect(await source.markEntryForLater("led-055", true, "press-same-0001")).toMatchObject({
			repeat: true,
		});
		const error: unknown = await source.markEntryForLater("led-055", false, "press-same-0001").then(
			() => undefined,
			(e: unknown) => e,
		);
		expect(error).toBeInstanceOf(DataSourceError);
		expect(error instanceof DataSourceError && error.status).toBe(409);
	});

	it("a line the Ledger doesn't have is unknown, and one removed in this visit loses its flag", async () => {
		const source = createMockDataSource({ as: "admin" });
		expect(await source.markEntryForLater("nope", true, "press-none-0001")).toMatchObject({
			kind: "unknown",
		});
		await source.markEntryForLater("led-055", true, "press-on-0003");
		expect((await source.flagsSnapshot()).markedEntryIds).toContain("led-055");
		const removed = await source.removeTransaction({ entryId: "led-055", requestId: "press-rm-0001" });
		expect(removed.ok).toBe(true);
		const after = await source.flagsSnapshot();
		expect(after.flags.some((f) => f.subject.entryIds.includes("led-055"))).toBe(false);
		expect(after.markedEntryIds).not.toContain("led-055");
		expect(await source.markEntryForLater("led-055", true, "press-on-0004")).toMatchObject({
			kind: "unknown",
		});
	});

	it("a line added in this visit can be marked, and shows its own name", async () => {
		const source = createMockDataSource({ as: "admin" });
		const added = await source.addTransaction({
			direction: "out",
			amountText: "6.40",
			note: "Crypt Coffee Cart",
			date: "2026-12-02",
			private: false,
			requestId: "press-add-0001",
		});
		if (!added.ok) throw new Error("not added");
		await source.markEntryForLater(added.entryId, true, "press-on-0005");
		const flag = (await source.flagsSnapshot()).flags.find((f) => f.subject.entryIds.includes(added.entryId));
		expect(flag).toMatchObject({ rule: "look-later", amountCents: -640 });
		expect(flag?.reason).toBe("Gomez marked Crypt Coffee Cart to look at later.");
	});

	it("refuses a new mark when 90 are on, with words and nothing written; taking one off makes room (MR-250)", async () => {
		const source = createMockDataSource({ as: "admin" });
		const lines: string[] = [];
		for (let i = 0; i < 91; i += 1) {
			const added = await source.addTransaction({
				direction: "out",
				amountText: "1.00",
				note: `Cap line ${String(i)}`,
				date: "2026-12-02",
				private: false,
				requestId: `press-add-cap-${String(i).padStart(3, "0")}`,
			});
			if (!added.ok) throw new Error("not added");
			lines.push(added.entryId);
		}
		// The demo's own mark is on, so 89 more fill it.
		for (const [i, id] of lines.slice(0, 89).entries()) {
			expect(
				await source.markEntryForLater(id, true, `press-cap-${String(i).padStart(3, "0")}`),
			).toMatchObject({
				kind: "done",
				repeat: false,
			});
		}
		expect((await source.flagsSnapshot()).markedEntryIds).toHaveLength(90);
		const extra = lines.at(89) ?? "";
		const refused = await source.markEntryForLater(extra, true, "press-cap-extra-1");
		expect(refused).toEqual({
			kind: "unknown",
			message: "That's the most marks at once (90). Take one off first.",
		});
		expect((await source.flagsSnapshot()).markedEntryIds).not.toContain(extra);
		// Already marked is still a repeat, and taking a mark off is never refused.
		expect(await source.markEntryForLater(lines.at(0) ?? "", true, "press-cap-again")).toMatchObject({
			repeat: true,
		});
		expect(await source.markEntryForLater(lines.at(0) ?? "", false, "press-cap-off")).toMatchObject({
			kind: "done",
			repeat: false,
		});
		expect(await source.markEntryForLater(extra, true, "press-cap-extra-2")).toMatchObject({
			kind: "done",
			repeat: false,
		});
		expect((await source.markEntryForLater(lines.at(90) ?? "", true, "press-cap-extra-3")).kind).toBe(
			"unknown",
		);
	});

	it("rejects when the mock is told the server can't be reached", async () => {
		const source = createMockDataSource({ scenario: "error" });
		const error: unknown = await source.markEntryForLater("led-055", true, "press-err-0001").then(
			() => undefined,
			(e: unknown) => e,
		);
		expect(error).toBeInstanceOf(DataSourceError);
	});
});
