import { settingsPage } from "@home-budget/core";
import { settingSaveResultSchema, settingsSnapshotSchema } from "@home-budget/core/wire";
import { settingsSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

// The mock's Settings rows. The API source answers the same shapes; its own tests (fake fetch) are in api-data-source.test.ts and
// the shared cases against the real Worker are in the Worker's data-source-contract test.

const admin = (settings?: "list" | "bare" | "scheduled" | "off") =>
	createMockDataSource({ as: "admin", ...(settings === undefined ? {} : { settings }) });

let n = 0;
const save = (
	source: ReturnType<typeof admin>,
	key: string,
	over: {
		value?: string;
		effectiveFrom?: string;
		expected?: string;
		requestId?: string;
		confirmed?: boolean;
	} = {},
) =>
	source.settingsSnapshot().then((snap) =>
		source.saveSetting(key, {
			requestId: over.requestId ?? `request-${String((n += 1)).padStart(4, "0")}`,
			value: over.value ?? "600",
			effectiveFrom: over.effectiveFrom ?? "2026-12-03",
			expected: over.expected ?? snap.settings.find((s) => s.key === key)?.version ?? "",
			...(over.confirmed === undefined ? {} : { confirmed: over.confirmed }),
		}),
	);

describe("reading", () => {
	it("starts with the usual rows, which the wire schema accepts, and a fresh copy each time", async () => {
		const source = admin();
		const snapshot = await source.settingsSnapshot();
		expect(settingsSnapshotSchema.safeParse(snapshot).success).toBe(true);
		expect(snapshot).toMatchObject(settingsSnapshot("list"));
		expect(await source.settingsSnapshot()).toEqual(snapshot);
	});

	it.each(["list", "bare", "scheduled", "off"] as const)("?settings=%s starts those rows", async (name) => {
		const options = mockOptionsFromSearch(`?settings=${name}`, true);
		expect(options.settings).toBe(name);
		expect(await createMockDataSource({ as: "admin", ...options }).settingsSnapshot()).toMatchObject(
			settingsSnapshot(name),
		);
	});

	it("the switch is ignored when mock mode is off or the word is unknown", () => {
		expect(mockOptionsFromSearch("?settings=bare", false)).toEqual({});
		expect(mockOptionsFromSearch("?settings=nonsense", true)).toEqual({});
	});

	it("the admin's number is masked in every snapshot, and stored whole only in the mock's rows", async () => {
		const source = admin();
		const text = JSON.stringify(await source.settingsSnapshot());
		expect(text).not.toContain("555");
		expect(source.storedSettings().find((r) => r.key === "admin_phone")?.value).toContain("555");
	});

	it("the bare household has only what the app needs, and says which optional ones are missing", async () => {
		const page = settingsPage(await admin("bare").settingsSnapshot());
		expect(page.missing).toEqual([]);
		expect(page.featured.find((r) => r.key === "admin_phone")?.inForce).toBe(false);
	});

	it("a Member's calls reject 403 and the error scenario rejects with its words", async () => {
		const member = createMockDataSource({ as: "member" });
		const body = { requestId: "r1", value: "1", effectiveFrom: "2026-12-03", expected: "x" };
		for (const call of [() => member.settingsSnapshot(), () => member.saveSetting("cushion", body)]) {
			await expect(call()).rejects.toMatchObject({ name: "DataSourceError", status: 403 });
		}
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(down.settingsSnapshot()).rejects.toThrow("Can't reach the server right now.");
		await expect(down.saveSetting("cushion", body)).rejects.toThrow("Can't reach the server right now.");
	});
});

describe("saving", () => {
	it("a good save adds a NEW row and leaves the old ones as they were", async () => {
		const source = admin();
		const before = source.storedSettings();
		const result = await save(source, "cushion", { value: "$650" });
		expect(settingSaveResultSchema.safeParse(result).success).toBe(true);
		expect(result).toEqual({ kind: "saved", key: "cushion", effectiveFrom: "2026-12-03" });
		const after = source.storedSettings();
		expect(after).toHaveLength(before.length + 1);
		expect(after.slice(0, before.length)).toEqual(before);
		expect(after.at(-1)).toEqual({
			key: "cushion",
			effectiveFrom: "2026-12-03",
			value: "65000",
			label: "Cushion",
		});
	});

	it("refuses a day that has gone by, a blank, a stale stamp and an unknown or sealed key, writing nothing", async () => {
		const source = admin();
		const before = source.storedSettings();
		expect(await save(source, "cushion", { effectiveFrom: "2026-12-02" })).toMatchObject({
			kind: "refused",
			first: "effectiveFrom",
		});
		expect(await save(source, "cushion", { value: "" })).toMatchObject({ kind: "refused", first: "value" });
		expect(await save(source, "cushion", { expected: "0@none" })).toMatchObject({ kind: "stale" });
		for (const key of ["nonsense", "simplefin_access"]) {
			expect(await save(source, key)).toMatchObject({ kind: "unknown" });
		}
		expect(source.storedSettings()).toEqual(before);
	});

	it("going live asks first and holds to it", async () => {
		const source = admin();
		const asked = await save(source, "reconcile_mode", { value: "live" });
		expect(asked).toMatchObject({ kind: "confirm", confirm: { title: "Turn on live bank writes?" } });
		expect(source.storedSettings().filter((r) => r.key === "reconcile_mode")).toHaveLength(1);
		expect(await save(source, "reconcile_mode", { value: "live", confirmed: true })).toMatchObject({
			kind: "saved",
		});
		expect(source.storedSettings().filter((r) => r.key === "reconcile_mode")).toHaveLength(2);
	});

	it("the same request id answers the same and writes once; a refusal can be pressed again with its id", async () => {
		const source = admin();
		const first = await save(source, "escrow", { value: "1600", requestId: "same-1" });
		const again = await save(source, "escrow", { value: "1600", requestId: "same-1" });
		expect(again).toEqual(first);
		expect(source.storedSettings().filter((r) => r.key === "escrow")).toHaveLength(2);
		expect(await save(source, "backup_hour", { value: "99", requestId: "same-2" })).toMatchObject({
			kind: "refused",
		});
		expect(await save(source, "backup_hour", { value: "3", requestId: "same-2" })).toMatchObject({
			kind: "saved",
		});
	});

	it("a scheduled change leaves today's value alone", async () => {
		const source = admin();
		await save(source, "cushion", { value: "700", effectiveFrom: "2027-01-01" });
		const page = settingsPage(await source.settingsSnapshot());
		const cushion = page.featured.find((r) => r.key === "cushion");
		expect(cushion?.currentText).toBe("$500.00");
		expect(cushion?.scheduled).toMatchObject([{ fromText: "Fri, Jan 1, 2027", valueText: "$700.00" }]);
	});

	it("follows the mock's clock: a pretend day moves today", async () => {
		const source = createMockDataSource({ as: "admin", now: new Date("2026-12-10T15:00:00Z") });
		expect((await source.settingsSnapshot()).today).toBe("2026-12-10");
	});
});

// ---------------------------------------------------------------------------------------------------------------
// Turn off, edit and remove

const stampOf = async (source: ReturnType<typeof admin>, key: string): Promise<string> =>
	(await source.settingsSnapshot()).settings.find((s) => s.key === key)?.version ?? "";
const nextId = (): string => `request-${String((n += 1)).padStart(4, "0")}`;

describe("turning an optional key off", () => {
	it("adds a blank row, which the page reads as Turned off; the same request id writes once", async () => {
		const source = admin();
		const body = {
			requestId: "off-1",
			effectiveFrom: "2026-12-03",
			expected: await stampOf(source, "add_sanity_cap"),
		};
		const first = await source.turnOffSetting("add_sanity_cap", body);
		expect(first).toEqual({ kind: "saved", key: "add_sanity_cap", effectiveFrom: "2026-12-03" });
		expect(await source.turnOffSetting("add_sanity_cap", body)).toEqual(first);
		expect(source.storedSettings().filter((r) => r.key === "add_sanity_cap")).toHaveLength(2);
		const row = settingsPage(await source.settingsSnapshot())
			.groups.flatMap((g) => g.rows)
			.find((r) => r.key === "add_sanity_cap");
		expect(row).toMatchObject({ currentText: "Turned off", off: true, canTurnOff: false });
	});

	it("starts from the 'off' scenario with the limit already off", async () => {
		const row = settingsPage(await admin("off").settingsSnapshot())
			.groups.flatMap((g) => g.rows)
			.find((r) => r.key === "add_sanity_cap");
		expect(row?.off).toBe(true);
		expect(mockOptionsFromSearch("?settings=off", true).settings).toBe("off");
	});

	it("a required key, an unknown key, a stale stamp and a past day are answers, not errors", async () => {
		const source = admin();
		const expected = await stampOf(source, "cushion");
		expect(
			await source.turnOffSetting("cushion", { requestId: nextId(), effectiveFrom: "2026-12-03", expected }),
		).toMatchObject({ kind: "refused", first: "effectiveFrom" });
		expect(
			await source.turnOffSetting("nonsense", { requestId: nextId(), effectiveFrom: "2026-12-03", expected }),
		).toMatchObject({ kind: "unknown" });
		expect(
			await source.turnOffSetting("add_sanity_cap", {
				requestId: nextId(),
				effectiveFrom: "2026-12-03",
				expected: "1@2026-01-01#00000000",
			}),
		).toMatchObject({ kind: "stale" });
		expect(
			await source.turnOffSetting("add_sanity_cap", {
				requestId: nextId(),
				effectiveFrom: "2026-12-01",
				expected: await stampOf(source, "add_sanity_cap"),
			}),
		).toMatchObject({ kind: "refused" });
		expect(source.storedSettings().filter((r) => r.key === "add_sanity_cap")).toHaveLength(1);
	});
});

describe("editing and removing a change that waits for a later day", () => {
	it("an edit changes only the value; the day, the other rows and the stamp's meaning stay", async () => {
		const source = admin("scheduled");
		const expected = await stampOf(source, "cushion");
		const body = { requestId: "edit-1", value: "650", expected };
		const first = await source.editSetting("cushion", "2026-12-20", body);
		expect(first).toEqual({ kind: "saved", key: "cushion", effectiveFrom: "2026-12-20" });
		expect(await source.editSetting("cushion", "2026-12-20", body)).toEqual(first);
		expect(source.storedSettings().filter((r) => r.key === "cushion")).toMatchObject([
			{ effectiveFrom: "2025-09-01" },
			{ effectiveFrom: "2026-01-01", value: "50000" },
			{ effectiveFrom: "2026-12-20", value: "65000" },
		]);
		// The old stamp is now stale: an edit moves neither the count nor the newest day.
		expect(
			await source.editSetting("cushion", "2026-12-20", { requestId: nextId(), value: "700", expected }),
		).toMatchObject({ kind: "stale" });
	});

	it("a row that isn't waiting is gone; an unknown key is unknown; a bad value is refused on the value", async () => {
		const source = admin("scheduled");
		const expected = await stampOf(source, "cushion");
		expect(
			await source.editSetting("cushion", "2026-01-01", { requestId: nextId(), value: "650", expected }),
		).toMatchObject({ kind: "gone" });
		expect(
			await source.editSetting("nonsense", "2026-12-20", { requestId: nextId(), value: "1", expected }),
		).toMatchObject({ kind: "unknown" });
		expect(
			await source.editSetting("cushion", "2026-12-20", { requestId: nextId(), value: "abc", expected }),
		).toMatchObject({ kind: "refused", first: "value" });
	});

	it("an edit to live asks first and holds to it", async () => {
		const source = admin("scheduled");
		await save(source, "reconcile_mode", { value: "off", effectiveFrom: "2026-12-22" });
		const expected = await stampOf(source, "reconcile_mode");
		const asked = await source.editSetting("reconcile_mode", "2026-12-22", {
			requestId: nextId(),
			value: "live",
			expected,
		});
		expect(asked.kind).toBe("confirm");
		expect(
			await source.editSetting("reconcile_mode", "2026-12-22", {
				requestId: nextId(),
				value: "live",
				expected,
				confirmed: true,
			}),
		).toMatchObject({ kind: "saved" });
	});

	it("a remove takes the row out, once; the day is free again; a started row, a stale stamp and an unknown key are answers", async () => {
		const source = admin("scheduled");
		const expected = await stampOf(source, "cushion");
		expect(
			await source.removeSetting("cushion", "2026-12-20", { requestId: nextId(), expected: "9@x#00000000" }),
		).toMatchObject({ kind: "stale" });
		expect(
			await source.removeSetting("cushion", "2026-01-01", { requestId: nextId(), expected }),
		).toMatchObject({ kind: "gone" });
		expect(
			await source.removeSetting("nonsense", "2026-12-20", { requestId: nextId(), expected }),
		).toMatchObject({ kind: "unknown" });
		const body = { requestId: "remove-1", expected };
		const first = await source.removeSetting("cushion", "2026-12-20", body);
		expect(first).toEqual({ kind: "removed", key: "cushion", effectiveFrom: "2026-12-20" });
		expect(await source.removeSetting("cushion", "2026-12-20", body)).toEqual(first);
		expect(source.storedSettings().filter((r) => r.key === "cushion")).toHaveLength(2);
		expect(await save(source, "cushion", { value: "700", effectiveFrom: "2026-12-20" })).toMatchObject({
			kind: "saved",
		});
	});

	it("a Member's calls are the 403, and the 'error' scenario rejects", async () => {
		const member = createMockDataSource({ as: "member" });
		await expect(
			member.turnOffSetting("add_sanity_cap", {
				requestId: "m-1",
				effectiveFrom: "2026-12-03",
				expected: "x",
			}),
		).rejects.toMatchObject({ status: 403 });
		await expect(
			member.editSetting("cushion", "2026-12-20", { requestId: "m-2", value: "1", expected: "x" }),
		).rejects.toMatchObject({ status: 403 });
		await expect(
			member.removeSetting("cushion", "2026-12-20", { requestId: "m-3", expected: "x" }),
		).rejects.toMatchObject({ status: 403 });
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(
			down.removeSetting("cushion", "2026-12-20", { requestId: "m-4", expected: "x" }),
		).rejects.toMatchObject({ message: "Can't reach the server right now." });
	});
});
