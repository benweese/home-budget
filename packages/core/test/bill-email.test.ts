import { describe, expect, it, test } from "vitest";
import {
	BILL_CHECK_MIN_CENTS,
	BILL_MAX_CENTS,
	BILL_MAX_TEXT_CHARS,
	BILL_STOP_NAMES,
	billCheckLine,
	billMonthWords,
	billNeedsCheck,
	billProposedLine,
	billSetLine,
	billUnmatchedLine,
	countBillCandidates,
	billText,
	billWords,
	htmlToText,
	matchBill,
	parseBillEmail,
	parseIsoDate,
	resolveDue,
	type BillItem,
} from "../src/index.ts";

const d = parseIsoDate;
const amount = (text: string | undefined, html?: string): number | string => {
	const r = parseBillEmail(text, html);
	return r.ok ? r.amountCents : r.reason;
};

describe("parseBillEmail: the amount", () => {
	it.each([
		["Amount due: $84.12", 8_412],
		["Your total due is $1,234.56 this month", 123_456],
		["Balance due $84", 8_400],
		["Total amount due - $0.99", 99],
		["Amount owed: $ 12.00", 1_200],
		["TOTAL DUE: $84.12", 8_412],
		["A payment of $45.10 is scheduled", 4_510],
		["Your autopay of $45.10 will be drawn on Dec 15, 2026", 4_510],
		["Auto-pay of $45.10 will be drawn on 12/15/2026", 4_510],
		["Automatic payment of $45.10", 4_510],
	])("%s -> %s cents", (text, cents) => {
		expect(amount(text)).toBe(cents);
	});

	it("takes the same amount said twice as one amount", () => {
		expect(amount("Total due: $84.12. Pay the amount due $84.12 by Dec 15.")).toBe(8_412);
	});

	it("reads the HTML part when there is no plain text, and the plain text first when there is", () => {
		expect(amount("", "<p>Amount&nbsp;due: <b>&#36;84.12</b></p><style>.a{}</style>")).toBe(8_412);
		expect(amount(undefined, "<td>Balance due</td><td>$20.00</td>")).toBe(2_000);
		expect(amount("Amount due: $10.00", "<p>Amount due: $99.00</p>")).toBe(1_000);
		expect(amount("   ", "<p>Amount due: $99.00</p>")).toBe(9_900);
	});

	it("reads a forwarded, quoted message", () => {
		expect(amount("FYI\n\n> From: Cobweb Power & Light\n> Amount due: $84.12\n> Due Dec 15, 2026")).toBe(
			8_412,
		);
	});

	it("ignores marketing dollars", () => {
		expect(amount("Save $10 on your next bill! $5 off any add-on. Earn $25 back.")).toBe("no-amount");
		expect(amount("Amount due: $84.12. Save $10 when you go paperless. Get $5 off.")).toBe(8_412);
		expect(amount("Your payment of $5 off coupon")).toBe("no-amount");
		expect(amount("Payment of $5 discount applied")).toBe("no-amount");
		expect(amount("Payment of $5 credit")).toBe("no-amount");
		expect(amount("Amount due: $84.12. Payment of $5 off")).toBe(8_412);
	});

	it("never guesses between two amounts", () => {
		expect(amount("Amount due: $84.12. Total due: $90.00")).toBe("ambiguous-amount");
		expect(amount("Amount due $84.12 and a payment of $20.00")).toBe("ambiguous-amount");
	});

	it("never guesses when a past-due, previous or minimum figure differs", () => {
		expect(amount("Past due amount due: $20.00. Total due: $84.12")).toBe("ambiguous-amount");
		expect(amount("Previous balance due $20.00. Amount due $84.12")).toBe("ambiguous-amount");
		expect(amount("Minimum amount due: $25.00 Total due: $84.12")).toBe("ambiguous-amount");
		expect(amount("Last payment of $20.00 Amount due: $84.12")).toBe("ambiguous-amount");
		expect(amount("Late payment of $20.00 Amount due: $84.12")).toBe("ambiguous-amount");
		expect(amount("Overdue amount due $20.00 Amount due: $84.12")).toBe("ambiguous-amount");
		expect(amount("Prior balance due $20.00 Amount due: $84.12")).toBe("ambiguous-amount");
	});

	it("a past-due or minimum figure alone is never the bill", () => {
		expect(amount("Past due amount due: $20.00")).toBe("no-amount");
		expect(amount("Your minimum amount due is $25.00")).toBe("no-amount");
		expect(amount("Previous balance due $20.00 Pay soon")).toBe("no-amount");
	});

	it("lets a past figure that equals the main one stand", () => {
		expect(amount("Past due amount due: $84.12. Total due: $84.12")).toBe(8_412);
	});

	it("does not treat a payment already received as the bill", () => {
		expect(amount("Your payment of $84.12 was received. Thank you!")).toBe("no-amount");
		expect(amount("Your payment of $84.12 has been processed")).toBe("no-amount");
		expect(amount("Your payment of $50.00 was received. Amount due: $84.12")).toBe("ambiguous-amount");
		expect(amount("Amount due $84.12. Payment of $84.12 was applied")).toBe(8_412);
	});

	it("refuses a figure that is not whole cents or not a plain amount", () => {
		expect(amount("Amount due: $12.5")).toBe("no-amount");
		expect(amount("Amount due: $12.345")).toBe("no-amount");
		expect(amount("Amount due: $12,34")).toBe("no-amount");
		expect(amount("Amount due: 84.12")).toBe("no-amount");
		expect(amount("Amount due: $")).toBe("no-amount");
		expect(amount("Amount due: $84.12.")).toBe(8_412);
		expect(amount("Amount due: $1,234,567.89")).toBe("too-large");
	});

	it("refuses zero and absurdly large amounts", () => {
		expect(amount("Amount due: $0.00")).toBe("zero-amount");
		expect(amount("Amount due: $100,000.00")).toBe(BILL_MAX_CENTS);
		expect(amount("Amount due: $100,000.01")).toBe("too-large");
	});

	it("needs a label right before the amount", () => {
		expect(amount("")).toBe("no-amount");
		expect(amount("Hello there")).toBe("no-amount");
		expect(amount("Your bill is ready. $84.12")).toBe("no-amount");
		expect(amount("Due to maintenance $84.12 of this amount")).toBe("no-amount");
		expect(amount("amount due in the next few weeks. we also like $84.12")).toBe("no-amount");
	});

	it("does not cross a sentence to find the amount", () => {
		expect(amount("Amount due. Call us. We save you $84.12")).toBe("no-amount");
	});
});

