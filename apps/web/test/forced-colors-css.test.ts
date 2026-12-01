import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/components/components.css", import.meta.url), "utf8").replace(
	/\/\*[\s\S]*?\*\//g,
	"",
);

/** The text of every `@media (forced-colors: active) { ... }` block. */
const forcedBlocks = (): string[] => {
	const blocks: string[] = [];
	let at = css.indexOf("@media (forced-colors: active)");
	while (at !== -1) {
		const open = css.indexOf("{", at);
		let depth = 1;
		let i = open + 1;
		while (depth > 0 && i < css.length) {
			if (css[i] === "{") depth++;
			if (css[i] === "}") depth--;
			i++;
		}
		blocks.push(css.slice(open + 1, i - 1));
		at = css.indexOf("@media (forced-colors: active)", i);
	}
	return blocks;
};

/** The declarations of every rule in `source` whose selector list holds exactly `selector`. */
function bodies(source: string, selector: string): string[] {
	const found: string[] = [];
	for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g))
		if ((m[1] ?? "").split(",").some((s) => s.trim() === selector)) found.push(m[2] ?? "");
	return found;
}

describe("a chosen radio in forced colours", () => {
	const selected = ".hb-choice:has(input:checked) .hb-choice-mark";

	it("is a ring with a dot in system colours, not a solid fill", () => {
		const rules = forcedBlocks().flatMap((block) => bodies(block, selected));
		expect(rules.length).toBe(1);
		const [rule = ""] = rules;
		expect(rule).toContain("border-color: ButtonText");
		expect(rule).toMatch(/background: radial-gradient\(circle, CanvasText 0 45%, Canvas 50%\)/);
		expect(rule).not.toMatch(/background:\s*Highlight/);
	});

	it("uses only system colours inside the forced-colours blocks", () => {
		for (const block of forcedBlocks()) {
			expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(|var\(--hb-color/i);
		}
	});

	it("unchosen radios keep a visible ring", () => {
		const rules = forcedBlocks().flatMap((block) => bodies(block, ".hb-choice-mark"));
		expect(rules.join(" ")).toContain("border-color: ButtonText");
	});
});

describe("icons", () => {
	it("sit below the baseline whether inline or a flex item (the margin is the flex item's baseline)", () => {
		const [rule = ""] = bodies(css, ".hb-icon");
		expect(rule).toContain("vertical-align: baseline");
		expect(rule).toContain("margin-block-end: -0.2em");
		expect(rule).toContain("flex: none");
	});
});
