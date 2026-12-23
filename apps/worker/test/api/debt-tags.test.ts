import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import {
	debtPlanWriteResultSchema,
	debtsResponseSchema,
	debtWriteResultSchema,
	type DebtsResponse,
	type DebtWriteResult,
} from "@home-budget/core/wire";
import { call, seedApi, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. A debt made now is typed as of that day. Gomez is the Admin, Morticia the Member.
const NOW_DEC10 = "2026-12-10T15:00:00Z";
let made = 0;
const requestId = (): string => `debt-tag-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;

const read = async (as: Who = "gomez", now?: string): Promise<DebtsResponse> => {
	const res = await call("/api/debts", { as, ...(now === undefined ? {} : { now }) });
	expect(res.status).toBe(200);
	return debtsResponseSchema.parse(await res.json());
};
const send = (as: Who, method: string, path: string, body: unknown) => call(path, { as, method, body });
const answer = async (res: Response): Promise<DebtWriteResult> => {
	expect(res.status).toBe(200);
	return debtWriteResultSchema.parse(await res.json());
};

const CARD = {
	name: "Tag Card",
	kind: "revolving" as const,
	balanceCents: 50_000,
	aprBp: 1999,
	minimumCents: 2_500,
};
const add = (debt: object, extra: object = {}, as: Who = "gomez") =>
	send(as, "POST", "/api/debts", { requestId: requestId(), debt, ...extra });
const added = async (debt: object, extra: object = {}): Promise<string> => {
	const result = await answer(await add(debt, extra));
	if (result.result !== "saved") throw new Error(`not saved: ${JSON.stringify(result)}`);
	return result.debtId;
};
const refusedTag = async (debt: object): Promise<string | undefined> => {
	const result = await answer(await add(debt));
	if (result.result !== "refused") throw new Error(`not refused: ${JSON.stringify(result)}`);
	expect(result.first).toBe("tag");
	return result.errors.tag;
};
const debtOf = async (id: string, as: Who = "gomez", now?: string) => {
	const found = (await read(as, now)).snapshot.debts.find((d) => d.id === id);
	if (found === undefined) throw new Error(`no debt ${id}`);
	return found;
};

/** A line written straight into the table: the tests are about reading it, so the Ledger form isn't in the way. */
let lines = 0;
const line = async (date: string, amountCents: number, note: string, status = "posted") => {
	lines += 1;
	const id = `tag-line-${String(lines)}`;
	await env.DB.prepare(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
		 VALUES (?, ?, ?, ?, 'typed', 0, ?, 'household', 'gomez', '2026-12-03T12:00:00Z', '2026-12-03T12:00:00Z')`,
	)
		.bind(id, date, amountCents, status, note)
		.run();
	return id;
};

