import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { QUESTION_RESERVE_NEURONS } from "../../src/bob/neurons.ts";
import { reserveAsk, settleAsk, usageOn, utcDayBounds, type AskPlace } from "../../src/bob/usage.ts";
import { createDb } from "../../src/db/index.ts";
import { bookAsks, netOn, rows } from "./support.ts";

const db = createDb(env.DB);

/** A place for a question on household day `day`, asked at `at` (UTC), by `who`. */
const place = (day: string, at: string, over: Partial<AskPlace> = {}): AskPlace => ({
	day,
	at: new Date(at),
	personKey: "morticia",
	channel: "app",
	reserve: QUESTION_RESERVE_NEURONS,
	cap: 8_000,
	limit: 30,
	...over,
});

describe("utcDayBounds", () => {
	test("is the UTC day of a moment, as strings that sort like the stored moments", () => {
		expect(utcDayBounds(new Date("2026-12-03T15:00:00Z"))).toEqual({
			start: "2026-12-03T00:00:00",
			end: "2026-12-04T00:00:00",
		});
		expect(utcDayBounds(new Date("2026-12-31T23:59:59.999Z"))).toEqual({
			start: "2026-12-31T00:00:00",
			end: "2027-01-01T00:00:00",
		});
		expect(utcDayBounds(new Date("2027-01-01T00:00:00.000Z")).start).toBe("2027-01-01T00:00:00");
	});
});

describe("reserveAsk", () => {
	test("takes a place while the day's neurons are under the cap, and not once they reach it", async () => {
		await bookAsks("gomez", "2026-11-02", 1, 999, "2026-11-02T10:00:00.000Z");
		expect(await reserveAsk(db, place("2026-11-02", "2026-11-02T12:00:00.000Z", { cap: 1_000 }))).toBe(true);
		// 999 + the reserve is over the cap now: nobody else gets in.
		expect(await reserveAsk(db, place("2026-11-02", "2026-11-02T12:00:01.000Z", { cap: 1_000 }))).toBe(false);
		expect(netOn(await rows(), "2026-11-02").lines).toBe(2);
	});

	test("a cap exactly met gives no place, and a cap of 0 gives none at all", async () => {
		await bookAsks("gomez", "2026-11-03", 1, 500, "2026-11-03T10:00:00.000Z");
		expect(await reserveAsk(db, place("2026-11-03", "2026-11-03T12:00:00.000Z", { cap: 500 }))).toBe(false);
		expect(await reserveAsk(db, place("2026-11-03", "2026-11-03T12:00:00.000Z", { cap: 501 }))).toBe(true);
		expect(await reserveAsk(db, place("2026-11-04", "2026-11-04T12:00:00.000Z", { cap: 0 }))).toBe(false);
	});

	test("books one `ask` line: the reserve, no calls yet, under the person's key", async () => {
		await reserveAsk(
			db,
			place("2026-11-05", "2026-11-05T12:00:00.000Z", { personKey: "guest", channel: "discord" }),
		);
		expect((await rows()).filter((r) => r.asked_on === "2026-11-05")).toMatchObject([
			{
				kind: "ask",
				person_id: "guest",
				channel: "discord",
				neurons: QUESTION_RESERVE_NEURONS,
				model_calls: 0,
				asked_at: "2026-11-05T12:00:00.000Z",
			},
		]);
	});

	test("the cap counts the UTC day of the moment asked: the very last and first moments of a UTC day", async () => {
		// Spent at the last millisecond of 11-06 UTC and the first of 11-07 UTC (a household day in New York spans both).
		await bookAsks("gomez", "2026-11-06", 1, 5_000, "2026-11-06T23:59:59.999Z");
		await bookAsks("gomez", "2026-11-06", 1, 3_000, "2026-11-07T00:00:00.000Z");
		const usage = (at: string) => usageOn(db, { day: "2026-11-06", now: new Date(at), personKey: "gomez" });
		expect((await usage("2026-11-06T12:00:00.000Z")).neurons).toBe(5_000);
		expect((await usage("2026-11-07T12:00:00.000Z")).neurons).toBe(3_000);
		// A moment stored without milliseconds is read by the same rule.
		await env.DB.prepare(
			"INSERT INTO bob_asks (id, asked_on, asked_at, person_id, channel, kind, neurons, model_calls) VALUES ('no-ms', '2026-11-06', '2026-11-07T00:00:00Z', 'gomez', 'app', 'ask', 100, 0)",
		).run();
		expect((await usage("2026-11-07T12:00:00.000Z")).neurons).toBe(3_100);
		expect((await usage("2026-11-06T12:00:00.000Z")).neurons).toBe(5_000);
		// The 7th's total is 3,100: a cap of 3,100 is met, one more is not.
		expect(await reserveAsk(db, place("2026-11-06", "2026-11-07T01:00:00.000Z", { cap: 3_100 }))).toBe(false);
		expect(await reserveAsk(db, place("2026-11-06", "2026-11-07T01:00:00.000Z", { cap: 3_101 }))).toBe(true);
	});

	test("the per-asker limit counts that person's questions on the household day only", async () => {
		await bookAsks("morticia", "2026-11-08", 29, 1);
		await bookAsks("morticia", "2026-11-09", 30, 1);
		await bookAsks("gomez", "2026-11-08", 30, 1);
		const big = { cap: 1_000_000 };
		expect(await reserveAsk(db, place("2026-11-08", "2026-11-08T15:00:00.000Z", big))).toBe(true);
		expect(await reserveAsk(db, place("2026-11-08", "2026-11-08T15:00:01.000Z", big))).toBe(false);
		expect(await reserveAsk(db, place("2026-11-09", "2026-11-09T15:00:00.000Z", big))).toBe(false);
		expect(await reserveAsk(db, place("2026-11-10", "2026-11-10T15:00:00.000Z", big))).toBe(true);
		// The limit is a parameter, not a constant.
		expect(await reserveAsk(db, place("2026-11-10", "2026-11-10T15:00:01.000Z", { ...big, limit: 1 }))).toBe(
			false,
		);
		expect(await reserveAsk(db, place("2026-11-10", "2026-11-10T15:00:02.000Z", { ...big, limit: 2 }))).toBe(
			true,
		);
	});

	test("a limit of 0 gives no place", async () => {
		expect(await reserveAsk(db, place("2026-11-11", "2026-11-11T15:00:00.000Z", { limit: 0 }))).toBe(false);
	});
});

