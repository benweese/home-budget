import { color, contrastRatio } from "@home-budget/ui-tokens";
import { expect, test } from "vitest";
import { Money, MoneyParts } from "../../src/components/Money.tsx";
import { mount } from "./render.tsx";

/** "#rrggbb" → "rgb(r, g, b)", the way a browser reports a computed colour. */
function rgb(hex: string): string {
	const n = (i: number) => String(parseInt(hex.slice(i, i + 2), 16));
	return `rgb(${n(1)}, ${n(3)}, ${n(5)})`;
}

function amount(cents: number, flow = false): HTMLElement {
	const root = mount(<Money cents={cents} flow={flow} />);
	const el = root.querySelector<HTMLElement>(".hb-money");
	if (el === null) throw new Error("no amount drawn");
	return el;
}

test("money out is red with a leading minus sign (U+2212, not a hyphen)", () => {
	const el = amount(-1_250);
	expect(el.textContent).toBe("−$12.50");
	expect(el.classList.contains("hb-money--out")).toBe(true);
	expect(getComputedStyle(el).color).toBe(rgb(color.bad));
});

test("money in is green with no sign at all", () => {
	const el = amount(310_000);
	expect(el.textContent).toBe("$3,100.00");
	expect(el.classList.contains("hb-money--in")).toBe(true);
	expect(getComputedStyle(el).color).toBe(rgb(color.good));
});

test("zero is neutral: no sign, and the text colour of the place it sits in", () => {
	for (const cents of [0, -0]) {
		const el = amount(cents);
		expect(el.textContent).toBe("$0.00");
		expect(el.classList.contains("hb-money--zero")).toBe(true);
		expect(getComputedStyle(el).color).toBe(rgb(color.text));
	}
});

test("the sign carries the meaning, so the text alone tells out from in with the colour taken away", () => {
	const text = (cents: number) => amount(cents).textContent;
	expect(text(-1)).toMatch(/^−\$/);
	expect(text(1)).toMatch(/^\$/);
	expect(text(1)).not.toMatch(/^[+−-]/);
});

test("a flow says Money out or Money in for a screen reader, before the amount; a balance doesn't", () => {
	const out = amount(-500, true);
	expect(out.querySelector(".visually-hidden")?.textContent).toBe("Money out ");
	expect(out.textContent).toBe("Money out −$5.00");
	const money = amount(500, true);
	expect(money.querySelector(".visually-hidden")?.textContent).toBe("Money in ");
	// Nothing to say for zero, and a balance has no words of its own (the minus is read as "minus").
	expect(amount(0, true).querySelector(".visually-hidden")).toBeNull();
	expect(amount(-500).querySelector(".visually-hidden")).toBeNull();
});

test("tabular numerals, like every amount", () => {
	expect(getComputedStyle(amount(100)).fontVariantNumeric).toContain("tabular-nums");
});

test("the colours clear 4.5:1 on each surface an amount sits on (measured from what the browser drew)", () => {
	const surfaces = [color.bg, color.surfaceRaised, color.surfaceInner];
	for (const cents of [-100, 100]) {
		const drawn = getComputedStyle(amount(cents)).color;
		const parts = /rgb\((\d+), (\d+), (\d+)\)/.exec(drawn);
		const hex = `#${[1, 2, 3].map((i) => Number(parts?.[i]).toString(16).padStart(2, "0")).join("")}`;
		for (const surface of surfaces) expect(contrastRatio(hex, surface)).toBeGreaterThanOrEqual(4.5);
	}
});

test("a line with figures keeps its words and draws each amount by the rule", () => {
	const root = mount(
		<p>
			<MoneyParts
				parts={["Lowest day ahead: ", { cents: -13_632 }, " on Mon Dec 14, then ", { cents: 500 }]}
			/>
		</p>,
	);
	expect(root.textContent).toBe("Lowest day ahead: −$136.32 on Mon Dec 14, then $5.00");
	expect([...root.querySelectorAll(".hb-money")].map((el) => el.className)).toEqual([
		"hb-amount hb-money hb-money--out",
		"hb-amount hb-money hb-money--in",
	]);
});

test("extra classes are for the page's layout and keep the rule's colour", () => {
	const root = mount(<Money cents={-100} class="page-layout" />);
	const el = root.querySelector(".hb-money");
	expect(el?.classList.contains("page-layout")).toBe(true);
	expect(el && getComputedStyle(el).color).toBe(rgb(color.bad));
});
