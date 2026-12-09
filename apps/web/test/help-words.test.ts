import { partnerHelp, type PartnerHelp, type PartnerSnapshot } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import {
	answerMeanings,
	breaksWords,
	buttonMeanings,
	emergencyWords,
	helpWords,
	linkWords,
	loadWords,
	factsOf,
	helpSections,
	upperFirst,
	whoToAsk,
	type Contact,
	type Facts,
} from "../src/pages/help/help-words.ts";

const APP = "Sample App";
const CONTACTS: readonly Contact[] = ["link", "copy", "none", "self"];

/** Every combination the pages can say: who is looking, how they reach the admin, and the admin's name (or none). */
function allFacts(admin: string): Facts[] {
	return (["member", "admin"] as const).flatMap((role) =>
		CONTACTS.filter((c) => (c === "self") === (role === "admin")).map((contact) => ({
			admin,
			app: APP,
			role,
			contact,
		})),
	);
}
/** Every string in a value, except the machine words (ids, tones, icons, addresses). */
function strings(value: unknown): string[] {
	if (typeof value === "string") return [value];
	if (Array.isArray(value)) return value.flatMap(strings);
	if (typeof value === "object" && value !== null) {
		return Object.entries(value).flatMap(([key, v]) =>
			["id", "tone", "icon", "backHref"].includes(key) ? [] : strings(v),
		);
	}
	return [];
}

function everyLine(admin: string): string[] {
	const facts = allFacts(admin);
	return [
		...facts.flatMap((f) =>
			strings([answerMeanings(f), helpWords(f), helpSections(f), emergencyWords(f), breaksWords(f)]),
		),
		...strings(buttonMeanings()),
		...strings([linkWords(), loadWords(admin)]),
	];
}

/** Words that may start with a capital in the middle of a sentence: the app's own button and answer words. */
const ALLOWED = new Set([
	"Yes",
	"No",
	"Unknown",
	"Venmo",
	"Text",
	"Undo",
	"Updated",
	"Emergency",
	"Help",
	"Check",
	"Add",
	"Log",
	"Move",
	"Ask",
	"Over",
	"Can",
	"I",
	"Needs",
	"Already",
	"Numbers",
	"Not",
	"Save",
	"Copy",
	"Message",
	"Recently",
	"Added",
	"iPhone",
	"From",
	"To",
	"Sample",
	"App",
	"Bank",
	"Example",
]);

