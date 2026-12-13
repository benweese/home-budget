import { describe, expect, it, vi } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createAliasesController } from "../src/pages/aliases/aliases-controller.ts";
import { ALIASES_WORDS as W } from "../src/pages/aliases/aliases-words.ts";
import { changeToasts, clearToasts } from "../src/toast/toasts.ts";

/** The demo table plus three spellings of one company (the Cobweb box), then a controller that has read it. */
async function ready(wrap: (source: DataSource) => DataSource = (s) => s) {
	const mock = createMockDataSource({ as: "admin" });
	const spellings: readonly (readonly [string, string])[] = [
		["Cobweb", "Cobweb Box"],
		["Cobweb Subscription", "Cobweb Subscription"],
		["Cobweb Subscription Box", "Cobweb Subscription Box Co"],
	];
	let n = 0;
	for (const [match, merchant] of spellings) {
		await mock.saveAlias({
			requestId: `seed-${String((n += 1))}`,
			match,
			merchant,
			cardPayment: false,
			notes: "",
		});
	}
	let count = 0;
	const source = wrap(mock);
	const ctrl = createAliasesController(source, () => `merge-${String((count += 1)).padStart(4, "0")}`);
	await ctrl.start();
	return { ctrl, mock, source };
}
type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];

const idOf = (ctrl: Ctrl, match: string): string => {
	const row = ctrl.page()?.rows.find((r) => r.match === match);
	if (row === undefined) throw new Error(`no row ${match}`);
	return row.id;
};
const COBWEBS = ["Cobweb", "Cobweb Subscription", "Cobweb Subscription Box"] as const;
const pickCobwebs = (ctrl: Ctrl): void => {
	ctrl.startPicking();
	for (const match of COBWEBS) ctrl.togglePick(idOf(ctrl, match), true);
};
const titles = (ctrl: Ctrl): (string | undefined)[] => ctrl.page()?.rows.map((r) => r.match) ?? [];

describe("picking the rows to merge", () => {
	it("starts and stops: boxes appear with none ticked, focus goes to the bar, and Cancel returns focus to the button", async () => {
		const { ctrl } = await ready();
		expect(ctrl.picking.value).toBe(false);
		ctrl.startPicking();
		expect(ctrl.picking.value).toBe(true);
		expect(ctrl.picked.value.size).toBe(0);
		expect(ctrl.focusTarget.value.id).toBe("pick-bar");
		ctrl.stopPicking();
		expect(ctrl.picking.value).toBe(false);
		expect(ctrl.focusTarget.value.id).toBe("merge-start");
	});

	it("ticks and unticks, keeps the table's order, and ignores ticks when not picking", async () => {
		const { ctrl } = await ready();
		const cobweb = idOf(ctrl, "Cobweb");
		ctrl.togglePick(cobweb, true);
		expect(ctrl.picked.value.size).toBe(0);
		ctrl.startPicking();
		ctrl.togglePick(idOf(ctrl, "Cobweb Subscription"), true);
		ctrl.togglePick(cobweb, true);
		expect(ctrl.pickedRows().map((r) => r.match)).toEqual(["Cobweb", "Cobweb Subscription"]);
		ctrl.togglePick(cobweb, false);
		expect(ctrl.pickedRows().map((r) => r.match)).toEqual(["Cobweb Subscription"]);
	});

	it("'Pick the ones shown' takes what the search leaves on screen; Clear takes the ticks back and returns focus to the bar", async () => {
		const { ctrl } = await ready();
		ctrl.startPicking();
		ctrl.setFilter("cobweb");
		ctrl.pickShown();
		expect(ctrl.pickedRows().map((r) => r.match)).toEqual([...COBWEBS]);
		ctrl.setFilter("");
		ctrl.pickShown();
		expect(ctrl.picked.value.size).toBe(titles(ctrl).length);
		ctrl.clearPicks();
		expect(ctrl.picked.value.size).toBe(0);
		expect(ctrl.focusTarget.value.id).toBe("pick-bar");
	});

	it("won't start while a form is open, and opening the form leaves picking", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		ctrl.startPicking();
		expect(ctrl.picking.value).toBe(false);
		ctrl.cancel();
		ctrl.startPicking();
		ctrl.openAdd();
		expect(ctrl.picking.value).toBe(false);
		expect(ctrl.picked.value.size).toBe(0);
	});

	it("'Merge' needs two ticks", async () => {
		const { ctrl } = await ready();
		ctrl.startPicking();
		ctrl.togglePick(idOf(ctrl, "Cobweb"), true);
		ctrl.openMerge();
		expect(ctrl.merging.value).toBeUndefined();
		ctrl.togglePick(idOf(ctrl, "Cobweb Subscription"), true);
		ctrl.openMerge();
		expect(ctrl.merging.value).toBeDefined();
	});
});