describe("parseBillEmail: the due date", () => {
	const due = (text: string) => {
		const r = parseBillEmail(`Amount due: $10.00. ${text}`);
		return r.ok ? r.due : "failed";
	};

	it.each([
		["Due Dec 15, 2026", { month: 12, day: 15, year: 2026 }],
		["Due date: December 15", { month: 12, day: 15 }],
		["Payment due: Tue, Dec. 15th, 2026", { month: 12, day: 15, year: 2026 }],
		["Payment due date 12/15/2026", { month: 12, day: 15, year: 2026 }],
		["Due by 12/15/26", { month: 12, day: 15, year: 2026 }],
		["Due on 12/15", { month: 12, day: 15 }],
		["Pay by 2026-12-15", { month: 12, day: 15, year: 2026 }],
		["Your autopay will be drawn on Sept 3", { month: 9, day: 3 }],
		["It will be debited from your bank account on Jan 1st", { month: 1, day: 1 }],
		["Autopay date: Mar 31", { month: 3, day: 31 }],
		["Due Feb 29, 2028", { month: 2, day: 29, year: 2028 }],
		["Due Feb 29", { month: 2, day: 29 }],
		["Due Sep 4", { month: 9, day: 4 }],
		["Due Oct 4", { month: 10, day: 4 }],
		["Due Nov 4", { month: 11, day: 4 }],
		["Due Apr 4", { month: 4, day: 4 }],
		["Due May 4", { month: 5, day: 4 }],
		["Due June 4", { month: 6, day: 4 }],
		["Due July 4", { month: 7, day: 4 }],
		["Due Aug 4", { month: 8, day: 4 }],
		["Due Feb 4", { month: 2, day: 4 }],
		["Due Mar 4", { month: 3, day: 4 }],
		["Due Jan 4", { month: 1, day: 4 }],
	])("%s", (text, expected) => {
		expect(due(text)).toEqual(expected);
	});

	it("is none when there is no date, an impossible date or a date with no label", () => {
		expect(due("Thanks!")).toBeUndefined();
		expect(due("Due Feb 30")).toBeUndefined();
		expect(due("Due 13/40/2026")).toBeUndefined();
		expect(due("Due Feb 29, 2027")).toBeUndefined();
		expect(due("Due 0/5")).toBeUndefined();
		expect(due("Due Dec 0")).toBeUndefined();
		expect(due("Your statement is dated Dec 15")).toBeUndefined();
		expect(due("Due to the holiday")).toBeUndefined();
	});

	it("is none (not a guess) when two different dates are named", () => {
		expect(due("Due Dec 15. Pay by Dec 20.")).toBeUndefined();
		expect(due("Due Dec 15 2026 or due Dec 15 2027")).toBeUndefined();
		expect(due("Due Dec 15. Autopay will be drawn on Nov 15.")).toBeUndefined();
	});

	it("takes the same day said twice, keeping the year when one has it", () => {
		expect(due("Due Dec 15. Pay by 12/15/2026.")).toEqual({ month: 12, day: 15, year: 2026 });
		expect(due("Due Dec 15, 2026. Pay by 12/15.")).toEqual({ month: 12, day: 15, year: 2026 });
		expect(due("Due Dec 15. Pay by 12/15.")).toEqual({ month: 12, day: 15 });
	});

	it("keeps the amount when the date can't be read", () => {
		expect(parseBillEmail("Total due: $84.12")).toEqual({ ok: true, amountCents: 8_412 });
	});
});

