import { describe, expect, it } from "vitest";
import type { BannerTone } from "../../src/components/Banner.tsx";
import { Icon, type IconName } from "../../src/components/Icon.tsx";
import { mount } from "./render.tsx";

const NAMES: readonly IconName[] = [
	"check",
	"alert",
	"cross",
	"info",
	"question",
	"lock",
	"unlock",
	"planned",
	"charged",
	"pending",
	"posted",
	"eye-off",
	"left",
	"right",
	"plus",
	"calendar",
	"recurring",
	"chevron-up",
	"chevron-down",
];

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

	it("the four status marks are rings that differ in shape: only Planned is dashed", () => {
		for (const name of ["planned", "charged", "pending", "posted"] as const) {
			expect(draw(name).querySelector("path")?.getAttribute("d"), name).toMatch(/^M12 3\.5a8\.5 8\.5/);
		}
		expect(draw("planned").getAttribute("stroke-dasharray")).toBe("3.2 3.2");
		for (const name of ["charged", "pending", "posted", "check", "lock"] as const) {
			expect(draw(name).hasAttribute("stroke-dasharray"), name).toBe(false);
		}
		const marks = ["planned", "charged", "pending", "posted"].map((n) =>
			draw(n as IconName)
				.querySelector("path")
				?.getAttribute("d"),
		);
		expect(new Set(marks).size).toBe(4);
	});

	it("unlock is the padlock with its shackle lifted: the same body as lock, a different shackle, so it differs without colour", () => {
		const d = (name: IconName) => draw(name).querySelector("path")?.getAttribute("d") ?? "";
		expect(d("unlock")).toContain("M6 11h12v9H6z");
		expect(d("lock")).toContain("M6 11h12v9H6z");
		expect(d("unlock")).not.toBe(d("lock"));
		expect(draw("unlock").getAttribute("aria-hidden")).toBe("true");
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
		// The two arrows point opposite ways: down (closed) and up (open).
		expect(d("chevron-down")).not.toBe(d("chevron-up"));
		expect(d("chevron-down")).not.toMatch(/z/i);
	});

	it("sits on the text's baseline, measured in the browser: inline, and as the first item of a flex row (a banner's title)", () => {
		const root = mount(
			<div style={{ fontSize: "20px" }}>
				<p id="inline">
					Before <Icon name="alert" /> <span class="words">after</span>
				</p>
				{/* The banner's own row (display: flex, align-items: baseline), with its words in a span to measure. */}
				{(["info", "good", "caution", "bad"] as BannerTone[]).map((tone) => (
					<div key={tone} class={`hb-banner hb-banner--${tone}`}>
						<p class="hb-banner-title">
							<Icon name="info" />
							<span class="words">A {tone} notice</span>
						</p>
					</div>
				))}
			</div>,
		);
		const rows = [root.querySelector("#inline"), ...root.querySelectorAll(".hb-banner-title")];
		expect(rows).toHaveLength(5);
		for (const row of rows) {
			const icon = row?.querySelector("svg");
			const words = row?.querySelector(".words");
			if (icon === null || icon === undefined || words === null || words === undefined)
				throw new Error("no row, icon or words");
			// A box of no size inside the words, on their own line: its bottom edge is the text's baseline.
			const marker = document.createElement("span");
			marker.style.cssText = "display:inline-block;width:0;height:0";
			words.append(marker);
			const baseline = marker.getBoundingClientRect().bottom;
			marker.remove();
			const box = icon.getBoundingClientRect();
			const em = Number.parseFloat(getComputedStyle(icon).fontSize);
			// The bottom edge is on the baseline (as a flex item) or a touch below it (inline, 0.2em), never above it or
			// on a line of its own, and the icon is about the height of a capital letter or a little more: it reads as
			// part of the line, not above or under it.
			expect(box.bottom - baseline, row?.className).toBeGreaterThan(-0.05 * em);
			expect(box.bottom - baseline, row?.className).toBeLessThan(0.3 * em);
			expect(baseline - box.top, row?.className).toBeGreaterThan(0.6 * em);
			expect(baseline - box.top, row?.className).toBeLessThan(1.4 * em);
		}
	});
});
