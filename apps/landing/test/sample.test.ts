import { describe, expect, it } from "vitest";
import { between, cents, readHtml } from "./support.ts";

// The sample week on the page is copy, not a calculation, so this test is what keeps it honest: every end-of-day
// balance must follow from the opening balance and the day's entries (integer cents), the headline must match
// today's and the lowest day, and the answer and envelope figures must follow from them.

const html = readHtml("index.html");
/** The made-up opening balance, before Monday's entries. Everything below is derived from it. */
const OPENING = 56_000;
const CUSHION = cents("$250.00");

interface Day {
	readonly name: string;
	readonly today: boolean;
	readonly eod: number;
	readonly entries: readonly {
		readonly cents: number;
		readonly chips: readonly string[];
		readonly text: string;
		/** The `in` or `out` class on the amount: it must agree with the sign of the cents. */
		readonly kind: string;
	}[];
	readonly tags: readonly string[];
}

function days(): Day[] {
	return [...html.matchAll(/<article class="(day[^"]*)" aria-labelledby="[^"]+">([^]*?)<\/article>/g)].map(
		(m) => {
			const body = m[2] ?? "";
			const name = /<h3[^>]*>([^<]+)<\/h3>/.exec(body)?.[1] ?? "";
			const eod = Number(/data-eod-cents="(-?\d+)"/.exec(body)?.[1]);
			const entries = [...body.matchAll(/<li class="entry[^"]*">([^]*?)<\/li>/g)].map((e) => {
				const entry = e[1] ?? "";
				const shown =
					/<span class="amt (in|out)" data-cents="(-?\d+)"><span class="sr">[^<]*<\/span>([^<]+)<\/span>/.exec(
						entry,
					);
				const chips = [...entry.matchAll(/<span class="chip">([^<]+)<\/span>/g)].map((c) => c[1] ?? "");
				return { cents: Number(shown?.[2]), chips, text: shown?.[3] ?? "", kind: shown?.[1] ?? "" };
			});
			const tags = [...body.matchAll(/<span class="tag[^"]*">([^]*?)<\/span>/g)].map((x) =>
				[...`>${x[1] ?? ""}<`.matchAll(/>([^<]*)</g)]
					.map((t) => t[1] ?? "")
					.join("")
					.trim(),
			);
			return { name, today: (m[1] ?? "").includes("today"), eod, entries, tags };
		},
	);
}

