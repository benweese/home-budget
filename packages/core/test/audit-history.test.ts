import { describe, expect, it } from "vitest";
import {
	AUDIT_AREAS,
	AUDIT_FILTERS,
	AUDIT_PAGE,
	HIDDEN_AUDIT_TABLES,
	KNOWN_AUDIT_TABLES,
	auditFilterOf,
	auditHistoryView,
	auditTablesOf,
	auditWhat,
	classifyAuditLine,
	pageAuditLines,
	type AuditLineFacts,
} from "../src/index.ts";

const line = (more: Partial<AuditLineFacts> = {}): AuditLineFacts => ({
	id: "audit-1",
	at: "2026-12-04T15:00:00.000Z",
	actor: "gomez",
	area: "lines",
	verb: "added",
	noun: "line",
	...more,
});

describe("classifyAuditLine", () => {
	it("puts each known table in its area and says what it is", () => {
		expect(classifyAuditLine("entries", "create")).toEqual({ area: "lines", verb: "added", noun: "line" });
		expect(classifyAuditLine("aliases", "update")).toEqual({ area: "rules", verb: "changed", noun: "alias" });
		expect(classifyAuditLine("envelopes", "archive")).toEqual({
			area: "envelopes",
			verb: "removed",
			noun: "envelope",
		});
		expect(classifyAuditLine("settings", "connect")).toEqual({
			area: "settings",
			verb: "connected",
			noun: "setting",
		});
		expect(classifyAuditLine("reconcile_runs", "undo")).toEqual({
			area: "reconcile",
			verb: "undid",
			noun: "reconcile-run",
		});
		expect(classifyAuditLine("manual_pull", "pull-now")).toEqual({
			area: "reconcile",
			verb: "pressed",
			noun: "pull-now",
		});
	});

	it("never lists bookkeeping", () => {
		for (const table of HIDDEN_AUDIT_TABLES) expect(classifyAuditLine(table, "create")).toBeUndefined();
		expect(HIDDEN_AUDIT_TABLES).toContain("scheduled_job");
	});

	it("reads a table it doesn't know as Other, and an action it doesn't know as 'changed'", () => {
		expect(classifyAuditLine("mystery", "create")).toEqual({
			area: "other",
			verb: "added",
			noun: "something",
		});
		expect(classifyAuditLine("entries", "frobnicate")).toEqual({
			area: "lines",
			verb: "changed",
			noun: "line",
		});
	});

	it("lists tables by area, and every known table is in exactly one area", () => {
		const listed = AUDIT_AREAS.flatMap((area) => auditTablesOf(area));
		expect(new Set(listed).size).toBe(listed.length);
		expect([...listed].sort()).toEqual(
			[...KNOWN_AUDIT_TABLES].filter((t) => classifyAuditLine(t, "create")?.area !== "other").sort(),
		);
		expect(auditTablesOf("all")).toEqual([]);
		expect(auditTablesOf("lines")).toContain("entries");
		expect(auditTablesOf("reconcile")).toContain("manual_pull");
	});
});

describe("auditWhat: content-free sentences", () => {
	it("words an ordinary line", () => {
		expect(auditWhat(line())).toBe("added a ledger line.");
		expect(auditWhat(line({ verb: "brought-back", noun: "alias" }))).toBe(
			"brought back a merchant name rule.",
		);
		expect(auditWhat(line({ verb: "connected", noun: "bank" }))).toBe("connected the bank.");
		expect(auditWhat(line({ verb: "changed", noun: "something" }))).toBe("changed something.");
		expect(auditWhat(line({ verb: "pressed", noun: "pull-now" }))).toBe("pressed Pull now.");
	});

	it("words a run with its counts, an undo, and a failure", () => {
		const run = { area: "reconcile", noun: "reconcile-run", actor: null } as const;
		expect(auditWhat(line({ ...run, verb: "ran", counts: [3, 2] }))).toBe(
			"ran and added 3 lines and changed 2 lines.",
		);
		expect(auditWhat(line({ ...run, verb: "ran", counts: [1, 0] }))).toBe("ran and added 1 line.");
		expect(auditWhat(line({ ...run, verb: "ran", counts: [0, 1] }))).toBe("ran and changed 1 line.");
		expect(auditWhat(line({ ...run, verb: "ran" }))).toBe("ran.");
		expect(auditWhat(line({ ...run, verb: "failed" }))).toBe("tried to pull the bank and it failed.");
		expect(auditWhat(line({ ...run, verb: "undid", counts: [3, 1] }))).toBe(
			"undid the last reconcile: 3 lines taken back, 1 line left alone.",
		);
		expect(auditWhat(line({ ...run, verb: "undid", counts: [1, 0] }))).toBe(
			"undid the last reconcile: 1 line taken back.",
		);
	});

	it("never holds a digit run except a count", () => {
		for (const noun of ["line", "alias", "setting", "envelope", "account", "bank", "something"] as const) {
			expect(auditWhat(line({ noun }))).not.toMatch(/\d/);
		}
	});
});

