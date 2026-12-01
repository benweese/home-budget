import { describe, expect, it } from "vitest";
import { matchRoute, normalizePath, type Route } from "../src/route-match.ts";

const page = (path: string): Route => ({ path, title: path, render: () => null });
const routes = [page("/"), page("/spend"), page("/gallery")];

describe("normalizePath", () => {
	it("drops trailing slashes and keeps the root", () => {
		expect(normalizePath("/spend/")).toBe("/spend");
		expect(normalizePath("/spend//")).toBe("/spend");
		expect(normalizePath("")).toBe("/");
		expect(normalizePath("/")).toBe("/");
	});
});

describe("matchRoute", () => {
	it("finds a route by exact path, with or without a trailing slash", () => {
		expect(matchRoute(routes, "/spend")?.path).toBe("/spend");
		expect(matchRoute(routes, "/spend/")?.path).toBe("/spend");
		expect(matchRoute(routes, "/")?.path).toBe("/");
	});

	it("matches nothing for an unknown or partial path", () => {
		expect(matchRoute(routes, "/nope")).toBeUndefined();
		expect(matchRoute(routes, "/spend/extra")).toBeUndefined();
		expect(matchRoute(routes, "/spe")).toBeUndefined();
	});
});