describe("a picked row that disappears", () => {
	it("is unpicked by the next read, so the count is true; the kept row passes to another; fewer than two closes the panel", async () => {
		const { ctrl, mock } = await ready();
		pickCobwebs(ctrl);
		ctrl.openMerge();
		await mock.removeAlias(idOf(ctrl, "Cobweb"), "gone-1");
		await ctrl.refresh();
		expect(ctrl.picked.value.size).toBe(2);
		expect(ctrl.merging.value?.keepId).toBe(idOf(ctrl, "Cobweb Subscription"));
		await mock.removeAlias(idOf(ctrl, "Cobweb Subscription"), "gone-2");
		await ctrl.refresh();
		expect(ctrl.picked.value.size).toBe(1);
		expect(ctrl.merging.value).toBeUndefined();
	});
});

describe("the merge panel", () => {
	it("opens with the answers most rows already give, focus on the form, and shows core's plan", async () => {
		const { ctrl } = await ready();
		pickCobwebs(ctrl);
		ctrl.openMerge();
		expect(ctrl.focusTarget.value.id).toBe("merge-form");
		const values = ctrl.merging.value;
		expect(values?.keepId).toBe(idOf(ctrl, "Cobweb"));
		expect(values?.removeCovered).toBe(true);
		const check = ctrl.mergeCheck();
		expect(check?.ok).toBe(true);
		if (check?.ok) expect(check.plan.rows).toHaveLength(3);
	});

	it("pressing 'Merge N aliases' again only goes back to the panel, so typed words stay", async () => {
		const { ctrl } = await ready();
		pickCobwebs(ctrl);
		ctrl.openMerge();
		ctrl.setMergeField("merchant", "Cobweb Subscription Box");
		ctrl.openMerge();
		expect(ctrl.merging.value?.merchant).toBe("Cobweb Subscription Box");
	});

	it("unticking the row that keeps its words hands that to the shortest Match left", async () => {
		const { ctrl } = await ready();
		pickCobwebs(ctrl);
		ctrl.openMerge();
		ctrl.togglePick(idOf(ctrl, "Cobweb"), false);
		expect(ctrl.merging.value?.keepId).toBe(idOf(ctrl, "Cobweb Subscription"));
	});

	it("a blank name is refused with the field's words, focus goes to it, and typing clears the mistake", async () => {
		const { ctrl, mock } = await ready();
		const send = vi.spyOn(mock, "mergeAliases");
		pickCobwebs(ctrl);
		ctrl.openMerge();
		ctrl.setMergeField("merchant", "");
		await ctrl.saveMerge();
		expect(send).not.toHaveBeenCalled();
		expect(ctrl.mergeErrors.value.merchant).toBeDefined();
		expect(ctrl.focusTarget.value.id).toBe("merge-field:merchant");
		ctrl.setMergeField("merchant", "Cobweb");
		expect(ctrl.mergeErrors.value.merchant).toBeUndefined();
	});

	it("Back to picking closes the panel and keeps the ticks; focus goes to the Merge button", async () => {
		const { ctrl } = await ready();
		pickCobwebs(ctrl);
		ctrl.openMerge();
		ctrl.cancelMerge();
		expect(ctrl.merging.value).toBeUndefined();
		expect(ctrl.picked.value.size).toBe(3);
		expect(ctrl.focusTarget.value.id).toBe("merge-open");
	});
});