describe("auditHistoryView", () => {
	const now = new Date("2026-12-05T15:00:00.000Z");
	const view = (
		lines: AuditLineFacts[],
		total = lines.length,
		filter: "all" | "lines" = "all",
		hasMore = false,
	) => auditHistoryView({ lines, total, hasMore }, filter, now, "America/New_York");

	it("shows when, who and what for each line", () => {
		const v = view([
			line(),
			line({
				id: "run-1",
				actor: null,
				area: "reconcile",
				verb: "ran",
				noun: "reconcile-run",
				counts: [2, 0],
			}),
		]);
		expect(v.rows.map((r) => [r.whenText, r.actor, r.actorLabel, r.what, r.areaLabel])).toEqual([
			["yesterday, 10:00 AM", "gomez", "The app", "added a ledger line.", "Ledger lines"],
			["yesterday, 10:00 AM", null, "Reconcile", "ran and added 2 lines.", "Reconcile"],
		]);
		expect(v.statusText).toBe("Showing 2 of 2 changes.");
	});

	it("says 'of 1 change' in the singular and nothing for an empty list", () => {
		expect(view([line()]).statusText).toBe("Showing 1 of 1 change.");
		const empty = view([]);
		expect(empty.statusText).toBe("");
		expect(empty.emptyText).toBe("Nothing has been changed here yet.");
		expect(view([], 0, "lines").emptyText).toBe("Nothing in this area has been changed yet.");
	});

	it("keeps the page's own total and more flag", () => {
		const v = view([line()], 60, "all", true);
		expect(v.statusText).toBe("Showing 1 of 60 changes.");
		expect(v.hasMore).toBe(true);
	});

	it("offers every area as a filter, with Everything first", () => {
		expect(view([]).filters.map((f) => f.value)).toEqual([...AUDIT_FILTERS]);
		expect(view([]).filters.at(0)?.label).toBe("Everything");
	});

	it("reads an unknown filter as everything", () => {
		expect(auditFilterOf("rules")).toBe("rules");
		expect(auditFilterOf("nope")).toBe("all");
		expect(auditHistoryView(undefined, "all", now, "America/New_York").rows).toEqual([]);
		// Nothing read yet: nothing to show more of, and no status.
		expect(auditHistoryView(undefined, "all", now, "America/New_York")).toMatchObject({
			hasMore: false,
			statusText: "",
		});
	});
});

describe("pageAuditLines: 25 at a time under a filter", () => {
	const many = Array.from({ length: 60 }, (_, i) =>
		line({ id: `audit-${String(i)}`, area: i % 3 === 0 ? "rules" : "lines" }),
	);

	it("is 25 lines a page", () => {
		expect(AUDIT_PAGE).toBe(25);
		const first = pageAuditLines(many, "all", 0);
		expect(first.lines).toHaveLength(25);
		expect(first.total).toBe(60);
		expect(first.hasMore).toBe(true);
		expect(first.lines.at(0)?.id).toBe("audit-0");
		expect(first.lines.at(-1)?.id).toBe("audit-24");
	});

	it("goes on from where the last page ended, and says when the last page is the last", () => {
		const third = pageAuditLines(many, "all", 50);
		expect(third.lines.map((l) => l.id)).toEqual(many.slice(50).map((l) => l.id));
		expect(third.hasMore).toBe(false);
		// Exactly one page left is not "more".
		expect(pageAuditLines(many, "all", 35).hasMore).toBe(false);
		expect(pageAuditLines(many, "all", 34).hasMore).toBe(true);
	});

	it("keeps only the area asked for, and counts only those", () => {
		const rules = pageAuditLines(many, "rules", 0);
		expect(rules.total).toBe(20);
		expect(rules.lines.every((l) => l.area === "rules")).toBe(true);
		expect(rules.hasMore).toBe(false);
		const none = pageAuditLines(many, "envelopes", 0);
		expect([none.total, none.lines.length, none.hasMore]).toEqual([0, 0, false]);
		expect(pageAuditLines(many, "lines", 0).total).toBe(40);
	});
});
