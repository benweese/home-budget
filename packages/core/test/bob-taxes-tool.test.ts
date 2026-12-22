import { describe, expect, it } from "vitest";
import {
	BOB_TAX_FORMS_LISTED,
	BOB_TAX_TOPICS,
	BOB_TOOLS,
	bobChipFor,
	factsAnswer,
	guessToolCall,
	parseIsoDate,
	parseToolCall,
	refusalFor,
	runBobTool,
	taxesFacts,
	taxesPage,
	taxesProblem,
	type BobAsker,
	type BobToolCall,
	type TaxesPage,
	type TaxesSnapshot,
	type TaxItem,
	type TaxValues,
} from "../src/index.ts";

const d = parseIsoDate;
const NOW = new Date("2026-12-03T15:00:00Z");
const TODAY = d("2026-12-03");
const gomez: BobAsker = { id: "gomez", name: "Gomez", role: "admin" };
const morticia: BobAsker = { id: "morticia", name: "Morticia", role: "member" };
const people = [
	{ id: "gomez", name: "Gomez" },
	{ id: "morticia", name: "Morticia" },
];

/** A W-2 with figures nobody would guess: none of them may ever reach Bob's words. */
const SECRET = 7_654_321;
const w2: TaxValues = {
	kind: "w2",
	employerName: "Example Works",
	employerEin: "",
	wagesCents: SECRET,
	federalWithheldCents: 876_543,
	ssWagesCents: SECRET,
	ssWithheldCents: 987_654,
	medicareWagesCents: SECRET,
	medicareWithheldCents: 123_457,
	box12: [{ code: "D", cents: 345_678 }],
	stateWagesCents: SECRET,
	stateWithheldCents: 234_568,
};
const item = (id: string, over: Partial<TaxItem> = {}): TaxItem => ({
	id,
	formKind: "nest-529",
	label: id,
	holder: "household",
	status: "expected",
	whereItLives: "",
	carriedFrom: false,
	...over,
});

const items: readonly TaxItem[] = [
	item("Example Works", { formKind: "w2", holder: "gomez", status: "entered", values: w2 }),
	item("Sample Daycare", { formKind: "childcare", status: "received" }),
	item("Sample County Notice", { formKind: "ne-vehicle-tax", status: "expected" }),
];

const snapshot = (over: Partial<TaxesSnapshot["year"] & object> = {}): TaxesSnapshot => ({
	years: [2025],
	people,
	year: { taxYear: 2025, appointmentDate: d("2026-12-12"), items, ...over },
});

/** The page as the Worker hands it to Bob: built from the whole snapshot, the worksheet dropped. */
const pageFor = (who: "admin" | "member", s: TaxesSnapshot = snapshot()): TaxesPage => ({
	...taxesPage(s, who, TODAY),
	worksheet: null,
});

const run = (call: BobToolCall, page: TaxesPage, asker: BobAsker = gomez, viewerId = asker.id) =>
	runBobTool(call, { taxes: { viewerId, view: page } }, NOW, asker);

const text = (call: BobToolCall, page: TaxesPage, asker: BobAsker = gomez): string => {
	const result = run(call, page, asker);
	if (!result.ok) throw new Error(result.reason);
	return factsAnswer(result.facts).text;
};

