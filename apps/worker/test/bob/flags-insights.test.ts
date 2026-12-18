import { env } from "cloudflare:workers";
import { CANARY_RAISED_DAYS, addDays, parseIsoDate, type BobAnswer, type BobAsker } from "@home-budget/core";
import { beforeAll, describe, expect, test } from "vitest";
import { CANARY_FLAG_DAYS } from "../../src/api/flags-data.ts";
import { askBob, BOB_DIRECT_LIMIT_WORDS } from "../../src/bob/ask.ts";
import { DIRECT_ASKS_PER_DAY } from "../../src/bob/usage.ts";
import { askBobForDiscord } from "../../src/discord/ask-bob.ts";
import { call, seedApi, sql } from "../api/helpers.ts";
import {
	bindings,
	bookAsks,
	everythingSeen,
	NEXT_DAY_START,
	NOW,
	rows,
	scripted,
	TODAY as HOUSEHOLD_DAY,
} from "./support.ts";

seedApi();

const gomez: BobAsker = { id: "gomez", name: "Gomez", role: "admin" };
const morticia: BobAsker = { id: "morticia", name: "Morticia", role: "member" };
/** What Discord sends: an id with no row in `people`. */
const household: BobAsker = { id: "discord-household", name: "Household", role: "member" };
const stranger: BobAsker = { id: "someone-else", name: "Someone", role: "member" };

const TODAY = parseIsoDate("2026-12-03");
const ago = (days: number): string => addDays(TODAY, -days);

