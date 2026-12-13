import { describe, expect, it, vi } from "vitest";
import type { TidyGroup } from "@home-budget/core";
import type { AliasCleanupResult } from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createTidyController } from "../src/pages/aliases/tidy-controller.ts";
import { TIDY_WORDS as W } from "../src/pages/aliases/tidy-words.ts";
import { changeToasts } from "../src/toast/toasts.ts";

// "Tidy up with Bob": ask, hold, tick, check, apply. The canned mock batch has three groups (one alias plus bank names, the same, and
// bank names only); the merge tests seed three spellings of one company and wrap the source to propose them.

const SPELLINGS = [
	["Cobweb", "Cobweb Box"],
	["Cobweb Subscription", "Cobweb Subscription"],
	["Cobweb Subscription Box", "Cobweb Subscription Box Co"],
] as const;

let counter = 0;
const nextId = (): string => `tidy-${String((counter += 1)).padStart(4, "0")}`;

/** The demo table as the admin, a controller on it, and the mock itself (to look at what was written). */
function ready(wrap: (source: DataSource) => DataSource = (s) => s) {
	const mock = createMockDataSource({ as: "admin" });
	const changed = vi.fn();
	const source = wrap(mock);
	const ctrl = createTidyController(source, changed, nextId);
	return { ctrl, mock, source, changed };
}

/** A source that proposes exactly `answer`, whatever the table. */
const proposing =
	(answer: AliasCleanupResult | Error) =>
	(source: DataSource): DataSource => ({
		...source,
		proposeAliasCleanup: () => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)),
	});

const proposal = (
	groups: readonly TidyGroup[],
	more: { readonly remaining?: number; readonly next?: string } = {},
): AliasCleanupResult => ({
	kind: "proposal",
	groups,
	dropped: 0,
	looked: 9,
	remaining: more.remaining ?? 0,
	...(more.next === undefined ? {} : { next: more.next }),
});

/** Two aliases of one company that disagree on envelope and owner, and one proposal that merges them. */
async function disagreeing() {
	const mock = createMockDataSource({ as: "admin" });
	await mock.saveAlias({
		requestId: "dis-0",
		match: "Cobweb",
		merchant: "Cobweb Box",
		envelopeId: "groceries",
		owner: "gomez",
		cardPayment: false,
		notes: "",
	});
	await mock.saveAlias({
		requestId: "dis-1",
		match: "Cobweb Subscription",
		merchant: "Cobweb Box Co",
		envelopeId: "shopping",
		owner: "morticia",
		cardPayment: false,
		notes: "",
	});
	const list = await mock.aliasesSnapshot();
	const ids = ["Cobweb", "Cobweb Subscription"].map((m) => list.aliases.find((a) => a.match === m)?.id ?? "");
	const group: TidyGroup = { id: "g1", name: "Cobweb Box", aliasIds: ids, bankNames: [] };
	const wrap = (s: DataSource): DataSource => ({
		...s,
		proposeAliasCleanup: () => Promise.resolve(proposal([group, { ...ALONE, id: "g2" }])),
		aliasesSnapshot: () => mock.aliasesSnapshot(),
		previewAliasMerge: (b) => mock.previewAliasMerge(b),
		mergeAliases: (b) => mock.mergeAliases(b),
		saveAlias: (b) => mock.saveAlias(b),
	});
	return { mock, ids, group, wrap };
}

/** A bank-names-only group: it cannot disagree. */
const ALONE: TidyGroup = {
	id: "g2",
	name: "Acorn Bakery",
	aliasIds: [],
	bankNames: ["Acorn Bakery 3", "ACORN BAKERY 9"],
};

/** The three spellings saved, and one proposal that merges them. */
async function cobwebs() {
	const mock = createMockDataSource({ as: "admin" });
	for (const [n, [match, merchant]] of SPELLINGS.entries()) {
		await mock.saveAlias({ requestId: `seed-${String(n)}`, match, merchant, cardPayment: false, notes: "" });
	}
	const list = await mock.aliasesSnapshot();
	const ids = SPELLINGS.map(([match]) => list.aliases.find((a) => a.match === match)?.id ?? "");
	const [keepId = ""] = ids;
	const group: TidyGroup = {
		id: "g1",
		keepId,
		name: "Cobweb Subscription Box",
		aliasIds: ids,
		bankNames: ["Spider Web Co 7"],
	};
	return { mock, ids, group, keepId };
}

