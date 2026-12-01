import { describe, expect, it } from "vitest";
import { Icon, type IconName } from "../../src/components/Icon.tsx";
import { mount } from "./render.tsx";

const NAMES: readonly IconName[] = ["check", "alert", "cross", "info", "question", "lock"];

function draw(name: IconName): SVGSVGElement {
	const svg = mount(<Icon name={name} />).querySelector("svg");
	if (svg === null) throw new Error("no svg");
	return svg;
}

describe("Icon", () => {
	it("every icon is decorative: hidden from screen readers, not focusable, in the text's colour", () => {
		for (const name of NAMES) {
			const svg = draw(name);
			expect(svg.getAttribute("aria-hidden"), name).toBe("true");
			expect(svg.getAttribute("focusable"), name).toBe("false");
			expect(svg.getAttribute("stroke"), name).toBe("currentColor");
			expect(svg.getAttribute("fill"), name).toBe("none");
			expect(svg.querySelector("title, desc"), name).toBeNull();
		}
	});

	it("alert is a triangle and info and question are rings, so the shape is there without colour", () => {
		const d = (name: IconName) => draw(name).querySelector("path")?.getAttribute("d") ?? "";
		// A closed outline (z) as well as the mark inside it.
		expect(d("alert")).toMatch(/z/i);
		expect(d("alert")).toContain("L22 20.5H2");
		for (const name of ["info", "question"] as const) {
			expect(d(name), name).toMatch(/a9\.2 9\.2/);
			expect(d(name), name).toMatch(/z/i);
		}
		// The bare marks stay bare.
		expect(d("check")).not.toMatch(/z/i);
		expect(d("cross")).not.toMatch(/z/i);
	});
});
