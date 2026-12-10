import { describe, expect, it } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createLedgerController, type LedgerController } from "../src/pages/ledger/ledger-controller.ts";

// The Ledger's "What is it?" type-ahead (MR-201) and the offer after a rename (MR-202), on the controller.

const ids = (): (() => string) => {
	let n = 0;
	return () => `req-${String((n += 1))}`;
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (): Promise<void> => {
	await tick();
	await tick();
	await tick();
};

async function ready(as: "admin" | "member" = "admin") {
	const mock = createMockDataSource({ now: demoNow, as });
	const ctrl = createLedgerController(mock, ids());
	await ctrl.start();
	return { ctrl, mock };
}

const entryOf = (ctrl: LedgerController, name: string, date: string) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error("not ready");
	const found = state.view.columns
		.flatMap((c) => c.entries)
		.find((e) => e.name === name && e.date === parseIsoDate(date));
	if (found === undefined) throw new Error(`no entry ${name}`);
	return found;
};

/** A line the bank made, still open (Pending): its note is "The Raven's Roost". */
const openRaven = async (ctrl: LedgerController) => {
	ctrl.openEntry(entryOf(ctrl, "The Raven's Roost", "2026-12-02"));
	await settle();
};

describe("the type-ahead on the Add form", () => {
	it("suggests alias names for what is typed, for the admin", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		await settle();
		expect(ctrl.suggestions.value).toEqual([]);
		ctrl.setNote("grave");
		expect(ctrl.suggestions.value).toEqual(["Graveside Fuel", "Graveside Grocer"]);
		ctrl.setNote("ravens");
		expect(ctrl.suggestions.value).toEqual(["The Raven's Roost"]);
		ctrl.setNote("Graveside Grocer");
		expect(ctrl.suggestions.value).toEqual([]);
		ctrl.setNote("grave #gifts");
		expect(ctrl.suggestions.value).toEqual([]);
	});

	it("suggests the same names to a Member, who never gets a Match", async () => {
		const { ctrl } = await ready("member");
		ctrl.openAdd();
		await settle();
		ctrl.setNote("grave");
		expect(ctrl.suggestions.value).toEqual(["Graveside Fuel", "Graveside Grocer"]);
		expect(ctrl.aliasNames.value.every((n) => n.match === undefined)).toBe(true);
		// The bank's words are not names: a Member typing one gets nothing.
		ctrl.setNote("crypt card");
		expect(ctrl.suggestions.value).toEqual(["Crypt Card"]);
		ctrl.setNote("atm");
		expect(ctrl.suggestions.value).toEqual([]);
	});

	it("reads the names once, and a failure just means no suggestions", async () => {
		const mock = createMockDataSource({ now: demoNow, as: "admin" });
		let reads = 0;
		const counted = new Proxy(mock, {
			get(target, key, receiver) {
				if (key === "aliasNames") {
					return () => {
						reads += 1;
						return reads === 1 ? Promise.reject(new Error("down")) : target.aliasNames();
					};
				}
				return Reflect.get(target, key, receiver) as unknown;
			},
		});
		const ctrl = createLedgerController(counted, ids());
		await ctrl.start();
		ctrl.openAdd();
		await settle();
		ctrl.setNote("grave");
		expect(ctrl.suggestions.value).toEqual([]);
		// Opening again tries again; once read, it is not read a third time.
		ctrl.closeAdd();
		ctrl.openAdd();
		await settle();
		ctrl.closeAdd();
		ctrl.openAdd();
		await settle();
		expect(reads).toBe(2);
		expect(ctrl.suggestions.value).toEqual(["Graveside Fuel", "Graveside Grocer"]);
	});
});

describe("the type-ahead on the edit form", () => {
	it("suggests as the name is changed, and not the name it already has", async () => {
		const { ctrl } = await ready();
		await openRaven(ctrl);
		expect(ctrl.eSuggestions.value).toEqual([]);
		ctrl.setEditNote("hem");
		expect(ctrl.eSuggestions.value).toEqual(["Hemlock & Co."]);
	});
});