describe("text helpers", () => {
	it("htmlToText drops scripts, styles and comments, and decodes the usual entities", () => {
		const out = htmlToText(
			"<script>x</script>A<!-- c -->&amp;&lt;&gt;&quot;&apos;&#65;&#x42;&dollar;&bogus;&#1114112;&#xD800;",
		);
		expect(out.replace(/\s+/g, " ").trim()).toBe("A &<>\"'AB$&bogus;&#1114112;&#xD800;");
		expect(htmlToText("<STYLE>a</STYLE>b")).toBe(" b");
	});

	it("billText collapses white space and quote marks", () => {
		expect(billText("  a\n>  b\n> > c\td ")).toBe("a b c d");
		expect(billText(undefined, undefined)).toBe("");
		expect(billText("", "<p>x</p>")).toBe("x");
	});

	it("billWords lowers case, reads & as and, and drops marks", () => {
		expect(billWords("Cobweb Power & Light, Inc.")).toBe("cobweb power and light inc");
		expect(billWords("COBWEB-POWER*AUTOPAY")).toBe("cobweb power autopay");
	});
});

describe("billNeedsCheck (the threshold)", () => {
	it("is a check only when more than 50% AND more than $100.00 away", () => {
		expect(BILL_CHECK_MIN_CENTS).toBe(10_000);
		// $300 -> $460: $160 away (> $100) and 53% (> 50%): check.
		expect(billNeedsCheck(46_000, 30_000)).toBe(true);
		// $100 -> $160: 60% but only $60: write.
		expect(billNeedsCheck(16_000, 10_000)).toBe(false);
		// $1000 -> $1200: $200 but 20%: write.
		expect(billNeedsCheck(120_000, 100_000)).toBe(false);
	});

	it("exactly 50% or exactly $100.00 is still a write (both are strict)", () => {
		expect(billNeedsCheck(45_000, 30_000)).toBe(false);
		expect(billNeedsCheck(45_001, 30_000)).toBe(true);
		expect(billNeedsCheck(21_000, 11_000)).toBe(false); // exactly $100 away, 90%
		expect(billNeedsCheck(21_001, 11_000)).toBe(true);
	});

	it("works for a lower bill and for signed figures", () => {
		expect(billNeedsCheck(10_000, 40_000)).toBe(true);
		expect(billNeedsCheck(-46_000, -30_000)).toBe(true);
		expect(billNeedsCheck(46_000, -30_000)).toBe(true);
		expect(billNeedsCheck(-20_000, -30_000)).toBe(false);
	});

	it("an expected 0 leaves only the dollars to decide", () => {
		expect(billNeedsCheck(10_000, 0)).toBe(false);
		expect(billNeedsCheck(10_001, 0)).toBe(true);
	});
});

describe("resolveDue", () => {
	it("keeps a given year", () => {
		expect(resolveDue({ month: 12, day: 15, year: 2030 }, d("2026-12-01"))).toBe("2030-12-15");
	});

	it("picks the year that lands nearest to today", () => {
		expect(resolveDue({ month: 1, day: 3 }, d("2026-12-20"))).toBe("2027-01-03");
		expect(resolveDue({ month: 12, day: 28 }, d("2027-01-02"))).toBe("2026-12-28");
		expect(resolveDue({ month: 6, day: 15 }, d("2026-06-01"))).toBe("2026-06-15");
	});

	it("is none for a day that doesn't exist in any near year", () => {
		expect(resolveDue({ month: 2, day: 30 }, d("2026-02-01"))).toBeUndefined();
	});
});

