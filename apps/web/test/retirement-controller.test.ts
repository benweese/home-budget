import { describe, expect, it, vi } from "vitest";
import { DataSourceError, type DataSource, type Role } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createRetirementController } from "../src/pages/retirement/retirement-controller.ts";
import { RETIREMENT_WORDS as W } from "../src/pages/retirement/retirement-words.ts";

async function open(
	as: Role = "admin",
	options: MockOptions = {},
	wrap: (s: DataSource) => DataSource = (s) => s,
) {
	const source = wrap(createMockDataSource({ ...options, as }));
	let n = 0;
	const ctrl = createRetirementController(source, () => `req-${String((n += 1))}-abcdef`);
	await ctrl.start();
	return { ctrl, source };
}

type Ctrl = Awaited<ReturnType<typeof open>>["ctrl"];
const person = (ctrl: Ctrl, id: string) => ctrl.page()?.people.find((p) => p.id === id);
const accounts = (ctrl: Ctrl, id: string) => person(ctrl, id)?.accounts ?? [];

describe("loading", () => {
	it("says why when the read fails, and reads again on request", async () => {
		let tries = 0;
		const { ctrl } = await open("admin", {}, (s) => ({
			...s,
			retirement: () => {
				tries += 1;
				return tries === 1 ? Promise.reject(new DataSourceError("Down.")) : s.retirement();
			},
		}));
		expect(ctrl.load.value).toEqual({ kind: "error", message: "Down." });
		expect(ctrl.page()).toBeUndefined();
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
	});

	it("a later read that fails keeps the page and says it may be out of date", async () => {
		let fail = false;
		const { ctrl } = await open("admin", {}, (s) => ({
			...s,
			retirement: () => (fail ? Promise.reject(new Error("x")) : s.retirement()),
		}));
		fail = true;
		await ctrl.refresh();
		expect(ctrl.load.value.kind).toBe("ready");
		expect(ctrl.staleList.value).toBe(true);
		fail = false;
		await ctrl.refresh();
		expect(ctrl.staleList.value).toBe(false);
	});
});

describe("the sliders", () => {
	it("change the figures and write nothing", async () => {
		const save = vi.fn();
		const { ctrl } = await open("admin", {}, (s) => ({ ...s, saveRetirementProfile: save }));
		const before = person(ctrl, "gomez")?.savings?.middleCents ?? 0;
		ctrl.setAge("gomez", 70);
		expect(person(ctrl, "gomez")?.age).toBe(70);
		expect(person(ctrl, "gomez")?.savings?.middleCents).toBeGreaterThan(before);
		expect(person(ctrl, "gomez")?.targetAge).toBe(65);
		expect(person(ctrl, "morticia")?.age).toBe(65);
		expect(save).not.toHaveBeenCalled();
	});

	it("works for a member too, who cannot save it", async () => {
		const save = vi.fn();
		const { ctrl } = await open("member", {}, (s) => ({ ...s, saveRetirementProfile: save }));
		ctrl.setAge("gomez", 58);
		expect(person(ctrl, "gomez")?.age).toBe(58);
		await ctrl.saveTarget("gomez");
		expect(save).not.toHaveBeenCalled();
	});

	it("the admin saves where it is as the target, keeping the birth month", async () => {
		const { ctrl } = await open();
		ctrl.setAge("gomez", 62);
		await ctrl.saveTarget("gomez");
		expect(ctrl.notice.value).toMatchObject({ kind: "saved" });
		expect(person(ctrl, "gomez")).toMatchObject({ targetAge: 62, age: 62, birthText: "April 1978" });
	});

	it("an unmoved slider saves nothing", async () => {
		const save = vi.fn();
		const { ctrl } = await open("admin", {}, (s) => ({ ...s, saveRetirementProfile: save }));
		await ctrl.saveTarget("gomez");
		expect(save).not.toHaveBeenCalled();
	});

	it("a failed save of the target keeps the request id for the retry", async () => {
		const ids: string[] = [];
		let fail = true;
		const { ctrl } = await open("admin", {}, (s) => ({
			...s,
			saveRetirementProfile: (id, body) => {
				ids.push(body.requestId);
				return fail ? Promise.reject(new DataSourceError("Down.")) : s.saveRetirementProfile(id, body);
			},
		}));
		ctrl.setAge("gomez", 60);
		await ctrl.saveTarget("gomez");
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: "Down.", lines: [W.retry] });
		fail = false;
		await ctrl.saveTarget("gomez");
		expect(ids).toHaveLength(2);
		expect(ids[1]).toBe(ids[0]);
		expect(person(ctrl, "gomez")?.targetAge).toBe(60);
	});
});

