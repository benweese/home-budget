import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createEnvelopesController } from "../src/pages/envelopes/envelopes-controller.ts";
import { changeToasts, clearToasts } from "../src/toast/toasts.ts";
import { createWeeklyAmountController } from "../src/pages/envelopes/weekly-amount-controller.ts";
import { WEEKLY_AMOUNT_WORDS as W } from "../src/pages/envelopes/weekly-amount-words.ts";

// The weekly card's Change amount (MR-183), driven the way the page drives it: beside the page's own controller, which it asks
// for the list and to read it again.

async function ready(
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
	role: "admin" | "member" = "admin",
) {
	const mock = createMockDataSource({ as: role, ...options });
	const source = wrap(mock);
	const page = createEnvelopesController(source, role);
	await page.start();
	let n = 0;
	const weekly = createWeeklyAmountController(
		source,
		role,
		{
			snapshot: () => (page.load.value.kind === "ready" ? page.load.value.snapshot : undefined),
			refresh: page.refresh,
		},
		() => `weekly-${String((n += 1)).padStart(4, "0")}`,
	);
	return { page, weekly, mock };
}
const recordOf = (page: Awaited<ReturnType<typeof ready>>["page"], id: string) => {
	const state = page.load.value;
	const found = state.kind === "ready" ? state.snapshot.envelopes.find((e) => e.id === id) : undefined;
	if (found === undefined) throw new Error(`no envelope ${id}`);
	return found;
};

describe("who may open it", () => {
	it("the admin may change each of the three weekly envelopes, and nothing else", async () => {
		const { weekly } = await ready();
		expect(["groceries", "shopping", "eatingout"].map(weekly.canChange)).toEqual([true, true, true]);
		expect(weekly.canChange("reunion")).toBe(false);
		expect(weekly.canChange("fester")).toBe(false);
		expect(weekly.canChange("nothing")).toBe(false);
	});

	it("a member has no button, and pressing anyway opens nothing and sends nothing", async () => {
		const { weekly, mock } = await ready({}, (s) => s, "member");
		expect(weekly.canChange("groceries")).toBe(false);
		weekly.openFor("groceries");
		expect(weekly.open.value).toBeUndefined();
		await weekly.save();
		expect(mock.envelopeAudit()).toEqual([]);
	});

	it("before the list has loaded nothing can be opened", () => {
		const weekly = createWeeklyAmountController(createMockDataSource({ as: "admin" }), "admin", {
			snapshot: () => undefined,
			refresh: () => Promise.resolve(true),
		});
		expect(weekly.canChange("groceries")).toBe(false);
		weekly.openFor("groceries");
		expect(weekly.open.value).toBeUndefined();
		expect(weekly.choices()).toEqual([]);
		expect(weekly.current()).toBeUndefined();
	});
});

describe("opening and cancelling", () => {
	it("opens on this week's amount, starting this week, with focus on the form's heading", async () => {
		const { weekly } = await ready();
		weekly.openFor("groceries");
		expect(weekly.open.value).toBe("groceries");
		expect(weekly.form.value).toEqual({ amountText: "225.00", start: "this-week" });
		expect(weekly.focus.value).toEqual({ id: "form", seq: 1 });
		expect(weekly.choices().map((c) => c.value)).toEqual(["this-week", "next-week"]);
		expect(weekly.current()?.name).toBe("Groceries");
	});

	it("Cancel closes it and puts focus back on the row's button", async () => {
		const { weekly } = await ready();
		weekly.openFor("shopping");
		weekly.setField("amountText", "1");
		weekly.cancel();
		expect(weekly.open.value).toBeUndefined();
		expect(weekly.focus.value).toEqual({ id: "change:shopping", seq: 2 });
		// Opening it again starts over from the envelope's own amount.
		weekly.openFor("shopping");
		expect(weekly.form.value.amountText).toBe("90.00");
	});

	it("Cancel with nothing open does nothing", async () => {
		const { weekly } = await ready();
		weekly.cancel();
		expect(weekly.focus.value.seq).toBe(0);
	});
});

