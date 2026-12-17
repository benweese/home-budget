import { describe, expect, it, vi } from "vitest";
import type { AliasSaveResult } from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createCleanupController } from "../src/pages/cleanup/cleanup-controller.ts";
import { CLEANUP_WORDS as W } from "../src/pages/cleanup/cleanup-words.ts";

// The Merchant cleanup page's controller (MR-228): what it reads and writes and in what order. The pages' look is in
// test/components/CleanupPage.test.tsx.

const ids = (): (() => string) => {
	let n = 0;
	return () => `press-${String(++n).padStart(4, "0")}`;
};

const open = async (wrap: (source: DataSource) => DataSource = (s) => s) => {
	const mock = createMockDataSource({ as: "admin" });
	const source = wrap(mock);
	const ctrl = createCleanupController(source, ids());
	await ctrl.start();
	return { ctrl, source, mock };
};

describe("start", () => {
	it("reads the steps, opens the first with its own words, and focuses its heading", async () => {
		const { ctrl } = await open();
		expect(ctrl.view()).toMatchObject({ kind: "step", progress: "1 of 4" });
		expect(ctrl.form.value).toMatchObject({ kind: "new", name: "", match: "MOONLIT MARKET", apply: false });
		expect(ctrl.focusTarget.value.id).toBe("heading");
	});

	it("a read that fails says so in words, and Try again reads it again", async () => {
		let fail = true;
		const { ctrl } = await open((s) => ({
			...s,
			cleanupWizard: () =>
				fail ? Promise.reject(new DataSourceError("Nope.", { status: 500 })) : s.cleanupWizard(),
		}));
		expect(ctrl.load.value).toEqual({ kind: "error", message: "Nope." });
		fail = false;
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
	});
});

