import { describe, expect, test } from "vitest";
import { parseShard, pickShard } from "./a11y-shard-lib.ts";

describe("parseShard", () => {
	test("reads 'index/total'", () => {
		expect(parseShard("2/3")).toEqual({ index: 2, total: 3 });
		expect(parseShard(" 1/1 ")).toEqual({ index: 1, total: 1 });
	});
	test("no value means no sharding", () => {
		expect(parseShard(undefined)).toBeUndefined();
		expect(parseShard("")).toBeUndefined();
		expect(parseShard("  ")).toBeUndefined();
	});
	test("a malformed or out-of-range value stops the run", () => {
		for (const bad of ["3", "0/3", "4/3", "1/0", "a/b", "1/2/3", "-1/3"]) {
			expect(() => parseShard(bad), bad).toThrow(/A11Y_SHARD must look like/);
		}
	});
});

describe("pickShard", () => {
	const items = ["a", "b", "c", "d", "e", "f", "g"];
	test("deals the items out round-robin, keeping their order", () => {
		expect(pickShard(items, { index: 1, total: 3 })).toEqual(["a", "d", "g"]);
		expect(pickShard(items, { index: 2, total: 3 })).toEqual(["b", "e"]);
		expect(pickShard(items, { index: 3, total: 3 })).toEqual(["c", "f"]);
	});
	test("every item lands in exactly one shard", () => {
		const all = [1, 2, 3].flatMap((index) => pickShard(items, { index, total: 3 }));
		expect([...all].sort()).toEqual(items);
	});
	test("no shard keeps everything, as a copy", () => {
		const copy = pickShard(items, undefined);
		expect(copy).toEqual(items);
		expect(copy).not.toBe(items);
	});
	test("a shard with nothing to do is empty, not an error", () => {
		expect(pickShard(["a"], { index: 2, total: 3 })).toEqual([]);
	});
});
