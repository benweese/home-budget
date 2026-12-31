import { describe, expect, it } from "vitest";
import type { BobAnswer } from "@home-budget/core";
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

	it("can fail and be tried again, and a question can still be asked meanwhile", async () => {
		let fail = true;
		const base = createMockDataSource({ as: "admin" });
		const ctrl = createBobController({
			...base,
			bobChips: () => (fail ? Promise.reject(new DataSourceError("down")) : base.bobChips()),
		});
		await ctrl.start();
		expect(ctrl.chips.value).toEqual({ kind: "error" });
		await ctrl.ask("When is the next payday?");
		expect(ctrl.turns.value).toHaveLength(1);
		fail = false;
		await ctrl.start();
		expect(ctrl.chips.value.kind).toBe("ready");
	});
});

describe("asking", () => {
	it("sends the trimmed words and keeps the answer as a turn, moving focus nowhere", async () => {
		const { source, asked, waiting } = held();
		const ctrl = createBobController(source);
		const done = ctrl.ask("  When is the next payday?  ");
		expect(asked).toEqual(["When is the next payday?"]);
		expect(ctrl.pending.value).toBe("When is the next payday?");
		waiting[0]?.resolve(ANSWER);
		const turn = await done;
		expect(ctrl.pending.value).toBeUndefined();
		expect(turn).toEqual({ id: 1, question: "When is the next payday?", answer: ANSWER });
		expect(ctrl.turns.value).toEqual([turn]);
		expect(ctrl.focusTarget.value).toEqual({ id: "none", seq: 0 });
	});

	it("does nothing for an empty or blank question", async () => {
		const { source, asked } = held();
		const ctrl = createBobController(source);
		expect(await ctrl.ask("")).toBeUndefined();
		expect(await ctrl.ask("   ")).toBeUndefined();
		expect(asked).toEqual([]);
		expect(ctrl.pending.value).toBeUndefined();
	});

	it("takes no second question while Bob is answering", async () => {
		const { source, asked, waiting } = held();
		const ctrl = createBobController(source);
		const first = ctrl.ask("First?");
		expect(await ctrl.ask("Second?")).toBeUndefined();
		expect(asked).toEqual(["First?"]);
		waiting[0]?.resolve(ANSWER);
		await first;
		expect(ctrl.turns.value).toHaveLength(1);
	});

	it("keeps the questions oldest first, one turn each, each with its own id", async () => {
		const ctrl = createBobController(createMockDataSource({ as: "admin" }));
		for (const text of ["When is the next payday?", "How are the funds doing?", "Something else?"]) {
			await ctrl.ask(text);
		}
		expect(ctrl.turns.value.map((t) => [t.id, t.question, t.answer.kind])).toEqual([
			[1, "When is the next payday?", "answer"],
			[2, "How are the funds doing?", "answer"],
			[3, "Something else?", "refused"],
		]);
	});
});

describe("when Bob can't be reached", () => {
	it("keeps the question, says why in words, and Ask again sends the same question once", async () => {
		const { source, asked, waiting } = held();
		const ctrl = createBobController(source);
		const first = ctrl.ask("How are the funds doing?");
		waiting[0]?.reject(new DataSourceError("Can't reach the server right now."));
		expect(await first).toBeUndefined();
		expect(ctrl.failed.value).toEqual({
			question: "How are the funds doing?",
			lines: ["Can't reach the server right now.", W.errorBody],
		});
		expect(ctrl.pending.value).toBeUndefined();
		expect(ctrl.turns.value).toEqual([]);
		const again = ctrl.retry();
		expect(asked).toEqual(["How are the funds doing?", "How are the funds doing?"]);
		expect(ctrl.failed.value).toBeUndefined();
		expect(ctrl.pending.value).toBe("How are the funds doing?");
		waiting[1]?.resolve(ANSWER);
		await again;
		expect(ctrl.turns.value).toHaveLength(1);
	});

	it("falls back to the fixed words for an error that has none of its own", async () => {
		const { source, waiting } = held();
		const ctrl = createBobController(source);
		const first = ctrl.ask("Hi?");
		waiting[0]?.reject(new Error("boom"));
		await first;
		expect(ctrl.failed.value?.lines).toEqual([W.errorBody]);
		const second = createBobController(source);
		const other = second.ask("Hi?");
		waiting[1]?.reject(new DataSourceError(""));
		await other;
		expect(second.failed.value?.lines).toEqual([W.errorBody]);
	});

	it("can fail again", async () => {
		const { source, waiting } = held();
		const ctrl = createBobController(source);
		const first = ctrl.ask("How are the funds doing?");
		waiting[0]?.reject(new DataSourceError("Down."));
		await first;
		const retried = ctrl.retry();
		waiting[1]?.reject(new DataSourceError("Still down."));
		await retried;
		expect(ctrl.failed.value?.lines).toEqual(["Still down.", W.errorBody]);
	});

	it("has nothing to retry when nothing failed", async () => {
		const { source, asked } = held();
		const ctrl = createBobController(source);
		expect(await ctrl.retry()).toBeUndefined();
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
		await ctrl.ask("Hi?");
		// Tomorrow is already in Bob's own words, so only the time is added.
		expect(lastOf(ctrl.turns.value).back).toMatch(/^Back at \d{1,2}:\d{2} (AM|PM)\.$/);
	});

	it("names the day when it is not tomorrow", async () => {
		const base = createMockDataSource({ as: "admin" });
		const at = new Date(base.now().getTime() + 72 * 3_600_000).toISOString();
		const ctrl = createBobController(withAnswer(resting(at), base));
		await ctrl.ask("Hi?");
		expect(lastOf(ctrl.turns.value).back).toMatch(
			/^Bob is back \w{3}, \w{3} \d{1,2} at \d{1,2}:\d{2} (AM|PM)\.$/,
		);
	});

	it("says Bob should be back now when the time has passed", async () => {
		const base = createMockDataSource({ as: "admin" });
		const ctrl = createBobController(withAnswer(resting("2020-01-01T00:00:00Z"), base));
		await ctrl.ask("Hi?");
		expect(lastOf(ctrl.turns.value).back).toBe(W.backNow);
	});

	it("leaves out the time when the zone can't be read or the time isn't one, and still shows the answer", async () => {
		const base = createMockDataSource({ as: "admin" });
		const broken: DataSource = {
			...withAnswer(resting("2030-01-01T00:00:00Z"), base),
			partnerSnapshot: () => Promise.reject(new DataSourceError("down")),
		};
		const a = createBobController(broken);
		await a.ask("Hi?");
		expect(lastOf(a.turns.value)).toEqual({
			id: 1,
			question: "Hi?",
			answer: resting("2030-01-01T00:00:00Z"),
		});
		const b = createBobController(withAnswer(resting("2030-01-01T00:00:00Z"), base));
		await b.ask("Hi?");
		const c = createBobController(withAnswer({ kind: "resting", text: "Resting.", resetsAt: "later" }, base));
		await c.ask("Hi?");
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
		await ctrl.ask("When is the next payday?");
		await tick();
		expect(reads).toBe(0);
	});
});
