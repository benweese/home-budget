import { describe, expect, it } from "vitest";
import { BOB_QUESTION_MAX, type BobAnswer } from "@home-budget/core";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createBobController } from "../src/pages/bob/bob-controller.ts";
import { BOB_WORDS as W } from "../src/pages/bob/bob-words.ts";

const ANSWER: BobAnswer = { kind: "answer", text: "Next payday is Fri, Dec 4." };

/** A source whose answers the test hands out one at a time. */
function held(base: DataSource = createMockDataSource({ as: "admin" })) {
	const asked: string[] = [];
	const waiting: { resolve: (a: BobAnswer) => void; reject: (e: unknown) => void }[] = [];
	const source: DataSource = {
		...base,
		askBob: (question) => {
			asked.push(question);
			return new Promise<BobAnswer>((resolve, reject) => {
				waiting.push({ resolve, reject });
			});
		},
	};
	return { source, asked, waiting };
}
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const lastOf = <T>(items: readonly T[]): T => {
	const last = items.at(-1);
	if (last === undefined) throw new Error("empty");
	return last;
};

describe("the suggested questions", () => {
	it("start loading, then are the source's list", async () => {
		const ctrl = createBobController(createMockDataSource({ as: "member" }));
		expect(ctrl.chips.value).toEqual({ kind: "loading" });
		await ctrl.start();
		expect(ctrl.chips.value).toMatchObject({ kind: "ready" });
		const chips = ctrl.chips.value.kind === "ready" ? ctrl.chips.value.chips : [];
		expect(chips.map((c) => c.id)).toEqual([
			"checking-today",
			"tightest-day",
			"next-payday",
			"left-this-week",
			"funds",
			"subscriptions",
			"bills-coming",
			"week-ahead",
			"year-in-review",
			"year-hours",
			"year-leaks",
			"year-subscriptions",
			"year-runway",
			"year-raise",
			"year-over-budget",
			"year-weeks",
			"taxes-status",
			"taxes-forms",
			"taxes-result",
			"plan-savings",
		]);
	});

	it("can fail and be tried again, and the field still works meanwhile", async () => {
		let fail = true;
		const base = createMockDataSource({ as: "admin" });
		const ctrl = createBobController({
			...base,
			bobChips: () => (fail ? Promise.reject(new DataSourceError("down")) : base.bobChips()),
		});
		await ctrl.start();
		expect(ctrl.chips.value).toEqual({ kind: "error" });
		ctrl.setDraft("When is the next payday?");
		await ctrl.submit();
		expect(ctrl.turns.value).toHaveLength(1);
		fail = false;
		await ctrl.start();
		expect(ctrl.chips.value.kind).toBe("ready");
	});
});

describe("asking from the field", () => {
	it("sends the trimmed words, clears the field, moves focus to it and keeps the answer as a turn", async () => {
		const { source, asked, waiting } = held();
		const ctrl = createBobController(source);
		ctrl.setDraft("  When is the next payday?  ");
		expect(ctrl.focusTarget.value).toEqual({ id: "none", seq: 0 });
		const done = ctrl.submit();
		expect(asked).toEqual(["When is the next payday?"]);
		expect(ctrl.pending.value).toBe("When is the next payday?");
		expect(ctrl.draft.value).toBe("");
		expect(ctrl.focusTarget.value).toEqual({ id: "field", seq: 1 });
		waiting[0]?.resolve(ANSWER);
		await done;
		expect(ctrl.pending.value).toBeUndefined();
		expect(ctrl.turns.value).toEqual([{ id: 1, question: "When is the next payday?", answer: ANSWER }]);
	});

	it("does nothing for an empty or blank field", async () => {
		const { source, asked } = held();
		const ctrl = createBobController(source);
		await ctrl.submit();
		ctrl.setDraft("   ");
		await ctrl.submit();
		expect(asked).toEqual([]);
		expect(ctrl.pending.value).toBeUndefined();
		expect(ctrl.focusTarget.value.seq).toBe(0);
		expect(ctrl.draft.value).toBe("   ");
	});

	it("takes no second question while Bob is answering, and keeps what was typed", async () => {
		const { source, asked, waiting } = held();
		const ctrl = createBobController(source);
		ctrl.setDraft("First?");
		const first = ctrl.submit();
		ctrl.setDraft("Second?");
		await ctrl.submit();
		await ctrl.askChip({ id: "funds", text: "How are the funds doing?" });
		expect(asked).toEqual(["First?"]);
		expect(ctrl.draft.value).toBe("Second?");
		waiting[0]?.resolve(ANSWER);
		await first;
		expect(ctrl.turns.value).toHaveLength(1);
	});

	it("keeps the conversation oldest first, one turn per question, each with its own id", async () => {
		const ctrl = createBobController(createMockDataSource({ as: "admin" }));
		for (const text of ["When is the next payday?", "How are the funds doing?", "Something else?"]) {
			ctrl.setDraft(text);
			await ctrl.submit();
		}
		expect(ctrl.turns.value.map((t) => [t.id, t.question, t.answer.kind])).toEqual([
			[1, "When is the next payday?", "answer"],
			[2, "How are the funds doing?", "answer"],
			[3, "Something else?", "refused"],
		]);
	});
});