describe("the sample week", () => {
	const week = days();

	it("has four days, Monday to Thursday, with one Today", () => {
		expect(week.map((d) => d.name)).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday"]);
		expect(week.filter((d) => d.today).map((d) => d.name)).toEqual(["Tuesday"]);
	});

	it("shows each entry's amount as the same number in its data and its words", () => {
		for (const day of week) for (const entry of day.entries) expect(cents(entry.text)).toBe(entry.cents);
	});

	it("colours an amount as money in or out to match its sign", () => {
		for (const day of week)
			for (const entry of day.entries)
				expect(entry.kind, `${day.name} ${entry.text}`).toBe(entry.cents > 0 ? "in" : "out");
	});

	it("carries each day's balance forward from the opening balance", () => {
		let balance = OPENING;
		for (const day of week) {
			balance += day.entries.reduce((sum, entry) => sum + entry.cents, 0);
			expect(day.eod, day.name).toBe(balance);
		}
	});

	it("prints each day's end-of-day balance in words that match its data", () => {
		for (const m of html.matchAll(/<p class="eod-amount amt" data-eod-cents="(-?\d+)">([^<]+)<\/p>/g))
			expect(cents(m[2] ?? ""), m[2]).toBe(Number(m[1]));
	});

	it("keeps every day above the cushion, as the words say", () => {
		for (const day of week) expect(day.eod, day.name).toBeGreaterThan(CUSHION);
		expect(html.match(/Above the cushion/g)).toHaveLength(week.length);
	});

	it("names the cushion in the headline as the amount the days are measured against", () => {
		const named = /Above the (\$[\d,]+\.\d{2}) cushion/.exec(html)?.[1] ?? "";
		expect(cents(named)).toBe(CUSHION);
	});

	it("headlines today's balance and the lowest day ahead (today on, not the past)", () => {
		const todayIndex = week.findIndex((d) => d.today);
		const today = week[todayIndex];
		expect(cents(/<p class="big amt">([^<]+)<\/p>/.exec(html)?.[1] ?? "")).toBe(today?.eod);
		const ahead = week.slice(todayIndex);
		const lowest = ahead.reduce((a, b) => (b.eod < a.eod ? b : a));
		const line = /Lowest day ahead: <strong class="amt">([^<]+)<\/strong> on (\w+)/.exec(html);
		expect(cents(line?.[1] ?? "")).toBe(lowest.eod);
		expect(line?.[2]).toBe(lowest.name);
	});

	it("puts payday on the one day with money coming in, wherever the page names it", () => {
		const paydays = week.filter((d) => d.entries.some((e) => e.cents > 0));
		expect(paydays.map((d) => d.name)).toEqual(["Thursday"]);
		expect(paydays[0]?.tags).toContain("Payday");
		expect(week.filter((d) => d.tags.includes("Payday"))).toHaveLength(1);
		expect(/Next payday: (\w+)/.exec(html)?.[1]).toBe("Thursday");
		expect(/payday on (\w+)/.exec(html)?.[1]).toBe("Thursday");
	});

	it("matches the in and out line of each day to its entries", () => {
		const lines = [
			...html.matchAll(
				/In <span class="in amt">([^<]+)<\/span> · Out <span class="out amt">([^<]+)<\/span>/g,
			),
		];
		expect(lines).toHaveLength(week.length);
		week.forEach((day, i) => {
			const income = day.entries.filter((e) => e.cents > 0).reduce((s, e) => s + e.cents, 0);
			const spent = day.entries.filter((e) => e.cents < 0).reduce((s, e) => s - e.cents, 0);
			expect(cents(lines[i]?.[1] ?? ""), `${day.name} in`).toBe(income);
			expect(cents(lines[i]?.[2] ?? ""), `${day.name} out`).toBe(spent);
		});
	});

	it("takes each envelope's money from the entries that name it", () => {
		const envelopes = [
			...html.matchAll(
				/<b>([^<]+)<\/b><span class="left amt">([^<]+) left<\/span><span class="sub amt">of ([^<]+)<\/span>/g,
			),
		];
		expect(envelopes.map((e) => e[1])).toEqual(["Groceries", "Shopping", "Eating out", "Fun"]);
		for (const e of envelopes) {
			const spent = week
				.flatMap((d) => d.entries)
				.filter((x) => x.chips.includes(e[1] ?? ""))
				.reduce((s, x) => s - x.cents, 0);
			expect(cents(e[2] ?? ""), e[1]).toBe(cents(e[3] ?? "") - spent);
		}
	});
});

describe("the three answers", () => {
	const week = days();
	const asked = (id: string) => {
		const card = between(html, `<h3 id="${id}">`, "</article>");
		return cents(/<span class="amt">([^<]+)<\/span>/.exec(card)?.[1] ?? "");
	};

	it("Yes: the lowest balance and the envelope after the purchase follow from the sample week", () => {
		const price = asked("v-yes");
		const lowest = Math.min(...week.filter((d) => d.name !== "Monday").map((d) => d.eod)) - price;
		const card = between(html, '<h3 id="v-yes">', "</article>");
		expect(cents(/Lowest the balance gets<\/dt><dd>([^,<]+),/.exec(card)?.[1] ?? "")).toBe(lowest);
		const ahead = week.filter((d) => d.name !== "Monday");
		const lowestDay = ahead.reduce((a, b) => (b.eod < a.eod ? b : a)).name;
		expect(/Lowest the balance gets<\/dt><dd>[^,<]+, on (\w+)/.exec(card)?.[1]).toBe(lowestDay);
		expect(lowest).toBeGreaterThan(CUSHION);
		const shopping = /<b>Shopping<\/b><span class="left amt">([^<]+) left/.exec(html)?.[1] ?? "";
		expect(cents(/Envelope left after<\/dt><dd>([^ <]+) in Shopping/.exec(card)?.[1] ?? "")).toBe(
			cents(shopping) - price,
		);
	});

	it("No: the purchase really is out of reach until payday, and Ask is a different kind of answer", () => {
		const price = asked("v-no");
		const beforePayday = Math.min(
			...week.filter((d) => d.name !== "Thursday" && d.name !== "Monday").map((d) => d.eod),
		);
		expect(beforePayday - price).toBeLessThan(0);
		expect(html).toMatch(/payday on Thursday/);
		expect(asked("v-ask")).toBeGreaterThan(0);
	});
});
