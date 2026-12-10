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
		// ...but never wider than the line: on a phone the box wraps its own words, so 300% text can't push the page sideways.
		const box = rules(phone, ".ledger-lowest-part");
		expect(box).toContain("display: inline-block");
		expect(box).toContain("max-width: 100%");
		expect(box).toContain("white-space: normal");
		expect(box).toContain("overflow-wrap: anywhere");
	});
});

// The arrows under the days (the real measurements are in `components/LedgerBottomNav.test.tsx`).
describe("the Lynx Ledger arrows under the days", () => {
	it("are two equal columns, and only one pair (day or week) is drawn at a time", () => {
		for (const pair of [".ledger-bottom-narrow", ".ledger-bottom-wide"]) {
			expect(rules(css, pair)).toContain("grid-template-columns: repeat(2, minmax(0, 1fr))");
		}
		expect(rules(css, ".ledger-bottom-wide")).toContain("display: none");
		expect(rules(wide, ".ledger-bottom-narrow")).toContain("display: none");
		expect(rules(wide, ".ledger-bottom-wide")).toContain("display: grid");
	});

	it("stack when the bar itself is too narrow, asked in rem of the bar (so large text and zoom count, unlike a media query)", () => {
		expect(rules(css, ".ledger-nav-bottom")).toContain("container: ledger-nav-bottom / inline-size");
		const query = /@container ledger-nav-bottom \(max-width: ([\d.]+)rem\)\s*\{([\s\S]*?\})\s*\}/.exec(css);
		expect(query).not.toBeNull();
		// A container can't restyle itself: the query changes the pairs INSIDE the container.
		expect(query?.[2]).toContain(".ledger-bottom-narrow");
		expect(query?.[2]).toContain(".ledger-bottom-wide");
		expect(query?.[2]).toContain("grid-template-columns: minmax(0, 1fr)");
	});
});

// "Checking today" at 300% text on a 320px phone: the figure follows its card's width so it stays on one line (real
// measurements in `components/zoom-words.test.tsx`).
describe("the Lynx Ledger's Checking today figure", () => {
	it("sizes itself from its card (a size container), never above the usual 2.5rem", () => {
		expect(rules(css, ".ledger-checking")).toContain("container-type: inline-size");
		expect(rules(css, ".ledger-checking-amount")).toMatch(/font-size:\s*min\(var\(--hb-text-3xl\), 15cqw\)/);
	});
});

// The Add and Edit forms' rows of fields (real measurements in `components/LedgerEditGrid.test.tsx`).
describe("the Ledger form's rows of fields", () => {
	it("are real grids with minmax(0, 1fr) tracks: one column, two from 28rem, three (the 3-field row, the middle one 1.5 times as wide) from 34rem, in rem of the form", () => {
		expect(rules(css, ".ledger-add-form")).toContain("container-type: inline-size");
		expect(rules(css, ".ledger-add-grid")).toContain("grid-template-columns: minmax(0, 1fr)");
		const two = /@container \(min-width: 28rem\)\s*\{([\s\S]*?\})\s*\}/.exec(css);
		expect(two?.[1]).toContain("repeat(2, minmax(0, 1fr))");
		const three = /@container \(min-width: 34rem\)\s*\{([\s\S]*?\})\s*\}/.exec(css);
		expect(three?.[1]).toContain(".ledger-add-grid--3");
		expect(three?.[1]).toContain("minmax(0, 1fr) minmax(0, 1.5fr) minmax(0, 1fr)");
	});

	it("give each field four subgrid rows (label, control, hint, error), so a row's controls line up and stretch to one height", () => {
		expect(rules(css, ".ledger-add-grid > .hb-field")).toContain("grid-template-rows: subgrid");
		expect(rules(css, ".ledger-add-grid > .hb-field")).toContain("grid-row: span 4");
		expect(rules(css, ".ledger-add-grid > .hb-field > .hb-label")).toContain("grid-row: 1");
		expect(rules(css, ".ledger-add-grid > .hb-field > .hb-input")).toContain("grid-row: 2");
		expect(rules(css, ".ledger-add-grid > .hb-field > .hb-input")).toContain("align-self: stretch");
		expect(rules(css, ".ledger-add-grid > .hb-field > .hb-hint")).toContain("grid-row: 3");
		expect(rules(css, ".ledger-add-grid > .hb-field > .hb-error")).toContain("grid-row: 4");
	});
});
