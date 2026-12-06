import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { checkPullOverdue } from "../../src/jobs/overdue.ts";
import { loadSettingsKey, sealText } from "../../src/simplefin/sealed.ts";
import { SIMPLEFIN_KEY, saveSealed, wipeSealed } from "../../src/simplefin/store.ts";
import { TEST_KEY } from "../simplefin/keys.ts";
import { seedApi } from "../api/helpers.ts";

seedApi();

const db = () => createDb(env.DB);

// New York in December is UTC-5, so the default pull hours 03, 09, 15, 21 are 08:00Z, 14:00Z, 20:00Z and 02:00Z.
const GOOD = "2026-12-03T08:00:00.000Z"; // 03:00 local on Thu Dec 3: the last pull that worked

async function connect(): Promise<void> {
	const key = await loadSettingsKey(TEST_KEY);
	if (!key.ok) throw new Error("test key");
	await saveSealed(
		db(),
		await sealText(key.key, "https://user1:secret1@bridge.example.com/simplefin", SIMPLEFIN_KEY),
		"gomez",
		GOOD,
	);
}

const setLastGood = (iso: string | null) =>
	db().update(t.jobHealth).set({ lastGoodPullAt: iso }).where(eq(t.jobHealth.id, 1));

async function setSetting(key: string, value: string, effectiveFrom: string): Promise<void> {
	await db().insert(t.settings).values({ key, value, label: key, effectiveFrom, notes: "" });
}

const slotOf = (check: Awaited<ReturnType<typeof checkPullOverdue>>): string | undefined =>
	check.overdue ? check.latest.slot : undefined;

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("the check, against the household's Settings and the job-health row", () => {
	test("nothing is expected while SimpleFIN isn't connected, however old the last good pull is", async () => {
		await setLastGood(GOOD);
		await wipeSealed(db(), "gomez", GOOD);
		expect(await checkPullOverdue(db(), new Date("2026-12-20T12:00:00Z"))).toEqual({ overdue: false });
	});

	describe("connected", () => {
		beforeAll(connect);

		test("a pull that worked at 03:00 and nothing since is overdue 90 minutes after the 09:00 slot, not before", async () => {
			expect(await checkPullOverdue(db(), new Date("2026-12-03T15:30:00Z"))).toEqual({ overdue: false });
			const late = await checkPullOverdue(db(), new Date("2026-12-03T15:31:00Z"));
			expect(slotOf(late)).toBe("2026-12-03T09");
		});

		test("a pull that worked since the newest slot clears it", async () => {
			await setLastGood("2026-12-03T14:00:01.000Z");
			expect(await checkPullOverdue(db(), new Date("2026-12-03T15:31:00Z"))).toEqual({ overdue: false });
			await setLastGood(GOOD);
		});

		test("no pull has ever worked: nothing to be late", async () => {
			await setLastGood(null);
			expect(await checkPullOverdue(db(), new Date("2026-12-20T12:00:00Z"))).toEqual({ overdue: false });
			await setLastGood(GOOD);
		});

		test("reconcile_mode off expects no pulls; dry-run (the seed's) and live both do", async () => {
			// 17:00Z is noon in New York: the 09:00 slot is 3 hours late, the 15:00 one not due yet.
			expect(slotOf(await checkPullOverdue(db(), new Date("2027-01-09T17:00:00Z")))).toBe("2027-01-09T09");
			await setSetting("reconcile_mode", "off", "2027-01-10");
			expect(slotOf(await checkPullOverdue(db(), new Date("2027-01-09T17:00:00Z")))).toBe("2027-01-09T09");
			expect(await checkPullOverdue(db(), new Date("2027-01-10T17:00:00Z"))).toEqual({ overdue: false });
			await setSetting("reconcile_mode", "live", "2027-01-11");
			expect(slotOf(await checkPullOverdue(db(), new Date("2027-01-11T17:00:00Z")))).toBe("2027-01-11T09");
		});

		test("a bad mode reads as off, like the dispatcher", async () => {
			await setSetting("reconcile_mode", "sometimes", "2027-01-12");
			expect(await checkPullOverdue(db(), new Date("2027-01-12T17:00:00Z"))).toEqual({ overdue: false });
			await setSetting("reconcile_mode", "dry-run", "2027-01-13");
			expect(slotOf(await checkPullOverdue(db(), new Date("2027-01-13T17:00:00Z")))).toBe("2027-01-13T09");
		});

		test("reads the household's own pull hours; a bad list falls back to the default four", async () => {
			await setSetting("job_pull_hours", "[9]", "2027-02-01");
			// 18:00 local: only the 09:00 slot exists each day, fifteen of them in the look-back.
			const only9 = await checkPullOverdue(db(), new Date("2027-02-01T23:00:00Z"));
			expect(only9.overdue && only9.missed.length).toBe(15);
			expect(only9.overdue && only9.missed.every((m) => m.slotHour === 9)).toBe(true);
			expect(slotOf(only9)).toBe("2027-02-01T09");
			await setSetting("job_pull_hours", "nine", "2027-02-10");
			const fallback = await checkPullOverdue(db(), new Date("2027-02-10T05:00:00Z")); // 00:00 local
			expect(slotOf(fallback)).toBe("2027-02-09T21");
			expect(
				fallback.overdue && [...new Set(fallback.missed.map((m) => m.slotHour))].sort((a, b) => a - b),
			).toEqual([3, 9, 15, 21]);
		});
	});
});