describe("a debt's tag (MR-484)", () => {
	test("the admin gives a debt a tag; it is saved lower case, shown to everyone, and the audit line holds the debt's own fields", async () => {
		const id = await added({ ...CARD, tag: " #Alpha-Card " });
		expect((await debtOf(id, "gomez")).tag).toBe("alpha-card");
		expect((await debtOf(id, "morticia")).tag).toBe("alpha-card");
		const page = (await read("morticia")).page.active.find((r) => r.id === id);
		expect(page).toMatchObject({
			tagText: "#alpha-card",
			asOfText: "Balance as of Dec 3, 2026 plus tagged Ledger lines",
		});
		const audit = await rows(
			`SELECT after FROM audit_log WHERE table_name = 'debts' AND record_id = '${id}'`,
		);
		expect(JSON.parse(String(audit.at(0)?.after))).toMatchObject({ tag: "alpha-card" });
	});

	test("a Member can't add or change a debt's tag: 403 before anything is read", async () => {
		const res = await add({ ...CARD, name: "Member Card", tag: "membercard" }, {}, "morticia");
		expect(res.status).toBe(403);
		expect((await read()).snapshot.debts.some((d) => d.tag === "membercard")).toBe(false);
	});

	test("a debt may have no tag, and a blank one is none", async () => {
		const id = await added({ ...CARD, name: "Plain Card", tag: "" });
		expect("tag" in (await debtOf(id))).toBe(false);
		expect((await read()).page.active.find((r) => r.id === id)).toMatchObject({
			tagText: "",
			asOfText: "Balance as of Dec 3, 2026",
		});
	});

	test("a word that already means something is refused in plain words, and nothing is written", async () => {
		const before = (await rows("SELECT COUNT(*) AS n FROM debts")).at(0)?.n;
		expect(await refusedTag({ ...CARD, tag: "groceries" })).toBe(
			"#groceries is already an envelope's tag, and that meaning stays. Pick another word.",
		);
		expect(await refusedTag({ ...CARD, tag: "fester" })).toContain("a fund's tag");
		expect(await refusedTag({ ...CARD, tag: "morticia" })).toContain("a person's tag");
		expect(await refusedTag({ ...CARD, tag: "none" })).toContain("#none");
		expect(await refusedTag({ ...CARD, tag: "eating-out" })).toContain("already");
		expect((await rows("SELECT COUNT(*) AS n FROM debts")).at(0)?.n).toBe(before);
	});

	test("another debt's tag is refused, ignoring case and hyphens, and a debt may keep its own", async () => {
		const first = await added({ ...CARD, name: "First", tag: "shared-word" });
		expect(await refusedTag({ ...CARD, name: "Second", tag: "SharedWord" })).toBe(
			"Another debt already uses #sharedword. Pick another word.",
		);
		const basis = (await read()).meta[first]?.basis ?? "";
		const same = await answer(
			await send("gomez", "PATCH", `/api/debts/${first}`, {
				requestId: requestId(),
				basis,
				debt: { ...CARD, name: "First, renamed", tag: "shared-word" },
			}),
		);
		expect(same.result).toBe("saved");
	});

	test("a private envelope's tag is refused without saying what it is, to the admin who can't see it", async () => {
		await env.DB.prepare(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('hush', 'Hush plan', 'hushword', 'budget', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z')`,
		).run();
		const words = await refusedTag({ ...CARD, tag: "hushword" });
		expect(words).toBe("#hushword can't be used as a tag. Pick another word.");
		expect(words).not.toMatch(/envelope|fund|Hush/);
		expect(await refusedTag({ ...CARD, tag: "private" })).toContain("can't be used");
	});

	test("another spelling Settings gives an envelope's tag is refused too, and one of a private envelope's without naming it", async () => {
		await env.DB.prepare(
			"INSERT INTO settings (key, effective_from, value, label, notes) VALUES ('tag_aliases', '2026-02-02', ?, 'Other spellings of note tags (JSON)', '')",
		)
			.bind(JSON.stringify({ groceries: ["grocer-spelling"], hushword: ["hush-spelling"] }))
			.run();
		expect(await refusedTag({ ...CARD, tag: "grocer-spelling" })).toBe(
			"#grocer-spelling is already an envelope's tag, and that meaning stays. Pick another word.",
		);
		const hidden = await refusedTag({ ...CARD, tag: "hush-spelling" });
		expect(hidden).toBe("#hush-spelling can't be used as a tag. Pick another word.");
		expect(hidden).not.toMatch(/hushword|envelope/);
	});

	test("a word that can't be read in a note is refused on the tag field", async () => {
		expect(await refusedTag({ ...CARD, tag: "card2" })).toContain("lowercase letters and hyphens");
		expect(await refusedTag({ ...CARD, tag: "x".repeat(31) })).toBe("Use at most 30 characters.");
	});

	test("the family loan takes a tag like any other debt: ticked when added, or later", async () => {
		const loan = {
			name: "Loan From Cousin",
			kind: "informal" as const,
			balanceCents: 10_000,
			minimumCents: 0,
		};
		const tagged = await added({ ...loan, name: "Aunt", tag: "auntdebt" });
		// The seed already has a family loan, so ticking another is refused for that, not for the tag.
		const basis = (await read()).meta[tagged]?.basis ?? "";
		const ticked = await answer(
			await send("gomez", "PATCH", `/api/debts/${tagged}`, {
				requestId: requestId(),
				basis,
				debt: { ...loan, name: "Aunt", tag: "auntdebt", tracksFamilyLoan: true },
			}),
		);
		expect(ticked).toMatchObject({ result: "refused", first: "familyLoan" });
	});

	test("a word that is only on the tag list can be a debt's tag: the debt's meaning wins, and the list row says so", async () => {
		await added({ ...CARD, name: "Bill Card", tag: "bill" });
		// An archived row's word is free for a debt too.
		await added({ ...CARD, name: "Crypt Card", tag: "old-crypt-fees" });
		const offered = await call("/api/tags", { as: "gomez" });
		expect(JSON.stringify(await offered.json())).not.toContain('"name":"bill"');
		const snapshot = await call("/api/tags/snapshot", { as: "gomez" });
		expect(JSON.stringify(await snapshot.json())).toContain('{"tag":"bill","kind":"debt"}');
	});

	test("a tag in a new envelope or the tag list can't take a debt's word", async () => {
		await added({ ...CARD, name: "Held Word Card", tag: "heldword" });
		const env1 = await call("/api/envelope-editor", { as: "gomez" });
		expect(env1.status).toBe(200);
		expect(JSON.stringify(await env1.json())).toContain("heldword");
		const tagsRes = await call("/api/tags", { as: "gomez" });
		expect(JSON.stringify(await tagsRes.json())).not.toContain("heldword");
		const save = await call("/api/tags", {
			as: "gomez",
			method: "POST",
			body: { requestId: requestId(), name: "heldword", label: "Held word", note: "" },
		});
		const body = z
			.looseObject({ kind: z.string(), errors: z.looseObject({ name: z.string() }).optional() })
			.parse(await save.json());
		expect(body.kind).toBe("refused");
		expect(body.errors?.name).toBe(
			"#heldword is already a debt's tag, and that meaning stays. Pick another word.",
		);
	});
});

describe("the live balance (MR-485)", () => {
	test("counts tagged lines dated after the typed day, up to today, and floors at $0.00", async () => {
		const id = await added({ ...CARD, name: "Live Card", tag: "livecard", balanceCents: 50_000 });
		await line("2026-12-02", -11_000, "Day before #livecard"); // the day before the typed day: already in the number
		await line("2026-12-03", -10_000, "Same day #livecard"); // on the typed day, logged after the save: counts
		await line("2026-12-04", -20_000, "Payment #livecard"); // counts
		await line("2026-12-06", 3_000, "Charge side #livecard"); // money in raises
		await line("2026-12-08", -9_000, "Planned #livecard", "planned"); // a plan, not a payment
		await line("2026-12-10", -5_000, "Today #livecard"); // today counts
		await line("2026-12-11", -7_000, "Tomorrow #livecard"); // after today
		await line("2026-12-05", -4_000, "Other debt #otherword"); // no such tag
		await line("2026-12-05", -2_000, "Look-alike #livecards"); // a different word
		const live = await debtOf(id, "gomez", NOW_DEC10);
		expect(live).toMatchObject({ balanceCents: 18_000, balanceAsOf: "2026-12-03", tag: "livecard" });
		// Before the 10th, today's line has not happened yet.
		expect((await debtOf(id, "gomez", "2026-12-09T15:00:00Z")).balanceCents).toBe(23_000);
		// The Member reads the same number.
		expect((await debtOf(id, "morticia", NOW_DEC10)).balanceCents).toBe(18_000);
		await line("2026-12-09", -90_000, "Overpaid #livecard");
		expect((await debtOf(id, "gomez", NOW_DEC10)).balanceCents).toBe(0);
		expect((await read("gomez", NOW_DEC10)).page.active.find((r) => r.id === id)?.balanceText).toBe("$0.00");
	});

	test("a person's note on a line never moves a debt", async () => {
		const id = await added({ ...CARD, name: "Own Note Card", tag: "ownnote" });
		const lineId = await line("2026-12-05", -10_000, "Bank line");
		await env.DB.prepare("UPDATE entries SET user_note = ? WHERE id = ?").bind("mine #ownnote", lineId).run();
		expect((await debtOf(id, "gomez", NOW_DEC10)).balanceCents).toBe(50_000);
	});

	test("an untagged debt, and a paid-off one, keep the balance that was typed", async () => {
		const plain = await added({ ...CARD, name: "No Tag Card" });
		await line("2026-12-05", -10_000, "Mentions #notagword");
		expect((await debtOf(plain, "gomez", NOW_DEC10)).balanceCents).toBe(50_000);
		const gone = await added({ ...CARD, name: "Paid Tag Card", tag: "paidtag" });
		await line("2026-12-05", -1_000, "x #paidtag");
		const basis = (await read()).meta[gone]?.basis ?? "";
		await answer(
			await send("gomez", "POST", `/api/debts/${gone}/paid-off`, { requestId: requestId(), basis }),
		);
		const done = await debtOf(gone, "gomez", NOW_DEC10);
		expect(done).toMatchObject({ balanceCents: 0, status: "paid_off", tag: "paidtag" });
		// A paid-off debt keeps its word.
		expect(await refusedTag({ ...CARD, name: "Taker", tag: "paidtag" })).toContain(
			"Another debt already uses",
		);
	});

	test("changing the balance or the tag starts counting from today", async () => {
		const id = await added({ ...CARD, name: "Restart Card", tag: "restartone", balanceCents: 40_000 });
		await line("2026-12-05", -10_000, "Before #restarttwo");
		const edit = async (debt: object, now: string) => {
			const basis = (await read("gomez", now)).meta[id]?.basis ?? "";
			const res = await call(`/api/debts/${id}`, {
				as: "gomez",
				method: "PATCH",
				now,
				body: { requestId: requestId(), basis, debt: { ...CARD, name: "Restart Card", ...debt } },
			});
			return answer(res);
		};
		// A new tag: the lines before today that already carry it don't count.
		expect(await edit({ tag: "restarttwo", balanceCents: 40_000 }, NOW_DEC10)).toMatchObject({
			result: "saved",
		});
		expect(await debtOf(id, "gomez", NOW_DEC10)).toMatchObject({
			balanceCents: 40_000,
			balanceAsOf: "2026-12-10",
			tag: "restarttwo",
		});
		// Saving again with the live number and the same tag changes nothing about the day.
		expect(
			await edit({ tag: "restarttwo", balanceCents: 40_000, name: "Restart Card" }, NOW_DEC10),
		).toMatchObject({
			result: "saved",
		});
		expect((await debtOf(id, "gomez", NOW_DEC10)).balanceAsOf).toBe("2026-12-10");
	});

	test("a payment dated today, logged after the save, counts; the day before (already in the typed number) does not", async () => {
		const id = await added({ ...CARD, name: "Same Day Card", tag: "sameday" });
		const basis = (await read("gomez", NOW_DEC10)).meta[id]?.basis ?? "";
		// Typed again on Dec 10: the number is what was owed before that day's lines.
		const saved = await call(`/api/debts/${id}`, {
			as: "gomez",
			method: "PATCH",
			now: NOW_DEC10,
			body: {
				requestId: requestId(),
				basis,
				debt: { ...CARD, name: "Same Day Card", tag: "sameday", balanceCents: 40_000 },
			},
		});
		expect(await answer(saved)).toMatchObject({ result: "saved" });
		await line("2026-12-09", -6_000, "Yesterday, already typed in #sameday");
		await line("2026-12-10", -5_000, "Paid after the save #sameday");
		expect(await debtOf(id, "gomez", NOW_DEC10)).toMatchObject({
			balanceCents: 35_000,
			balanceAsOf: "2026-12-10",
		});
	});
});

describe("one payment split across debts by tag (MR-486)", () => {
	test("the Ledger saves a note that splits one payment, and each debt in the plan drops by its own amount", async () => {
		const plan = debtPlanWriteResultSchema.parse(
			await (
				await send("gomez", "POST", "/api/debts/plan", { requestId: requestId(), name: "Example Counseling" })
			).json(),
		);
		expect(plan.result).toBe("saved");
		const planId = (await read()).snapshot.plan?.id ?? "";
		const a = await added(
			{ ...CARD, name: "Plan Card A", tag: "plana", balanceCents: 30_000, aprBp: 1200, minimumCents: 10_000 },
			{ planId },
		);
		const b = await added(
			{ ...CARD, name: "Plan Card B", tag: "planb", balanceCents: 20_000, aprBp: 0, minimumCents: 10_000 },
			{ planId },
		);
		const before = (await read("gomez", NOW_DEC10)).page.plan;
		const res = await call("/api/ledger/transactions", {
			as: "gomez",
			method: "POST",
			now: NOW_DEC10,
			body: {
				direction: "out",
				amountText: "200.00",
				note: "Agency payment #plana:120 #planb",
				date: "2026-12-10",
				envelopeId: "",
				private: false,
				requestId: requestId(),
			},
		});
		const saved = z
			.looseObject({ ok: z.boolean().optional(), message: z.string().optional() })
			.parse(await res.json());
		expect(saved.ok, JSON.stringify(saved)).toBe(true);
		expect((await debtOf(a, "gomez", NOW_DEC10)).balanceCents).toBe(30_000 - 12_000);
		expect((await debtOf(b, "gomez", NOW_DEC10)).balanceCents).toBe(20_000 - 8_000);
		// The payoff plan runs on the live balances, so the plan's date moves up.
		const after = (await read("gomez", NOW_DEC10)).page.plan;
		expect(after?.months).toBeLessThan(before?.months ?? 0);
	});

	test("a split that doesn't add up is refused by the Ledger, as for envelopes", async () => {
		const res = await call("/api/ledger/transactions", {
			as: "gomez",
			method: "POST",
			now: NOW_DEC10,
			body: {
				direction: "out",
				amountText: "100.00",
				note: "Too much #plana:80 #planb:80",
				date: "2026-12-10",
				envelopeId: "",
				private: false,
				requestId: requestId(),
			},
		});
		const body = z.looseObject({ ok: z.boolean().optional() }).parse(await res.json());
		expect(body.ok).toBe(false);
	});

	test("an envelope part and a debt part share one charge: the debt gets what the envelope leaves", async () => {
		const id = await added({ ...CARD, name: "Mixed Card", tag: "mixedcard", balanceCents: 50_000 });
		await line("2026-12-06", -10_000, "Mixed #groceries:30 #mixedcard");
		expect((await debtOf(id, "gomez", NOW_DEC10)).balanceCents).toBe(50_000 - 7_000);
	});
});

describe("what a debt tag leaks (masking)", () => {
	test("a private envelope's tag in a note never reaches the Debts answer, and no note text does", async () => {
		const id = await added({ ...CARD, name: "Mask Card", tag: "maskcard", balanceCents: 50_000 });
		await line("2026-12-06", -10_000, "Secret wrapping #hushword:30 #maskcard");
		const as = (who: Who) => call("/api/debts", { as: who, now: NOW_DEC10 });
		for (const who of ["gomez", "morticia"] as const) {
			const text = await (await as(who)).text();
			expect(text).not.toMatch(/hushword|Hush|wrapping|Secret/i);
		}
		// The private part is taken out first (a private envelope's amount is in the sum), then the debt gets the rest.
		expect((await debtOf(id, "morticia", NOW_DEC10)).balanceCents).toBe(50_000 - 7_000);
	});

	test("the partner snapshot's tag words carry a debt's word, and another person's private envelope tag stays out", async () => {
		const res = await call("/api/snapshot/partner", { as: "gomez", now: NOW_DEC10 });
		const vocabulary = JSON.stringify(
			z.looseObject({ tagVocabulary: z.unknown() }).parse(await res.json()).tagVocabulary,
		);
		expect(vocabulary).toContain("maskcard");
		expect(vocabulary).not.toContain("hushword");
	});
});

describe("a debt in the plan is a closed account (MR-485)", () => {
	test("tagged money out lowers it, tagged money in is ignored, and a debt outside the plan still rises with money in", async () => {
		if ((await read()).snapshot.plan === undefined) {
			await send("gomez", "POST", "/api/debts/plan", { requestId: requestId(), name: "Example Counseling" });
		}
		const planId = (await read()).snapshot.plan?.id ?? "";
		const closed = await added(
			{
				...CARD,
				name: "Closed Card",
				tag: "closedcard",
				balanceCents: 50_000,
				aprBp: 1200,
				minimumCents: 10_000,
			},
			{ planId },
		);
		const open = await added({ ...CARD, name: "Open Card", tag: "opencard", balanceCents: 50_000 });
		await line("2026-12-04", -20_000, "Payment #closedcard");
		await line("2026-12-05", 3_000, "Credit #closedcard"); // money in: ignored in the plan
		await line("2026-12-04", -20_000, "Payment #opencard");
		await line("2026-12-05", 3_000, "Charge #opencard"); // money in: raises outside the plan
		expect((await debtOf(closed, "gomez", NOW_DEC10)).balanceCents).toBe(30_000);
		expect((await debtOf(open, "gomez", NOW_DEC10)).balanceCents).toBe(33_000);
		// Money in alone never lifts a plan debt, and the floor holds.
		await line("2026-12-06", 9_000, "More credit #closedcard");
		expect((await debtOf(closed, "morticia", NOW_DEC10)).balanceCents).toBe(30_000);
		await line("2026-12-07", -90_000, "Overpaid #closedcard");
		expect((await debtOf(closed, "gomez", NOW_DEC10)).balanceCents).toBe(0);
	});
});