describe("asking a suggested question", () => {
	it("sends the chip's own words, leaves the typed words alone and doesn't move focus", async () => {
		const { source, asked, waiting } = held();
		const ctrl = createBobController(source);
		ctrl.setDraft("half a thought");
		const done = ctrl.askChip({ id: "next-payday", text: "When is the next payday?" });
		expect(asked).toEqual(["When is the next payday?"]);
		expect(ctrl.pending.value).toBe("When is the next payday?");
		expect(ctrl.draft.value).toBe("half a thought");
		expect(ctrl.focusTarget.value.seq).toBe(0);
		waiting[0]?.resolve(ANSWER);
		await done;
		expect(lastOf(ctrl.turns.value).question).toBe("When is the next payday?");
	});
});

describe("what Submit says", () => {
	it("says to type first when the field is empty or blank, why it waits while Bob answers, and nothing when it can be pressed", async () => {
		const { source, waiting } = held();
		const ctrl = createBobController(source);
		expect(ctrl.submitReason.value).toBe(W.submitEmpty);
		ctrl.setDraft("   ");
		expect(ctrl.submitReason.value).toBe(W.submitEmpty);
		ctrl.setDraft("Hi?");
		expect(ctrl.submitReason.value).toBeUndefined();
		const done = ctrl.submit();
		ctrl.setDraft("More?");
		expect(ctrl.submitReason.value).toBe(W.submitBusy);
		waiting[0]?.resolve(ANSWER);
		await done;
		expect(ctrl.submitReason.value).toBeUndefined();
	});

	it("counts the characters left only near the limit", () => {
		const ctrl = createBobController(createMockDataSource({ as: "admin" }));
		expect(ctrl.left.value).toBeUndefined();
		ctrl.setDraft("x".repeat(BOB_QUESTION_MAX - 51));
		expect(ctrl.left.value).toBeUndefined();
		ctrl.setDraft("x".repeat(BOB_QUESTION_MAX - 3));
		expect(ctrl.left.value).toBe(3);
	});
});

