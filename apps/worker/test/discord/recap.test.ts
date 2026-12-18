import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { buildMonthlyRecap, parseIsoDate, type RecapView } from "@home-budget/core";
import { recapInput } from "@home-budget/mocks";
import { COMMAND_ENTRIES, MAX_RECAP_WORDS } from "../../src/discord/definitions.ts";
import {
	RECAP_BAD_MONTH,
	RECAP_FUTURE_MONTH,
	RECAP_UNREAD,
	loadRecapText,
	recapText,
} from "../../src/discord/recap.ts";
import { handledNames } from "../../src/discord/commands.ts";
import { localBindings, seedApi, sql } from "../api/helpers.ts";
import { NOW, ask, brokenDb } from "./support.ts";

seedApi();

let made = 0;
const charge = async (
	date: string,
	cents: number,
	note: string,
	envelopeId: string | null,
	owner: string,
	privateBy: string | null = null,
): Promise<void> => {
	made += 1;
	const id = `dcap-${String(made).padStart(3, "0")}`;
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at, private_by)
		 VALUES ('${id}', '${date}', -${String(cents)}, 'posted', 'typed', 0, '${note}', '${owner}', 'gomez', '${date}T12:00:00Z', '${date}T12:00:00Z', ${privateBy === null ? "NULL" : `'${privateBy}'`})`,
	);
	if (envelopeId !== null) {
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, '${envelopeId}', ${String(cents)})`,
		);
	}
};

const mock = (
	scenario: "full" | "short" | "thin" = "full",
	options: { ownerId?: string; month?: string } = {},
	viewer: "gomez" | "morticia" = "morticia",
): RecapView =>
	buildMonthlyRecap(recapInput(parseIsoDate("2026-12-03"), scenario, viewer), {
		now: NOW,
		...options,
	});

describe("/recap is in the registry", () => {
	test("it takes an optional month and an optional person, has a handler and a help line", () => {
		const entry = COMMAND_ENTRIES.find((e) => e.definition.name === "recap");
		expect(entry?.definition.options?.map((o) => [o.name, o.type, o.required, o.max_length])).toEqual([
			["month", 3, false, MAX_RECAP_WORDS],
			["who", 3, false, MAX_RECAP_WORDS],
		]);
		expect(handledNames()).toContain("recap");
		expect(entry?.help).toContain("/recap");
	});
});

describe("the recap's words", () => {
	test("sets the month out in sections, with money out drawn with its minus, Flex apart and the household as a person's equal", () => {
		const text = recapText(mock());
		const lines = text.split("\n");
		expect(lines[0]).toBe("Recap for November 2026, everyone.");
		expect(lines[1]).toMatch(/^The household spent \$[\d,.]+ in November 2026, /);
		expect(text).toMatch(/\nBy envelope:\n• Groceries: −\$/);
		expect(text).toContain("\nTop stores:\n");
		expect(text).toContain("\nWho spent it:\n");
		expect(text).toMatch(/• Gomez: −\$[\d,.]+, \d+%/);
		expect(text).toMatch(/• Household: −\$/);
		expect(text.length).toBeLessThanOrEqual(1800);
	});

	test("says only one line when there is nothing to set out", () => {
		expect(recapText(mock("short", { month: "2025-01" }))).toBe(
			"Recap for January 2025, everyone.\nThere is no history for that month yet.",
		);
	});

	test("never names another person's private envelope or a purchase ticked Private, and still counts them", () => {
		const view = mock("full", {}, "gomez");
		const text = recapText(view);
		expect(text).not.toMatch(/Surprise gifts|florist|Hush Hush/i);
		expect(view.envelopes.some((e) => e.hidden)).toBe(true);
		expect(text).toMatch(/• Private: −\$/);
		expect(text).toMatch(/• Private purchases: −\$/);
		// The owner still has the amount counted under her name.
		expect(text).toMatch(/• Morticia: −\$/);
	});

	test("drops rows from the longest list to fit, and says how many", () => {
		const short = recapText(mock(), 700);
		expect(short.length).toBeLessThanOrEqual(700);
		expect(short).toMatch(/…and \d+ more/);
	});

	test("shows names as written, never as formatting", () => {
		const view = mock();
		const odd: RecapView = {
			...view,
			stores: [
				{
					...(view.stores.at(0) ?? {
						key: "",
						hidden: false,
						spentCents: 0,
						averageCents: 0,
						changeCents: 0,
						changePercent: null,
						changeText: "",
						count: 0,
						sharePercent: 0,
					}),
					name: "*Bold* @everyone [x](http://example.com)",
				},
			],
		};
		const text = recapText(odd);
		expect(text).toContain("\\*Bold\\* \\@everyone \\[x\\]\\(http://example.com\\)");
		expect(text).not.toMatch(/(?<!\\)@everyone/);
	});

	test("a recap limited to one person says who, and leaves out the who-spent list", () => {
		const text = recapText(mock("full", { ownerId: "morticia" }));
		expect(text.split("\n")[0]).toBe("Recap for November 2026, Morticia.");
		expect(text).not.toContain("Who spent it:");
	});

	test("a month still going says so far", () => {
		expect(recapText(mock("full", { month: "2026-12" })).split("\n")[0]).toBe(
			"Recap for December 2026 so far, everyone.",
		);
	});
});

