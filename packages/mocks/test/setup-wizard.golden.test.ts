/**
 * The household setup wizard on the Addams household, in the three states a household can be in: nothing done, the bank
 * and little else, and everything. The facts come from the same mock snapshots the pages read, so a change to the mocks or to
 * the wizard's rules shows here as a changed sentence.
 */

import { describe, expect, it } from "vitest";
import { setupBannerWords, setupFactsOf, setupProgress } from "@home-budget/core";
import type { SimplefinStatus } from "@home-budget/core/wire";
import {
	demoToday,
	envelopeFacts,
	envelopesSnapshotFromFacts,
	recurringSnapshot,
	settingsSnapshot,
} from "../src/index.ts";

const BANK_OFF: SimplefinStatus = {
	connected: false,
	key: "ready",
	unreadable: false,
	lastTestAt: null,
	needsRelogin: false,
};
const BANK_ON: SimplefinStatus = { ...BANK_OFF, connected: true };

function houseHold(kind: "empty" | "partial" | "done") {
	const recurring = recurringSnapshot(kind === "empty" ? "empty" : "list");
	const envelopes = envelopesSnapshotFromFacts(
		"gomez",
		envelopeFacts(kind === "done" ? "list" : "unset"),
		demoToday,
	);
	const settings = settingsSnapshot(kind === "done" ? "list" : kind === "empty" ? "fresh" : "unset");
	const facts = setupFactsOf({
		settings,
		recurring,
		envelopes,
		bank: kind === "empty" ? BANK_OFF : BANK_ON,
	});
	const progress = setupProgress(facts);
	return {
		steps: progress.steps.map((s) => `${s.id}: ${s.state}: ${s.summary}`),
		words: progress.words,
		complete: progress.complete,
		otherMissing: progress.otherMissing,
		next: progress.next,
		banner: setupBannerWords({ recurring, envelopes, settings }),
	};
}

describe("the setup wizard on the Addams household", () => {
	it("a new household has everything to do but the people", () => {
		expect(houseHold("empty")).toMatchInlineSnapshot(`
			{
			  "banner": {
			    "asksEnvelopes": true,
			    "body": "Still to do: paydays and envelopes. The spend check is only as good as these.",
			    "title": "Finish setting up",
			  },
			  "complete": false,
			  "next": "bank",
			  "otherMissing": 11,
			  "steps": [
			    "welcome: done: 2 people can sign in: Gomez and Morticia.",
			    "bank: todo: The bank is not connected.",
			    "paydays: todo: No paycheck is set up.",
			    "envelopes: todo: 0 of 3 weekly envelopes have an amount.",
			    "settings: todo: Still to set: Household time zone, Cushion and Escrow.",
			    "done: todo: Some steps are still to do. You can come back any time.",
			  ],
			  "words": "1 of 5 steps are done.",
			}
		`);
	});
	it("a household with a bank and little else", () => {
		expect(houseHold("partial")).toMatchInlineSnapshot(`
			{
			  "banner": {
			    "asksEnvelopes": true,
			    "body": "Still to do: envelopes. The spend check is only as good as these.",
			    "title": "Finish setting up",
			  },
			  "complete": false,
			  "next": "envelopes",
			  "otherMissing": 0,
			  "steps": [
			    "welcome: done: 2 people can sign in: Gomez and Morticia.",
			    "bank: done: The bank is connected.",
			    "paydays: done: 2 paychecks: Gomez's dividends and Morticia's gallery.",
			    "envelopes: todo: 0 of 3 weekly envelopes have an amount.",
			    "settings: todo: Still to set: Household time zone, Cushion and Escrow.",
			    "done: todo: Some steps are still to do. You can come back any time.",
			  ],
			  "words": "3 of 5 steps are done.",
			}
		`);
	});
	it("a household that is set up", () => {
		expect(houseHold("done")).toMatchInlineSnapshot(`
			{
			  "banner": undefined,
			  "complete": true,
			  "next": undefined,
			  "otherMissing": 0,
			  "steps": [
			    "welcome: done: 2 people can sign in: Gomez and Morticia.",
			    "bank: done: The bank is connected.",
			    "paydays: done: 2 paychecks: Gomez's dividends and Morticia's gallery.",
			    "envelopes: done: All 3 weekly envelopes have an amount.",
			    "settings: done: Time zone, cushion and escrow are set.",
			    "done: done: Everything is set up.",
			  ],
			  "words": "5 of 5 steps are done.",
			}
		`);
	});
	it("never says an amount or a phone number", () => {
		for (const kind of ["empty", "partial", "done"] as const) {
			const text = JSON.stringify(houseHold(kind));
			expect(text).not.toMatch(/\$|\d{7,}/);
		}
	});
});