describe("the forms", () => {
	it("a member opens none of them", async () => {
		const { ctrl } = await open("member");
		ctrl.openProfile("gomez");
		ctrl.openAccountNew("gomez");
		ctrl.openAccountEdit("ret-001");
		ctrl.openBalance("ret-001");
		ctrl.openEstimate("gomez");
		ctrl.openAssumptions();
		ctrl.askRemove("ret-001");
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.confirmingRemove.value).toBeUndefined();
	});

	it("adds an account with its first balance, then closes and goes back to the button", async () => {
		const { ctrl } = await open();
		ctrl.openAccountNew("morticia");
		expect(ctrl.focusTarget.value.id).toBe("form-heading");
		ctrl.setField("name", "Test IRA");
		ctrl.setKind("ira");
		ctrl.setField("own", "100");
		ctrl.setField("balance", "2500");
		await ctrl.save();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: "Saved." });
		expect(ctrl.focusTarget.value.id).toBe("add:morticia");
		expect(accounts(ctrl, "morticia").find((a) => a.name === "Test IRA")).toMatchObject({
			kind: "ira",
			balanceCents: 250_000,
			ownMonthlyCents: 10_000,
		});
	});

	it("a mistake stays on its field, focus goes there, and typing clears only that one", async () => {
		const { ctrl } = await open();
		ctrl.openAccountNew("gomez");
		ctrl.setField("ownPercent", "lots");
		await ctrl.save();
		expect(Object.keys(ctrl.form.value?.errors ?? {}).sort()).toEqual(["name", "ownPercent"]);
		expect(ctrl.focusTarget.value.id).toBe("field:name");
		ctrl.setField("name", "Test");
		expect(Object.keys(ctrl.form.value?.errors ?? {})).toEqual(["ownPercent"]);
	});

	it("choosing IRA clears a percent's mistake", async () => {
		const { ctrl } = await open();
		ctrl.openAccountNew("gomez");
		ctrl.setField("employerPercent", "lots");
		await ctrl.save();
		expect(ctrl.form.value?.errors).toHaveProperty("employerPercent");
		ctrl.setKind("ira");
		expect(ctrl.form.value?.errors).not.toHaveProperty("employerPercent");
		expect(ctrl.form.value?.errors).toHaveProperty("name");
	});

	it("changes an account, its balance and the birth month", async () => {
		const { ctrl } = await open();
		ctrl.openAccountEdit("ret-001");
		ctrl.setField("name", "Sample 401(k) new");
		await ctrl.save();
		expect(accounts(ctrl, "gomez")[0]?.name).toBe("Sample 401(k) new");
		expect(ctrl.focusTarget.value.id).toBe("edit:ret-001");

		ctrl.openBalance("ret-001");
		ctrl.setField("balance", "130000");
		await ctrl.save();
		expect(accounts(ctrl, "gomez")[0]?.balanceCents).toBe(13_000_000);

		ctrl.openProfile("gomez");
		ctrl.setField("month", "05");
		await ctrl.save();
		expect(person(ctrl, "gomez")?.birthText).toBe("May 1978");
	});

	it("saves this year's estimate and the assumptions", async () => {
		const { ctrl } = await open("admin", { retirement: "due" });
		expect(ctrl.page()?.reminder).toBeDefined();
		for (const id of ["gomez", "morticia"]) {
			ctrl.openEstimate(id);
			ctrl.setField("at62", "1000");
			ctrl.setField("at67", "1500");
			ctrl.setField("at70", "1800");
			await ctrl.save();
			expect(ctrl.notice.value).toMatchObject({ kind: "saved" });
		}
		expect(ctrl.page()?.reminder).toBeUndefined();
		ctrl.openAssumptions();
		ctrl.setField("growth", "4");
		await ctrl.save();
		expect(ctrl.page()?.assumptionLines[0]).toContain("4%");
	});

	it("Cancel closes the form and puts focus back on what opened it", async () => {
		const { ctrl } = await open();
		ctrl.openBalance("ret-001");
		ctrl.cancel();
		expect(ctrl.form.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("balance:ret-001");
	});

	it("a failed save keeps the form and its request id, and a changed field makes a new one", async () => {
		const ids: string[] = [];
		const { ctrl } = await open("admin", {}, (s) => ({
			...s,
			saveRetirementBalance: (_id, body) => {
				ids.push(body.requestId);
				return Promise.reject(new DataSourceError("Down."));
			},
		}));
		ctrl.openBalance("ret-001");
		ctrl.setField("balance", "5");
		await ctrl.save();
		await ctrl.save();
		ctrl.setField("balance", "6");
		await ctrl.save();
		expect(ctrl.form.value).toBeDefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", title: "Down." });
		expect(ids[1]).toBe(ids[0]);
		expect(ids[2]).not.toBe(ids[0]);
	});

	it("a second press while one is saving writes once", async () => {
		let release: () => void = () => undefined;
		let calls = 0;
		const { ctrl } = await open("admin", {}, (s) => ({
			...s,
			saveRetirementBalance: async (id, body) => {
				calls += 1;
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return s.saveRetirementBalance(id, body);
			},
		}));
		ctrl.openBalance("ret-001");
		ctrl.setField("balance", "5");
		const first = ctrl.save();
		await ctrl.save();
		release();
		await first;
		expect(calls).toBe(1);
	});

	it("a row changed elsewhere says so, closes the form and reads again", async () => {
		const { ctrl, source } = await open();
		ctrl.openAccountEdit("ret-001");
		const read = await source.retirement();
		await source.editRetirementAccount("ret-001", {
			requestId: "elsewhere-abcdef",
			basis: read.meta.accounts["ret-001"] ?? "",
			account: {
				name: "Renamed elsewhere",
				kind: "workplace",
				ownMonthlyCents: 0,
				employerMonthlyCents: 0,
				last4: "",
			},
		});
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "stale" });
		expect(ctrl.form.value).toBeUndefined();
		expect(accounts(ctrl, "gomez")[0]?.name).toBe("Renamed elsewhere");
	});

	it("an account that left the list while its form was open is not guessed at", async () => {
		const { ctrl, source } = await open();
		ctrl.openAccountEdit("ret-001");
		const read = await source.retirement();
		await source.removeRetirementAccount("ret-001", {
			requestId: "elsewhere-abcdef",
			basis: read.meta.accounts["ret-001"] ?? "",
		});
		await ctrl.refresh();
		await ctrl.save();
		expect(ctrl.notice.value).toEqual({ kind: "stale", title: W.basisMissing, lines: [] });
		expect(ctrl.form.value).toBeUndefined();
	});
});

