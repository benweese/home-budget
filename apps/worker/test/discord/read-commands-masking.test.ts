import { partnerCheck } from "@home-budget/core";
import { partnerSnapshotSchema } from "@home-budget/core/wire";
import { beforeAll, describe, expect, test } from "vitest";
import { call, seedApi, sql } from "../api/helpers.ts";
import { NOW, ask } from "./support.ts";

seedApi();

// Morticia's own private envelope, with a charge in it; the seed's private one is Gomez's train set (with a charge from "Model Rail
// Emporium"). The household viewer is neither of them, so it sees both only as "Private", with their amounts.
beforeAll(async () => {
	await sql(
		`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('surprise', 'Fester surprise', 'surprise', 'budget', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z')`,
	);
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-950', '2026-12-02', -3000, 'charged', 'typed', 0, 'Wrapping paper #surprise:30', 'morticia', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
	);
	await sql(
		`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-950', 0, 'surprise', 3000)`,
	);
});

const SECRETS = /train|surprise|wrapping|private-\d|model rail|#private/i;

/** What the bot says with the words the person typed themselves taken out: only those are allowed to repeat a name. */
const withoutEcho = (content: string): string =>
	content.replace(/called ".*?"\./, "called.").replace(/fits ".*?"\./, "fits.");

const TRIES = [
	"Gomez's train set",
	"gomez's train set",
	"trains",
	"#trains",
	"Fester surprise",
	"fester surprise",
	"surprise",
	"#surprise",
	"private-1",
	"private-2",
	"#private-1",
	"Private",
	"#private",
	"id:trains",
	"trains,surprise",
];

const everyAnswer = async (): Promise<[string, string][]> => {
	const sent: [string, Record<string, string | number>][] = [
		["balance", {}],
		["envelopes", {}],
		["funds", {}],
		["help", {}],
		["spend", { amount: 12.5 }],
		["spend", { amount: 60, envelope: "Shopping" }],
		["spend", { amount: 5000 }],
		...TRIES.map((envelope): [string, Record<string, string | number>] => ["spend", { amount: 5, envelope }]),
	];
	return Promise.all(
		sent.map(async ([name, options]): Promise<[string, string]> => [
			`/${name} ${JSON.stringify(options)}`,
			withoutEcho((await ask(name, options)).content),
		]),
	);
};

describe("a private envelope never shows, whatever the command or the words", () => {
	test("no reply holds a private envelope's name, tag, id or charge", async () => {
		for (const [what, content] of await everyAnswer()) {
			expect(content, what).not.toMatch(SECRETS);
		}
	});

	test("every try at naming one is 'not found', privately, and the offered names leave it out", async () => {
		for (const envelope of TRIES) {
			const reply = await ask("spend", { amount: 5, envelope });
			expect(reply.ephemeral, envelope).toBe(true);
			expect(reply.content, envelope).toContain("I couldn't find an envelope called");
			expect(reply.content, envelope).toContain(
				"You can pick:\n• Eating out\n• Groceries\n• Shopping\n• Uncle Fester's gift",
			);
		}
	});

	test("/envelopes leaves every private envelope out: no name, no amount, no 'Private' line", async () => {
		const reply = await ask("envelopes");
		expect(reply.content).not.toContain("Private");
		for (const amount of ["$120.00", "$271.00", "$150.00", "$400.00"])
			expect(reply.content).not.toContain(amount);
		// The ones that are not private are all still there.
		for (const name of ["Eating out", "Groceries", "Shopping"]) expect(reply.content).toContain(`• ${name}:`);
	});

	test("what a private envelope holds back still counts in the verdict, as it does for the other person", async () => {
		const res = await call("/api/snapshot/partner", { as: "morticia", now: NOW.toISOString() });
		const snapshot = partnerSnapshotSchema.parse(await res.json());
		const expected = partnerCheck(snapshot, { amountCents: 4_200_00, note: "", date: "2026-12-03" }, NOW);
		if (!expected.ok) throw new Error("answerable");
		const reply = await ask("spend", { amount: 4200 });
		expect(reply.content).toContain(expected.reason);
		expect(reply.content).toContain(`**${expected.headline}.**`);
	});

	test("nothing admin-only is in any reply", async () => {
		for (const [what, content] of await everyAnswer()) {
			expect(content, what).not.toMatch(
				/trust|reconcile|settings|dry-run|re-?login|job health|mortgage pot|savings account/i,
			);
		}
	});
});
