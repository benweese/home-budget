import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/pages/ledger/ledger.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The text inside the first `@media <query> { ... }` block (nested braces counted) that holds a rule for `selector`. */
function mediaWith(query: string, selector: string): string {
	for (let at = css.indexOf(`@media ${query}`); at !== -1; at = css.indexOf(`@media ${query}`, at + 1)) {
		const open = css.indexOf("{", at);
		let depth = 1;
		let i = open + 1;
		while (depth > 0 && i < css.length) {
			if (css[i] === "{") depth++;
			if (css[i] === "}") depth--;
			i++;
		}
		const block = css.slice(open + 1, i - 1);
		if (block.includes(selector)) return block;
	}
	return "";
}
/** The declarations of the rules whose selector list holds exactly `selector`, in a source text. */
function rules(source: string, selector: string): string {
	return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
		.filter((m) => (m[1] ?? "").split(",").some((s) => s.trim() === selector))
		.map((m) => m[2] ?? "")
		.join("\n");
}
const wide = mediaWith("(min-width: 60rem)", ".ledger-nav-wide");

// The week bar's single bottom edge (the real measurements are in `components/LedgerBar.test.tsx`).
describe("the Lynx Ledger week bar", () => {
	it("changes at 60rem, in rem, so large text (which widens rem) keeps the narrow bar", () => {
		expect(wide).not.toBe("");
		expect(css).not.toMatch(/min-width:\s*\d+px/);
	});

	it("is a wrapping flex row that starts at the top on a phone", () => {
		const nav = rules(css, ".ledger-nav");
		expect(nav).toContain("display: flex");
		expect(nav).toContain("flex-wrap: wrap");
		expect(nav).toContain("align-items: flex-start");
	});

	it("from 60rem the bar's parts sit on the bottom edge: the bar, the picker row and the Show button", () => {
		expect(rules(wide, ".ledger-nav")).toContain("align-items: flex-end");
		expect(rules(wide, ".ledger-pick")).toContain("align-items: flex-end");
		expect(rules(wide, ".ledger-pick .hb-button-wrap")).toContain("align-self: flex-end");
	});

	it("from 60rem the picker stays on one row (its label above the date box, the button beside the box)", () => {
		expect(rules(wide, ".ledger-pick")).toContain("flex-wrap: nowrap");
	});

	it("shows one of the two bars at a time (the other is display: none, so a screen reader meets one)", () => {
		expect(rules(css, ".ledger-nav-wide")).toContain("display: none");
		expect(rules(wide, ".ledger-nav-wide")).toContain("display: flex");
		expect(rules(wide, ".ledger-nav-narrow")).toContain("display: none");
	});
});

// The phone's day buttons and day picker (the real measurements are in `components/LedgerBar.test.tsx`).
describe("the Lynx Ledger phone bar", () => {
	const phone = mediaWith("(max-width: 59.9375rem)", ".ledger-pick");

	it("keeps the three day buttons in three equal columns, so the third can't wrap under the others", () => {
		const narrow = rules(css, ".ledger-nav-narrow");
		expect(narrow).toContain("display: grid");
		expect(narrow).toContain("grid-template-columns: repeat(3, minmax(0, 1fr))");
	});

	it("stacks them when the bar is too narrow, asked of the bar itself in rem (so large text counts, unlike a media query)", () => {
		expect(rules(css, ".ledger-nav")).toContain("container: ledger-nav / inline-size");
		const query = /@container ledger-nav \(max-width: ([\d.]+)rem\)\s*\{([\s\S]*?\})\s*\}/.exec(css);
		expect(query).not.toBeNull();
		expect(Number(query?.[1])).toBeGreaterThanOrEqual(19.5);
		expect(query?.[2]).toContain("grid-template-columns: minmax(0, 1fr)");
	});

	it("lets a word break only as a last resort in the day buttons (stacking is what keeps words whole)", () => {
		expect(rules(css, ".ledger-nav-narrow .hb-button")).toContain("overflow-wrap: break-word");
	});

	it("puts the picker's label on its own line, the box and Show this day on one row that wraps in rem", () => {
		expect(phone).not.toBe("");
		expect(rules(phone, ".ledger-pick .hb-field")).toContain("display: contents");
		expect(rules(phone, ".ledger-pick .hb-label")).toContain("flex: 1 0 100%");
		expect(rules(phone, ".ledger-pick .hb-input")).toMatch(/flex: 1 1 [\d.]+rem/);
		expect(rules(phone, ".ledger-pick")).toContain("align-items: stretch");
		expect(rules(phone, ".ledger-pick .hb-button-wrap")).toContain("align-self: stretch");
	});

	it("keeps the hint and error under the box and the button", () => {
		expect(rules(phone, ".ledger-pick .hb-error")).toContain("order: 1");
		expect(rules(phone, ".ledger-pick .hb-error")).toContain("flex: 1 0 100%");
		expect(rules(phone, ".ledger-pick .hb-error:empty")).toContain("position: absolute");
	});

	it("draws 'Lowest day ahead:' as a block on a phone only, and keeps the amount and the day whole everywhere", () => {
		expect(rules(phone, ".ledger-lowest-label")).toContain("display: block");
		expect(rules(css, ".ledger-lowest-part")).toContain("white-space: nowrap");
	});
});

// The second pair of day buttons under the days (the real measurements are in `components/LedgerBottomBar.test.tsx`).
describe("the Lynx Ledger bottom day buttons", () => {
	it("are two equal columns that stack when the bar is too narrow, asked of the bar in rem (so large text counts)", () => {
		const day = rules(css, ".ledger-bottom-day");
		expect(day).toContain("display: grid");
		expect(day).toContain("grid-template-columns: repeat(2, minmax(0, 1fr))");
		expect(rules(css, ".ledger-bottom-nav")).toContain("container: ledger-bottom-nav / inline-size");
		const query = /@container ledger-bottom-nav \(max-width: ([\d.]+)rem\)\s*\{([\s\S]*?\})\s*\}/.exec(css);
		expect(query).not.toBeNull();
		expect(Number(query?.[1])).toBeGreaterThanOrEqual(19.5);
		expect(query?.[2]).toContain("grid-template-columns: minmax(0, 1fr)");
	});

	it("show the one-day pair on a phone and the five-day pair from 60rem, one at a time, in rem", () => {
		const from60 = mediaWith("(min-width: 60rem)", ".ledger-bottom-week");
		expect(from60).not.toBe("");
		expect(rules(css, ".ledger-bottom-week")).toContain("display: none");
		expect(rules(from60, ".ledger-bottom-day")).toContain("display: none");
		expect(rules(from60, ".ledger-bottom-week")).toContain("display: grid");
		expect(css).not.toMatch(/\.ledger-bottom[^{]*\{[^}]*px/);
	});

	it("keeps each button's words whole and the reason under it inside the column", () => {
		expect(rules(css, ".ledger-bottom-nav .hb-button")).toContain("overflow-wrap: break-word");
		expect(rules(css, ".ledger-bottom-nav .hb-button-wrap")).toContain("min-width: 0");
	});
});