const item = (over: Partial<BillItem> & Pick<BillItem, "id" | "names">): BillItem => ({
	amountCents: -8_000,
	day: 15,
	unit: "month",
	paycheck: false,
	...over,
});
const power = item({ id: "r-power", names: ["Cobweb Power & Light"], lastActualCents: -8_412 });
const water = item({ id: "r-water", names: ["Crypt Water Works"], day: 3, amountCents: -4_000 });
const today = d("2026-12-10");
const base = { amountCents: 8_900, due: { month: 12, day: 15 }, today };

describe("matchBill", () => {
	it("matches by vendor name and says set for a normal bill", () => {
		expect(
			matchBill({ ...base, haystack: "Fwd: Your Cobweb Power and Light bill", items: [power, water] }),
		).toEqual({
			kind: "match",
			itemId: "r-power",
			month: "2026-12",
			due: "2026-12-15",
			expectedCents: 8_412,
			verdict: "set",
		});
	});

	it("matches on any of the item's other names", () => {
		const aliased = item({ id: "r-a", names: ["Power bill", "CWPL autopay"] });
		const hit = matchBill({ ...base, haystack: "from cwpl autopay", items: [aliased] });
		expect(hit.kind).toBe("match");
	});

	it("uses the item's own amount when there is no last actual", () => {
		const plain = item({ id: "r-plain", names: ["Cobweb Power & Light"] });
		const hit = matchBill({ ...base, haystack: "cobweb power and light", items: [plain] });
		expect(hit).toMatchObject({ kind: "match", expectedCents: 8_000 });
	});

	it("finds nothing for a vendor it doesn't know, a short name, or a partial word", () => {
		expect(matchBill({ ...base, haystack: "Ghoulflix", items: [power] })).toEqual({ kind: "none" });
		expect(matchBill({ ...base, haystack: "gas bill", items: [item({ id: "g", names: ["Gas"] })] })).toEqual({
			kind: "none",
		});
		expect(matchBill({ ...base, haystack: "cobwebs power and lights", items: [power] })).toEqual({
			kind: "none",
		});
		expect(matchBill({ ...base, haystack: "anything", items: [] })).toEqual({ kind: "none" });
		expect(
			matchBill({ ...base, haystack: "cobweb power and light", items: [item({ id: "x", names: ["abc"] })] }),
		).toEqual({
			kind: "none",
		});
	});

	it("a name of three letters matches as a whole word, like a utility called LES", () => {
		const les = item({ id: "les", names: ["LES"], day: 15 });
		const hit = matchBill({
			...base,
			haystack: "Fwd: LES bill\nLES amount due $84.12 due Dec 15",
			items: [les],
		});
		expect(hit).toMatchObject({ kind: "match", itemId: "les" });
		// Whole words only: never inside another word.
		for (const hay of ["unless you pay", "lessons learned", "bles", "lesson les2", "alles"]) {
			expect(matchBill({ ...base, haystack: hay, items: [les] })).toEqual({ kind: "none" });
		}
		// The same gates as any name: no readable date is a check, not a write.
		expect(matchBill({ ...base, haystack: "les bill", due: undefined, items: [les] })).toMatchObject({
			kind: "match",
			verdict: { check: "no-date" },
		});
		// Spaces are not letters: "a b" is two letters.
		expect(matchBill({ ...base, haystack: "a b", items: [item({ id: "ab", names: ["A B"] })] })).toEqual({
			kind: "none",
		});
	});

	it("a name of two letters never matches", () => {
		expect(matchBill({ ...base, haystack: "ge bill", items: [item({ id: "ge", names: ["GE"] })] })).toEqual({
			kind: "none",
		});
	});

	it("a three-letter name needs exactly one candidate, else it is ambiguous", () => {
		const a = item({ id: "a", names: ["LES"], day: 15 });
		const b = item({ id: "b", names: ["Les water"], day: 15 });
		expect(matchBill({ ...base, haystack: "les water bill, les", items: [a, b] })).toEqual({
			kind: "ambiguous",
		});
	});

	it("common three-letter words never match by themselves", () => {
		for (const word of BILL_STOP_NAMES) {
			expect(word.length).toBeLessThanOrEqual(3);
			const hay = `please pay the ${word} now`;
			expect(matchBill({ ...base, haystack: hay, items: [item({ id: "s", names: [word] })] })).toEqual({
				kind: "none",
			});
			expect(
				matchBill({ ...base, haystack: hay, items: [item({ id: "s", names: [word.toUpperCase()] })] }),
			).toEqual({ kind: "none" });
		}
		// ... but inside a longer name they are just words.
		expect(
			matchBill({ ...base, haystack: "the gas co bill", items: [item({ id: "g", names: ["The Gas Co"] })] })
				.kind,
		).toBe("match");
	});

	it("a name of exactly four letters can match", () => {
		expect(
			matchBill({ ...base, haystack: "your pegs bill", items: [item({ id: "p", names: ["Pegs"] })] }).kind,
		).toBe("match");
	});

	it("only money-out monthly or yearly non-paycheck items are candidates", () => {
		const hay = "cobweb power and light";
		expect(matchBill({ ...base, haystack: hay, items: [{ ...power, amountCents: 8_000 }] })).toEqual({
			kind: "none",
		});
		expect(matchBill({ ...base, haystack: hay, items: [{ ...power, unit: "week" }] })).toEqual({
			kind: "none",
		});
		expect(matchBill({ ...base, haystack: hay, items: [{ ...power, paycheck: true }] })).toEqual({
			kind: "none",
		});
		expect(matchBill({ ...base, haystack: hay, items: [{ ...power, unit: "year" }] }).kind).toBe("match");
	});

	describe("two items of one vendor", () => {
		const electric = item({ id: "e", names: ["Cobweb Power"], day: 15, lastActualCents: -8_400 });
		const gas = item({ id: "g", names: ["Cobweb Power"], day: 2, lastActualCents: -3_000 });
		const hay = "cobweb power statement";

		it("is picked apart by the date", () => {
			expect(matchBill({ ...base, haystack: hay, items: [electric, gas] })).toMatchObject({ itemId: "e" });
			expect(
				matchBill({
					...base,
					due: { month: 12, day: 2 },
					amountCents: 3_100,
					haystack: hay,
					items: [electric, gas],
				}),
			).toMatchObject({ itemId: "g" });
		});

		it("is picked apart by the amount when the date can't tell", () => {
			const a = { ...electric, day: 15 };
			const b = { ...gas, day: 15 };
			expect(matchBill({ ...base, amountCents: 3_100, haystack: hay, items: [a, b] })).toMatchObject({
				itemId: "g",
			});
			expect(matchBill({ ...base, amountCents: 8_500, haystack: hay, items: [a, b] })).toMatchObject({
				itemId: "e",
			});
		});

		it("is picked apart by the amount when the email names no date", () => {
			expect(
				matchBill({ ...base, due: undefined, amountCents: 3_100, haystack: hay, items: [electric, gas] }),
			).toMatchObject({ itemId: "g", verdict: { check: "no-date" } });
		});

		it("is ambiguous when both fit, or neither", () => {
			const a = { ...electric, day: 15, lastActualCents: -8_400 };
			const b = { ...gas, day: 15, lastActualCents: -8_600 };
			expect(matchBill({ ...base, haystack: hay, items: [a, b] })).toEqual({ kind: "ambiguous" });
			expect(matchBill({ ...base, amountCents: 50_000, haystack: hay, items: [electric, gas] })).toEqual({
				kind: "ambiguous",
			});
			expect(
				matchBill({ ...base, due: { month: 12, day: 28 }, haystack: hay, items: [electric, gas] }),
			).toEqual({
				kind: "ambiguous",
			});
		});

		it("an item with no day can't be picked by date", () => {
			const noDay = { ...electric, day: undefined };
			expect(matchBill({ ...base, haystack: hay, items: [noDay, gas] })).toEqual({ kind: "ambiguous" });
		});

		it("the date window is 5 days, inclusive", () => {
			const near = { ...electric, day: 10 };
			const far = { ...gas, day: 9, lastActualCents: -8_400 };
			expect(matchBill({ ...base, haystack: hay, items: [near, far] })).toMatchObject({ itemId: "e" });
		});

		it("the amount window is 50% of what it usually costs, inclusive", () => {
			const a = { ...electric, lastActualCents: -10_000 };
			const b = { ...gas, day: 15, lastActualCents: -40_000 };
			expect(matchBill({ ...base, amountCents: 15_000, haystack: hay, items: [a, b] })).toMatchObject({
				itemId: "e",
			});
			expect(matchBill({ ...base, amountCents: 15_001, haystack: hay, items: [a, b] })).toEqual({
				kind: "ambiguous",
			});
		});
	});

	describe("the one candidate is confirmed by date and amount", () => {
		const hay = "cobweb power and light";
		it("a missing date is a check, with no month to write", () => {
			expect(matchBill({ ...base, due: undefined, haystack: hay, items: [power] })).toMatchObject({
				kind: "match",
				month: "",
				due: undefined,
				verdict: { check: "no-date" },
			});
		});

		it("a date impossible in every near year is also no date", () => {
			expect(matchBill({ ...base, due: { month: 2, day: 30 }, haystack: hay, items: [power] })).toMatchObject(
				{
					verdict: { check: "no-date" },
				},
			);
		});

		it("a date more than 10 days from the item's day is a check; 10 exactly is fine", () => {
			expect(
				matchBill({ ...base, due: { month: 12, day: 25 }, haystack: hay, items: [power] }),
			).toMatchObject({
				verdict: "set",
			});
			expect(
				matchBill({ ...base, due: { month: 12, day: 26 }, haystack: hay, items: [power] }),
			).toMatchObject({
				verdict: { check: "date-far" },
			});
			expect(matchBill({ ...base, due: { month: 12, day: 5 }, haystack: hay, items: [power] })).toMatchObject(
				{
					verdict: "set",
				},
			);
			expect(matchBill({ ...base, due: { month: 12, day: 4 }, haystack: hay, items: [power] })).toMatchObject(
				{
					verdict: { check: "date-far" },
				},
			);
		});

		it("an item with no day (weekly-style) can't confirm a date", () => {
			expect(matchBill({ ...base, haystack: hay, items: [{ ...power, day: undefined }] })).toMatchObject({
				verdict: { check: "date-far" },
			});
		});

		it("the last day of the month and a day past the month's end", () => {
			const last = { ...power, day: "last" as const };
			expect(
				matchBill({
					...base,
					due: { month: 2, day: 28 },
					today: d("2027-02-10"),
					haystack: hay,
					items: [last],
				}),
			).toMatchObject({
				verdict: "set",
			});
			expect(
				matchBill({
					...base,
					due: { month: 2, day: 17 },
					today: d("2027-02-10"),
					haystack: hay,
					items: [last],
				}),
			).toMatchObject({
				verdict: { check: "date-far" },
			});
			const thirty = { ...power, day: 31 };
			expect(
				matchBill({
					...base,
					due: { month: 2, day: 28 },
					today: d("2027-02-10"),
					haystack: hay,
					items: [thirty],
				}),
			).toMatchObject({
				verdict: "set",
			});
			expect(
				matchBill({
					...base,
					due: { month: 2, day: 29 },
					today: d("2028-02-10"),
					haystack: hay,
					items: [last],
				}),
			).toMatchObject({
				verdict: "set",
			});
			expect(
				matchBill({
					...base,
					due: { month: 2, day: 19 },
					today: d("2028-02-10"),
					haystack: hay,
					items: [last],
				}),
			).toMatchObject({
				verdict: "set",
			});
			expect(
				matchBill({
					...base,
					due: { month: 2, day: 19 },
					today: d("2028-02-10"),
					haystack: hay,
					items: [{ ...power, day: 31 }],
				}),
			).toMatchObject({
				verdict: "set",
			});
			expect(
				matchBill({
					...base,
					due: { month: 4, day: 30 },
					today: d("2027-04-10"),
					haystack: hay,
					items: [last],
				}),
			).toMatchObject({
				verdict: "set",
			});
			expect(
				matchBill({
					...base,
					due: { month: 4, day: 19 },
					today: d("2027-04-10"),
					haystack: hay,
					items: [last],
				}),
			).toMatchObject({
				verdict: { check: "date-far" },
			});
		});

		it("a big change is a check; a small one is set", () => {
			expect(matchBill({ ...base, amountCents: 20_000, haystack: hay, items: [power] })).toMatchObject({
				verdict: { check: "big-change" },
			});
			expect(matchBill({ ...base, amountCents: 8_000, haystack: hay, items: [power] })).toMatchObject({
				verdict: "set",
			});
		});

		it("the month is the due date's month, across a year end", () => {
			expect(
				matchBill({
					...base,
					due: { month: 1, day: 5 },
					today: d("2026-12-28"),
					haystack: hay,
					items: [{ ...power, day: 5 }],
				}),
			).toMatchObject({ month: "2027-01", due: "2027-01-05" });
		});
	});
});