describe("the offer after a rename (admin, a line the bank made)", () => {
	it("offers nothing until the name changes", async () => {
		const { ctrl } = await ready();
		await openRaven(ctrl);
		expect(ctrl.renameOffer.value).toEqual({ kind: "none" });
		ctrl.setEditNote("The Raven's Roost #fun");
		expect(ctrl.renameOffer.value).toEqual({ kind: "none" });
	});

	it("offers one new alias when no alias has the new name, and writes it only when ticked, after the line is saved", async () => {
		const { ctrl, mock } = await ready();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		const offer = ctrl.renameOffer.value;
		expect(offer).toMatchObject({ kind: "new-alias", label: 'Make "Raven Roost Cafe" an alias' });
		expect(ctrl.renameChecked.value).toBe(false);
		const before = (await mock.aliasesSnapshot()).aliases.length;
		await ctrl.saveEdit();
		// Not ticked: the line is saved and no alias is written.
		expect((await mock.aliasesSnapshot()).aliases).toHaveLength(before);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
		expect(ctrl.eNotice.value?.text).not.toContain("alias");
	});

	it("writes the new alias after the line, says so in the same notice, and reads the alias table again", async () => {
		const { ctrl, mock } = await ready();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		expect(ctrl.renameChecked.value).toBe(true);
		await ctrl.saveEdit();
		const rows = (await mock.aliasesSnapshot()).aliases;
		const made = rows.find((a) => a.merchant === "Raven Roost Cafe");
		expect(made).toMatchObject({ match: "The Raven's Roost", cardPayment: false, notes: "" });
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
		expect(ctrl.eNotice.value?.text).toContain('Made "Raven Roost Cafe" an alias.');
		// The page's names now include it, for the next line.
		await settle();
		expect(ctrl.aliasNames.value.map((n) => n.name)).toContain("Raven Roost Cafe");
	});

	it("adds the bank's name to the alias that already has the new name: one alias per place, never a second", async () => {
		const { ctrl, mock } = await ready();
		await openRaven(ctrl);
		ctrl.setEditNote("hemlock & co");
		expect(ctrl.renameOffer.value).toMatchObject({
			kind: "add-spelling",
			merchant: "Hemlock & Co.",
			label: "Also add the bank's name as another match for Hemlock & Co.",
		});
		const before = (await mock.aliasesSnapshot()).aliases;
		ctrl.setRename(true);
		await ctrl.saveEdit();
		const after = (await mock.aliasesSnapshot()).aliases;
		expect(after).toHaveLength(before.length);
		expect(after.find((a) => a.merchant === "Hemlock & Co.")?.match).toBe("Hemlock & Co | The Raven's Roost");
		expect(ctrl.eNotice.value?.text).toContain(
			'Added "The Raven\'s Roost" as another match for Hemlock & Co..',
		);
	});

	it("says in words when the server refuses the alias, and the line is still saved", async () => {
		const { ctrl, mock } = await ready();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		// Someone made that alias while the form was open.
		await mock.saveAlias({
			requestId: "other",
			match: "Roost Cafe",
			merchant: "Raven Roost Cafe",
			cardPayment: false,
			notes: "",
		});
		await ctrl.saveEdit();
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
		expect(ctrl.eNotice.value?.text).toContain(
			`The alias was not added. There's already an alias called "Raven Roost Cafe": use it, or merge them.`,
		);
	});

	it("counts the tick for the offer it was made on only: change the name and it is unticked", async () => {
		const { ctrl } = await ready();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		ctrl.setEditNote("Raven Roost Diner");
		expect(ctrl.renameChecked.value).toBe(false);
		ctrl.setEditNote("Raven Roost Cafe");
		expect(ctrl.renameChecked.value).toBe(true);
		ctrl.setRename(false);
		expect(ctrl.renameChecked.value).toBe(false);
	});

	it("is not offered for a line a person typed, or to a Member", async () => {
		const { ctrl } = await ready();
		ctrl.openEntry(entryOf(ctrl, "Lurch Hardware", "2026-12-03"));
		await settle();
		ctrl.setEditNote("Lurch Tools");
		expect(ctrl.renameOffer.value).toEqual({ kind: "none" });
		const member = await ready("member");
		member.ctrl.openEntry(entryOf(member.ctrl, "The Raven's Roost", "2026-12-02"));
		await settle();
		member.ctrl.setEditNote("Raven Roost Cafe");
		expect(member.ctrl.renameOffer.value).toEqual({ kind: "none" });
	});

	it("reads the alias table only for a line the admin could rename", async () => {
		const reads: string[] = [];
		const watch = (as: "admin" | "member") =>
			new Proxy(createMockDataSource({ now: demoNow, as }), {
				get(target, key, receiver) {
					if (key === "aliasesSnapshot") {
						return () => {
							reads.push(as);
							return target.aliasesSnapshot();
						};
					}
					return Reflect.get(target, key, receiver) as unknown;
				},
			});
		const admin = createLedgerController(watch("admin"), ids());
		await admin.start();
		admin.openEntry(entryOf(admin, "Lurch Hardware", "2026-12-03"));
		await settle();
		expect(reads).toEqual([]);
		await openRaven(admin);
		expect(reads).toEqual(["admin"]);
		const member = createLedgerController(watch("member"), ids());
		await member.start();
		member.openEntry(entryOf(member, "The Raven's Roost", "2026-12-02"));
		await settle();
		expect(reads).toEqual(["admin"]);
	});

	it("forgets the offer when the form closes, and starts unticked on the next one", async () => {
		const { ctrl } = await ready();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		ctrl.setRename(true);
		ctrl.closeEdit();
		expect(ctrl.renameOffer.value).toEqual({ kind: "none" });
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		expect(ctrl.renameChecked.value).toBe(false);
	});

	it("keeps the offer out of the way when the alias table can't be read", async () => {
		const mock = createMockDataSource({ now: demoNow, as: "admin" });
		const broken = new Proxy(mock, {
			get(target, key, receiver) {
				if (key === "aliasesSnapshot") return () => Promise.reject(new Error("down"));
				return Reflect.get(target, key, receiver) as unknown;
			},
		});
		const ctrl = createLedgerController(broken, ids());
		await ctrl.start();
		await openRaven(ctrl);
		ctrl.setEditNote("Raven Roost Cafe");
		expect(ctrl.renameOffer.value).toEqual({ kind: "none" });
		await ctrl.saveEdit();
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
	});
});