const sentences = (line: string): string[] => line.split(/(?<=[.?]["\u201D]?)\s+/);

describe("the Help and Emergency words", () => {
	for (const admin of ["Gomez", "the admin"]) {
		describe(`for "${admin}"`, () => {
			const lines = everyLine(admin);
			const nameWords = new Set(admin.split(" ").map((w) => w.replace(/\W/g, "")));

			it("covers a lot (so the rules below are not passing on nothing)", () => {
				expect(lines.length).toBeGreaterThan(150);
			});

			it("holds no digits, so no amount, phone number or date can be in it", () => {
				for (const line of lines) expect(line).not.toMatch(/\d/);
			});

			it("holds no exclamation marks, emoji, links, addresses or product names", () => {
				for (const line of lines) {
					expect(line).not.toMatch(/[!@]|\p{Extended_Pictographic}/u);
					expect(line).not.toMatch(/https?:|sms:|tel:|mailto:|www\.|\.com|password manager|1password/i);
				}
			});

			it("is short sentences: none runs past 25 words", () => {
				for (const line of lines) {
					for (const sentence of sentences(line)) {
						expect(sentence.split(/\s+/).length, sentence).toBeLessThanOrEqual(25);
					}
				}
			});

			it("starts every line with a capital, never the lower-case 'the admin'", () => {
				for (const line of lines) expect(line).toMatch(/^[A-Z]/);
			});

			it("has no capitalised word in the middle of a sentence unless it is one of the app's own words or a name given", () => {
				for (const line of lines) {
					for (const sentence of sentences(line)) {
						const words = sentence.split(/\s+/).slice(1);
						for (const raw of words) {
							const word = raw.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, "");
							if (!/^[A-Z]/.test(word)) continue;
							expect(ALLOWED.has(word) || nameWords.has(word), `"${word}" in "${sentence}"`).toBe(true);
						}
					}
				}
			});
		});
	}

	it("uses the admin's name wherever it points to them, and no other name", () => {
		const member: Facts = { admin: "Ada", app: APP, role: "member", contact: "link" };
		const ask = answerMeanings(member).find((a) => a.id === "ask");
		expect(ask?.heading).toBe("Ask Ada");
		expect(ask?.body.join(" ")).toContain("Ask Ada first");
		expect(helpWords(member).outOfDate.body.join(" ")).toContain("Text Ada");
		expect(emergencyWords(member).intro).toContain("Ada cannot be reached");
		expect(everyLine("Ada").join(" ")).not.toMatch(/Gomez|Morticia/);
	});

	it("the answers are the ones the page gives, in the order a person meets them", () => {
		const f: Facts = { admin: "Ada", app: APP, role: "member", contact: "link" };
		expect(answerMeanings(f).map((a) => a.heading)).toEqual([
			"Yes",
			"Ask Ada",
			"No",
			"Unknown",
			"Over the envelope",
		]);
	});

	it("each answer has the same colour and icon as the page's own answer card", () => {
		const f: Facts = { admin: "Ada", app: APP, role: "member", contact: "link" };
		expect(answerMeanings(f).map((a) => [a.id, a.tone, a.icon])).toEqual([
			["yes", "good", "check"],
			["ask", "tight", "alert"],
			["no", "bad", "cross"],
			["unknown", "neutral", "question"],
			["over", "tight", "alert"],
		]);
	});

	it("Ask says what the app says: only the mortgage pot or old numbers make it", () => {
		const f: Facts = { admin: "Ada", app: APP, role: "member", contact: "link" };
		const ask = answerMeanings(f).find((a) => a.id === "ask");
		expect(ask?.body[0]).toBe(
			"It would only work with money from the mortgage pot, or the numbers are old. Do not buy it yet.",
		);
	});

	it("the buttons explained are the page's own: Check, Add it, Log it anyway, Undo, Move money", () => {
		expect(buttonMeanings().map((b) => b.term)).toEqual([
			"Check",
			"Add it",
			"Log it anyway",
			"Undo",
			"Move money",
		]);
		const log = buttonMeanings().find((b) => b.term === "Log it anyway");
		expect(log?.meaning.join(" ")).toContain("after you press Add it on a No");
		const move = buttonMeanings().find((b) => b.term === "Move money");
		expect(move?.meaning.join(" ")).toContain("if the numbers are fresh");
	});

	it("out of date: says what stops while the notice is on (no offers, no moves), that Add it still saves, and that the notice is amber", () => {
		const f: Facts = { admin: "Ada", app: APP, role: "member", contact: "link" };
		const text = helpWords(f).outOfDate.body.join(" ");
		expect(text).toContain("no offer to take money from another envelope");
		expect(text).toContain("Move money does not work either");
		expect(text).toContain("Add it still saves what you buy");
		expect(text).toContain("amber notice");
		expect(text).not.toMatch(/yellow/i);
	});

	it("out of date: the last line says Text only where there is a Text link, else Ask", () => {
		const last = (contact: Contact) =>
			helpWords({ admin: "Ada", app: APP, role: "member", contact }).outOfDate.body.at(-1);
		expect(last("link")).toBe("Text Ada and wait for the numbers to catch up.");
		expect(last("copy")).toBe("Ask Ada and wait for the numbers to catch up.");
		expect(last("none")).toBe("Ask Ada and wait for the numbers to catch up.");
	});

	it("'If it breaks', step 3: the admin looks at the dashboard's Bank line and waits for the next pull, with no Updated line named", () => {
		const step = breaksWords({ admin: "Ada", app: APP, role: "admin", contact: "self" }).steps.find(
			(s) => s.id === "updated",
		);
		expect(step?.title).toBe("Look at the Bank line.");
		expect(step?.body).toContain("It is on your dashboard");
		expect(step?.body).toContain("Wait for the next bank pull.");
		expect(step?.body).not.toContain("Ask Ada");
		expect(`${step?.title ?? ""} ${step?.body ?? ""}`).not.toContain("Updated");
	});

	it("'If it breaks', step 3, for a member: the quoted page name sits mid-sentence, so no sentence runs on after the closing quote", () => {
		const step = breaksWords({ admin: "Ada", app: APP, role: "member", contact: "link" }).steps.find(
			(s) => s.id === "updated",
		);
		expect(step?.body).toBe(
			"On the “Can I spend this?” page, find it near the top. If it shows an old day, or says Not updated yet, the numbers are old. Ask Ada before you spend.",
		);
		expect(step?.body).not.toMatch(/\u201D\s+[A-Z]/);
	});

	it("Emergency, for a member: try the admin, the vault (if the household has one), the plan (if written), a fallback, then do not guess", () => {
		const f: Facts = { admin: "Ada", app: APP, role: "member", contact: "link" };
		const { items } = emergencyWords(f).steps;
		expect(items).toHaveLength(5);
		expect(items[0]).toContain("Try Ada again");
		expect(items[1]).toContain("If your household has one, open the household emergency password vault");
		expect(items[2]).toContain("household emergency plan, if the household has written one");
		expect(items[3]).toContain("If there is no vault or no plan, keep trying Ada");
		expect(items[4]).toContain("Do not guess");
		expect(items[4]).toContain(`${APP} looks wrong`);
		expect(items[4]).toContain("bank");
	});

	it("Emergency: a household with no vault or plan is never left at a dead end, and the fallback touches no money", () => {
		const member = emergencyWords({ admin: "Ada", app: APP, role: "member", contact: "link" }).steps.items;
		const fallback = member.find((item) => item.startsWith("If there is no vault"));
		expect(fallback).toBe(
			"If there is no vault or no plan, keep trying Ada. Until you reach Ada, do not spend from an envelope that says Ask.",
		);
		const admin = emergencyWords({ admin: "Ada", app: APP, role: "admin", contact: "self" }).steps.items;
		const adminFallback = admin.find((item) => item.startsWith("If there is no vault"));
		expect(adminFallback).toContain("write down what you see");
		expect(adminFallback).toContain("Ask another person in the household");
		// Nothing in a fallback says to move, pay or spend money.
		expect(adminFallback).not.toMatch(/\b(move|pay|spend)\b/i);
	});

	it("Emergency: says it is not for life or safety emergencies, in the intro and in 'why the vault', without a digit", () => {
		for (const role of ["member", "admin"] as const) {
			const f: Facts = { admin: "Ada", app: APP, role, contact: role === "admin" ? "self" : "link" };
			const words = emergencyWords(f);
			expect(words.safety).toBe(
				"This page is for money and app trouble. If someone is in danger, call your local emergency number first.",
			);
			expect(words.why.body.join(" ")).toContain(
				"If someone is hurt or in danger, call your local emergency number. Do not look for the vault first.",
			);
			expect(`${words.safety} ${words.why.body.join(" ")}`).not.toMatch(/\d/);
		}
	});

	it("Emergency, for the admin: no 'try the admin again', and its own intro and heading", () => {
		const f: Facts = { admin: "Ada", app: APP, role: "admin", contact: "self" };
		const words = emergencyWords(f);
		expect(words.steps.items).toHaveLength(4);
		expect(words.steps.items.join(" ")).not.toContain("Try Ada");
		expect(words.steps.items[0]).toContain("household emergency password vault");
		expect(words.intro).toContain("you need the household emergency plan");
		expect(words.steps.heading).toBe("If you need the household emergency plan");
		expect(words.intro).not.toContain("Ada");
	});

	it("the Emergency words only point to the vault: they name it as 'the household emergency password vault' and give no way in", () => {
		const f: Facts = { admin: "Ada", app: APP, role: "member", contact: "link" };
		const all = strings(emergencyWords(f)).join(" ");
		expect(all).toContain("household emergency password vault");
		expect(all).not.toMatch(/https?:|sms:|tel:|mailto:|@|\d/);
	});

	it("'If it breaks' has five steps in the same order for everyone; only the text, updated and plan steps differ by role", () => {
		const member = breaksWords({ admin: "Ada", app: APP, role: "member", contact: "link" }).steps;
		const admin = breaksWords({ admin: "Ada", app: APP, role: "admin", contact: "self" }).steps;
		expect(member.map((s) => s.id)).toEqual(["reload", "connection", "updated", "text", "plan"]);
		expect(admin.map((s) => s.id)).toEqual(member.map((s) => s.id));
		expect(member.find((s) => s.id === "text")?.title).toBe("Text Ada.");
		expect(admin.find((s) => s.id === "text")?.title).toBe("Check for a failed pull.");
		expect(member[0]).toEqual(admin[0]);
		expect(member[1]).toEqual(admin[1]);
	});

	it("'If it breaks', step 3: old numbers mean ask before you spend, and it never says a Yes can be trusted or not", () => {
		const member = breaksWords({ admin: "Ada", app: APP, role: "member", contact: "link" }).steps;
		const step = member.find((s) => s.id === "updated");
		expect(step?.body).toContain("the numbers are old. Ask Ada before you spend.");
		expect(step?.body).not.toContain("Yes");
	});

	it("'If it breaks' with no way to text: the step says Ask, and offers no text", () => {
		const steps = breaksWords({ admin: "Ada", app: APP, role: "member", contact: "none" }).steps;
		expect(steps.find((s) => s.id === "text")?.title).toBe("Ask Ada.");
	});

	it("who to ask depends on how the person can reach the admin, and never promises a button that isn't there", () => {
		const f = (contact: Contact, role: "admin" | "member" = "member"): Facts => ({
			admin: "Ada",
			app: APP,
			role,
			contact,
		});
		expect(whoToAsk(f("link")).join(" ")).toContain("On a phone, the Text button opens your messages");
		expect(whoToAsk(f("copy")).join(" ")).toContain("Copy the message and send it the way you usually do");
		expect(whoToAsk(f("copy")).join(" ")).not.toContain("button");
		expect(whoToAsk(f("none")).join(" ")).toContain("Ask in person, or by phone");
		expect(whoToAsk(f("none")).join(" ")).not.toContain("button");
		expect(whoToAsk(f("self", "admin")).join(" ")).toContain("You are the admin");
		expect(whoToAsk(f("self", "admin")).join(" ")).not.toContain("from their page");
	});

	it("the Ask answer's next step fits the contact: a text, a message to copy, nothing, or the admin's own decision", () => {
		const body = (contact: Contact, role: "admin" | "member" = "member") =>
			answerMeanings({ admin: "Ada", app: APP, role, contact })
				.find((a) => a.id === "ask")
				?.body.join(" ");
		expect(body("link")).toContain("The page can start a text for you");
		expect(body("copy")).toContain("The page gives you a message to copy");
		expect(body("none")).not.toMatch(/text|copy/i);
		expect(body("self", "admin")).toContain("the decision is yours");
	});

	it("the needs-a-note section is for members, and tells the admin where to look", () => {
		const member = helpWords({ admin: "Ada", app: APP, role: "member", contact: "link" }).needsNote.body;
		const admin = helpWords({ admin: "Ada", app: APP, role: "admin", contact: "self" }).needsNote.body;
		expect(member.join(" ")).toContain("Type what the payment was for and press Save");
		expect(admin.join(" ")).toContain("Members add the notes");
		expect(admin.join(" ")).toContain("dashboard");
	});

	it("has no back link: the page menu is the way between pages", () => {
		expect(Object.keys(linkWords()).sort()).toEqual(["emergency", "footerLabel", "help", "moreLabel"]);
	});

	it("the answer cards on Help are labelled as examples, and the section says so before the first one", () => {
		const { answers } = helpWords({ admin: "Ada", app: APP, role: "member", contact: "link" });
		expect(answers.exampleLabel).toBe("Example");
		expect(answers.intro).toBe(
			"These cards show what each answer looks like. They are examples, not an answer about a purchase.",
		);
	});

	it("the load error says what is still shown, with the fallback name", () => {
		const words = loadWords("the admin");
		expect(words.errorTitle).toBe("Couldn't read the admin's name");
		expect(words.errorMessage).toContain('"the admin"');
	});

	it("factsOf: who is looking and how they can reach the admin, from the page's facts", () => {
		const link = "sms:+15550100?&body=";
		const base: PartnerHelp = {
			admin: { id: "a", name: "Ada", known: true },
			viewer: { id: "m", name: "Mo", isAdmin: false },
		};
		const text = { label: "Text Ada", message: "Hi" };
		expect(factsOf({ ...base, textAdmin: { ...text, smsHref: link } }, APP)).toEqual({
			admin: "Ada",
			app: APP,
			role: "member",
			contact: "link",
		});
		expect(factsOf({ ...base, textAdmin: text }, APP).contact).toBe("copy");
		expect(factsOf(base, APP).contact).toBe("none");
		expect(factsOf({ ...base, viewer: { ...base.viewer, isAdmin: true } }, APP)).toMatchObject({
			role: "admin",
			contact: "self",
		});
		// Whatever the data holds, an admin has no one to text: no Text button is promised.
		expect(
			factsOf(
				{ ...base, viewer: { ...base.viewer, isAdmin: true }, textAdmin: { ...text, smsHref: link } },
				APP,
			),
		).toMatchObject({ role: "admin", contact: "self" });
	});

	it("factsOf agrees with core's partnerHelp for each kind of household", () => {
		const people: PartnerSnapshot["people"] = [
			{ id: "gomez", name: "Gomez", role: "admin", avatar: null },
			{ id: "morticia", name: "Morticia", role: "member", avatar: null },
		];
		const snapshot: PartnerSnapshot = {
			viewerId: "morticia",
			people,
			timeZone: "America/New_York",
			cushionCents: 0,
			adminSmsLink: ["sms:+1", "555", "0100", "?&body="].join(""),
			freshness: { mode: "live", lastLiveOkAt: 0, needsReauth: false },
			tagVocabulary: { envelopes: [], owners: [] },
			ledger: { openingCents: 0, entries: [], recurring: [], moves: [], setAside: [], envelopes: [] },
		};
		expect(factsOf(partnerHelp(snapshot), APP)).toMatchObject({
			admin: "Gomez",
			role: "member",
			contact: "link",
		});
		expect(factsOf(partnerHelp({ ...snapshot, viewerId: "gomez" }), APP)).toMatchObject({
			role: "admin",
			contact: "self",
		});
		// A second admin is an admin: the same words as the first, no Text button.
		const second: PartnerSnapshot["people"] = [
			...people,
			{ id: "ada", name: "Ada", role: "admin", avatar: null },
		];
		expect(factsOf(partnerHelp({ ...snapshot, people: second, viewerId: "ada" }), APP)).toMatchObject({
			admin: "Gomez",
			role: "admin",
			contact: "self",
		});
		expect(factsOf(partnerHelp({ ...snapshot, people: people.slice(1) }), APP)).toMatchObject({
			admin: "the admin",
			role: "member",
			contact: "none",
		});
	});

	it("upperFirst only changes the first letter", () => {
		expect(upperFirst("the admin")).toBe("The admin");
		expect(upperFirst("Gomez")).toBe("Gomez");
		expect(upperFirst("")).toBe("");
	});

	describe("the Jump to links", () => {
		for (const f of allFacts("Gomez")) {
			it(`name every section once, in page order, for a ${f.role} (${f.contact})`, () => {
				const sections = helpSections(f);
				const words = helpWords(f);
				expect(sections.map((s) => s.id)).toEqual([
					"answers",
					"buttons",
					"out-of-date",
					"needs-note",
					"ask",
					"cannot",
					"breaks",
				]);
				// Each link says which heading it goes to, and that heading is the page's own words.
				expect(sections.map((s) => s.heading)).toEqual([
					words.answers.heading,
					words.buttons.heading,
					words.outOfDate.heading,
					words.needsNote.heading,
					words.ask.heading,
					words.cannot.heading,
					breaksWords(f).title,
				]);
				expect(new Set(sections.map((s) => s.label)).size).toBe(sections.length);
			});

			it(`keep every link short enough to sit beside others on a phone (${f.role}, ${f.contact})`, () => {
				for (const section of helpSections(f)) {
					expect(section.label.length, section.label).toBeLessThanOrEqual(14);
					expect(section.label.length).toBeGreaterThan(0);
				}
			});
		}

		it("the list is headed 'Jump to'", () => {
			for (const f of allFacts("Gomez")) expect(helpWords(f).jumpTo).toBe("Jump to");
		});
	});
});