describe("removing an account", () => {
	it("asks first; Keep it leaves it", async () => {
		const { ctrl } = await open();
		ctrl.askRemove("ret-002");
		expect(ctrl.confirmingRemove.value).toBe("ret-002");
		expect(ctrl.focusTarget.value.id).toBe("keep:ret-002");
		ctrl.cancelRemove("ret-002");
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("remove:ret-002");
		expect(accounts(ctrl, "gomez")).toHaveLength(2);
	});

	it("removes it and says so", async () => {
		const { ctrl } = await open();
		ctrl.askRemove("ret-002");
		await ctrl.remove("ret-002");
		expect(accounts(ctrl, "gomez").map((a) => a.id)).toEqual(["ret-001"]);
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: "Removed." });
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.removing.value).toBeUndefined();
	});

	it("a failed removal keeps the question and the request id", async () => {
		const ids: string[] = [];
		const { ctrl } = await open("admin", {}, (s) => ({
			...s,
			removeRetirementAccount: (_id, body) => {
				ids.push(body.requestId);
				return Promise.reject(new DataSourceError("Down."));
			},
		}));
		ctrl.askRemove("ret-002");
		await ctrl.remove("ret-002");
		await ctrl.remove("ret-002");
		expect(ctrl.confirmingRemove.value).toBe("ret-002");
		expect(ids[1]).toBe(ids[0]);
	});
});