describe("saving", () => {
	it("a good change is sent once, the list is read again, the form closes and the status says what holds", async () => {
		const { weekly, page, mock } = await ready();
		weekly.openFor("shopping");
		weekly.setField("amountText", "120");
		await weekly.save();
		expect(weekly.open.value).toBeUndefined();
		expect(weekly.saving.value).toBe(false);
		expect(recordOf(page, "shopping").amountCents).toBe(12_000);
		expect(weekly.notice.value).toEqual({
			kind: "saved",
			title: "Shopping is now $120.00 a week, from Dec 1, 2026.",
			lines: [W.pastWeeks],
		});
		expect(weekly.focus.value.id).toBe("status");
		expect(mock.envelopeAudit()).toEqual(["gomez: weekly amount shopping"]);
	});

	it("a change for next week says it will be, and the row carries it", async () => {
		const { weekly, page } = await ready();
		weekly.openFor("eatingout");
		weekly.setField("amountText", "50");
		weekly.setField("start", "next-week");
		await weekly.save();
		expect(weekly.notice.value?.title).toBe("Eating out will be $50.00 a week from Dec 8, 2026.");
		expect(recordOf(page, "eatingout").later).toEqual({ from: "2026-12-08", cents: 5_000 });
	});

	it("a heads-up (this week under what is spent) shows while typing and is said again once saved", async () => {
		const { weekly } = await ready();
		weekly.openFor("shopping");
		weekly.setField("amountText", "5");
		expect(weekly.warnings()).toEqual([
			"$12.00 is already spent this week, which is more than this amount. It will show as over.",
		]);
		await weekly.save();
		expect(weekly.notice.value?.lines.at(0)).toContain("$12.00 is already spent");
		weekly.openFor("shopping");
		weekly.setField("amountText", "50");
		expect(weekly.warnings()).toEqual([]);
	});

	it("a mistake is checked first: nothing is sent, the field says why, focus goes to it", async () => {
		const { weekly, mock } = await ready();
		weekly.openFor("groceries");
		weekly.setField("amountText", "lots");
		await weekly.save();
		expect(weekly.errors.value).toEqual({ amount: "Enter an amount in dollars and cents, like 12.50." });
		expect(weekly.focus.value.id).toBe("field:amount");
		expect(weekly.open.value).toBe("groceries");
		expect(mock.envelopeAudit()).toEqual([]);
		// Typing clears it.
		weekly.setField("amountText", "230");
		expect(weekly.errors.value).toEqual({});
	});

	it("two mistakes focus the error summary; picking the week clears the amount's 'already' mistake too", async () => {
		const { weekly } = await ready();
		weekly.openFor("groceries");
		weekly.setField("amountText", "x");
		weekly.setField("start", "");
		await weekly.save();
		expect(Object.keys(weekly.errors.value)).toEqual(["amount", "start"]);
		expect(weekly.focus.value.id).toBe("summary");
		weekly.goToField("start");
		expect(weekly.focus.value.id).toBe("field:start");
		weekly.setField("amountText", "225");
		weekly.setField("start", "this-week");
		await weekly.save();
		expect(weekly.errors.value.amount).toContain("already this week's amount");
		weekly.setField("start", "next-week");
		expect(weekly.errors.value).toEqual({});
	});

	it("when the server refuses what the page let through, its words are on the field", async () => {
		const { weekly } = await ready({}, (s) => ({
			...s,
			saveWeeklyAmount: () =>
				Promise.resolve({ kind: "refused", errors: { amount: "Server words." }, first: "amount" }),
		}));
		weekly.openFor("groceries");
		weekly.setField("amountText", "230");
		await weekly.save();
		expect(weekly.errors.value).toEqual({ amount: "Server words." });
		expect(weekly.notice.value).toMatchObject({ kind: "refused", title: W.refusedTitle });
		expect(weekly.focus.value.id).toBe("field:amount");
		expect(weekly.open.value).toBe("groceries");
	});

	it.each([
		["gone", W.goneTitle],
		["stale", W.staleTitle],
		["blocked", W.blockedTitle],
	] as const)("an answer of %s closes the form and says so in words", async (kind, title) => {
		const { weekly } = await ready({}, (s) => ({
			...s,
			saveWeeklyAmount: () => Promise.resolve({ kind, message: "Server words." }),
		}));
		weekly.openFor("groceries");
		weekly.setField("amountText", "230");
		await weekly.save();
		expect(weekly.open.value).toBeUndefined();
		expect(weekly.notice.value).toEqual({ kind: "gone", title, lines: ["Server words."] });
		expect(weekly.focus.value.id).toBe("status");
	});

	it("a lost connection keeps the form and what was typed; the retry reuses the request id and writes once", async () => {
		const sent: string[] = [];
		let calls = 0;
		const { weekly, page, mock } = await ready({}, (s) => ({
			...s,
			saveWeeklyAmount: (id, body) => {
				sent.push(body.requestId);
				calls += 1;
				return calls === 1
					? Promise.reject(new DataSourceError("Couldn't reach it."))
					: s.saveWeeklyAmount(id, body);
			},
		}));
		weekly.openFor("groceries");
		weekly.setField("amountText", "230");
		await weekly.save();
		expect(weekly.notice.value).toEqual({
			kind: "problem",
			title: W.problemTitle,
			lines: ["Couldn't reach it."],
		});
		expect(weekly.open.value).toBe("groceries");
		expect(weekly.form.value.amountText).toBe("230");
		await weekly.save();
		expect(sent[0]).toBe(sent[1]);
		expect(recordOf(page, "groceries").amountCents).toBe(23_000);
		expect(mock.envelopeAudit()).toEqual(["gomez: weekly amount groceries"]);
	});

	it("an error status from the server ends the press: the next one is a new request", async () => {
		const sent: string[] = [];
		const { weekly } = await ready({}, (s) => ({
			...s,
			saveWeeklyAmount: (_id, body) => {
				sent.push(body.requestId);
				return Promise.reject(new DataSourceError("No.", { status: 500 }));
			},
		}));
		weekly.openFor("groceries");
		weekly.setField("amountText", "230");
		await weekly.save();
		await weekly.save();
		expect(sent).toHaveLength(2);
		expect(sent[0]).not.toBe(sent[1]);
	});

	it("a failure that isn't a DataSourceError says the generic words", async () => {
		const { weekly } = await ready({}, (s) => ({
			...s,
			saveWeeklyAmount: () => Promise.reject(new Error("boom")),
		}));
		weekly.openFor("groceries");
		weekly.setField("amountText", "230");
		await weekly.save();
		expect(weekly.notice.value?.lines).toEqual([W.unreachable]);
	});

	it("a change of the form between two tries makes a new request id", async () => {
		const sent: string[] = [];
		const { weekly } = await ready({}, (s) => ({
			...s,
			saveWeeklyAmount: (_id, body) => {
				sent.push(body.requestId);
				return Promise.reject(new DataSourceError("Couldn't reach it."));
			},
		}));
		weekly.openFor("groceries");
		weekly.setField("amountText", "230");
		await weekly.save();
		weekly.setField("amountText", "240");
		await weekly.save();
		expect(sent[0]).not.toBe(sent[1]);
	});

	it("a second press while one is on its way does nothing", async () => {
		let release: () => void = () => undefined;
		let calls = 0;
		const { weekly } = await ready({}, (s) => ({
			...s,
			saveWeeklyAmount: (id, body) => {
				calls += 1;
				return new Promise((resolve) => {
					release = () => {
						resolve(s.saveWeeklyAmount(id, body));
					};
				});
			},
		}));
		weekly.openFor("groceries");
		weekly.setField("amountText", "230");
		const first = weekly.save();
		expect(weekly.saving.value).toBe(true);
		await weekly.save();
		weekly.cancel();
		weekly.setField("amountText", "999");
		weekly.openFor("shopping");
		expect(calls).toBe(1);
		expect(weekly.open.value).toBe("groceries");
		release();
		await first;
		expect(weekly.saving.value).toBe(false);
		expect(weekly.notice.value?.kind).toBe("saved");
	});

	it("saving with nothing open does nothing", async () => {
		const { weekly, mock } = await ready();
		await weekly.save();
		weekly.setField("amountText", "5");
		expect(weekly.form.value.amountText).toBe("");
		expect(mock.envelopeAudit()).toEqual([]);
	});
});

describe("the change notice after a save", () => {
	it("says the new amount can't be undone, and how to go back", async () => {
		clearToasts();
		const { weekly } = await ready();
		weekly.openFor("groceries");
		weekly.setField("amountText", "230");
		await weekly.save();
		expect(changeToasts.value.toasts.at(-1)?.phase).toBe("final");
		expect(changeToasts.value.toasts.at(-1)?.text).toContain(W.cantUndo);
	});
});