describe("the lines the household reads", () => {
	it("says what was set, with the month and the amount as a size", () => {
		expect(billSetLine("Cobweb Power & Light", "2026-12", -8_412)).toBe(
			"Set Cobweb Power & Light for December 2026 to $84.12 (from your email). To undo, put that month's line back to its usual amount on the Lynx Ledger.",
		);
	});

	it("says what to check and why", () => {
		expect(billCheckLine("Cobweb Power & Light", "2026-12", 46_000, 30_000, "big-change")).toBe(
			"Check this bill: Cobweb Power & Light for December 2026 looks like $460.00 (usually about $300.00), but that is much more or less than usual. Nothing was changed. If it is right, set it on the Lynx Ledger.",
		);
		expect(billCheckLine("Water", undefined, 4_000, 4_000, "no-date")).toContain(
			"Check this bill: Water looks like $40.00",
		);
		expect(billCheckLine("Water", "", 4_000, 4_000, "no-date")).not.toContain(" for ");
		expect(billCheckLine("Water", "2026-12", 4_000, 4_000, "date-far")).toContain(
			"far from this bill's usual day",
		);
		expect(billCheckLine("Water", "2026-12", 4_000, 4_000, "no-date")).toContain("one due date");
	});

	it("says a proposal was only noted", () => {
		expect(billProposedLine("Water", "2027-01", -4_000)).toContain("Found Water for January 2027 at $40.00");
		expect(billMonthWords("2026-13")).toBe("2026-13 2026");
	});

	it.each([
		["none", "isn't open on the Lynx Ledger"],
		["many", "more than one of its dates"],
		["same", "already has that amount"],
		["refused", "couldn't set that month"],
	] as const)("says why a month was not set: %s", (why, words) => {
		const line = billProposedLine("Water", "2027-01", -4_000, why);
		expect(line).toContain(words);
		expect(line).toContain("nothing was changed");
	});
});

