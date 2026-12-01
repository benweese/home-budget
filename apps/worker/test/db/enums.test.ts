import { describe, expect, test } from "vitest";
import { MOVEMENT_KINDS as CORE_MOVEMENT_KINDS } from "@home-budget/core";
import { allOf, ENTRY_SOURCES, ENTRY_STATUSES, MOVEMENT_KINDS } from "../../src/db/enums.ts";

describe("the stored choices", () => {
	test("are core's, in core's order: planned → charged → pending → posted", () => {
		expect(ENTRY_STATUSES).toEqual(["planned", "charged", "pending", "posted"]);
		expect(ENTRY_SOURCES).toEqual(["typed", "bank"]);
		expect(MOVEMENT_KINDS).toEqual(CORE_MOVEMENT_KINDS);
	});

	test("must name every member of the core type (the compiler checks; this line proves it does)", () => {
		type Pick3 = "a" | "b" | "c";
		expect(allOf<Pick3>()(["a", "b", "c"])).toEqual(["a", "b", "c"]);
		// @ts-expect-error "c" is missing, so the list doesn't compile
		expect(allOf<Pick3>()(["a", "b"])).toEqual(["a", "b"]);
		// @ts-expect-error "d" isn't a member
		expect(allOf<Pick3>()(["a", "b", "c", "d"])).toHaveLength(4);
	});
});
