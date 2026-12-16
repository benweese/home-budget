import { describe, expect, it } from "vitest";
import { BUG_REPORT_PROBLEM_WORDS } from "@home-budget/core";
import { DataSourceError, type BugReportResult, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createReportController } from "../src/pages/report/report-controller.ts";
import { prefillPage } from "../src/pages/report/ReportPage.tsx";

/** A source whose answer to Send is `answer` (and what it was sent is kept). */
function answering(answer: () => Promise<BugReportResult>) {
	const sent: { text: string; page?: string }[] = [];
	const source: DataSource = {
		...createMockDataSource({}),
		sendBugReport: (body) => {
			sent.push(body);
			return answer();
		},
	};
	return { source, sent };
}
const logged = (number: number) => () => Promise.resolve<BugReportResult>({ kind: "logged", number });

describe("Send", () => {
	it("sends the words and the page, says the number, and forgets the words", async () => {
		const { source, sent } = answering(logged(12));
		const ctrl = createReportController(source, { initialPage: "/ledger" });
		ctrl.setText("The Save button does nothing.");
		await ctrl.send();
		expect(sent).toEqual([{ text: "The Save button does nothing.", page: "/ledger" }]);
		expect(ctrl.phase.value).toEqual({ kind: "sent", number: 12 });
		expect(ctrl.text.value).toBe("");
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("leaves the page out when it was emptied", async () => {
		const { source, sent } = answering(logged(1));
		const ctrl = createReportController(source, { initialPage: "/ledger" });
		ctrl.setPage("  ");
		ctrl.setText("It broke");
		await ctrl.send();
		expect(sent).toEqual([{ text: "It broke" }]);
	});

	it("says blank words on the field and sends nothing", async () => {
		const { source, sent } = answering(logged(1));
		const ctrl = createReportController(source, { initialPage: "" });
		ctrl.setText("   \n ");
		await ctrl.send();
		expect(sent).toEqual([]);
		expect(ctrl.error.value).toBe(BUG_REPORT_PROBLEM_WORDS.empty);
		expect(ctrl.focusTarget.value.id).toBe("text");
		expect(ctrl.phase.value).toEqual({ kind: "idle" });
		ctrl.setText("Now there are words");
		expect(ctrl.error.value).toBeUndefined();
	});

	it("shows the server's refusal of the words on the field, and keeps them", async () => {
		const { source } = answering(() =>
			Promise.resolve({ kind: "refused", message: "Say it in other words." }),
		);
		const ctrl = createReportController(source, { initialPage: "" });
		ctrl.setText("1234567");
		await ctrl.send();
		expect(ctrl.error.value).toBe("Say it in other words.");
		expect(ctrl.text.value).toBe("1234567");
		expect(ctrl.focusTarget.value.id).toBe("text");
		expect(ctrl.phase.value).toEqual({ kind: "idle" });
	});

	it.each(["off", "limit", "failed"] as const)(
		"%s is a state of its own, and the words are kept",
		async (kind) => {
			const { source } = answering(() => Promise.resolve({ kind }));
			const ctrl = createReportController(source, { initialPage: "" });
			ctrl.setText("It broke");
			await ctrl.send();
			expect(ctrl.phase.value).toEqual({ kind });
			expect(ctrl.text.value).toBe("It broke");
			expect(ctrl.focusTarget.value.id).toBe("status");
		},
	);

	it("no connection keeps the words and says so", async () => {
		const { source } = answering(() => Promise.reject(new DataSourceError("down")));
		const ctrl = createReportController(source, { initialPage: "" });
		ctrl.setText("It broke");
		await ctrl.send();
		expect(ctrl.phase.value).toEqual({ kind: "unreachable" });
		expect(ctrl.text.value).toBe("It broke");
	});

	it("the general write limit (429 too_many_requests) is its own calm state with the server's words, never the hourly report limit or no connection", async () => {
		const words =
			"That's a lot of changes in a short time. Nothing was lost. Wait about 13 seconds and try again.";
		const { source } = answering(() =>
			Promise.reject(new DataSourceError(words, { status: 429, code: "too_many_requests" })),
		);
		const ctrl = createReportController(source, { initialPage: "" });
		ctrl.setText("It broke");
		await ctrl.send();
		expect(ctrl.phase.value).toEqual({ kind: "busy", message: words });
		expect(ctrl.text.value).toBe("It broke");
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("is sending while it waits, and a second press is ignored", async () => {
		let resolve: (result: BugReportResult) => void = () => {};
		const { source, sent } = answering(
			() =>
				new Promise<BugReportResult>((done) => {
					resolve = done;
				}),
		);
		const ctrl = createReportController(source, { initialPage: "" });
		ctrl.setText("It broke");
		const first = ctrl.send();
		expect(ctrl.phase.value).toEqual({ kind: "sending" });
		await ctrl.send();
		expect(sent).toHaveLength(1);
		resolve({ kind: "logged", number: 3 });
		await first;
		expect(ctrl.phase.value).toEqual({ kind: "sent", number: 3 });
	});

	it("another report starts clean and puts focus on the words, keeping the page", async () => {
		const { source } = answering(logged(5));
		const ctrl = createReportController(source, { initialPage: "/spend" });
		ctrl.setText("It broke");
		await ctrl.send();
		ctrl.another();
		expect(ctrl.phase.value).toEqual({ kind: "idle" });
		expect(ctrl.text.value).toBe("");
		expect(ctrl.page.value).toBe("/spend");
		expect(ctrl.focusTarget.value.id).toBe("text");
	});
});

describe("the page filled in", () => {
	it.each([
		["/ledger", "/ledger"],
		["/envelopes/groceries", "/envelopes"],
		["/ledger/search", "/ledger"],
		[undefined, ""],
		["/", ""],
		["not a path", ""],
	])("from %s: %j", (from, expected) => {
		expect(prefillPage(from)).toBe(expected);
	});
});