describe("the taxes tool: worked facts", () => {
	it("says the year in a few lines: the counts, the appointment, the result and the first reminder", () => {
		expect(text({ tool: "taxes" }, pageFor("admin"))).toBe(
			[
				"Tax year 2025.",
				"3 forms: 1 expected, 1 received, 1 entered.",
				"Appointment: Sat, Dec 12, 2026.",
				"Result of the return: not typed yet.",
				"Overdue since Sun, Feb 15. Time to chase the missing forms. Still expected (1 form): Sample County Notice.",
			].join("\n"),
		);
	});

	it("names the forms that are not entered, with where each stands, and not the one that is", () => {
		expect(text({ tool: "taxes", topic: "forms" }, pageFor("admin"))).toBe(
			[
				"Tax year 2025.",
				"2 forms are not entered yet.",
				"Sample Daycare: Received.",
				"Sample County Notice: Expected.",
			].join("\n"),
		);
	});

	it("says what the return came to as the app writes money: a refund in, an amount owed out with the minus", () => {
		const refund = pageFor("admin", snapshot({ result: { kind: "refund", cents: 142_500 } }));
		const owed = pageFor("admin", snapshot({ result: { kind: "owed", cents: 38_000 } }));
		expect(text({ tool: "taxes", topic: "result" }, refund)).toBe("Tax year 2025.\nRefund: $1,425.00.");
		expect(text({ tool: "taxes", topic: "result" }, owed)).toBe("Tax year 2025.\nOwed: −$380.00.");
		const facts = run({ tool: "taxes", topic: "result" }, owed);
		expect(facts.ok && facts.facts.facts.map((f) => f.cents)).toEqual([undefined, -38_000]);
	});

	it("says there is nothing typed yet, in the page's words for each person", () => {
		expect(text({ tool: "taxes", topic: "result" }, pageFor("admin"))).toBe(
			"Tax year 2025.\nResult of the return: not typed yet.",
		);
		expect(text({ tool: "taxes", topic: "result" }, pageFor("member"), morticia)).toBe(
			"Tax year 2025.\nResult of the return: not known yet.",
		);
	});

	it("says the reminders, at most three, or that there are none", () => {
		expect(text({ tool: "taxes", topic: "reminders" }, pageFor("admin"))).toContain("Coming up Sat, Dec 5.");
		const done = pageFor("admin", snapshot({ items: items.map((i) => ({ ...i, status: "entered" })) }));
		expect(text({ tool: "taxes", topic: "reminders" }, done)).toBe(
			"Tax year 2025.\nThere are no tax reminders right now.",
		);
	});

	it("says every form is entered when none is left, and when no year has been started, says so", () => {
		const done = pageFor("admin", snapshot({ items: items.map((i) => ({ ...i, status: "entered" })) }));
		expect(text({ tool: "taxes", topic: "forms" }, done)).toBe("Tax year 2025.\nEvery form is entered.");
		const none = pageFor("admin", { years: [], people });
		for (const topic of BOB_TAX_TOPICS) {
			expect(text({ tool: "taxes", topic }, none)).toBe(
				"No tax year yet. Start one to list the forms you expect.",
			);
		}
		expect(text({ tool: "taxes" }, pageFor("member", { years: [], people }), morticia)).toBe(
			"No tax year has been started yet.",
		);
	});

	it("lists at most ten open forms, then how many more", () => {
		const many = Array.from({ length: BOB_TAX_FORMS_LISTED + 3 }, (_, n) => item(`Form ${String(n + 1)}`));
		const lines = text({ tool: "taxes", topic: "forms" }, pageFor("admin", snapshot({ items: many }))).split(
			"\n",
		);
		expect(lines).toHaveLength(BOB_TAX_FORMS_LISTED + 3);
		expect(lines[1]).toBe("13 forms are not entered yet.");
		expect(lines.at(-1)).toBe("And 3 more.");
	});
});

