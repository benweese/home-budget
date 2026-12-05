import { settingsPage } from "@home-budget/core";
import { settingSaveResultSchema, settingsSnapshotSchema } from "@home-budget/core/wire";
import { settingsSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

// The mock's Settings rows. The API source answers the same shapes; its own tests (fake fetch) are in api-data-source.test.ts and
// the shared cases against the real Worker are in the Worker's data-source-contract test.

const admin = (settings?: "list" | "bare" | "scheduled") =>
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
		expect(snapshot).toEqual(settingsSnapshot("list"));
		expect(await source.settingsSnapshot()).toEqual(snapshot);
	});

	it.each(["list", "bare", "scheduled"] as const)("?settings=%s starts those rows", async (name) => {
		const options = mockOptionsFromSearch(`?settings=${name}`, true);
		expect(options.settings).toBe(name);
		expect(await createMockDataSource({ as: "admin", ...options }).settingsSnapshot()).toEqual(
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
