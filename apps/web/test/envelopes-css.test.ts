import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/envelopes/envelopes.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The declarations of the first rule whose selector list is exactly `selector` (nothing nested, no at-rules). */
function body(selector: string): string {
	for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		if ((m[1] ?? "").split(",").some((sel) => sel.trim() === selector)) return m[2] ?? "";
	}
	return "";
}

describe("the Envelopes page sheet", () => {
	it("lays an envelope's facts out in as many 7rem columns as fit: two on any phone from 320px up, one at 300% zoom", () => {
		expect(body(".env-facts")).toContain(
			"grid-template-columns: repeat(auto-fit, minmax(min(100%, 7rem), 1fr))",
		);
		// No fixed two-column rule behind a width query: a query in rem does not follow the reader's text size.
		expect(css).not.toMatch(/@media[^{]*\{\s*\.env-facts/);
	});

	it("keeps each fact's term above its value, from the top of its cell", () => {
		expect(body(".env-facts > div")).toContain("align-content: start");
	});

	it("has no shadow and no animation", () => {
		expect(css).not.toMatch(/box-shadow|transition|animation/);
	});
});