describe("settleAsk", () => {
	const settle = (over: Partial<Parameters<typeof settleAsk>[1]> = {}) =>
		settleAsk(db, {
			day: "2026-11-20",
			at: new Date("2026-11-20T15:00:00.000Z"),
			personKey: "morticia",
			channel: "app",
			reserved: QUESTION_RESERVE_NEURONS,
			actual: 142,
			modelCalls: 2,
			...over,
		});

	test("books the real cost against the reserve: the two lines add up", async () => {
		await reserveAsk(db, place("2026-11-20", "2026-11-20T15:00:00.000Z"));
		await settle();
		const lines = (await rows()).filter((r) => r.asked_on === "2026-11-20");
		expect(lines).toMatchObject([
			{ kind: "ask", neurons: QUESTION_RESERVE_NEURONS, model_calls: 0 },
			{
				kind: "adjust",
				neurons: 142 - QUESTION_RESERVE_NEURONS,
				model_calls: 2,
				person_id: "morticia",
				channel: "app",
			},
		]);
		expect(netOn(lines, "2026-11-20").neurons).toBe(142);
	});

	test("books more when the question cost more than the reserve", async () => {
		await reserveAsk(db, place("2026-11-21", "2026-11-21T15:00:00.000Z"));
		await settle({
			day: "2026-11-21",
			at: new Date("2026-11-21T15:00:00.000Z"),
			actual: 1_500,
			modelCalls: 2,
		});
		expect(netOn(await rows(), "2026-11-21").neurons).toBe(1_500);
	});

	test("never books more than the table allows (a huge count is capped)", async () => {
		await reserveAsk(db, place("2026-11-22", "2026-11-22T15:00:00.000Z"));
		await settle({ day: "2026-11-22", at: new Date("2026-11-22T15:00:00.000Z"), actual: 5_000_000_000 });
		expect(netOn(await rows(), "2026-11-22").neurons).toBe(1_000_000);
	});

	test("never books more calls than the table allows", async () => {
		await reserveAsk(db, place("2026-11-25", "2026-11-25T15:00:00.000Z"));
		await settle({ day: "2026-11-25", at: new Date("2026-11-25T15:00:00.000Z"), modelCalls: 50 });
		expect(netOn(await rows(), "2026-11-25").modelCalls).toBe(20);
	});

	test("a question that made no model call is given back: no neurons and no place used", async () => {
		await reserveAsk(db, place("2026-11-23", "2026-11-23T15:00:00.000Z"));
		await settle({ day: "2026-11-23", at: new Date("2026-11-23T15:00:00.000Z"), actual: 0, modelCalls: 0 });
		expect(netOn(await rows(), "2026-11-23")).toMatchObject({ neurons: 0, modelCalls: 0 });
		expect(
			await usageOn(db, {
				day: "2026-11-23",
				now: new Date("2026-11-23T15:00:00.000Z"),
				personKey: "morticia",
			}),
		).toEqual({
			neurons: 0,
			asks: 0,
		});
	});

	test("a question that made a call keeps its place", async () => {
		await reserveAsk(db, place("2026-11-24", "2026-11-24T15:00:00.000Z"));
		await settle({ day: "2026-11-24", at: new Date("2026-11-24T15:00:00.000Z"), actual: 10, modelCalls: 1 });
		expect(
			await usageOn(db, {
				day: "2026-11-24",
				now: new Date("2026-11-24T15:00:00.000Z"),
				personKey: "morticia",
			}),
		).toEqual({
			neurons: 10,
			asks: 1,
		});
	});
});

describe("usageOn", () => {
	test("sums everyone's neurons over the UTC day, and counts only this person's questions on the household day", async () => {
		await bookAsks("gomez", "2026-11-30", 2, 100, "2026-11-30T10:00:00.000Z");
		await bookAsks("morticia", "2026-11-30", 3, 50, "2026-11-30T11:00:00.000Z");
		// The household's 11-29 evening is the UTC 11-30 morning: neurons count in the UTC day, questions in the household's.
		await bookAsks("morticia", "2026-11-29", 4, 10, "2026-11-30T03:00:00.000Z");
		const usage = (day: string, personKey: string) =>
			usageOn(db, { day, now: new Date("2026-11-30T15:00:00.000Z"), personKey });
		expect(await usage("2026-11-30", "morticia")).toEqual({ neurons: 200 + 150 + 40, asks: 3 });
		expect(await usage("2026-11-30", "gomez")).toEqual({ neurons: 390, asks: 2 });
		expect(await usage("2026-11-29", "morticia")).toEqual({ neurons: 390, asks: 4 });
		expect(await usage("2026-11-30", "nobody")).toEqual({ neurons: 390, asks: 0 });
		expect(
			await usageOn(db, { day: "2026-11-30", now: new Date("2026-12-01T00:00:00.000Z"), personKey: "gomez" }),
		).toEqual({
			neurons: 0,
			asks: 2,
		});
	});
});