describe("save", () => {
	it("makes one alias, once per press: a retry after a lost answer reuses the request id", async () => {
		const sent: string[] = [];
		let lose = true;
		const { ctrl } = await open((s) => ({
			...s,
			saveAlias: async (body) => {
				sent.push(body.requestId);
				if (lose) {
					lose = false;
					throw new DataSourceError("Can't reach the server right now.");
				}
				return s.saveAlias(body);
			},
		}));
		ctrl.setName("Moonlit Market");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem" });
		expect(ctrl.view()?.progress).toBe("1 of 4");
		await ctrl.save();
		expect(sent).toHaveLength(2);
		expect(sent[1]).toBe(sent[0]);
		expect(ctrl.view()?.progress).toBe("2 of 4");
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.saved("Moonlit Market") });
	});

	it("a changed form is a new press with a new id", async () => {
		const sent: string[] = [];
		const { ctrl } = await open((s) => ({
			...s,
			saveAlias: (body) => {
				sent.push(body.requestId);
				return Promise.reject(new DataSourceError("Can't reach the server right now."));
			},
		}));
		ctrl.setName("Moonlit Market");
		await ctrl.save();
		ctrl.setName("Moonlit Mkt");
		await ctrl.save();
		expect(new Set(sent).size).toBe(2);
	});

	it("a name that can't be saved is written on its field, focus goes there and nothing is sent", async () => {
		const save = vi.fn();
		const { ctrl } = await open((s) => ({ ...s, saveAlias: save }));
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ name: "Type a name for this place." });
		expect(ctrl.focusTarget.value.id).toBe("field:name");
		ctrl.setKind("existing");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ choice: "Pick a place from the list." });
		expect(ctrl.focusTarget.value.id).toBe("field:existing");
		ctrl.setKind("new");
		ctrl.setName("Moonlit Market");
		ctrl.setMatch("  ");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ match: "Type the bank words to look for." });
		expect(save).not.toHaveBeenCalled();
	});

	it("the server's refusal is written on the field it names, and the step stays", async () => {
		const refused: AliasSaveResult = {
			kind: "refused",
			errors: { merchant: "That name is taken." },
			first: "merchant",
		};
		const { ctrl } = await open((s) => ({ ...s, saveAlias: () => Promise.resolve(refused) }));
		ctrl.setName("Moonlit Market");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ name: "That name is taken." });
		expect(ctrl.notice.value).toMatchObject({ kind: "refused" });
		expect(ctrl.view()?.progress).toBe("1 of 4");
	});

	it("also apply with nothing to change saves at once and says so", async () => {
		const bodies: unknown[] = [];
		const previews = vi.fn();
		const { ctrl } = await open((s) => ({
			...s,
			previewAliasApply: (body) => {
				previews(body);
				return s.previewAliasApply(body);
			},
			saveAlias: (body) => {
				bodies.push(body);
				return s.saveAlias(body);
			},
		}));
		// The first step ("Moonlit Market") changes no earlier entry on the demo's table: no question, saved at once.
		ctrl.setName("Moonlit Market");
		ctrl.setApply(true);
		await ctrl.save();
		expect(previews).toHaveBeenCalledTimes(1);
		expect(ctrl.ask.value).toBeUndefined();
		expect(bodies).toHaveLength(1);
		expect(bodies.at(0)).not.toHaveProperty("apply");
		expect(ctrl.notice.value?.lines).toContain(W.nothingEarlier);
		// "also apply" stays as the admin left it for the next step.
		expect(ctrl.form.value.apply).toBe(true);
	});

	it("also apply with entries to change asks first (M1): the count, the lines, nothing written until Yes", async () => {
		const bodies: unknown[] = [];
		const { ctrl } = await open((s) => ({
			...s,
			saveAlias: (body) => {
				bodies.push(body);
				return s.saveAlias(body);
			},
		}));
		ctrl.skip();
		ctrl.setName("Cobweb Subscription Box");
		ctrl.setApply(true);
		await ctrl.save();
		const asked = ctrl.ask.value;
		expect(asked).toMatchObject({
			merchant: "Cobweb Subscription Box",
			created: true,
			match: "COBWEB SUBSCRIPTION BOX",
		});
		expect(asked?.preview).toMatchObject({ count: 3, question: "Also apply to 3 earlier entries?" });
		expect(asked?.preview.sample.length).toBeGreaterThan(0);
		expect(asked?.preview.sample.length).toBeLessThanOrEqual(5);
		expect(bodies).toHaveLength(0);
		expect(ctrl.view()?.progress).toBe("2 of 4");
		expect(ctrl.focusTarget.value.id).toBe("ask");
		// Yes writes the alias with the apply the question named, and goes on.
		await ctrl.confirmApply();
		expect(bodies).toHaveLength(1);
		expect(bodies.at(0)).toMatchObject({ apply: { count: 3 } });
		expect(ctrl.ask.value).toBeUndefined();
		expect(ctrl.view()?.progress).toBe("3 of 4");
		expect(ctrl.notice.value?.lines.join(" ")).toContain("Applied to 3 entries.");
	});

	it("No saves only the place; Back to the form writes nothing and keeps what was typed", async () => {
		const bodies: unknown[] = [];
		const { ctrl } = await open((s) => ({
			...s,
			saveAlias: (body) => {
				bodies.push(body);
				return s.saveAlias(body);
			},
		}));
		ctrl.skip();
		ctrl.setName("Cobweb Subscription Box");
		ctrl.setApply(true);
		await ctrl.save();
		ctrl.cancelAsk();
		expect(ctrl.ask.value).toBeUndefined();
		expect(bodies).toHaveLength(0);
		expect(ctrl.form.value).toMatchObject({ name: "Cobweb Subscription Box", apply: true });
		expect(ctrl.focusTarget.value.id).toBe("save");
		await ctrl.save();
		await ctrl.saveAlone();
		expect(bodies).toHaveLength(1);
		expect(bodies.at(0)).not.toHaveProperty("apply");
		expect(ctrl.notice.value?.lines).toContain(W.savedAlone);
		expect(ctrl.view()?.progress).toBe("3 of 4");
	});

	it("moving to another step, or pressing while the answer is on its way, does not send a second write", async () => {
		const bodies: unknown[] = [];
		const { ctrl } = await open((s) => ({
			...s,
			saveAlias: (body) => {
				bodies.push(body);
				return s.saveAlias(body);
			},
		}));
		ctrl.skip();
		ctrl.setName("Cobweb Subscription Box");
		ctrl.setApply(true);
		await ctrl.save();
		await Promise.all([ctrl.confirmApply(), ctrl.confirmApply(), ctrl.saveAlone()]);
		expect(bodies).toHaveLength(1);
		// A question that is up closes when the step changes.
		const again = await open();
		again.ctrl.skip();
		again.ctrl.setName("Cobweb Subscription Box");
		again.ctrl.setApply(true);
		await again.ctrl.save();
		again.ctrl.back();
		expect(again.ctrl.ask.value).toBeUndefined();
	});

	it("a lost answer to Yes: pressing Yes again sends the same request id and writes once", async () => {
		const sent: string[] = [];
		let lose = true;
		const { ctrl, mock } = await open((s) => ({
			...s,
			saveAlias: async (body) => {
				sent.push(body.requestId);
				const result = await s.saveAlias(body);
				if (lose) {
					lose = false;
					throw new DataSourceError("Can't reach the server right now.");
				}
				return result;
			},
		}));
		ctrl.skip();
		ctrl.setName("Cobweb Subscription Box");
		ctrl.setApply(true);
		await ctrl.save();
		await ctrl.confirmApply();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem" });
		expect(ctrl.ask.value).toBeDefined();
		await ctrl.confirmApply();
		expect(sent).toHaveLength(2);
		expect(sent[1]).toBe(sent[0]);
		expect(ctrl.view()?.progress).toBe("3 of 4");
		expect(ctrl.notice.value).toMatchObject({ kind: "saved" });
		const rows = (await mock.aliasesSnapshot()).aliases;
		expect(rows.filter((a) => a.merchant === "Cobweb Subscription Box")).toHaveLength(1);
	});

	it("a lost answer, then Save again from the form: the write that landed is not planned a second time (S2)", async () => {
		const sent: string[] = [];
		let lose = true;
		const { ctrl } = await open((s) => ({
			...s,
			saveAlias: async (body) => {
				sent.push(body.requestId);
				const result = await s.saveAlias(body);
				if (lose) {
					lose = false;
					throw new DataSourceError("Can't reach the server right now.");
				}
				return result;
			},
		}));
		ctrl.setName("Moonlit Market");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem" });
		// The first write landed: planning again would say "already catches those words". The retry replays instead.
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({});
		expect(sent).toHaveLength(2);
		expect(sent[1]).toBe(sent[0]);
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.saved("Moonlit Market") });
		expect(ctrl.view()?.progress).toBe("2 of 4");
	});

	it("a lost answer, then Save with the box ticked, replays the confirmed write without asking again", async () => {
		const sent: string[] = [];
		let lose = true;
		const { ctrl } = await open((s) => ({
			...s,
			saveAlias: async (body) => {
				sent.push(body.requestId);
				const result = await s.saveAlias(body);
				if (lose) {
					lose = false;
					throw new DataSourceError("Can't reach the server right now.");
				}
				return result;
			},
		}));
		ctrl.skip();
		ctrl.setName("Cobweb Subscription Box");
		ctrl.setApply(true);
		await ctrl.save();
		await ctrl.confirmApply();
		ctrl.cancelAsk();
		await ctrl.save();
		expect(ctrl.ask.value).toBeUndefined();
		expect(sent).toHaveLength(2);
		expect(sent[1]).toBe(sent[0]);
		expect(ctrl.view()?.progress).toBe("3 of 4");
	});

	it("an answer from the server ends the press: the next one is new", async () => {
		const sent: string[] = [];
		const { ctrl } = await open((s) => ({
			...s,
			saveAlias: (body) => {
				sent.push(body.requestId);
				return Promise.reject(new DataSourceError("Nope.", { status: 500 }));
			},
		}));
		ctrl.setName("Moonlit Market");
		await ctrl.save();
		await ctrl.save();
		expect(new Set(sent).size).toBe(2);
	});

	it("Back onto a step already saved, then Save, writes nothing; Next goes on past it", async () => {
		const bodies: unknown[] = [];
		const { ctrl } = await open((s) => ({
			...s,
			saveAlias: (body) => {
				bodies.push(body);
				return s.saveAlias(body);
			},
		}));
		ctrl.setName("Moonlit Market");
		await ctrl.save();
		ctrl.back();
		expect(ctrl.view()).toMatchObject({ progress: "1 of 4", status: "saved", savedAs: "Moonlit Market" });
		await ctrl.save();
		expect(bodies).toHaveLength(1);
		expect(ctrl.errors.value).toEqual({});
		ctrl.next();
		expect(ctrl.view()?.progress).toBe("2 of 4");
	});

	it("the places follow a save without reading the page again; a gone place leaves the list", async () => {
		const reads = vi.fn();
		const tables = vi.fn();
		const { ctrl } = await open((s) => ({
			...s,
			cleanupWizard: () => {
				reads();
				return s.cleanupWizard();
			},
			aliasesSnapshot: () => {
				tables();
				return s.aliasesSnapshot();
			},
		}));
		expect(ctrl.places().map((p) => p.label)).not.toContain("Moonlit Market");
		ctrl.setName("Moonlit Market");
		await ctrl.save();
		expect(ctrl.places().map((p) => p.label)).toContain("Moonlit Market");
		expect(reads).toHaveBeenCalledTimes(1);
		expect(tables).toHaveBeenCalledTimes(1);
		// Saving to a place that exists leaves the list as it is.
		const before = ctrl.places();
		ctrl.setKind("existing");
		ctrl.setExisting("alias-2");
		await ctrl.save();
		expect(ctrl.places()).toEqual(before);
	});

	it("a place gone since the page opened is said in words and leaves the list", async () => {
		const { ctrl } = await open((s) => ({
			...s,
			saveAlias: () => Promise.resolve({ kind: "gone", message: "That alias is gone." }),
		}));
		const first = ctrl.places().at(0);
		ctrl.setKind("existing");
		ctrl.setExisting(first?.value ?? "");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "gone", lines: ["That alias is gone."] });
		expect(ctrl.places().map((p) => p.value)).not.toContain(first?.value);
	});

	it("typing in a field takes its mistake off, and typing in another leaves it", async () => {
		const { ctrl } = await open();
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ name: "Type a name for this place." });
		ctrl.setMatch("MOONLIT");
		expect(ctrl.errors.value).toEqual({ name: "Type a name for this place." });
		ctrl.setName("M");
		expect(ctrl.errors.value).toEqual({});
		ctrl.setMatch("  ");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ match: "Type the bank words to look for." });
		ctrl.setMatch("MOONLIT");
		expect(ctrl.errors.value).toEqual({});
		ctrl.setKind("existing");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ choice: "Pick a place from the list." });
		ctrl.setExisting("alias-1");
		expect(ctrl.errors.value).toEqual({});
	});

	it("without the box ticked nothing is asked and no entry changes", async () => {
		const previews = vi.fn();
		const { ctrl } = await open((s) => ({ ...s, previewAliasApply: previews }));
		ctrl.setName("Moonlit Market");
		await ctrl.save();
		expect(previews).not.toHaveBeenCalled();
		expect(ctrl.notice.value?.lines).toContain(W.savedAlone);
	});

	it("a place gone since the question is said in words and nothing is saved", async () => {
		const save = vi.fn();
		const { ctrl } = await open((s) => ({
			...s,
			previewAliasApply: () => Promise.resolve({ kind: "gone", message: "That alias is gone." }),
			saveAlias: save,
		}));
		ctrl.setName("Moonlit Market");
		ctrl.setApply(true);
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "gone", lines: ["That alias is gone."] });
		expect(save).not.toHaveBeenCalled();
	});

	it("presses while one is on its way do nothing", async () => {
		const save = vi.fn((body: Parameters<DataSource["saveAlias"]>[0]) =>
			createMockDataSource({ as: "admin" }).saveAlias(body),
		);
		const { ctrl } = await open((s) => ({ ...s, saveAlias: save }));
		ctrl.setName("Moonlit Market");
		await Promise.all([ctrl.save(), ctrl.save()]);
		expect(save).toHaveBeenCalledTimes(1);
	});
});