describe("when Bob can't be reached", () => {
	it("keeps the question, says why in words, and Try again sends the same question once", async () => {
		const { source, asked, waiting } = held();
		const ctrl = createBobController(source);
		ctrl.setDraft("How are the funds doing?");
		const first = ctrl.submit();
		waiting[0]?.reject(new DataSourceError("Can't reach the server right now."));
		await first;
		expect(ctrl.failed.value).toEqual({
			question: "How are the funds doing?",
			lines: ["Can't reach the server right now.", W.errorBody],
			from: { kind: "field" },
		});
		expect(ctrl.pending.value).toBeUndefined();
		expect(ctrl.turns.value).toEqual([]);
		const again = ctrl.retry();
		expect(asked).toEqual(["How are the funds doing?", "How are the funds doing?"]);
		expect(ctrl.failed.value).toBeUndefined();
		expect(ctrl.pending.value).toBe("How are the funds doing?");
		expect(ctrl.focusTarget.value.seq).toBe(2);
		waiting[1]?.resolve(ANSWER);
		await again;
		expect(ctrl.turns.value).toHaveLength(1);
	});

	it("falls back to the fixed words for an error that has none of its own", async () => {
		const { source, waiting } = held();
		const ctrl = createBobController(source);
		ctrl.setDraft("Hi?");
		const first = ctrl.submit();
		waiting[0]?.reject(new Error("boom"));
		await first;
		expect(ctrl.failed.value?.lines).toEqual([W.errorBody]);
		const second = createBobController(source);
		second.setDraft("Hi?");
		const other = second.submit();
		waiting[1]?.reject(new DataSourceError(""));
		await other;
		expect(second.failed.value?.lines).toEqual([W.errorBody]);
	});

	it("remembers where a failed question came from: Try again after a chip puts focus back on that chip, never in the field", async () => {
		const { source, waiting } = held();
		const ctrl = createBobController(source);
		const chip = ctrl.askChip({ id: "funds", text: "How are the funds doing?" });
		// Asking a chip moves nothing.
		expect(ctrl.focusTarget.value).toEqual({ id: "none", seq: 0 });
		waiting[0]?.reject(new DataSourceError("Down."));
		await chip;
		expect(ctrl.failed.value?.from).toEqual({ kind: "chip", id: "funds" });
		const retried = ctrl.retry();
		expect(ctrl.focusTarget.value).toEqual({ id: "chip:funds", seq: 1 });
		// It still knows the chip when the retry fails again, and when a different chip is asked next.
		waiting[1]?.reject(new DataSourceError("Still down."));
		await retried;
		expect(ctrl.failed.value?.from).toEqual({ kind: "chip", id: "funds" });
		const other = ctrl.askChip({ id: "bills", text: "What bills are coming up?" });
		waiting[2]?.reject(new DataSourceError("Down."));
		await other;
		expect(ctrl.failed.value?.from).toEqual({ kind: "chip", id: "bills" });
	});

	it("Try again after a typed question puts focus back in the field", async () => {
		const { source, waiting } = held();
		const ctrl = createBobController(source);
		ctrl.setDraft("Hi?");
		const first = ctrl.submit();
		waiting[0]?.reject(new DataSourceError("Down."));
		await first;
		const seq = ctrl.focusTarget.value.seq;
		void ctrl.retry();
		expect(ctrl.focusTarget.value).toEqual({ id: "field", seq: seq + 1 });
	});

	it("Try again for a typed question keeps whatever has been typed since", async () => {
		const { source, waiting } = held();
		const ctrl = createBobController(source);
		ctrl.setDraft("First try");
		const first = ctrl.submit();
		waiting[0]?.reject(new DataSourceError("Down."));
		await first;
		ctrl.setDraft("Something new I started typing");
		void ctrl.retry();
		expect(ctrl.draft.value).toBe("Something new I started typing");
	});

	it("can fail again, and a failed chip is retried as the same chip's words", async () => {
		const { source, asked, waiting } = held();
		const ctrl = createBobController(source);
		const chip = ctrl.askChip({ id: "funds", text: "How are the funds doing?" });
		waiting[0]?.reject(new DataSourceError("Down."));
		await chip;
		const retried = ctrl.retry();
		waiting[1]?.reject(new DataSourceError("Still down."));
		await retried;
		expect(asked).toEqual(["How are the funds doing?", "How are the funds doing?"]);
		expect(ctrl.failed.value?.lines).toEqual(["Still down.", W.errorBody]);
	});

	it("a question that failed in the docked box on another page is retried from this page's field", async () => {
		const { source, waiting } = held();
		const ctrl = createBobController(source);
		const asked = ctrl.askFromDock("When is the next payday?");
		// The box moves nothing and never touches this page's field.
		expect(ctrl.focusTarget.value).toEqual({ id: "none", seq: 0 });
		waiting[0]?.reject(new DataSourceError("Down."));
		expect(await asked).toBeUndefined();
		expect(ctrl.failed.value?.from).toEqual({ kind: "dock" });
		const retried = ctrl.retry();
		expect(ctrl.focusTarget.value).toEqual({ id: "field", seq: 1 });
		waiting[1]?.resolve(ANSWER);
		await retried;
		expect(ctrl.turns.value.map((turn) => turn.question)).toEqual(["When is the next payday?"]);
		expect(ctrl.failed.value).toBeUndefined();
	});

	it("has nothing to retry when nothing failed", async () => {
		const { source, asked } = held();
		const ctrl = createBobController(source);
		await ctrl.retry();
		expect(asked).toEqual([]);
	});
});