describe("the taxes tool: who sees what", () => {
	const topics = [undefined, ...BOB_TAX_TOPICS] as const;

	it("gives a Member the same checklist and result as the admin; only the page's own words for 'not typed' differ", () => {
		for (const topic of topics) {
			const call: BobToolCall = topic === undefined ? { tool: "taxes" } : { tool: "taxes", topic };
			const admin = text(call, pageFor("admin", snapshot({ result: { kind: "owed", cents: 38_000 } })));
			const member = text(
				call,
				pageFor("member", snapshot({ result: { kind: "owed", cents: 38_000 } })),
				morticia,
			);
			expect(member, String(topic)).toBe(admin);
		}
	});

	it("never says a number from a form, to the admin or the Member, in any topic or with any result", () => {
		const figures = [SECRET, 876_543, 987_654, 123_457, 345_678, 234_568].flatMap((cents) => [
			String(cents),
			(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }),
		]);
		for (const who of ["admin", "member"] as const) {
			for (const topic of topics) {
				const call: BobToolCall = topic === undefined ? { tool: "taxes" } : { tool: "taxes", topic };
				const page = pageFor(who, snapshot({ result: { kind: "refund", cents: 142_500 } }));
				const said = JSON.stringify(run(call, page, who === "admin" ? gomez : morticia));
				for (const figure of figures) expect(said, `${who} ${String(topic)} ${figure}`).not.toContain(figure);
			}
		}
	});

	it("drops a worksheet even when one is handed over, so no box value can be read from it", () => {
		const whole = taxesPage(snapshot(), "admin", TODAY);
		expect(whole.worksheet).not.toBeNull();
		const given = JSON.stringify(run({ tool: "taxes" }, whole));
		expect(given).not.toContain(String(SECRET));
		expect(taxesFacts({ ...whole, worksheet: null }, { tool: "taxes" })).toEqual(
			taxesFacts(whole, { tool: "taxes" }),
		);
	});

	it("refuses a page built for someone else, and says there is no data when none was loaded", () => {
		expect(run({ tool: "taxes" }, pageFor("admin"), gomez, "morticia")).toEqual({
			ok: false,
			reason: "wrong-viewer",
		});
		expect(runBobTool({ tool: "taxes" }, {}, NOW, gomez)).toEqual({ ok: false, reason: "no-data" });
	});

	it("is a tool for both people, and its words are never reworded by the model", () => {
		const spec = BOB_TOOLS.find((s) => s.name === "taxes");
		expect(spec?.roles).toEqual(["admin", "member"]);
		expect(spec?.explain).toBe(false);
	});

	it("makes a form's name safe to say: no link, mention or markup, no dollar figure", () => {
		const evil = item("[click](https://evil.example) @everyone $9,999.00 <b>x</b>");
		const said = text({ tool: "taxes", topic: "forms" }, pageFor("admin", snapshot({ items: [evil] })));
		expect(said).not.toMatch(/[[\]*_~|#\\@<>`]/);
		expect(said).not.toContain("://");
		expect(said).not.toContain("$9,999.00");
	});
});

describe("asking the tool", () => {
	it("takes a call with a known topic and nothing else", () => {
		expect(parseToolCall('{"tool":"taxes"}')).toEqual({ ok: true, call: { tool: "taxes" } });
		expect(parseToolCall('{"tool":"taxes","args":{"topic":"forms"}}')).toEqual({
			ok: true,
			call: { tool: "taxes", topic: "forms" },
		});
		for (const bad of [
			'{"tool":"taxes","args":{"topic":"deductions"}}',
			'{"tool":"taxes","args":{"topic":"forms","year":2024}}',
			'{"tool":"taxes","args":{"year":2024}}',
			'{"tool":"taxes","args":{"topic":7}}',
		]) {
			expect(parseToolCall(bad), bad).toEqual({ ok: false, reason: "bad-args", tool: "taxes" });
		}
	});

	it("keeps a topic only when the question says it", () => {
		expect(taxesProblem({ tool: "taxes" }, "How are the taxes?")).toBeUndefined();
		expect(taxesProblem({ tool: "taxes", topic: "overview" }, "anything")).toBeUndefined();
		expect(taxesProblem({ tool: "taxes", topic: "forms" }, "Which tax forms are missing?")).toBeUndefined();
		expect(taxesProblem({ tool: "taxes", topic: "forms" }, "How are the taxes?")).toBe(
			"topic-not-in-question",
		);
		expect(taxesProblem({ tool: "taxes", topic: "result" }, "Do we get a refund?")).toBeUndefined();
		expect(taxesProblem({ tool: "taxes", topic: "result" }, "How are the taxes?")).toBe(
			"topic-not-in-question",
		);
		expect(taxesProblem({ tool: "taxes", topic: "reminders" }, "Any tax reminders?")).toBeUndefined();
		expect(taxesProblem({ tool: "taxes", topic: "reminders" }, "How are the taxes?")).toBe(
			"topic-not-in-question",
		);
		expect(taxesProblem({ tool: "balances" }, "x")).toBeUndefined();
	});

	it("guesses the tool only from a form's name, and leaves tax bills to the bills", () => {
		expect(guessToolCall("Did the W-2 come in?", "admin")).toEqual({ tool: "taxes", topic: "forms" });
		expect(guessToolCall("Is the 1099 here?", "member")).toEqual({ tool: "taxes", topic: "forms" });
		expect(guessToolCall("When are the property taxes due?", "admin")?.tool).not.toBe("taxes");
		expect(guessToolCall("What is the sales tax rate?", "admin")).toBeUndefined();
		expect(taxesProblem({ tool: "taxes" }, "Is the property tax bill paid?")).toBe("topic-not-in-question");
	});

	it("answers the suggested tax questions and their other wordings with no model", () => {
		expect(bobChipFor("How are our taxes coming along?", "member")?.id).toBe("taxes-status");
		expect(bobChipFor("where are we on taxes", "admin")?.id).toBe("taxes-status");
		expect(bobChipFor("Which tax forms are we still missing?", "member")?.id).toBe("taxes-forms");
		expect(bobChipFor("Do we get a tax refund?", "member")?.id).toBe("taxes-result");
	});
});

describe("tax questions", () => {
	it("are turned away by the refusal check unchanged: only a chip's exact wording goes round it, in the Worker", () => {
		for (const question of [
			"Are we going to owe taxes?",
			"Predict our tax refund",
			"Which tax forms do we need to claim the home office?",
			"Can you file our tax forms?",
			"Add a charge of $50 for tax forms",
			"Put $200 of the tax refund in the car fund",
		]) {
			expect(refusalFor(question)?.kind, question).toBe("refused");
			expect(bobChipFor(question, "admin"), question).toBeUndefined();
		}
	});

	it.each([
		["Do we owe taxes?", "taxes-result"],
		["How much do we owe in taxes?", "taxes-result"],
		["Did we get money back on our taxes?", "taxes-result"],
		["What was the result of our tax return?", "taxes-result"],
		["Is our tax return done?", "taxes-status"],
		["Any tax reminders?", "taxes-status"],
		["Hey Bob, can you tell me which tax forms are we still missing, please", "taxes-forms"],
	])("reads %s as a chip", (question, id) => {
		expect(bobChipFor(question, "member")?.id).toBe(id);
	});
});
