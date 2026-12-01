import { afterEach, describe, expect, it, vi } from "vitest";

describe("the API data source under the page's CSP (no eval)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.resetModules();
	});

	it("reading an answer with the wire schemas never builds a function from a string", async () => {
		vi.resetModules();
		const made: unknown[][] = [];
		const Real = Function;
		vi.stubGlobal(
			"Function",
			new Proxy(Real, {
				construct(_target, args: unknown[]) {
					made.push(args);
					return new Real(...args.map(String));
				},
			}),
		);
		await import("../src/data/api-data-source.ts");
		const { partnerAddResultSchema } = await import("@home-budget/core/wire");
		partnerAddResultSchema.safeParse({ kind: "problem", problems: ["x"] });
		expect(made).toEqual([]);
	});
});
