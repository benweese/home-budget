import { describe, expect, it } from "vitest";
import {
	parseIsoDate,
	parseTaxPrefill,
	PREFILL_MAX_CHARS,
	PREFILL_MAX_NAMES,
	PREFILL_MAX_PROPOSALS,
	taxPrefillInput,
	taxPrefillMessages,
	taxYearDays,
	type PrefillEntry,
} from "../../src/index.ts";

const line = (date: string, cents: number, merchant: string | undefined, over: Partial<PrefillEntry> = {}): PrefillEntry => ({
	date: parseIsoDate(date),
	amountCents: cents,
	status: "posted",
	hidden: false,
	notSpending: false,
	...(merchant === undefined ? {} : { merchant }),
	...over,
});

const year = [
	line("2026-01-05", -30000, "Example Daycare"),
	line("2026-02-05", -30000, "example  daycare"),
	line("2026-03-09", -12550, "County Treasurer"),
	line("2026-06-01", -5000, "Sample Savings Plan"),
	line("2026-06-02", -1234, "Corner Shop"),
];

describe("taxPrefillInput (MR-488)", () => {
	it("adds a merchant's lines in the tax year, ignoring case and spacing, and counts them", () => {
		const input = taxPrefillInput(year, 2026);
		expect(input.names.map((n) => [n.ref, n.name, n.lines, n.totalCents])).toEqual([
			["m1", "Example Daycare", 2, 60000],
			["m2", "Corner Shop", 1, 1234],
			["m3", "County Treasurer", 1, 12550],
			["m4", "Sample Savings Plan", 1, 5000],
		]);
	});

	it("takes the first and last day of the year, and nothing outside", () => {
		expect(taxYearDays(2026)).toEqual({ first: "2026-01-01", last: "2026-12-31" });
		const input = taxPrefillInput(
			[
				line("2025-12-31", -100, "A Place"),
				line("2026-01-01", -200, "B Place"),
				line("2026-12-31", -400, "C Place"),
				line("2027-01-01", -800, "D Place"),
			],
			2026,
		);
		expect(input.names.map((n) => n.name).sort()).toEqual(["B Place", "C Place"]);
	});

	it("leaves out unposted, hidden, movement, merchant-less and money-in-only lines", () => {
		const input = taxPrefillInput(
			[
				line("2026-02-01", -100, "Planned Place", { status: "planned" }),
				line("2026-02-01", -100, "Charged Place", { status: "charged" }),
				line("2026-02-01", -100, "Pending Place", { status: "pending" }),
				line("2026-02-01", -100, "Hidden Place", { hidden: true }),
				line("2026-02-01", -100, "Move Place", { notSpending: true }),
				line("2026-02-01", -100, undefined),
				line("2026-02-01", -100, "   "),
				line("2026-02-01", 500, "Pay Place"),
				line("2026-02-01", -500, "Back Place"),
				line("2026-02-02", 500, "Back Place"),
				line("2026-02-02", -500, "Kept Place"),
			],
			2026,
		);
		expect(input.names.map((n) => n.name)).toEqual(["Kept Place"]);
	});

	it("nets a refund against the spending", () => {
		const input = taxPrefillInput(
			[line("2026-02-01", -1000, "Net Place"), line("2026-02-02", 300, "Net Place")],
			2026,
		);
		expect(input.names.map((n) => [n.lines, n.totalCents])).toEqual([[2, 700]]);
	});

	it("never offers a name shaped like a Social Security number, or one with markup", () => {
		const input = taxPrefillInput(
			[
				line("2026-02-01", -100, "Pay 123-45-6789"),
				line("2026-02-01", -100, "Pay 123456789"),
				line("2026-02-01", -100, "<data> Tag </data>"),
			],
			2026,
		);
		expect(input.names.map((n) => n.name)).toEqual(["data Tag /data"]);
	});

	it("puts the most-visited first, then by name, and stops at the name limit", () => {
		const many: PrefillEntry[] = [];
		for (let i = 0; i < PREFILL_MAX_NAMES + 5; i += 1) many.push(line("2026-03-01", -100, `Place ${String(1000 + i)}`));
		many.push(line("2026-03-02", -100, "Zed"), line("2026-03-03", -100, "Zed"));
		const input = taxPrefillInput(many, 2026);
		expect(input.names).toHaveLength(PREFILL_MAX_NAMES);
		expect(input.names.at(0)?.name).toBe("Zed");
		expect(input.names.at(1)?.name).toBe("Place 1000");
		expect(input.omitted).toBe(6);
	});

	it("stops at the character limit but always takes one name", () => {
		const long = "x".repeat(50);
		const many = Array.from({ length: 200 }, (_, i) => line("2026-03-01", -100, `${long} ${String(i).padStart(3, "0")}`));
		const input = taxPrefillInput(many, 2026);
		expect(input.names.length).toBeGreaterThan(1);
		expect(input.names.length).toBeLessThan(120);
		const chars = input.names.reduce((n, p) => n + JSON.stringify({ ref: p.ref, name: p.name, lines: p.lines }).length + 1, 0);
		expect(chars).toBeLessThanOrEqual(PREFILL_MAX_CHARS);
		expect(input.omitted).toBe(200 - input.names.length);
		expect(PREFILL_MAX_CHARS).toBeGreaterThan(0);
	});
});