describe("saving a merge", () => {
	it("asks first when earlier entries would change: nothing is written, the question has the count, and focus goes to it", async () => {
		const { ctrl, mock } = await ready();
		const send = vi.spyOn(mock, "mergeAliases");
		pickCobwebs(ctrl);
		ctrl.openMerge();
		ctrl.setMergeField("merchant", "Cobweb Subscription Box");
		await ctrl.saveMerge();
		expect(send).not.toHaveBeenCalled();
		expect(ctrl.mergeAsk.value?.preview.question).toBe("Also apply to 3 earlier entries?");
		expect(ctrl.focusTarget.value.id).toBe("ask");
		expect(ctrl.saving.value).toBe(false);
	});

	it("Yes merges and applies, in one request; the covered rows are archived and the status says what happened", async () => {
		const { ctrl, mock } = await ready();
		const send = vi.spyOn(mock, "mergeAliases");
		pickCobwebs(ctrl);
		ctrl.openMerge();
		ctrl.setMergeField("merchant", "Cobweb Subscription Box");
		await ctrl.saveMerge();
		const asOf = ctrl.mergeAsk.value?.preview.asOf ?? "";
		const pending = ctrl.answerYes();
		expect(ctrl.applying.value).toBe(true);
		expect(ctrl.notice.value).toEqual({ kind: "working", title: W.workingApply, lines: [] });
		await pending;
		expect(send).toHaveBeenCalledOnce();
		expect(send.mock.calls.at(0)?.at(0)).toMatchObject({
			requestId: "merge-0001",
			apply: { asOf, count: 3 },
		});
		expect(ctrl.mergeAsk.value).toBeUndefined();
		expect(ctrl.merging.value).toBeUndefined();
		expect(ctrl.picking.value).toBe(false);
		expect(ctrl.picked.value.size).toBe(0);
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ctrl.notice.value?.title).toBe(W.merged(3, "Cobweb Subscription Box"));
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(titles(ctrl)).toContain("Cobweb");
		expect(titles(ctrl)).not.toContain("Cobweb Subscription");
		expect(mock.aliasEntries().filter((e) => e.merchant === "Cobweb Subscription Box")).toHaveLength(3);
	});

	it("No merges only: no apply goes out, the entries stay and the status says so", async () => {
		const { ctrl, mock } = await ready();
		const send = vi.spyOn(mock, "mergeAliases");
		const before = mock.aliasEntries();
		pickCobwebs(ctrl);
		ctrl.openMerge();
		ctrl.setMergeField("merchant", "Cobweb Subscription Box");
		await ctrl.saveMerge();
		await ctrl.answerNo();
		expect(send.mock.calls.at(0)?.at(0)).not.toHaveProperty("apply");
		expect(ctrl.notice.value?.lines).toContain(W.mergedAlone);
		expect(mock.aliasEntries()).toEqual(before);
	});

	it("Back to the merge closes the question, sends nothing, and puts focus on Merge with the panel as it was", async () => {
		const { ctrl, mock } = await ready();
		const send = vi.spyOn(mock, "mergeAliases");
		pickCobwebs(ctrl);
		ctrl.openMerge();
		ctrl.setMergeField("merchant", "Cobweb Subscription Box");
		await ctrl.saveMerge();
		ctrl.cancelAsk();
		expect(ctrl.mergeAsk.value).toBeUndefined();
		expect(ctrl.merging.value?.merchant).toBe("Cobweb Subscription Box");
		expect(ctrl.focusTarget.value.id).toBe("merge-save");
		expect(send).not.toHaveBeenCalled();
	});

	it("merges at once when no earlier entry would change", async () => {
		const { ctrl, mock } = await ready();
		for (const [n, match] of ["Zombie Zoo", "Zombie Zoo Gift"].entries()) {
			await mock.saveAlias({
				requestId: `zoo-${String(n)}`,
				match,
				merchant: match,
				cardPayment: false,
				notes: "",
			});
		}
		await ctrl.refresh();
		const send = vi.spyOn(mock, "mergeAliases");
		ctrl.startPicking();
		ctrl.togglePick(idOf(ctrl, "Zombie Zoo"), true);
		ctrl.togglePick(idOf(ctrl, "Zombie Zoo Gift"), true);
		ctrl.openMerge();
		ctrl.setMergeField("merchant", "Zombie Zoo");
		await ctrl.saveMerge();
		expect(ctrl.mergeAsk.value).toBeUndefined();
		expect(send).toHaveBeenCalledOnce();
		expect(send.mock.calls.at(0)?.at(0)).not.toHaveProperty("apply");
		expect(ctrl.notice.value?.lines).toContain(W.nothingEarlier);
		expect(titles(ctrl)).not.toContain("Zombie Zoo Gift");
	});

	it("shows what the server refused and where focus goes; the panel stays open", async () => {
		const { ctrl } = await ready((source) => ({
			...source,
			mergeAliases: () =>
				Promise.resolve({ kind: "refused", errors: { merchant: "Say who it is." }, first: "merchant" }),
		}));
		pickCobwebs(ctrl);
		ctrl.openMerge();
		ctrl.setMergeField("merchant", "Cobweb Subscription Box");
		await ctrl.saveMerge();
		await ctrl.answerNo();
		expect(ctrl.mergeErrors.value).toEqual({ merchant: "Say who it is." });
		expect(ctrl.notice.value?.kind).toBe("refused");
		expect(ctrl.merging.value).toBeDefined();
		expect(ctrl.focusTarget.value.id).toBe("merge-field:merchant");
	});

	it("a row that was removed meanwhile ends the merge with the server's words", async () => {
		const { ctrl } = await ready((source) => ({
			...source,
			previewAliasMerge: () => Promise.resolve({ kind: "gone", message: "That alias is gone." }),
		}));
		pickCobwebs(ctrl);
		ctrl.openMerge();
		await ctrl.saveMerge();
		expect(ctrl.picking.value).toBe(false);
		expect(ctrl.notice.value).toEqual({ kind: "gone", title: W.goneTitle, lines: ["That alias is gone."] });
	});

	it("an unreachable server says so and keeps the panel; a retry reuses the request id, a changed answer takes a new one", async () => {
		let fail = true;
		const seen: string[] = [];
		const { ctrl } = await ready((source) => ({
			...source,
			mergeAliases: (body) => {
				seen.push(body.requestId);
				return fail ? Promise.reject(new DataSourceError("down")) : source.mergeAliases(body);
			},
		}));
		pickCobwebs(ctrl);
		ctrl.openMerge();
		ctrl.setMergeField("merchant", "Cobweb Subscription Box");
		await ctrl.saveMerge();
		await ctrl.answerNo();
		expect(ctrl.notice.value?.kind).toBe("problem");
		expect(ctrl.merging.value).toBeDefined();
		fail = false;
		await ctrl.saveMerge();
		await ctrl.answerNo();
		expect(seen).toHaveLength(2);
		expect(seen.at(0)).toBe(seen.at(1));
		expect(ctrl.notice.value?.kind).toBe("saved");
	});

	it("'Apply the rest' is offered on the kept row when the question was capped", async () => {
		const { ctrl } = await ready((source) => ({
			...source,
			previewAliasMerge: async (body) => {
				const result = await source.previewAliasMerge(body);
				return result.kind === "preview" ? { ...result, rest: 0 } : result;
			},
			mergeAliases: async (body) => {
				const result = await source.mergeAliases(body);
				return result.kind === "merged" && result.applied !== undefined
					? { ...result, applied: { ...result.applied, rest: 4 } }
					: result;
			},
		}));
		pickCobwebs(ctrl);
		ctrl.openMerge();
		ctrl.setMergeField("merchant", "Cobweb Subscription Box");
		await ctrl.saveMerge();
		await ctrl.answerYes();
		expect(ctrl.restOffer.value?.count).toBe(4);
		expect(ctrl.restOffer.value?.request.id).toBe(idOf(ctrl, "Cobweb"));
		expect(ctrl.restOffer.value?.request.merchant).toBe("Cobweb Subscription Box");
	});
});