describe("/recap on the seeded household", () => {
	test("answers at once, in the shared view, with nobody mentioned and under 2000 characters", async () => {
		await charge("2026-11-05", 20_000, "Graveside Grocer", "groceries", "gomez");
		await charge("2026-11-08", 5_000, "Hemlock & Co.", "shopping", "morticia");
		await charge("2026-11-20", 1_500, "Corner Kiosk", null, "household");
		const answer = await ask("recap");
		expect(answer.type).toBe(4);
		expect(answer.ephemeral).toBe(false);
		expect(answer.mentions).toEqual({ parse: [] });
		expect(answer.content.split("\n")[0]).toBe("Recap for November 2026, everyone.");
		expect(answer.content).toContain("• Gomez: ");
		expect(answer.content).toContain("• Morticia: ");
		expect(answer.content.length).toBeLessThanOrEqual(1800);
	});

	test("takes a month by name or number, and one person or the household", async () => {
		expect((await ask("recap", { month: "november" })).content.split("\n")[0]).toBe(
			"Recap for November 2026, everyone.",
		);
		expect((await ask("recap", { month: "2026-11", who: "Morticia" })).content.split("\n")[0]).toBe(
			"Recap for November 2026, Morticia.",
		);
		expect((await ask("recap", { who: "household" })).content.split("\n")[0]).toBe(
			"Recap for November 2026, Household.",
		);
		expect((await ask("recap", { who: "Everyone" })).content.split("\n")[0]).toBe(
			"Recap for November 2026, everyone.",
		);
		expect((await ask("recap", { month: "dec" })).content.split("\n")[0]).toBe(
			"Recap for December 2026 so far, everyone.",
		);
	});

	test("a month or person it can't read is a private line, and nothing is guessed", async () => {
		const month = await ask("recap", { month: "someday" });
		expect(month).toMatchObject({ content: RECAP_BAD_MONTH, ephemeral: true });
		const future = await ask("recap", { month: "2027-05" });
		expect(future).toMatchObject({ content: RECAP_FUTURE_MONTH, ephemeral: true });
		const who = await ask("recap", { who: "Cousin Itt" });
		expect(who.ephemeral).toBe(true);
		expect(who.content).toBe(
			'I couldn\'t find "Cousin Itt". Try everyone, household, Gomez, Morticia, Wednesday, Pugsley.',
		);
	});

	test("doesn't echo formatting typed as a person's name", async () => {
		const who = await ask("recap", { who: "@everyone **x**" });
		expect(who.ephemeral).toBe(true);
		expect(who.content).toContain("\\@everyone \\*\\*x\\*\\*");
		expect(who.mentions).toEqual({ parse: [] });
	});

	test("a database that fails is one private line, never an error", async () => {
		const answer = await ask("recap", {}, brokenDb("boom"));
		expect(answer).toMatchObject({ content: RECAP_UNREAD, ephemeral: true });
		expect(answer.content).not.toContain("boom");
	});

	test("reads the household's own view: private amounts counted, names withheld", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('dcap-secret', 'Fester discord surprise', 'dcapsecret', 'budget', 'custom', '2026-11-01', '2026-11-30', 15000, 1, 0, 'morticia', '2026-11-01T00:00:00Z')`,
		);
		await charge("2026-11-12", 41_300, "Cobweb Boutique", "dcap-secret", "morticia");
		await charge("2026-11-13", 4_100, "Hush Hush Gifts", "eatingout", "morticia", "morticia");
		const answer = await loadRecapText(localBindings(), NOW);
		expect(answer.kind).toBe("ok");
		expect(answer.text).not.toMatch(/Fester discord|Cobweb|Hush|dcapsecret/i);
		expect(answer.text).toMatch(/• Private: −\$413\.00/);
		expect(answer.text).toMatch(/• Private purchases: −\$/);
		expect(env.DB).toBeDefined();
	});
});
