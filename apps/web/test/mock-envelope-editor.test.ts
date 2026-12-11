import {
	NOTHING_LEFT_TO_REOPEN,
	addDays,
	envelopeWeek,
	parseIsoDate,
	WEEKLY_LOCKED,
	type IsoDate,
} from "@home-budget/core";
import {
	ENVELOPE_GONE_WORDS,
	ENVELOPE_STALE_WORDS,
	WEEK_ROLLED_WORDS,
	envelopesSnapshotSchema,
} from "@home-budget/core/wire";
import { envelopesSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

const day = parseIsoDate;

// The mock's Envelopes page data. The API source answers the same shapes (its fake-fetch tests are in api-data-source.test.ts);
// the real Worker runs the same cases through its own tests.

const as = (who: "admin" | "member", envelopes?: "list" | "empty") =>
	createMockDataSource({ as: who, ...(envelopes === undefined ? {} : { envelopes }) });

/** The first day of the week the page is showing: what a press for the week names. */
const weekOf = async (source: ReturnType<typeof as>): Promise<IsoDate> =>
	envelopeWeek((await source.envelopesEditorSnapshot()).today).start;

const NEW = {
	name: "Spring picnic",
	tag: "picnic",
	kind: "budget",
	start: day("2026-12-10"),
	end: day("2026-12-20"),
	cents: 15_000,
	private: false,
	requestId: "request-0001",
} as const;

const idOf = async (source: ReturnType<typeof as>, tag: string) => {
	const found = (await source.envelopesEditorSnapshot()).envelopes.find((e) => e.tag === tag);
	if (found === undefined) throw new Error(`no envelope tagged ${tag}`);
	return found;
};

describe("reading", () => {
	it("starts with the usual household, which the wire schema accepts, and a fresh copy each time", async () => {
		const source = as("admin");
		const snapshot = await source.envelopesEditorSnapshot();
		expect(envelopesSnapshotSchema.safeParse(snapshot).success).toBe(true);
		expect(snapshot).toEqual(envelopesSnapshot("gomez", "list"));
		expect(await source.envelopesEditorSnapshot()).toEqual(snapshot);
	});

	it.each(["list", "empty"] as const)("?envelopes=%s starts that household", async (name) => {
		const options = mockOptionsFromSearch(`?envelopes=${name}`, true);
		expect(options.envelopes).toBe(name);
		expect(await createMockDataSource({ as: "admin", ...options }).envelopesEditorSnapshot()).toEqual(
			envelopesSnapshot("gomez", name),
		);
	});

	it("the switch is ignored when mock mode is off or the word is unknown", () => {
		expect(mockOptionsFromSearch("?envelopes=empty", false)).toEqual({});
		expect(mockOptionsFromSearch("?envelopes=nonsense", true)).toEqual({});
	});

	it("both people read it; another person's private envelope has no name for the Member", async () => {
		const admin = await as("admin").envelopesEditorSnapshot();
		const member = await as("member").envelopesEditorSnapshot();
		expect(admin.envelopes.find((e) => e.tag === "trains")?.name).toBe("Gomez's train set");
		const hidden = member.envelopes.filter((e) => e.hidden);
		expect(hidden).toHaveLength(1);
		expect(hidden[0]).toMatchObject({ name: null, tag: null, amountCents: 40_000, leftCents: 27_100 });
		expect(JSON.stringify(member)).not.toContain("train");
		expect(member.taken.some((t) => t.tag === "trains")).toBe(false);
	});

	it("the error scenario rejects everything with its words", async () => {
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(down.envelopesEditorSnapshot()).rejects.toThrow("Can't reach the server right now.");
		await expect(down.saveEnvelope(NEW)).rejects.toThrow("Can't reach the server right now.");
		await expect(down.closeEnvelope("reunion", { requestId: "r", version: 0 })).rejects.toThrow(
			"Can't reach the server right now.",
		);
		await expect(down.reopenEnvelope("halloween", { requestId: "r", version: 0 })).rejects.toThrow(
			"Can't reach the server right now.",
		);
	});
});

describe("saving a new envelope", () => {
	it("adds it, shows it on the next read, and writes one audit line", async () => {
		const source = as("admin");
		expect(await source.saveEnvelope(NEW)).toEqual({ kind: "saved", id: "env-req-request-0001" });
		const added = await idOf(source, "picnic");
		expect(added).toMatchObject({
			name: "Spring picnic",
			kind: "budget",
			cadence: "custom",
			amountCents: 15_000,
			spentCents: 0,
			leftCents: 15_000,
			closedOn: null,
			private: false,
			mine: true,
			builtIn: false,
			version: 1,
		});
		expect(source.envelopeAudit()).toEqual(["gomez: create env-req-request-0001"]);
	});

	it("the same request id answers the same and writes once; the same id for another request is a 409", async () => {
		const source = as("admin");
		const first = await source.saveEnvelope(NEW);
		expect(await source.saveEnvelope(NEW)).toEqual(first);
		expect((await source.envelopesEditorSnapshot()).envelopes.filter((e) => e.tag === "picnic")).toHaveLength(
			1,
		);
		expect(source.envelopeAudit()).toHaveLength(1);
		await expect(source.saveEnvelope({ ...NEW, cents: 16_000 })).rejects.toMatchObject({
			name: "DataSourceError",
			status: 409,
		});
		await expect(
			source.closeEnvelope("reunion", { requestId: NEW.requestId, version: 0 }),
		).rejects.toMatchObject({
			status: 409,
		});
	});

	it("refuses what core's check refuses, with core's errors and the first field, and writes nothing", async () => {
		const source = as("admin");
		const answer = await source.saveEnvelope({ ...NEW, name: "  ", tag: "reunion" });
		expect(answer).toMatchObject({ kind: "refused", first: "name" });
		if (answer.kind !== "refused") throw new Error("expected a refusal");
		expect(Object.keys(answer.errors).sort()).toEqual(["name", "tag"]);
		expect(source.envelopeAudit()).toEqual([]);
		// A word a note already means is refused too, without naming anyone.
		const reserved = await source.saveEnvelope({ ...NEW, requestId: "request-0002", tag: "grocer" });
		expect(reserved).toMatchObject({ kind: "refused", first: "tag" });
	});

	it("a private one is the maker's alone", async () => {
		const source = as("admin");
		await source.saveEnvelope({ ...NEW, private: true });
		const snapshot = await source.envelopesEditorSnapshot();
		const mine = snapshot.envelopes.find((e) => e.tag === "picnic");
		expect(mine).toMatchObject({ mine: true, private: true, hidden: false });
	});
});

describe("a Member changes envelopes like the Admin (MR-132)", () => {
	it("makes one, and the audit trail names her, never a role", async () => {
		const source = as("member");
		expect(await source.saveEnvelope(NEW)).toMatchObject({ kind: "saved" });
		expect(source.envelopeAudit()).toEqual(["morticia: create env-req-request-0001"]);
		const made = await idOf(source, "picnic");
		expect(made).toMatchObject({ mine: true, madeBy: "Morticia" });
	});

	it("edits, closes and reopens the Admin's shared envelope", async () => {
		const source = as("member");
		const reunion = await idOf(source, "reunion");
		expect(
			await source.saveEnvelope({
				...NEW,
				id: reunion.id,
				version: reunion.version,
				tag: "reunion",
				name: "Reunion, her way",
				start: day("2026-12-01"),
				end: day("2027-01-03"),
			}),
		).toEqual({ kind: "saved", id: "reunion" });
		expect(await source.closeEnvelope("reunion", { requestId: "request-0030", version: 1 })).toEqual({
			kind: "closed",
		});
		expect(await source.reopenEnvelope("reunion", { requestId: "request-0031", version: 2 })).toEqual({
			kind: "reopened",
		});
		expect(source.envelopeAudit()).toEqual([
			"morticia: update reunion",
			"morticia: close reunion",
			"morticia: reopen reunion",
		]);
	});

	it("can't put money into a fund or give some back: 403 with the Worker's words, and nothing is written (MR-135)", async () => {
		const source = as("member");
		const before = await source.envelopesEditorSnapshot();
		for (const kind of ["deposit", "return"] as const) {
			await expect(
				source.fundMoney("fester", {
					requestId: `request-money-${kind}`,
					kind,
					cents: 1_000,
					day: day("2026-12-03"),
					note: "",
				}),
			).rejects.toMatchObject({
				name: "DataSourceError",
				status: 403,
				message:
					"Only an Admin can change a fund's money: money back from savings, giving money back, or correcting what it has left.",
			});
		}
		expect(source.envelopeAudit()).toEqual([]);
		expect(await source.envelopesEditorSnapshot()).toEqual(before);
	});

	it("the Admin puts money into a fund and gives some back", async () => {
		const source = as("admin");
		for (const kind of ["deposit", "return"] as const) {
			expect(
				await source.fundMoney("fester", {
					requestId: `request-money-${kind}`,
					kind,
					cents: 1_000,
					day: day("2026-12-03"),
					note: "",
				}),
			).toMatchObject({ kind: "recorded" });
		}
		expect(source.envelopeAudit()).toEqual(["gomez: deposit fester", "gomez: check back fester"]);
	});

	it("can't correct what a fund has left or undo a correction: 403 with the Worker's words, and nothing is written", async () => {
		const source = as("member");
		const before = await source.envelopesEditorSnapshot();
		const calls = [
			() =>
				source.fundCorrection("fester", {
					requestId: "request-0036",
					leftCents: 1_000,
					day: day("2026-12-03"),
					note: "",
				}),
			() => source.undoFundCorrection("fester", "fcor-request-0036", { requestId: "request-0037" }),
		];
		for (const attempt of calls) {
			await expect(attempt()).rejects.toMatchObject({
				name: "DataSourceError",
				status: 403,
				message:
					"Only an Admin can change a fund's money: money back from savings, giving money back, or correcting what it has left.",
			});
		}
		expect(source.envelopeAudit()).toEqual([]);
		expect(await source.envelopesEditorSnapshot()).toEqual(before);
	});

	it("can't turn Private on for an envelope the Admin made, and can't change the tag", async () => {
		const source = as("member");
		const reunion = await idOf(source, "reunion");
		const edit = {
			...NEW,
			id: reunion.id,
			version: reunion.version,
			start: day("2026-12-01"),
			end: day("2027-01-03"),
		} as const;
		expect(await source.saveEnvelope({ ...edit, tag: "reunion", private: true })).toMatchObject({
			kind: "refused",
			errors: { private: "Only Gomez can change whether this envelope is private." },
		});
		expect(await source.saveEnvelope({ ...edit, tag: "otherword", requestId: "request-0034" })).toMatchObject(
			{
				kind: "refused",
				first: "tag",
			},
		);
	});

	it("a weekly envelope is blocked in words that say only the Admin changes its amount", async () => {
		const source = as("member");
		const weekly = await idOf(source, "groceries");
		const words = WEEKLY_LOCKED;
		expect(
			await source.saveEnvelope({ ...NEW, id: weekly.id, version: weekly.version, tag: "groceries" }),
		).toEqual({ kind: "blocked", message: words });
		expect(await source.closeEnvelope(weekly.id, { requestId: "request-0035", version: 0 })).toEqual({
			kind: "blocked",
			message: words,
		});
		expect(source.envelopeAudit()).toEqual([]);
	});

	it("the Admin's private envelope is gone to her by its opaque id and by its real one, and nothing is written", async () => {
		const source = as("member");
		const before = await source.envelopesEditorSnapshot();
		for (const id of ["private-1", "trains"]) {
			expect(await source.saveEnvelope({ ...NEW, id, tag: "trains", version: 0 })).toEqual({
				kind: "gone",
				message: ENVELOPE_GONE_WORDS,
			});
			expect(await source.closeEnvelope(id, { requestId: `request-${id}`, version: 0 })).toEqual({
				kind: "gone",
				message: ENVELOPE_GONE_WORDS,
			});
		}
		expect(source.envelopeAudit()).toEqual([]);
		expect(await source.envelopesEditorSnapshot()).toEqual(before);
	});

	it("a tag the Admin's private envelope has is refused without naming it", async () => {
		const answer = await as("member").saveEnvelope({ ...NEW, tag: "trains" });
		expect(answer).toMatchObject({ kind: "refused", first: "tag" });
		expect(JSON.stringify(answer)).not.toMatch(/train|Gomez/i);
	});

	it("a Member's rejected form (a bad request) says why, as for the Admin", async () => {
		expect(await as("member").saveEnvelope({ ...NEW, name: " " })).toMatchObject({
			kind: "refused",
			first: "name",
		});
	});

	it("still reads the list, with the Admin's private envelope as an opaque row", async () => {
		const snapshot = await as("member").envelopesEditorSnapshot();
		expect(snapshot.envelopes.some((e) => e.id === "reunion")).toBe(true);
		expect(snapshot.envelopes.some((e) => e.hidden)).toBe(true);
	});

	it("the Admin's own private envelope is his to change, and a private one anyone else made is nobody else's", async () => {
		const admin = as("admin");
		const trains = await idOf(admin, "trains");
		expect(trains.mine).toBe(true);
		expect(await admin.closeEnvelope(trains.id, { requestId: "request-0036", version: 0 })).toEqual({
			kind: "closed",
		});
	});
});

describe("changing one", () => {
	it("an edit keeps the tag, takes the new numbers and counts a version", async () => {
		const source = as("admin");
		const reunion = await idOf(source, "reunion");
		const answer = await source.saveEnvelope({
			...NEW,
			id: reunion.id,
			version: reunion.version,
			name: "Reunion weekend",
			tag: "reunion",
			start: day("2026-12-01"),
			end: day("2027-01-03"),
			cents: 70_000,
		});
		expect(answer).toEqual({ kind: "saved", id: "reunion" });
		const after = await idOf(source, "reunion");
		expect(after).toMatchObject({
			name: "Reunion weekend",
			amountCents: 70_000,
			leftCents: 55_450,
			version: 1,
		});
		expect(source.envelopeAudit()).toEqual(["gomez: update reunion"]);
	});

	it("a save from an older version is stale; a missing id is gone", async () => {
		const source = as("admin");
		const reunion = await idOf(source, "reunion");
		const edit = {
			...NEW,
			id: reunion.id,
			tag: "reunion",
			start: day("2026-12-01"),
			end: day("2027-01-03"),
		} as const;
		await source.saveEnvelope({ ...edit, version: 0, requestId: "request-0010" });
		expect(await source.saveEnvelope({ ...edit, version: 0, requestId: "request-0011" })).toEqual({
			kind: "stale",
			message: ENVELOPE_STALE_WORDS,
		});
		expect(
			await source.saveEnvelope({ ...edit, id: "nothing", version: 0, requestId: "request-0012" }),
		).toEqual({
			kind: "gone",
			message: ENVELOPE_GONE_WORDS,
		});
	});

	it("a weekly envelope is blocked, in words", async () => {
		const admin = as("admin");
		const weekly = await idOf(admin, "groceries");
		const blocked = await admin.saveEnvelope({
			...NEW,
			id: weekly.id,
			version: weekly.version,
			tag: "groceries",
		});
		expect(blocked).toMatchObject({ kind: "blocked" });
		// The Admin's own private envelope is theirs to change.
		const trains = await idOf(admin, "trains");
		expect(trains.mine).toBe(true);
		expect(await admin.closeEnvelope(trains.id, { requestId: "request-0021", version: 0 })).toEqual({
			kind: "closed",
		});
	});
});

describe("closing and reopening", () => {
	it("close sets the closed day and keeps the row; reopen clears it", async () => {
		const source = as("admin");
		const reunion = await idOf(source, "reunion");
		expect(
			await source.closeEnvelope(reunion.id, { requestId: "request-0030", version: reunion.version }),
		).toEqual({
			kind: "closed",
		});
		const closed = await idOf(source, "reunion");
		expect(closed.closedOn).toBe("2026-12-03");
		expect(closed.version).toBe(1);
		expect(await source.reopenEnvelope(reunion.id, { requestId: "request-0031", version: 1 })).toEqual({
			kind: "reopened",
		});
		expect((await idOf(source, "reunion")).closedOn).toBeNull();
		expect(source.envelopeAudit()).toEqual(["gomez: close reunion", "gomez: reopen reunion"]);
	});

	it("a replayed close answers the same and writes once", async () => {
		const source = as("admin");
		const body = { requestId: "request-0032", version: 0 };
		expect(await source.closeEnvelope("reunion", body)).toEqual({ kind: "closed" });
		expect(await source.closeEnvelope("reunion", body)).toEqual({ kind: "closed" });
		expect(source.envelopeAudit()).toEqual(["gomez: close reunion"]);
	});

	it("a stale close is stale, an already closed one is blocked, a weekly one is blocked", async () => {
		const source = as("admin");
		await source.closeEnvelope("reunion", { requestId: "request-0033", version: 0 });
		expect(await source.closeEnvelope("reunion", { requestId: "request-0034", version: 0 })).toMatchObject({
			kind: "stale",
		});
		expect(await source.closeEnvelope("reunion", { requestId: "request-0035", version: 1 })).toMatchObject({
			kind: "blocked",
		});
		expect(await source.closeEnvelope("groceries", { requestId: "request-0036", version: 0 })).toMatchObject({
			kind: "blocked",
		});
		expect(await source.closeEnvelope("nothing", { requestId: "request-0037", version: 0 })).toEqual({
			kind: "gone",
			message: ENVELOPE_GONE_WORDS,
		});
	});

	it("an open custom envelope with nothing left closes by itself after a write, with a system line", async () => {
		const source = createMockDataSource({ as: "admin" });
		const trains = await idOf(source, "trains");
		// Lower the total to what is spent: it has nothing left, so the next write closes it.
		const answer = await source.saveEnvelope({
			...NEW,
			id: trains.id,
			version: trains.version,
			name: trains.name ?? "",
			tag: "trains",
			start: day("2026-12-01"),
			end: day("2026-12-31"),
			cents: 12_900,
			private: true,
			requestId: "request-0050",
		});
		expect(answer).toEqual({ kind: "saved", id: trains.id });
		const after = await idOf(source, "trains");
		expect(after.closedOn).toBe("2026-12-03");
		expect(after.leftCents).toBe(0);
		expect(source.envelopeAudit()).toEqual(["gomez: update trains", "system: close trains"]);
		// Used up, it can't reopen until its total is raised: core's words.
		expect(await source.reopenEnvelope(trains.id, { requestId: "request-0051", version: 2 })).toEqual({
			kind: "blocked",
			message: NOTHING_LEFT_TO_REOPEN,
		});
	});
});

describe("a weekly envelope closed for the week (MR-184, MR-185)", () => {
	it("the Admin closes Shopping for this week and reopens it; the row keeps its figures and the version moves", async () => {
		const source = as("admin");
		const before = await idOf(source, "shopping");
		expect(before).not.toHaveProperty("closedThisWeek");
		expect(
			await source.closeEnvelopeWeek(before.id, {
				requestId: "request-0100",
				version: before.version,
				weekStart: await weekOf(source),
			}),
		).toEqual({ kind: "closed" });
		const closed = await idOf(source, "shopping");
		expect(closed).toMatchObject({
			closedThisWeek: true,
			version: before.version + 1,
			leftCents: before.leftCents,
		});
		expect(envelopesSnapshotSchema.safeParse(await source.envelopesEditorSnapshot()).success).toBe(true);
		expect(
			await source.reopenEnvelopeWeek(before.id, {
				requestId: "request-0101",
				version: closed.version,
				weekStart: await weekOf(source),
			}),
		).toEqual({ kind: "reopened" });
		expect(await idOf(source, "shopping")).not.toHaveProperty("closedThisWeek");
		expect(source.envelopeAudit()).toEqual(["gomez: close-week shopping", "gomez: reopen-week shopping"]);
	});

	it("a Member sees it closed but both calls reject 403 with the Worker's words, before anything is looked at", async () => {
		const member = as("member");
		const shopping = await idOf(member, "shopping");
		const weekStart = await weekOf(member);
		for (const run of [
			() => member.closeEnvelopeWeek(shopping.id, { requestId: "request-0102", version: 0, weekStart }),
			() => member.reopenEnvelopeWeek(shopping.id, { requestId: "request-0103", version: 0, weekStart }),
		]) {
			await expect(run()).rejects.toMatchObject({ status: 403 });
		}
	});

	it("a repeat answers the same and writes once; the id for something else is a 409", async () => {
		const source = as("admin");
		const body = { requestId: "request-0104", version: 0, weekStart: await weekOf(source) };
		expect(await source.closeEnvelopeWeek("eatingout", body)).toEqual({ kind: "closed" });
		expect(await source.closeEnvelopeWeek("eatingout", body)).toEqual({ kind: "closed" });
		expect(source.envelopeAudit()).toEqual(["gomez: close-week eatingout"]);
		await expect(source.reopenEnvelopeWeek("eatingout", body)).rejects.toMatchObject({ status: 409 });
	});

	it("says in words when the week is already closed, not closed, stale, gone or not a weekly envelope", async () => {
		const source = as("admin");
		await source.closeEnvelopeWeek("groceries", {
			requestId: "request-0105",
			version: 0,
			weekStart: await weekOf(source),
		});
		expect(
			await source.closeEnvelopeWeek("groceries", {
				requestId: "request-0106",
				version: 1,
				weekStart: await weekOf(source),
			}),
		).toMatchObject({
			kind: "blocked",
			message: "It is already closed for this week. The list has been read again.",
		});
		expect(
			await source.closeEnvelopeWeek("groceries", {
				requestId: "request-0107",
				version: 0,
				weekStart: await weekOf(source),
			}),
		).toMatchObject({
			kind: "stale",
		});
		expect(
			await source.reopenEnvelopeWeek("shopping", {
				requestId: "request-0108",
				version: 0,
				weekStart: await weekOf(source),
			}),
		).toMatchObject({
			kind: "blocked",
			message: "It isn't closed this week. The list has been read again.",
		});
		expect(
			await source.closeEnvelopeWeek("reunion", {
				requestId: "request-0109",
				version: 0,
				weekStart: await weekOf(source),
			}),
		).toMatchObject({
			kind: "blocked",
		});
		expect(
			await source.closeEnvelopeWeek("nothing", {
				requestId: "request-0110",
				version: 0,
				weekStart: await weekOf(source),
			}),
		).toEqual({
			kind: "gone",
			message: ENVELOPE_GONE_WORDS,
		});
	});

	it("answers stale, and writes nothing, when the week the page showed is over (the week rolled over)", async () => {
		const source = as("admin");
		const shopping = await idOf(source, "shopping");
		const thisWeek = await weekOf(source);
		const lastWeek = addDays(thisWeek, -7);
		const nextWeek = addDays(thisWeek, 7);
		for (const weekStart of [lastWeek, nextWeek]) {
			for (const action of ["closeEnvelopeWeek", "reopenEnvelopeWeek"] as const) {
				expect(
					await source[action](shopping.id, {
						requestId: `request-${weekStart}`,
						version: shopping.version,
						weekStart,
					}),
				).toEqual({
					kind: "stale",
					message: WEEK_ROLLED_WORDS,
				});
			}
		}
		expect(source.envelopeAudit()).toEqual([]);
		expect(await idOf(source, "shopping")).toEqual(shopping);
	});
});

describe("correcting what a fund has left (MR-138)", () => {
	const fester = async (source: ReturnType<typeof as>) => {
		const row = await idOf(source, "fester");
		if (row.fund === null) throw new Error("fester is a fund");
		return row;
	};

	it("Left becomes what was typed, Owed to checking follows, and the fund carries what was corrected", async () => {
		const source = as("admin");
		const before = await fester(source);
		const target = (before.leftCents ?? 0) - 3_600;
		const answer = await source.fundCorrection("fester", {
			requestId: "request-0040",
			leftCents: target,
			day: day("2026-12-02"),
			note: "Mis-typed a move",
		});
		expect(answer.kind).toBe("recorded");
		expect(answer.kind === "recorded" && answer.correctionId).toBe("fcor-request-0040");
		expect(answer.kind === "recorded" ? answer.message : "").toContain("Owed to checking went up by $36.00.");
		const after = await fester(source);
		expect(after.leftCents).toBe(target);
		expect(after.fund).toEqual({ ...before.fund, adjustedCents: 3_600 });
		expect(envelopesSnapshotSchema.safeParse(await source.envelopesEditorSnapshot()).success).toBe(true);
		expect(source.envelopeAudit()).toEqual(["gomez: correct fester"]);
	});

	it("a repeat of the same press answers the same and writes once", async () => {
		const source = as("admin");
		const left = ((await fester(source)).leftCents ?? 0) - 1_000;
		const body = { requestId: "request-0041", leftCents: left, day: day("2026-12-03"), note: "" };
		const first = await source.fundCorrection("fester", body);
		expect(await source.fundCorrection("fester", body)).toEqual(first);
		expect((await fester(source)).fund?.adjustedCents).toBe(1_000);
		expect(source.envelopeAudit()).toHaveLength(1);
	});

	it("says what is wrong on its own field and writes nothing", async () => {
		const source = as("admin");
		const row = await fester(source);
		const more = await source.fundCorrection("fester", {
			requestId: "request-0042",
			leftCents: (row.fund?.startCents ?? 0) + 1,
			day: day("2026-12-03"),
			note: "",
		});
		expect(more).toMatchObject({ kind: "refused", first: "left" });
		const same = await source.fundCorrection("fester", {
			requestId: "request-0043",
			leftCents: row.leftCents ?? 0,
			day: day("2026-12-03"),
			note: "",
		});
		expect(same).toMatchObject({ kind: "refused", first: "left" });
		expect(await fester(source)).toEqual(row);
		expect(source.envelopeAudit()).toEqual([]);
	});

	it("only a fund is corrected, and a missing envelope is gone", async () => {
		const source = as("admin");
		const budget = await idOf(source, "reunion");
		expect(
			await source.fundCorrection(budget.id, {
				requestId: "request-0044",
				leftCents: 100,
				day: day("2026-12-03"),
				note: "",
			}),
		).toMatchObject({ kind: "blocked" });
		expect(
			await source.fundCorrection("nothing-here", {
				requestId: "request-0045",
				leftCents: 100,
				day: day("2026-12-03"),
				note: "",
			}),
		).toMatchObject({ kind: "gone" });
	});

	it("Undo puts the numbers back and drops the fund's adjustment; a second Undo says it is gone", async () => {
		const source = as("admin");
		const before = await fester(source);
		const made = await source.fundCorrection("fester", {
			requestId: "request-0046",
			leftCents: (before.leftCents ?? 0) - 500,
			day: day("2026-12-03"),
			note: "",
		});
		if (made.kind !== "recorded") throw new Error("not recorded");
		const undone = await source.undoFundCorrection("fester", made.correctionId, {
			requestId: "request-0047",
		});
		expect(undone.kind).toBe("undone");
		expect(await fester(source)).toEqual(before);
		expect(
			await source.undoFundCorrection("fester", made.correctionId, { requestId: "request-0048" }),
		).toMatchObject({ kind: "gone" });
		expect(
			await source.undoFundCorrection("fester", "fcor-none", { requestId: "request-0049" }),
		).toMatchObject({
			kind: "gone",
		});
	});
});
