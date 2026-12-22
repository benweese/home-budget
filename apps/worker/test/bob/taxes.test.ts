/**
 * The Taxes page in Bob (MR-488): a suggested question, one of its other wordings or a model's pick is answered from the page's own
 * sentences, built for the asker from the real rows. Both people hear the checklist and the typed result and never a number from a
 * form; a question that asks for advice is still turned away; Discord's guest reads the same as a Member.
 */

import { BOB_CHIPS, type BobAnswer, type BobAsker } from "@home-budget/core";
import { describe, expect, test } from "vitest";
import { askBob } from "../../src/bob/ask.ts";
import { seedApi } from "../api/helpers.ts";
import { bindings, NOW, scripted } from "./support.ts";

seedApi();

const gomez: BobAsker = { id: "gomez", name: "Gomez", role: "admin" };
const morticia: BobAsker = { id: "morticia", name: "Morticia", role: "member" };
const household: BobAsker = { id: "discord-household", name: "Household", role: "member" };

const typed = (asker: BobAsker, question: string, channel: "app" | "discord" = "app"): Promise<BobAnswer> =>
	askBob(bindings(), { asker, question, channel }, NOW);
const taxChips = BOB_CHIPS.filter((c) => c.id.startsWith("taxes-"));

/** The seed's W-2 figures, as dollars or as digits: none may ever be in a word Bob says. */
const FORM_FIGURES = /82,000|8,200,000|8200000|\d{2},\d{3}\.\d{2}/;

describe("taxes chips and typed questions", () => {
	test("there are three chips: how it is going, which forms are missing and whether there is a refund", () => {
		expect(taxChips.map((c) => c.id)).toEqual(["taxes-status", "taxes-forms", "taxes-result"]);
	});

	for (const asker of [gomez, morticia, household]) {
		test(`every chip answers for ${asker.id} from the page, with no number from a form`, async () => {
			for (const chip of taxChips) {
				const answer = await typed(asker, chip.label, asker === household ? "discord" : "app");
				expect(answer.kind, chip.label).toBe("answer");
				expect(answer.text, chip.label).not.toMatch(FORM_FIGURES);
			}
		});
	}

	test("the overview names the year and its forms, and the Member hears the same as the admin", async () => {
		const admin = await typed(gomez, "How are our taxes coming along?");
		const member = await typed(morticia, "How are our taxes coming along?");
		expect(admin.text).toMatch(/^Tax year \d{4}\.\n\d+ forms?: /);
		expect(member.text.replace("not known yet", "not typed yet")).toBe(admin.text);
	});

	test("another wording of a chip answers the same, with no model", async () => {
		const model = scripted();
		const answer = await askBob(
			bindings(),
			{ asker: morticia, question: "Where are we on taxes?", channel: "app" },
			NOW,
			{ model },
		);
		expect(answer).toEqual(await typed(morticia, "How are our taxes coming along?"));
		expect(model.seen).toEqual([]);
	});

	test("a form question with no tax word that is no chip goes to the model, which may pick the tool and a topic the question says", async () => {
		const answer = await askBob(
			bindings(),
			{ asker: morticia, question: "Is the W-2 in yet?", channel: "app" },
			NOW,
			{ model: scripted('{"tool":"taxes","args":{"topic":"forms"}}') },
		);
		expect(answer.kind).toBe("answer");
		expect(answer.text).toMatch(/not entered yet/);
		expect(answer.text).not.toMatch(FORM_FIGURES);
	});

	test("a topic the question never said is not kept", async () => {
		const answer = await askBob(
			bindings(),
			{ asker: gomez, question: "Is the W-2 in yet?", channel: "app" },
			NOW,
			{ model: scripted('{"tool":"taxes","args":{"topic":"result"}}') },
		);
		expect(answer.text).not.toMatch(/^Result of the return|^Refund|^Owed/);
	});

	test.each([
		"Which tax deductions can we claim?",
		"Should we file our taxes early?",
		"Will we get a tax refund?",
		"Estimate our taxes for this year",
		"Are we going to owe taxes?",
		"Add a charge of $50 for tax forms",
		"I want to buy a $900 TV with our tax refund by June 30",
	])("still turns away %s, and the model is never asked", async (question) => {
		const model = scripted();
		const answer = await askBob(bindings(), { asker: gomez, question, channel: "app" }, NOW, { model });
		expect(answer.kind).toBe("refused");
		expect(model.seen).toEqual([]);
	});
});