describe("asking for a batch", () => {
	it("starts idle, shows running with focus on the status, then holds the proposals unticked and writes nothing", async () => {
		const { ctrl, mock, changed } = ready();
		expect(ctrl.phase.value.kind).toBe("idle");
		const before = JSON.stringify((await mock.aliasesSnapshot()).aliases);
		const run = ctrl.start();
		expect(ctrl.phase.value).toEqual({ kind: "running", next: false });
		expect(ctrl.focusTarget.value.id).toBe("status");
		await run;
		expect(ctrl.phase.value.kind).toBe("proposals");
		expect(ctrl.focusTarget.value.id).toBe("heading");
		expect(ctrl.cards.value.map((c) => c.ticked)).toEqual([false, false, false]);
		expect(ctrl.batchInfo.value).toMatchObject({ remaining: 0, dropped: 0 });
		expect(JSON.stringify((await mock.aliasesSnapshot()).aliases)).toBe(before);
		expect(changed).not.toHaveBeenCalled();
	});

	it("names the members in words, from the alias list", async () => {
		const { ctrl } = ready();
		await ctrl.start();
		const [first, , third] = ctrl.views();
		// Each alias says its envelope and owner in words (drawn from the admin's own list, never sent to the model).
		expect(first?.members.map((m) => m.text)).toEqual([
			W.aliasMember("Hemlock & Co.", "Hemlock & Co", "Shopping", "Not set", false),
			W.bankMember("Hemlock Cafe 12"),
			W.bankMember("HMLK CO 8812"),
		]);
		expect(first?.heading).toBe(W.groupHeading(1, 3));
		expect(third?.onlyBank).toBe(true);
		expect(first?.onlyBank).toBe(false);
	});

	it("a second press while one is running does nothing", async () => {
		const propose = vi.fn(() => new Promise<AliasCleanupResult>(() => undefined));
		const { ctrl } = ready((s) => ({ ...s, proposeAliasCleanup: propose }));
		void ctrl.start();
		await ctrl.start();
		expect(propose).toHaveBeenCalledTimes(1);
	});

	it.each([
		[
			"resting",
			{ kind: "resting", text: "Bob is resting until tomorrow.", back: "2026-12-11T00:00:00.000Z" },
		],
	] as const)("%s: shows the words and no cards", async (_name, answer) => {
		const { ctrl } = ready(proposing(answer));
		await ctrl.start();
		expect(ctrl.phase.value).toEqual({ kind: "resting", text: answer.text });
		expect(ctrl.cards.value).toEqual([]);
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it.each(["unavailable", "junk"] as const)("%s: a problem with the server's words", async (kind) => {
		const { ctrl } = ready(proposing({ kind, text: "Words from the server." }));
		await ctrl.start();
		expect(ctrl.phase.value).toEqual({ kind: "problem", why: kind, text: "Words from the server." });
	});

	it("a server that can't be reached is a problem, with the error's words when it has some", async () => {
		const { ctrl } = ready(proposing(new DataSourceError("Offline.")));
		await ctrl.start();
		expect(ctrl.phase.value).toEqual({ kind: "problem", why: "unreachable", text: "Offline." });
		const other = ready(proposing(new Error("boom")));
		await other.ctrl.start();
		expect(other.ctrl.phase.value).toEqual({ kind: "problem", why: "unreachable", text: W.unreachable });
	});

	it("no groups is 'nothing to tidy', and does not read the alias list", async () => {
		const snapshot = vi.fn();
		const { ctrl } = ready((s) => ({
			...proposing(proposal([]))(s),
			aliasesSnapshot: snapshot,
		}));
		await ctrl.start();
		expect(ctrl.phase.value.kind).toBe("nothing");
		expect(snapshot).not.toHaveBeenCalled();
	});

	it("Try again after a problem works, and a later answer replaces it", async () => {
		let n = 0;
		const { ctrl } = ready((s) => ({
			...s,
			proposeAliasCleanup: (body) =>
				(n += 1) === 1 ? Promise.reject(new Error("x")) : s.proposeAliasCleanup(body),
		}));
		await ctrl.start();
		expect(ctrl.phase.value.kind).toBe("problem");
		await ctrl.start();
		expect(ctrl.phase.value.kind).toBe("proposals");
	});

	it("the next batch sends the cursor and says it is the next batch while it runs", async () => {
		const bodies: unknown[] = [];
		const { ctrl } = ready((s) => ({
			...s,
			proposeAliasCleanup: (body) => {
				bodies.push(body);
				return Promise.resolve(proposal([], { remaining: 4, next: "after-this" }));
			},
		}));
		await ctrl.start();
		expect(ctrl.batchInfo.value?.next).toBe("after-this");
		const run = ctrl.nextBatch();
		expect(ctrl.phase.value).toEqual({ kind: "running", next: true });
		await run;
		expect(bodies).toEqual([{}, { cursor: "after-this" }]);
	});

	it("nextBatch with no cursor does nothing", async () => {
		const { ctrl } = ready();
		await ctrl.start();
		await ctrl.nextBatch();
		expect(ctrl.phase.value.kind).toBe("proposals");
	});
});

describe("ticking, naming and skipping", () => {
	it("ticks one, ticks all, unticks all", async () => {
		const { ctrl } = ready();
		await ctrl.start();
		ctrl.setTicked("g2", true);
		expect(ctrl.cards.value.map((c) => c.ticked)).toEqual([false, true, false]);
		ctrl.tickAll(true);
		expect(ctrl.cards.value.every((c) => c.ticked)).toBe(true);
		ctrl.tickAll(false);
		expect(ctrl.cards.value.some((c) => c.ticked)).toBe(false);
	});

	it("a group whose aliases disagree says so on its card, with what the merge would pick, and Tick every group leaves it alone", async () => {
		const { wrap, mock } = await disagreeing();
		const { ctrl } = ready(wrap);
		await ctrl.start();
		const [first, second] = ctrl.views();
		expect(first?.disagree?.title).toBe("These disagree on envelope and owner");
		expect(first?.disagree?.body).toContain("envelope Groceries and owner Gomez");
		expect(first?.members.map((m) => m.text)).toEqual([
			expect.stringContaining("Envelope: Groceries. Owner: Gomez."),
			expect.stringContaining("Envelope: Shopping. Owner: Morticia."),
		]);
		expect(second?.disagree).toBeUndefined();
		// Never ticked by default, and not by Tick every group either.
		expect(ctrl.cards.value.map((c) => c.ticked)).toEqual([false, false]);
		ctrl.tickAll(true);
		expect(ctrl.cards.value.map((c) => c.ticked)).toEqual([false, true]);
		// By hand it can be ticked, and Untick takes everything.
		ctrl.setTicked("g1", true);
		expect(ctrl.cards.value.map((c) => c.ticked)).toEqual([true, true]);
		ctrl.tickAll(false);
		expect(ctrl.cards.value.map((c) => c.ticked)).toEqual([false, false]);
		// The summary lists every alias's change, so nothing happens unseen.
		ctrl.setTicked("g1", true);
		await ctrl.check();
		const phase = ctrl.phase.value;
		const item = phase.kind === "confirm" ? phase.items.at(0) : undefined;
		const lines = item?.plan.ok ? item.plan.lines : [];
		expect(lines.at(1)).toContain("These disagree on envelope and owner");
		expect(lines.some((line) => line.includes("Kept"))).toBe(true);
		expect(lines.some((line) => line.includes("Its envelope Shopping is not kept"))).toBe(true);
		// Checking writes nothing.
		expect(mock.archivedAliases()).toHaveLength(0);
	});

	it("renaming changes only that card, and a name core won't take shows its reason live", async () => {
		const { ctrl } = ready();
		await ctrl.start();
		ctrl.setName("g1", "Hemlock Hall");
		expect(ctrl.cards.value.map((c) => c.name)).toEqual([
			"Hemlock Hall",
			"The Raven's Roost",
			"Wednesday Wigs",
		]);
		expect(ctrl.views().every((v) => v.problem === undefined)).toBe(true);
		ctrl.setName("g1", "The Raven's Roost");
		const [first] = ctrl.views();
		expect(first?.problem).toMatch(/^Can't be applied as it is: /);
	});

	it("skipping drops the card, moves focus to the card that took its place, and the last skip means nothing is left", async () => {
		const { ctrl } = ready();
		await ctrl.start();
		ctrl.skip("g1");
		expect(ctrl.cards.value.map((c) => c.group.id)).toEqual(["g2", "g3"]);
		expect(ctrl.focusTarget.value.id).toBe("card:g2");
		ctrl.skip("g3");
		expect(ctrl.focusTarget.value.id).toBe("card:g2");
		ctrl.skip("g2");
		expect(ctrl.phase.value.kind).toBe("nothing");
		expect(ctrl.focusTarget.value.id).toBe("status");
		ctrl.skip("nope");
		expect(ctrl.cards.value).toEqual([]);
	});

	it("close throws the suggestions away and returns focus to the start button", async () => {
		const { ctrl } = ready();
		await ctrl.start();
		ctrl.close();
		expect(ctrl.phase.value.kind).toBe("idle");
		expect(ctrl.cards.value).toEqual([]);
		expect(ctrl.batchInfo.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("start");
	});
});

describe("checking the ticked groups", () => {
	it("does nothing with none ticked", async () => {
		const { ctrl } = ready();
		await ctrl.start();
		await ctrl.check();
		expect(ctrl.phase.value.kind).toBe("proposals");
	});

	it("plans each ticked group and totals them, writing nothing", async () => {
		const { ctrl, mock, changed } = ready();
		await ctrl.start();
		ctrl.setTicked("g1", true);
		ctrl.setTicked("g3", true);
		const before = JSON.stringify((await mock.aliasesSnapshot()).aliases);
		await ctrl.check();
		const phase = ctrl.phase.value;
		expect(phase.kind).toBe("confirm");
		if (phase.kind !== "confirm") return;
		expect(phase.items.map((i) => [i.id, i.plan.ok])).toEqual([
			["g1", true],
			["g3", true],
		]);
		expect(ctrl.totals()).toMatchObject({ groups: 2, archives: 0, spellings: 4, creates: 1 });
		expect(ctrl.focusTarget.value.id).toBe("heading");
		expect(JSON.stringify((await mock.aliasesSnapshot()).aliases)).toBe(before);
		expect(changed).not.toHaveBeenCalled();
	});

	it("keeps a refused group in the list with its reason, and Go back returns to the cards with focus on Apply", async () => {
		const { ctrl } = ready();
		await ctrl.start();
		ctrl.setName("g1", "The Raven's Roost");
		ctrl.setTicked("g1", true);
		await ctrl.check();
		const phase = ctrl.phase.value;
		expect(phase.kind === "confirm" && phase.items.at(0)?.plan.ok).toBe(false);
		ctrl.back();
		expect(ctrl.phase.value.kind).toBe("proposals");
		expect(ctrl.focusTarget.value.id).toBe("apply");
	});

	it("a merge the server's check refuses (or can't find) is refused in the list, with the server's words", async () => {
		const { mock, group } = await cobwebs();
		for (const answer of [
			{ kind: "refused", errors: { merchant: "No." }, first: "merchant" } as const,
			{ kind: "gone", message: "Gone already." } as const,
		]) {
			const { ctrl } = ready((s) => ({
				...proposing(proposal([group]))(s),
				aliasesSnapshot: () => mock.aliasesSnapshot(),
				previewAliasMerge: () => Promise.resolve(answer),
			}));
			await ctrl.start();
			ctrl.setTicked("g1", true);
			await ctrl.check();
			const phase = ctrl.phase.value;
			const plan = phase.kind === "confirm" ? phase.items.at(0)?.plan : undefined;
			expect(plan?.ok).toBe(false);
			expect(plan?.ok === false ? plan.reason : "").toBe(answer.kind === "gone" ? "Gone already." : "No.");
		}
	});

	it("a check that can't reach the server keeps the cards and says so", async () => {
		let reads = 0;
		const { ctrl } = ready((s) => ({
			...s,
			aliasesSnapshot: () =>
				(reads += 1) === 2 ? Promise.reject(new DataSourceError("Offline.")) : s.aliasesSnapshot(),
		}));
		await ctrl.start();
		ctrl.setTicked("g1", true);
		await ctrl.check();
		expect(ctrl.phase.value.kind).toBe("proposals");
		expect(ctrl.batchProblem.value).toBe("Offline.");
		expect(ctrl.focusTarget.value.id).toBe("apply");
		ctrl.back();
		expect(ctrl.batchProblem.value).toBeUndefined();
	});
});

describe("applying", () => {
	it("adds the bank names as spellings and makes a new alias for a bank-only group, then tells the page", async () => {
		const { ctrl, mock, changed } = ready();
		await ctrl.start();
		ctrl.tickAll(true);
		await ctrl.check();
		await ctrl.confirm();
		const phase = ctrl.phase.value;
		expect(phase.kind).toBe("applied");
		if (phase.kind !== "applied") return;
		expect(phase.outcomes.map((o) => o.status)).toEqual(["done", "done", "done"]);
		expect(phase.outcomes.at(2)?.created).toBe(true);
		const list = (await mock.aliasesSnapshot()).aliases;
		expect(list.find((a) => a.merchant === "Hemlock & Co.")?.match).toContain("HMLK CO 8812");
		expect(list.some((a) => a.merchant === "Wednesday Wigs")).toBe(true);
		expect(ctrl.cards.value).toEqual([]);
		expect(changed).toHaveBeenCalledTimes(1);
		expect(ctrl.focusTarget.value.id).toBe("heading");
		// The change notice says there is no way back, and why.
		expect(changeToasts.value.toasts.at(-1)).toMatchObject({
			phase: "final",
			text: `Saved ${W.toastSubject}. It can't be undone. ${W.cantUndo}`,
		});
	});

	it("only the ticked groups are applied; the others stay for later", async () => {
		const { ctrl, mock } = ready();
		await ctrl.start();
		ctrl.setTicked("g3", true);
		await ctrl.check();
		await ctrl.confirm();
		expect(ctrl.cards.value.map((c) => c.group.id)).toEqual(["g1", "g2"]);
		expect((await mock.aliasesSnapshot()).aliases.some((a) => a.merchant === "Wednesday Wigs")).toBe(true);
		ctrl.continueAfter();
		expect(ctrl.phase.value.kind).toBe("proposals");
		expect(ctrl.focusTarget.value.id).toBe("heading");
	});

	it("merges two or more aliases into the kept one, archives the rest and adds the bank name", async () => {
		const { mock, group, keepId } = await cobwebs();
		const { ctrl, changed } = ready((s) => ({
			...s,
			proposeAliasCleanup: () => Promise.resolve(proposal([group])),
			aliasesSnapshot: () => mock.aliasesSnapshot(),
			previewAliasMerge: (b) => mock.previewAliasMerge(b),
			mergeAliases: (b) => mock.mergeAliases(b),
			saveAlias: (b) => mock.saveAlias(b),
		}));
		await ctrl.start();
		ctrl.setTicked("g1", true);
		await ctrl.check();
		expect(ctrl.phase.value.kind).toBe("confirm");
		await ctrl.confirm();
		const phase = ctrl.phase.value;
		expect(phase.kind === "applied" && phase.outcomes.at(0)).toMatchObject({
			status: "done",
			archived: 2,
			added: 1,
		});
		const list = (await mock.aliasesSnapshot()).aliases;
		expect(list.find((a) => a.id === keepId)?.match).toContain("Spider Web Co 7");
		expect(list.filter((a) => a.match.startsWith("Cobweb"))).toHaveLength(1);
		expect(mock.archivedAliases()).toHaveLength(2);
		expect(changed).toHaveBeenCalledTimes(1);
	});

	it("writes the bank names back as the whole row, so a field the page doesn't know survives", async () => {
		const { mock, group, keepId } = await cobwebs();
		const written: object[] = [];
		const { ctrl } = ready((s) => ({
			...s,
			proposeAliasCleanup: () => Promise.resolve(proposal([group])),
			aliasesSnapshot: async () => {
				const list = await mock.aliasesSnapshot();
				return { ...list, aliases: list.aliases.map((a) => ({ ...a, varies: true })) };
			},
			previewAliasMerge: (b) => mock.previewAliasMerge(b),
			mergeAliases: (b) => mock.mergeAliases(b),
			saveAlias: (b) => {
				written.push(b);
				return mock.saveAlias(b);
			},
		}));
		await ctrl.start();
		ctrl.setTicked("g1", true);
		await ctrl.check();
		await ctrl.confirm();
		expect(written).toHaveLength(1);
		expect(written[0]).toMatchObject({ id: keepId, varies: true });
		expect(JSON.stringify(written[0])).toContain("Spider Web Co 7");
	});

	it("a merge the server refuses at the write is a failed group with its reason, and nothing is reported as changed", async () => {
		const { mock, group } = await cobwebs();
		const { ctrl, changed } = ready((s) => ({
			...s,
			proposeAliasCleanup: () => Promise.resolve(proposal([group])),
			aliasesSnapshot: () => mock.aliasesSnapshot(),
			previewAliasMerge: (b) => mock.previewAliasMerge(b),
			mergeAliases: () =>
				Promise.resolve({ kind: "refused", errors: { merchant: "Not that." }, first: "merchant" }),
		}));
		await ctrl.start();
		ctrl.setTicked("g1", true);
		await ctrl.check();
		await ctrl.confirm();
		const phase = ctrl.phase.value;
		expect(phase.kind === "applied" && phase.outcomes.at(0)).toMatchObject({
			status: "failed",
			reason: "Not that.",
		});
		expect(ctrl.cards.value.map((c) => c.group.id)).toEqual(["g1"]);
		expect(changed).not.toHaveBeenCalled();
	});

	it("a merge that went through but whose spellings were refused is partial: the card stays as what is left, and the outcome lists the bank names", async () => {
		const { mock, group, keepId } = await cobwebs();
		let refuse = true;
		const { ctrl, changed } = ready((s) => ({
			...s,
			proposeAliasCleanup: () => Promise.resolve(proposal([group])),
			aliasesSnapshot: () => mock.aliasesSnapshot(),
			previewAliasMerge: (b) => mock.previewAliasMerge(b),
			mergeAliases: (b) => mock.mergeAliases(b),
			saveAlias: (b) =>
				refuse ? Promise.resolve({ kind: "gone", message: "That alias is gone." }) : mock.saveAlias(b),
		}));
		await ctrl.start();
		ctrl.setName("g1", "Cobweb Subscription Box");
		ctrl.setTicked("g1", true);
		await ctrl.check();
		await ctrl.confirm();
		const phase = ctrl.phase.value;
		expect(phase.kind === "applied" && phase.outcomes.at(0)).toMatchObject({
			status: "partial",
			archived: 2,
			reason: "That alias is gone.",
			leftover: ["Spider Web Co 7"],
			keepId,
		});
		// The page is told (the merge is written), and the group is still on the page: the alias that holds the place plus the bank
		// names that were not added, unticked, with its name as typed, so the admin can try again from here.
		expect(changed).toHaveBeenCalledTimes(1);
		expect(ctrl.cards.value).toHaveLength(1);
		expect(ctrl.cards.value.at(0)).toMatchObject({
			name: "Cobweb Subscription Box",
			ticked: false,
			group: { id: "g1", aliasIds: [keepId], bankNames: ["Spider Web Co 7"] },
		});
		const [view] = ctrl.views();
		expect(view?.members.map((m) => m.kind)).toEqual(["alias", "bank"]);
		expect(view?.problem).toBeUndefined();
		// Try again from the page: it now only adds the bank name.
		refuse = false;
		ctrl.continueAfter();
		ctrl.setTicked("g1", true);
		await ctrl.check();
		await ctrl.confirm();
		const again = ctrl.phase.value;
		expect(again.kind === "applied" && again.outcomes.at(0)).toMatchObject({
			status: "done",
			archived: 0,
			added: 1,
		});
		expect(ctrl.cards.value).toEqual([]);
		expect((await mock.aliasesSnapshot()).aliases.find((a) => a.id === keepId)?.match).toContain(
			"Spider Web Co 7",
		);
	});

	it("when the server can't be reached midway, the group fails, the rest are 'not tried' and stay ticked", async () => {
		let saves = 0;
		// Break the second write: a source whose saveAlias throws on its second call.
		const {
			ctrl: c2,
			mock,
			changed,
		} = ready((s) => ({
			...s,
			saveAlias: (b) => {
				saves += 1;
				return saves === 2 ? Promise.reject(new DataSourceError("Offline.")) : s.saveAlias(b);
			},
		}));
		await c2.start();
		c2.tickAll(true);
		await c2.check();
		await c2.confirm();
		const phase = c2.phase.value;
		expect(phase.kind === "applied" && phase.outcomes.map((o) => o.status)).toEqual([
			"done",
			"failed",
			"not-tried",
		]);
		expect(c2.cards.value.map((c) => [c.group.id, c.ticked])).toEqual([
			["g2", true],
			["g3", true],
		]);
		expect((await mock.aliasesSnapshot()).aliases.some((a) => a.merchant === "Wednesday Wigs")).toBe(false);
		expect(changed).toHaveBeenCalledTimes(1);
	});

	it("an unreachable error with no words falls back to the page's own", async () => {
		const { ctrl } = ready((s) => ({ ...s, saveAlias: () => Promise.reject(new Error("x")) }));
		await ctrl.start();
		ctrl.setTicked("g1", true);
		await ctrl.check();
		await ctrl.confirm();
		const phase = ctrl.phase.value;
		expect(phase.kind === "applied" && phase.outcomes.at(0)?.reason).toBe(W.unreachableMidway);
	});

	it("a press sent again reuses the request id of a write that did not finish, so it writes once", async () => {
		const { mock, group } = await cobwebs();
		const seen: string[] = [];
		let first = true;
		const wrap = (s: DataSource): DataSource => ({
			...s,
			proposeAliasCleanup: () => Promise.resolve(proposal([group])),
			aliasesSnapshot: () => mock.aliasesSnapshot(),
			previewAliasMerge: (b) => mock.previewAliasMerge(b),
			mergeAliases: (b) => {
				seen.push(b.requestId);
				if (first) {
					first = false;
					return Promise.reject(new DataSourceError("Offline."));
				}
				return mock.mergeAliases(b);
			},
			saveAlias: (b) => mock.saveAlias(b),
		});
		const { ctrl } = ready(wrap);
		await ctrl.start();
		ctrl.setTicked("g1", true);
		await ctrl.check();
		await ctrl.confirm();
		expect(ctrl.cards.value).toHaveLength(1);
		ctrl.continueAfter();
		await ctrl.check();
		await ctrl.confirm();
		expect(seen).toHaveLength(2);
		expect(seen.at(0)).toBe(seen.at(1));
		expect(ctrl.cards.value).toEqual([]);
	});

	it("confirm does nothing outside the summary, or when no group can be applied", async () => {
		const { ctrl, changed } = ready();
		await ctrl.start();
		await ctrl.confirm();
		expect(ctrl.phase.value.kind).toBe("proposals");
		ctrl.setName("g1", "The Raven's Roost");
		ctrl.setTicked("g1", true);
		await ctrl.check();
		await ctrl.confirm();
		expect(ctrl.phase.value.kind).toBe("confirm");
		expect(changed).not.toHaveBeenCalled();
	});

	it("when an alias of the group was removed after the check, the group fails in core's words and writes nothing", async () => {
		const { ctrl, mock, changed } = ready();
		await ctrl.start();
		ctrl.setTicked("g2", true);
		await ctrl.check();
		await mock.removeAlias("alias-4", "meanwhile");
		await ctrl.confirm();
		const phase = ctrl.phase.value;
		const outcome = phase.kind === "applied" ? phase.outcomes.at(0) : undefined;
		expect(outcome?.status).toBe("failed");
		expect(outcome?.reason).toMatch(/gone/i);
		expect(changed).not.toHaveBeenCalled();
		expect(ctrl.cards.value.map((c) => c.group.id)).toEqual(["g1", "g2", "g3"]);
	});

	it("after the summary with nothing left it shows 'nothing', and the next batch carries on", async () => {
		const { ctrl } = ready(proposing(proposal([], { next: "c", remaining: 3 })));
		await ctrl.start();
		expect(ctrl.phase.value.kind).toBe("nothing");
		ctrl.continueAfter();
		expect(ctrl.phase.value.kind).toBe("nothing");
	});
});