describe("a resting Bob", () => {
	const resting = (resetsAt: string): BobAnswer => ({ kind: "resting", text: "I'm resting.", resetsAt });
	const withAnswer = (answer: BobAnswer, base: DataSource): DataSource => ({
		...base,
		askBob: () => Promise.resolve(answer),
	});

	it("says when Bob is back on the household's clock (the household's zone is read from its snapshot)", async () => {
		const base = createMockDataSource({ as: "admin" });
		const now = base.now();
		const at = new Date(now.getTime() + 24 * 3_600_000).toISOString();
		const ctrl = createBobController(withAnswer(resting(at), base));
		ctrl.setDraft("Hi?");
		await ctrl.submit();
		// Tomorrow is already in Bob's own words, so only the time is added.
		expect(lastOf(ctrl.turns.value).back).toMatch(/^Back at \d{1,2}:\d{2} (AM|PM)\.$/);
	});

	it("names the day when it is not tomorrow", async () => {
		const base = createMockDataSource({ as: "admin" });
		const at = new Date(base.now().getTime() + 72 * 3_600_000).toISOString();
		const ctrl = createBobController(withAnswer(resting(at), base));
		ctrl.setDraft("Hi?");
		await ctrl.submit();
		expect(lastOf(ctrl.turns.value).back).toMatch(
			/^Bob is back \w{3}, \w{3} \d{1,2} at \d{1,2}:\d{2} (AM|PM)\.$/,
		);
	});

	it("says Bob should be back now when the time has passed", async () => {
		const base = createMockDataSource({ as: "admin" });
		const ctrl = createBobController(withAnswer(resting("2020-01-01T00:00:00Z"), base));
		ctrl.setDraft("Hi?");
		await ctrl.submit();
		expect(lastOf(ctrl.turns.value).back).toBe(W.backNow);
	});

	it("leaves out the time when the zone can't be read or the time isn't one, and still shows the answer", async () => {
		const base = createMockDataSource({ as: "admin" });
		const broken: DataSource = {
			...withAnswer(resting("2030-01-01T00:00:00Z"), base),
			partnerSnapshot: () => Promise.reject(new DataSourceError("down")),
		};
		const a = createBobController(broken);
		a.setDraft("Hi?");
		await a.submit();
		expect(lastOf(a.turns.value)).toEqual({
			id: 1,
			question: "Hi?",
			answer: resting("2030-01-01T00:00:00Z"),
		});
		const b = createBobController(withAnswer(resting("2030-01-01T00:00:00Z"), base));
		b.setDraft("Hi?");
		await b.submit();
		const c = createBobController(withAnswer({ kind: "resting", text: "Resting.", resetsAt: "later" }, base));
		c.setDraft("Hi?");
		await c.submit();
		expect(lastOf(c.turns.value).back).toBeUndefined();
	});

	it("reads the household only for a resting answer", async () => {
		const base = createMockDataSource({ as: "admin" });
		let reads = 0;
		const ctrl = createBobController({
			...base,
			partnerSnapshot: () => {
				reads += 1;
				return base.partnerSnapshot();
			},
		});
		ctrl.setDraft("When is the next payday?");
		await ctrl.submit();
		await tick();
		expect(reads).toBe(0);
	});
});
