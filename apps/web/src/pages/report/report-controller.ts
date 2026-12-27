/**
 * Everything the Report a problem page does, as signals: the words and the page typed, the press of Send, and what came of it.
 * It reads and writes only through a {@link DataSource}; what a report may hold and how it is cleaned is core's and the Worker's
 * (the Worker cleans again). The only check here is the cheap one before a trip to the server: blank words are said on the field
 * and nothing is sent. The components only show these signals, so this is also what the tests drive.
 *
 * A press is never repeated by itself: a failed send keeps the words typed and the person decides whether to press again.
 */

import { batch, signal } from "@preact/signals";
import { BUG_REPORT_LIMITS, BUG_REPORT_PROBLEM_WORDS } from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";

/** Where a problem report is between typing and the answer. */
export type Phase =
	| { readonly kind: "idle" }
	| { readonly kind: "sending" }
	| { readonly kind: "sent"; readonly number: number }
	| { readonly kind: "off" }
	| { readonly kind: "limit" }
	/** The Worker's general write limit (`too_many_requests`), not this page's hourly one: its own calm words, with the wait. */
	| { readonly kind: "busy"; readonly message: string }
	| { readonly kind: "failed" }
	| { readonly kind: "unreachable" };

/** Where focus goes next: the status box or the words field. `seq` counts up so the page moves focus again to the same place. */
export interface FocusTarget {
	readonly id: "none" | "status" | "text";
	readonly seq: number;
}

/** The state and actions behind Report a problem. */
export function createReportController(source: DataSource, options: { readonly initialPage: string }) {
	const text = signal("");
	const page = signal(options.initialPage);
	const error = signal<string | undefined>(undefined);
	const phase = signal<Phase>({ kind: "idle" });
	const focusTarget = signal<FocusTarget>({ id: "none", seq: 0 });

	const focusOn = (id: FocusTarget["id"]): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	return {
		text,
		page,
		error,
		phase,
		focusTarget,
		setText(value: string): void {
			batch(() => {
				text.value = value;
				error.value = undefined;
			});
		},
		setPage(value: string): void {
			page.value = value;
		},
		/** Sends the report. Nothing happens while one is on its way. */
		async send(): Promise<void> {
			if (phase.value.kind === "sending") return;
			if (text.value.trim() === "") {
				batch(() => {
					error.value = BUG_REPORT_PROBLEM_WORDS.empty;
				});
				focusOn("text");
				return;
			}
			batch(() => {
				error.value = undefined;
				phase.value = { kind: "sending" };
			});
			focusOn("status");
			try {
				const body = page.value.trim() === "" ? { text: text.value } : { text: text.value, page: page.value };
				const result = await source.sendBugReport(body);
				switch (result.kind) {
					case "logged":
						batch(() => {
							phase.value = { kind: "sent", number: result.number };
							// The words are kept only until they are sent: a sent report is never shown back.
							text.value = "";
						});
						break;
					case "refused":
						batch(() => {
							error.value = result.message;
							phase.value = { kind: "idle" };
						});
						focusOn("text");
						return;
					default:
						phase.value = { kind: result.kind };
				}
			} catch (failure) {
				phase.value =
					failure instanceof DataSourceError && failure.code === "too_many_requests"
						? { kind: "busy", message: failure.message }
						: { kind: "unreachable" };
			}
			focusOn("status");
		},
		/** After a sent report: a clean form, and focus on its field. The page stays as it was. */
		another(): void {
			batch(() => {
				text.value = "";
				error.value = undefined;
				phase.value = { kind: "idle" };
			});
			focusOn("text");
		},
		maxChars: BUG_REPORT_LIMITS.maxChars,
	};
}

/** What the Report a problem page is wired to. */
export type ReportController = ReturnType<typeof createReportController>;
