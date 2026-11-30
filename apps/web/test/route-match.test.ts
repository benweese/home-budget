import { describe, expect, it } from "vitest";
import { matchRoute, navLinks, normalizePath, type Route } from "../src/route-match.ts";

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

describe("navLinks", () => {
	const listed: Route[] = [
		page("/"),
		{ ...page("/dashboard"), nav: "Dashboard" },
		{ ...page("/spend"), nav: "Can I spend this?" },
		page("/gallery"),
	];
	it("lists only the pages with a nav label, in the registry's order", () => {
		expect(navLinks(listed, "/gallery")).toEqual([
			{ path: "/dashboard", label: "Dashboard", current: false },
			{ path: "/spend", label: "Can I spend this?", current: false },
		]);
	});
	it("marks the page being shown, with or without a trailing slash", () => {
		expect(navLinks(listed, "/spend").map((l) => l.current)).toEqual([false, true]);
		expect(navLinks(listed, "/dashboard/").map((l) => l.current)).toEqual([true, false]);
	});
	it("is empty when no page has a label", () => {
		expect(navLinks(routes, "/")).toEqual([]);
	});
});