describe("the unmatched lines say what was looked for, never the email's words", () => {
	it("a name it could not find: the amount, how many bills were compared, and what to do", () => {
		expect(billUnmatchedLine(12_886, "none", 6)).toBe(
			"Couldn't match this bill ($128.86) to a recurring bill, so nothing was changed. I compared it with 6 monthly or yearly bills on your Recurring list. I look for the vendor's name (at least 3 letters) from that list in the email's subject and body. Rename the item, or add the vendor's wording as an alias.",
		);
	});

	it("one bill is singular, none says so, and a credit-sized figure shows as a size", () => {
		expect(billUnmatchedLine(5_000, "none", 1)).toContain("compared it with 1 monthly or yearly bill on");
		expect(billUnmatchedLine(5_000, "none", 0)).toContain("I found no monthly or yearly bills");
		expect(billUnmatchedLine(5_000, "none", 0)).not.toContain("compared it with");
		expect(billUnmatchedLine(-5_000, "none", 2)).toContain("($50.00)");
	});

	it("more than one fit: says so and asks for more specific names", () => {
		expect(billUnmatchedLine(12_886, "ambiguous", 6)).toBe(
			"This bill ($128.86) fits more than one of your recurring bills, so nothing was changed. Make the names more specific, or set it on the Lynx Ledger.",
		);
	});

	it("counts only the items a bill can be (monthly or yearly, money out, not a paycheck)", () => {
		const base = {
			id: "a",
			names: ["Water"],
			amountCents: -4_000,
			day: 1,
			unit: "month",
			paycheck: false,
		} as const;
		expect(
			countBillCandidates([
				base,
				{ ...base, id: "b", unit: "year" },
				{ ...base, id: "c", unit: "week" },
				{ ...base, id: "d", amountCents: 4_000 },
				{ ...base, id: "e", amountCents: 0 },
				{ ...base, id: "f", paycheck: true },
			]),
		).toBe(2);
		expect(countBillCandidates([])).toBe(0);
	});
});

