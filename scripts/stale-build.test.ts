import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { BUILD_INPUTS, buildTime, newestSource, staleReason } from "./stale-build-lib.ts";

describe("staleReason", () => {
	test("no build is a reason", () => {
		expect(staleReason(undefined, { file: "a", mtimeMs: 1 })).toContain("no build");
	});
	test("a source newer than the build is a reason and names the file", () => {
		expect(staleReason({ mtimeMs: 100 }, { file: "apps/web/src/App.tsx", mtimeMs: 101 })).toContain(
			"apps/web/src/App.tsx",
		);
	});
	test("a build as new as or newer than every source is fine", () => {
		expect(staleReason({ mtimeMs: 100 }, { file: "a", mtimeMs: 100 })).toBeUndefined();
		expect(staleReason({ mtimeMs: 100 }, undefined)).toBeUndefined();
	});
});

describe("newestSource and buildTime on a made-up tree", () => {
	const root = mkdtempSync(join(tmpdir(), "stale-"));
	afterAll(() => {
		rmSync(root, { recursive: true, force: true });
	});
	const at = (file: string, seconds: number, body = "x"): void => {
		const full = join(root, file);
		mkdirSync(join(full, ".."), { recursive: true });
		writeFileSync(full, body);
		utimesSync(full, seconds, seconds);
	};

	test("the newest input wins; tests, node_modules and the dist folder are not inputs", () => {
		at("apps/web/src/a.tsx", 1000);
		at("apps/web/src/deep/b.ts", 2000);
		at("apps/web/src/b.test.tsx", 9000);
		at("apps/web/src/node_modules/x.js", 9000);
		at("apps/web/dist/index.html", 5000);
		at("packages/core/src/c.ts", 1500);
		expect(newestSource(root)).toEqual({ file: join("apps/web/src/deep/b.ts"), mtimeMs: 2_000_000 });
		expect(buildTime(root)).toEqual({ mtimeMs: 5_000_000 });
		expect(staleReason(buildTime(root), newestSource(root))).toBeUndefined();
		at("packages/core/src/c.ts", 6000);
		expect(staleReason(buildTime(root), newestSource(root))).toContain("packages/core/src/c.ts");
	});

	test("a missing input is skipped, and no inputs at all is undefined", () => {
		expect(newestSource(join(root, "nothing-here"))).toBeUndefined();
		expect(BUILD_INPUTS.length).toBeGreaterThan(0);
	});
});
