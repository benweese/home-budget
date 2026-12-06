import { color, contrastRatio } from "@home-budget/ui-tokens";
import { expect, test } from "vitest";
import { Money, MoneyParts } from "../../src/components/Money.tsx";
import { mount, spokenText, visibleText } from "./render.tsx";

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
	expect(el.querySelector("[aria-hidden='true']")?.textContent).toBe("\u2212");
	// The drawn text is the minus then the figure; the hidden "minus " is the screen reader's word for it.
	expect(visibleText(el)).toBe("−$12.50");
	expect(el.classList.contains("hb-money--out")).toBe(true);
	expect(getComputedStyle(el).color).toBe(rgb(color.bad));
});

test("money in is green with no sign at all", () => {
	const el = amount(310_000);
	expect(visibleText(el)).toBe("$3,100.00");
	expect(spokenText(el)).toBe("$3,100.00");
	expect(el.classList.contains("hb-money--in")).toBe(true);
	expect(getComputedStyle(el).color).toBe(rgb(color.good));
});

test("zero is neutral: no sign, and the text colour of the place it sits in", () => {
	for (const cents of [0, -0]) {
		const el = amount(cents);
		expect(visibleText(el)).toBe("$0.00");
		expect(spokenText(el)).toBe("$0.00");
		expect(el.classList.contains("hb-money--zero")).toBe(true);
		expect(getComputedStyle(el).color).toBe(rgb(color.text));
	}
});

test("the sign carries the meaning, so the text alone tells out from in with the colour taken away", () => {
	const text = (cents: number) => visibleText(amount(cents));
	expect(text(-1)).toMatch(/^−\$/);
	expect(text(1)).toMatch(/^\$/);
	expect(text(1)).not.toMatch(/^[+−-]/);
});

test("a flow says Money out or Money in for a screen reader, before the amount; a balance doesn't", () => {
	const out = amount(-500, true);
	expect(out.querySelector(".visually-hidden")?.textContent).toBe("Money out ");
	expect(visibleText(out)).toBe("−$5.00");
	// One reading: "Money out $5.00", the sign left silent so it isn't said twice.
	expect(spokenText(out)).toBe("Money out $5.00");
	const money = amount(500, true);
	expect(money.querySelector(".visually-hidden")?.textContent).toBe("Money in ");
	expect(spokenText(money)).toBe("Money in $5.00");
	// Nothing to say for zero.
	expect(amount(0, true).querySelector(".visually-hidden")).toBeNull();
});

test("a balance says minus for money out (the drawn sign is hidden from a screen reader, which may not speak U+2212)", () => {
	const out = amount(-500);
	expect(out.querySelector(".visually-hidden")?.textContent).toBe("minus ");
	expect(out.querySelector("[aria-hidden='true']")?.textContent).toBe("−");
	expect(visibleText(out)).toBe("−$5.00");
	expect(spokenText(out)).toBe("minus $5.00");
	// Money in and zero have no sign to speak.
	expect(amount(500).querySelector(".visually-hidden")).toBeNull();
	expect(amount(0).querySelector(".visually-hidden")).toBeNull();
	expect(amount(0).querySelector("[aria-hidden]")).toBeNull();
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
	expect(visibleText(root)).toBe("Lowest day ahead: −$136.32 on Mon Dec 14, then $5.00");
	expect(spokenText(root)).toBe("Lowest day ahead: minus $136.32 on Mon Dec 14, then $5.00");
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

test("a plain figure (a target or a size) is never coloured, and still wears the minus when it is out", () => {
	const root = mount(
		<p>
			<Money cents={150_000} plain />
			<Money cents={-100} plain />
		</p>,
	);
	const [target, below] = [...root.querySelectorAll(".hb-money")];
	for (const el of [target, below]) {
		expect(el?.classList.contains("hb-money--plain")).toBe(true);
		expect(el?.classList.contains("hb-money--in")).toBe(false);
		expect(el?.classList.contains("hb-money--out")).toBe(false);
		expect(el && getComputedStyle(el).color).toBe(rgb(color.text));
	}
	expect(target && visibleText(target)).toBe("$1,500.00");
	expect(below && visibleText(below)).toBe("−$1.00");
	const parts = mount(<MoneyParts parts={["of ", { cents: 150_000, plain: true }]} />);
	expect(parts.querySelector(".hb-money--plain")?.textContent).toBe("$1,500.00");
});