let n = 0;
async function charge(date: string, cents: number, note: string, privateBy?: string): Promise<void> {
	n += 1;
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, private_by, created_at, updated_at)
		 VALUES ('flag-ask-${String(n).padStart(3, "0")}', '${date}', -${String(cents)}, 'posted', 'typed', 1, '${note}', 'gomez', 'gomez', ${privateBy === undefined ? "NULL" : `'${privateBy}'`}, '2026-12-01T12:00:00Z', '2026-12-01T12:00:00Z')`,
	);
}

const text = (answer: BobAnswer): string => answer.text;
const noModel = () => scripted(new Error("the model must not be called"));
const asks = (asker: BobAsker, question: string, deps = {}, over = {}) =>
	askBob(bindings(over), { asker, question, channel: "app" }, NOW, deps);

beforeAll(async () => {
	// A usual charge, then a big one that Gomez ticked Private: Morticia sees the amount, never the name.
	for (const days of [70, 50, 35, 20]) await charge(ago(days), 5_900, "Raven Taxidermy", "gomez");
	await charge(ago(1), 30_000, "Raven Taxidermy", "gomez");
	// One that is hers.
	for (const days of [64, 44, 29, 14]) await charge(ago(days), 4_100, "Crypt Cutlery", "morticia");
	await charge(ago(2), 21_000, "Crypt Cutlery", "morticia");
	// An open one with a hostile name.
	for (const days of [62, 42, 27, 12]) await charge(ago(days), 2_300, "@everyone evil.com $999");
	await charge(ago(3), 19_000, "@everyone evil.com $999");
});

describe("Bob reads the flags and the insights with no model", () => {
	test("any flags: the open ones, highest first, from the Flags view's own words", async () => {
		const model = noModel();
		const answer = await asks(gomez, "Any flags?", { model });
		expect(answer.kind).toBe("answer");
		expect(text(answer)).toMatch(/flags? (is|are) open/i);
		expect(text(answer)).toContain("Raven Taxidermy");
		expect(model.seen).toHaveLength(0);
	});

	test("works with no AI bound, and costs nothing: no neurons, no model call, one counted direct line each", async () => {
		const before = new Set((await rows()).map((r) => r.id));
		let asked = 0;
		for (const question of [
			"Any flags?",
			"What are my insights?",
			"Why is there a flag on Dec 2?",
			"Explain this flag",
		]) {
			for (const asker of [gomez, morticia, household]) {
				const answer = await asks(asker, question);
				expect(answer.kind, `${asker.id}: ${question}`).toBe("answer");
				asked += 1;
			}
		}
		// One line per question, under the asker's direct key, so a loop of them is capped (as the spend check is) and none of
		// them is one of the asker's typed-question places or a neuron.
		const added = (await rows()).filter((r) => !before.has(r.id));
		expect(added).toHaveLength(asked);
		for (const line of added) {
			expect(line).toMatchObject({ kind: "ask", neurons: 0, model_calls: 0 });
			expect(line.person_id).toMatch(/^direct:/);
		}
	});

	test("still answers while Bob is resting (the daily cap is zero)", async () => {
		const answer = await asks(morticia, "Any flags?", {}, { BOB_DAILY_NEURON_CAP: "0" });
		expect(answer.kind).toBe("answer");
		const insights = await asks(morticia, "What are my insights?", {}, { BOB_DAILY_NEURON_CAP: "0" });
		expect(insights.kind).toBe("answer");
	});

	test("the insights are the Insights view's numbers", async () => {
		const answer = await asks(gomez, "What are my insights?");
		expect(answer.kind).toBe("answer");
		expect(text(answer)).toContain("Month by month");
		expect((await call("/api/insights", { as: "gomez" })).status).toBe(200);
	});
});

describe("explain this flag", () => {
	test("names the rule, the numbers compared and what would clear it, from the rule's own inputs", async () => {
		const answer = await asks(gomez, "Why is there a flag on Dec 2?");
		expect(answer.kind).toBe("answer");
		expect(text(answer)).toContain("money rule MR-240");
		expect(text(answer)).toContain("The usual at Raven Taxidermy is $59.00");
		expect(text(answer)).toContain("5.1x the usual");
		const hers = await asks(morticia, "Why is there a flag on Dec 1?");
		expect(text(hers)).toContain("The usual at Crypt Cutlery is $41.00");
	});

	test("a flag nobody can see the name of is explained with its amount and no name", async () => {
		for (const asker of [morticia, household]) {
			const answer = await asks(asker, "Why is there a flag on Dec 2?");
			const said = text(answer);
			expect(said, asker.id).not.toContain("Taxidermy");
			expect(said, asker.id).not.toContain("Raven");
			// The amount and the rule's numbers stay: the same charge, $300.00 against a usual $59.00.
			expect(said, asker.id).toContain("$300.00");
			expect(said, asker.id).toContain("money rule MR-240");
		}
	});

	test("a day with no flag says so, and does not invent one", async () => {
		const answer = await asks(gomez, "Why is there a flag on Dec 28?");
		expect(answer.kind).toBe("answer");
		expect(text(answer)).toContain("No open flag matches that.");
		expect(text(answer)).not.toMatch(/MR-24\d/);
	});

	test("nothing is written: no audit line, no entry, and only the counted direct line", async () => {
		const count = async (table: string): Promise<number> => {
			const { results } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).all();
			return Number(results.at(0)?.n);
		};
		const before = [await count("audit_log"), await count("entries")];
		const lines = await count("bob_asks");
		for (const question of ["Any flags?", "Explain this flag", "What are my insights?"]) {
			await asks(gomez, question);
		}
		expect([await count("audit_log"), await count("entries")]).toEqual(before);
		// The only thing a question leaves is its counted line.
		expect(await count("bob_asks")).toBe(lines + 3);
	});
});

describe("who sees which names", () => {
	test("the maker sees their private store's name; the other person and the household bot do not", async () => {
		const mine = await asks(gomez, "Any flags?");
		expect(text(mine)).toContain("Raven Taxidermy");
		for (const asker of [morticia, household, stranger]) {
			const theirs = await asks(asker, "Any flags?");
			expect(text(theirs), asker.id).not.toContain("Raven");
			expect(text(theirs), asker.id).not.toContain("Taxidermy");
		}
		const hers = await asks(morticia, "Any flags?");
		expect(text(hers)).toContain("Crypt Cutlery");
		for (const asker of [gomez, household]) {
			expect(text(await asks(asker, "Any flags?")), asker.id).not.toContain("Cutlery");
		}
	});

	test("a private envelope shows its amount and never its name to the other person", async () => {
		expect(text(await asks(gomez, "What are my insights?"))).toContain("train set");
		for (const asker of [morticia, household]) {
			const said = text(await asks(asker, "What are my insights?"));
			expect(said, asker.id).not.toMatch(/train set/i);
			expect(said, asker.id).not.toContain("Gomez's");
		}
	});

	test("hostile store names reach no mention and no link", async () => {
		const said = text(await asks(gomez, "Any flags?"));
		expect(said).not.toContain("@everyone");
		expect(said).not.toMatch(/evil\.com/);
	});
});

describe("the model path is untouched", () => {
	test("a model that picks a flags tool is given no store name", async () => {
		const model = scripted('{"tool":"flags"}', "Two flags are open.");
		await asks(gomez, "Anything strange going on with the household lately?", { model });
		const seen = everythingSeen(model);
		for (const secret of ["Raven", "Taxidermy", "Crypt Cutlery", "Cutlery", "evil.com"]) {
			expect(seen).not.toContain(secret);
		}
	});

	test("a model that picks explain_flag is given no store name either", async () => {
		const model = scripted('{"tool":"explain_flag","args":{"date":"2026-12-02"}}', "x");
		await asks(gomez, "Anything strange about last Wednesday's charge?", { model });
		const seen = everythingSeen(model);
		for (const secret of ["Raven", "Taxidermy", "Crypt Cutlery", "Cutlery", "evil.com"]) {
			expect(seen).not.toContain(secret);
		}
	});

	test("a question that only looks like the read question still goes to the usual path", async () => {
		const model = scripted(new Error("the usual path asked the model"));
		await asks(gomez, "Flag this charge as odd", { model });
		// An order is not a read question: the model was asked, and the place for it was booked.
		expect(model.seen.length).toBeGreaterThan(0);
	});
});

describe("Discord", () => {
	test("the /bob command answers both questions as the household, with no model and no private name", async () => {
		const flags = await askBobForDiscord(bindings(), "Any flags?", NOW);
		expect(flags).toMatch(/flags? (is|are) open/i);
		const why = await askBobForDiscord(bindings(), "Why is there a flag on Dec 2?", NOW);
		expect(why).toContain("money rule MR-240");
		const insights = await askBobForDiscord(bindings(), "What are my insights?", NOW);
		expect(insights).toContain("Month by month");
		for (const said of [flags, why, insights]) {
			expect(said).not.toContain("Taxidermy");
			expect(said).not.toContain("@everyone");
			expect(said.length).toBeLessThanOrEqual(2000);
		}
	});
});

describe("the canary window", () => {
	test("Bob's explanation uses the same number of days as the Flags card", () => {
		expect(CANARY_RAISED_DAYS).toBe(CANARY_FLAG_DAYS);
	});
});

describe("the HTTP route", () => {
	test("POST /api/bob answers the flags question for the app", async () => {
		const res = await call("/api/bob", {
			as: "morticia",
			method: "POST",
			body: { question: "Any flags?" },
			bindings: {},
		});
		expect(res.status).toBe(200);
		const body = JSON.stringify(await res.json());
		expect(body).toContain("answer");
		expect(body).not.toContain("Taxidermy");
		expect(env.DB).toBeDefined();
	});
});

describe("an abuse limit on reading, as on the spend check", () => {
	test("past the daily number the asker rests until midnight, with no model; others and the next day are not stopped", async () => {
		await bookAsks("direct:morticia", HOUSEHOLD_DAY, DIRECT_ASKS_PER_DAY, 0);
		for (const question of ["Any flags?", "What are my insights?", "Explain this flag"]) {
			const stopped = await asks(morticia, question, { model: noModel() });
			expect(stopped, question).toEqual({
				kind: "resting",
				text: BOB_DIRECT_LIMIT_WORDS,
				resetsAt: NEXT_DAY_START,
			});
		}
		expect((await asks(gomez, "Any flags?")).kind).toBe("answer");
		// The next household day starts over.
		const tomorrow = new Date(NOW.getTime() + 24 * 3600 * 1000);
		const next = await askBob(
			bindings(),
			{ asker: morticia, question: "Any flags?", channel: "app" },
			tomorrow,
		);
		expect(next.kind).toBe("answer");
	});
});