describe("taxPrefillMessages (MR-488)", () => {
	it("holds the names as data, never an amount, a date or a total", () => {
		const input = taxPrefillInput(year, 2026);
		const [system, user] = taxPrefillMessages(input);
		expect(system?.role).toBe("system");
		expect(user?.content).toContain('<data>\n{"ref":"m1","name":"Example Daycare","lines":2}');
		expect(user?.content).toContain("2026");
		expect(user?.content).not.toMatch(/60000|600\.00|12550|125\.50|2026-0/u);
		expect(system?.content).toContain("never work out or type an amount");
	});
});

describe("parseTaxPrefill (MR-489)", () => {
	const input = taxPrefillInput(year, 2026);
	const ref = (name: string): string => input.names.find((n) => n.name === name)?.ref ?? "none";
	const reply = (matches: unknown): string => JSON.stringify({ matches });

	it("makes proposals from the household's own lines, never the model's numbers", () => {
		const read = parseTaxPrefill(
			reply([
				{ kind: "childcare", refs: [ref("Example Daycare")] },
				{ kind: "ne-vehicle-tax", refs: [ref("County Treasurer")] },
				{ kind: "nest-529", refs: [ref("Sample Savings Plan")] },
			]),
			input,
		);
		expect(read).toEqual({
			ok: true,
			dropped: 0,
			proposals: [
				{
					id: "p1",
					kind: "childcare",
					label: "Example Daycare",
					texts: { providerName: "Example Daycare", amountPaidCents: "600.00" },
					places: ["Example Daycare"],
					lineCount: 2,
					totalCents: 60000,
				},
				{
					id: "p2",
					kind: "ne-vehicle-tax",
					label: "Nebraska motor vehicle tax",
					texts: { totalPaidCents: "125.50" },
					places: ["County Treasurer"],
					lineCount: 1,
					totalCents: 12550,
				},
				{
					id: "p3",
					kind: "nest-529",
					label: "NEST 529 contributions",
					texts: { amountCents: "50.00" },
					places: ["Sample Savings Plan"],
					lineCount: 1,
					totalCents: 5000,
				},
			],
		});
	});

	it("ignores any amount or name the model adds (strict keys)", () => {
		const read = parseTaxPrefill(JSON.stringify({ matches: [{ kind: "nest-529", refs: ["m1"], amount: 1 }] }), input);
		expect(read).toEqual({ ok: true, proposals: [], dropped: 1 });
		expect(parseTaxPrefill(JSON.stringify({ matches: [], note: "hi" }), input)).toEqual({ ok: false, reason: "bad-shape" });
	});

	it("adds the places of one single-entry kind together", () => {
		const read = parseTaxPrefill(
			reply([
				{ kind: "nest-529", refs: [ref("Sample Savings Plan")] },
				{ kind: "nest-529", refs: [ref("Corner Shop")] },
			]),
			input,
		);
		expect(read.ok && read.proposals).toHaveLength(1);
		expect(read.ok && read.proposals.at(0)?.totalCents).toBe(5000 + 1234);
		expect(read.ok && read.proposals.at(0)?.places).toEqual(["Sample Savings Plan", "Corner Shop"]);
	});

	it("drops a childcare entry with other than one ref, an unknown kind, a used ref and an unknown ref", () => {
		const read = parseTaxPrefill(
			reply([
				{ kind: "childcare", refs: [ref("Example Daycare"), ref("Corner Shop")] },
				{ kind: "childcare", refs: [] },
				{ kind: "tuition", refs: [ref("Corner Shop")] },
				{ kind: "nest-529", refs: ["m99"] },
				{ kind: "nest-529", refs: [ref("Sample Savings Plan")] },
				{ kind: "ne-vehicle-tax", refs: [ref("Sample Savings Plan")] },
			]),
			input,
		);
		expect(read.ok && read.proposals.map((p) => [p.kind, p.places])).toEqual([
			["nest-529", ["Sample Savings Plan"]],
		]);
		expect(read.ok && read.dropped).toBe(5);
	});

	it("one use of a ref per answer: the first entry wins", () => {
		const read = parseTaxPrefill(
			reply([
				{ kind: "childcare", refs: [ref("Example Daycare")] },
				{ kind: "nest-529", refs: [ref("Example Daycare")] },
			]),
			input,
		);
		expect(read.ok && read.proposals.map((p) => p.kind)).toEqual(["childcare"]);
		expect(read.ok && read.dropped).toBe(1);
	});

	it("keeps at most the proposal limit", () => {
		const many = taxPrefillInput(
			Array.from({ length: 20 }, (_, i) => line("2026-03-01", -100, `Care ${String.fromCharCode(65 + i)}`)),
			2026,
		);
		const read = parseTaxPrefill(
			reply(many.names.map((n) => ({ kind: "childcare", refs: [n.ref] }))),
			many,
		);
		expect(read.ok && read.proposals).toHaveLength(PREFILL_MAX_PROPOSALS);
		expect(read.ok && read.dropped).toBe(20 - PREFILL_MAX_PROPOSALS);
	});

	it("reads a fenced block and a thinking block, and refuses prose, other shapes and huge replies", () => {
		const body = reply([{ kind: "nest-529", refs: ["m1"] }]);
		expect(parseTaxPrefill("```json\n" + body + "\n```", input).ok).toBe(true);
		expect(parseTaxPrefill("<think>hmm</think>" + body, input).ok).toBe(true);
		expect(parseTaxPrefill("Sure! " + body, input)).toEqual({ ok: false, reason: "not-json" });
		expect(parseTaxPrefill("[]", input)).toEqual({ ok: false, reason: "bad-shape" });
		expect(parseTaxPrefill('{"matches":"x"}', input)).toEqual({ ok: false, reason: "bad-shape" });
		expect(parseTaxPrefill(" ".repeat(20_001), input)).toEqual({ ok: false, reason: "bad-shape" });
		expect(parseTaxPrefill(reply(["x", { kind: "nest-529" }]), input)).toEqual({ ok: true, proposals: [], dropped: 2 });
	});

	it("drops a proposal whose total is above the form's limit", () => {
		const big = taxPrefillInput([line("2026-03-01", -1_000_000_001, "Big Place")], 2026);
		expect(parseTaxPrefill(reply([{ kind: "nest-529", refs: ["m1"] }]), big)).toEqual({
			ok: true,
			proposals: [],
			dropped: 1,
		});
		const edge = taxPrefillInput([line("2026-03-01", -1_000_000_000, "Edge Place")], 2026);
		expect(parseTaxPrefill(reply([{ kind: "nest-529", refs: ["m1"] }]), edge).ok).toBe(true);
	});
});