describe("parseBillEmail: credits and negative figures are never owed", () => {
	test.each([
		"Amount due: -$50.00",
		"Amount due: −$50.00",
		"Balance due -$50.00",
		"Amount due: ($50.00)",
		"Total due ($50.00)",
		"Amount due: $50.00 CR",
		"Amount due: $50.00CR",
		"Amount due $50.00 cr.",
		"Balance due: $50.00 credit",
		"Amount due: $50.00 Credit balance",
	])("%s gives no result", (text) => {
		expect(amount(text)).toBe("no-amount");
	});

	test("a credit next to a real bill makes it ambiguous, never the real amount alone", () => {
		expect(amount("Amount due: $84.12. Balance due: -$20.00")).toBe("ambiguous-amount");
		expect(amount("Amount due: $84.12. Payment of $20.00 CR")).toBe("ambiguous-amount");
		expect(amount("Amount due: $84.12. Balance due: $20.00 credit")).toBe("ambiguous-amount");
		expect(amount("Amount due: $84.12. Balance due: \u2212$20.00")).toBe("ambiguous-amount");
	});

	test("a dash used as a separator is still fine", () => {
		expect(amount("Amount due - $84.12")).toBe(8_412);
		expect(amount("Amount due: $84.12 (autopay)")).toBe(8_412);
	});
});