describe("rows that share a name (MR-200)", () => {
	/** The demo table where "Hemlock & Co." also has a second row, as an old table could (nothing stops a table that was saved before the rule). */
	const withTwin = (source: DataSource): DataSource =>
		new Proxy(source, {
			get(target, key, receiver) {
				if (key === "aliasesSnapshot") {
					return async () => {
						const snapshot = await target.aliasesSnapshot();
						return {
							...snapshot,
							aliases: [
								...snapshot.aliases,
								{ id: "twin-1", match: "Hemlock Cafe", merchant: "hemlock & co", notes: "" },
							],
						};
					};
				}
				return Reflect.get(target, key, receiver) as unknown;
			},
		});

	it("marks both rows as needing fixing and says which rows share the name", async () => {
		const { ctrl } = await ready(withTwin);
		const rows = ctrl.page()?.rows.filter((r) => r.sameNameIds.length > 0) ?? [];
		expect(rows.map((r) => r.match).sort()).toEqual(["Hemlock & Co", "Hemlock Cafe"]);
		for (const row of rows) {
			expect(row.problems.join(" ")).toContain("is also called");
			expect([...row.sameNameIds].sort()).toEqual([idOf(ctrl, "Hemlock & Co"), "twin-1"].sort());
		}
	});

	it("Merge them picks those rows and opens the panel on them, with the name they share", async () => {
		const { ctrl } = await ready(withTwin);
		const ids = ctrl.page()?.rows.find((r) => r.match === "Hemlock Cafe")?.sameNameIds ?? [];
		ctrl.mergeSameName(ids);
		expect(ctrl.picking.value).toBe(true);
		expect([...ctrl.picked.value].sort()).toEqual([...ids].sort());
		expect(ctrl.merging.value).toMatchObject({ removeCovered: true });
		expect(ctrl.merging.value?.merchant).toMatch(/hemlock/i);
	});

	it("does nothing for one row, for rows that are gone, or while a form is open", async () => {
		const { ctrl } = await ready(withTwin);
		ctrl.mergeSameName(["twin-1"]);
		expect(ctrl.picking.value).toBe(false);
		ctrl.mergeSameName(["twin-1", "nope"]);
		expect(ctrl.picking.value).toBe(false);
		ctrl.openAdd();
		ctrl.mergeSameName(ctrl.page()?.rows.find((r) => r.match === "Hemlock Cafe")?.sameNameIds ?? []);
		expect(ctrl.picking.value).toBe(false);
	});
});

describe("the change notice after a merge", () => {
	it("says it can't be undone, and why", async () => {
		clearToasts();
		const { ctrl } = await ready();
		pickCobwebs(ctrl);
		ctrl.openMerge();
		ctrl.setMergeField("merchant", "Cobweb Subscription Box");
		await ctrl.saveMerge();
		await ctrl.answerNo();
		expect(changeToasts.value.toasts.at(-1)).toMatchObject({
			phase: "final",
			text: `Saved Cobweb Subscription Box. It can't be undone. ${W.cantUndoMerge}`,
		});
	});
});