describe("moving", () => {
	it("skip, back and the end: the position and focus", async () => {
		const { ctrl } = await open();
		ctrl.skip();
		expect(ctrl.view()?.progress).toBe("2 of 4");
		expect(ctrl.form.value.match).toBe("COBWEB SUBSCRIPTION BOX");
		ctrl.back();
		expect(ctrl.view()).toMatchObject({ progress: "1 of 4", status: "skipped" });
		ctrl.skip();
		ctrl.skip();
		ctrl.skip();
		ctrl.skip();
		expect(ctrl.view()).toMatchObject({ kind: "done", skippedCount: 4 });
		ctrl.review();
		expect(ctrl.view()?.progress).toBe("1 of 4");
		expect(ctrl.focusTarget.value.id).toBe("heading");
	});
});

describe("Bob's names", () => {
	const proposing =
		(name: string, bankNames: string[]) =>
		(s: DataSource): DataSource => ({
			...s,
			proposeAliasCleanup: () =>
				Promise.resolve({
					kind: "proposal",
					groups: [{ id: "g1", name, aliasIds: [], bankNames }],
					dropped: 0,
					looked: 1,
					remaining: 0,
				}),
		});

	it("a name idea for the step shows as a chip; pressing it only fills the field, nothing is saved", async () => {
		const save = vi.fn();
		const { ctrl } = await open((s) => ({
			...proposing("Moonlit Market", ["MOONLIT MARKET #4412"])(s),
			saveAlias: save,
		}));
		expect(ctrl.bobName()).toBeUndefined();
		await ctrl.askBob();
		expect(ctrl.bob.value.kind).toBe("ready");
		expect(ctrl.bobName()).toBe("Moonlit Market");
		ctrl.useBob("Moonlit Market");
		expect(ctrl.form.value).toMatchObject({ kind: "new", name: "Moonlit Market" });
		expect(save).not.toHaveBeenCalled();
		expect(ctrl.focusTarget.value.id).toBe("field:name");
		// Another step has no idea from Bob: no chip.
		ctrl.skip();
		expect(ctrl.bobName()).toBeUndefined();
	});

	it("resting, no model and a lost connection are said in words and change nothing", async () => {
		const { ctrl } = await open((s) => ({
			...s,
			proposeAliasCleanup: () =>
				Promise.resolve({ kind: "resting", text: "Resting.", back: "2026-12-04T00:00:00.000Z" }),
		}));
		await ctrl.askBob();
		expect(ctrl.bob.value).toEqual({ kind: "problem", text: "Resting." });
		const down = await open((s) => ({ ...s, proposeAliasCleanup: () => Promise.reject(new Error("x")) }));
		await down.ctrl.askBob();
		expect(down.ctrl.bob.value).toEqual({ kind: "problem", text: W.unreachable });
	});
});