describe("parseBillEmail: numeric dates are US month/day", () => {
	const due = (text: string) => {
		const r = parseBillEmail(`Amount due $10.00. ${text}`);
		return r.ok ? r.due : "unread";
	};
	test.each([
		["Due 03/04/2026", { month: 3, day: 4, year: 2026 }],
		["Due 03/04", { month: 3, day: 4 }],
		["Due 3/4/26", { month: 3, day: 4, year: 2026 }],
		["Pay by 12/11/2026", { month: 12, day: 11, year: 2026 }],
		["Due 01/12", { month: 1, day: 12 }],
		[
			"Your payment of $10.00 for account 0000 is due on 02/05/2027. Autopay follows.",
			{ month: 2, day: 5, year: 2027 },
		],
		["Due 03/13/2026", { month: 3, day: 13, year: 2026 }],
		["Due 13/03/2026", undefined],
		["Due 31/12/2026", undefined],
		["Due 12/15", { month: 12, day: 15 }],
		["Due 03/03/2026", { month: 3, day: 3, year: 2026 }],
		["Due 2026-03-04", { month: 3, day: 4, year: 2026 }],
		["Due Mar 4, 2026", { month: 3, day: 4, year: 2026 }],
		["Due 02/30/2026", undefined],
	])("%s", (text, expected) => {
		expect(due(text)).toEqual(expected);
	});
	test("a slash date and the same day spelled out are one date", () => {
		expect(due("Due 03/04/2026. Pay by Mar 4, 2026.")).toEqual({ month: 3, day: 4, year: 2026 });
	});
	test("a slash date and a different day spelled out are no date", () => {
		expect(due("Due 03/04/2026. Pay by Apr 3, 2026.")).toBeUndefined();
	});
});

describe("hostile input finishes fast (the Worker's CPU limit cannot be caught)", () => {
	const fast = (run: () => unknown, ms = 400) => {
		const start = performance.now();
		run();
		expect(performance.now() - start).toBeLessThan(ms);
	};
	test("htmlToText on unclosed tags, scripts and comments", () => {
		fast(() => htmlToText("<script ".repeat(30_000)));
		fast(() => htmlToText("<style ".repeat(30_000)));
		fast(() => htmlToText("<!-- ".repeat(100_000)));
		fast(() => htmlToText("<a ".repeat(300_000)));
		fast(() => htmlToText(`<${"a".repeat(1_000_000)}`));
		fast(() => htmlToText("&".repeat(1_000_000)));
		fast(() => htmlToText(`&${"a".repeat(1_000_000)}`));
	});
	test("a megabyte of each is read in bounded time", () => {
		for (const piece of [
			"<script ",
			"<!-- ",
			"<b ",
			"<",
			"&#x",
			"amount due ",
			"payment of $1 ",
			"due 1/1 ",
			"> ",
		]) {
			const big = piece.repeat(Math.ceil(1_048_576 / piece.length));
			fast(() => parseBillEmail(undefined, big));
			fast(() => parseBillEmail(big));
		}
	});
	test("the text read is capped", () => {
		expect(BILL_MAX_TEXT_CHARS).toBe(100_000);
		const tail = "x".repeat(BILL_MAX_TEXT_CHARS);
		expect(parseBillEmail(`${tail} Amount due: $84.12`).ok).toBe(false);
		expect(billText(`${tail}${tail}`).length).toBeLessThanOrEqual(BILL_MAX_TEXT_CHARS);
		expect(billText(undefined, `<p>${tail}</p><p>Amount due: $84.12</p>`)).not.toContain("84.12");
	});
});

describe("htmlToText keeps behaving", () => {
	test.each([
		["<p>Amount due: <b>$84.12</b></p>", " Amount due:  $84.12  "],
		["a<script>x<1</script>b", "a b"],
		["a<STYLE type=x>p{}</Style >b", "a b"],
		["a<!-- <b>no</b> -->b", "a b"],
		["a<scripty>b</scripty>", "a b "],
		["1 < 2 and 3 > 2", "1   2"],
		["x < y", "x < y"],
		[`a<a href="${"h".repeat(1500)}">b</a>`, "a b "],
		[`a<a href="${"h".repeat(2500)}">b`, `a<a href="${"h".repeat(2500)}"> b`.replace("> b", ">b")],
		["a&amp;b &#36;5 &#x24;6", "a&b $5 $6"],
		["a<script>never closed", "a "],
		["a<!-- never closed", "a "],
	])("%s", (html, text) => {
		expect(htmlToText(html)).toBe(text);
	});
});
