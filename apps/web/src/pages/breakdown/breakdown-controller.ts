/**
 * Everything the Spending breakdown page does, as signals: reading the choices and one report through the {@link DataSource},
 * and making the PDF from exactly what is shown. Nothing here adds up money. Any change throws away a PDF already made, so
 * what is downloaded or shared is never older than what is on screen.
 */

import { signal } from "@preact/signals";
import {
	compareDates,
	envelopeDay,
	isIsoDate,
	type BreakdownPage,
	type BreakdownQuery,
	type BreakdownReceipt,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import type { BreakdownPdf, BreakdownPdfInput, BreakdownPdfReceipt } from "./breakdown-pdf.ts";
import { BREAKDOWN_PAGE_WORDS as W } from "./breakdown-words.ts";

/** Where reading the report stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly page: BreakdownPage };

/** What has been chosen and typed on the Spending breakdown. */
export interface BreakdownForm {
	/** "", "fund:<id>" or "tag:<word>". */
	readonly pick: string;
	readonly from: string;
	readonly to: string;
	readonly heading: string;
	readonly includeNotes: boolean;
	/** The receipts a person ticked or unticked, by id; any other follows {@link attaches}. */
	readonly attach: Readonly<Record<string, boolean>>;
}

/** Past this an email is likely to be turned away (most providers stop at 25 MB, and the file grows on the way). */
export const EMAIL_MAX_BYTES = 18 * 1024 * 1024;

/**
 * Whether a receipt goes in the PDF: it needs a file, and one that shows more than the report does is left out until a person
 * ticks it.
 */
export function attaches(receipt: BreakdownReceipt, form: Pick<BreakdownForm, "attach">): boolean {
	return receipt.file !== null && (form.attach[receipt.id] ?? !receipt.showsMore);
}

/** Whether a PDF of the current report has been made. */
export type PdfState =
	| { readonly kind: "none" }
	| { readonly kind: "making" }
	| {
			readonly kind: "ready";
			readonly url: string;
			readonly file: File;
			readonly pages: number;
			/** The names of the lines whose receipt couldn't be opened. */
			readonly unopened: readonly string[];
	  }
	| { readonly kind: "failed"; readonly message: string };

/** The choices before anything is picked. */
export const EMPTY_FORM: BreakdownForm = {
	pick: "",
	from: "",
	to: "",
	heading: "",
	includeNotes: false,
	attach: {},
};

/** What the browser does for the page, so a test can stand in for it. */
export interface BreakdownBrowser {
	make(input: BreakdownPdfInput): Promise<BreakdownPdf>;
	createUrl(file: File): string;
	revokeUrl(url: string): void;
	canShare(file: File): boolean;
	share(file: File): Promise<void>;
}

/** The real browser behind {@link BreakdownBrowser}; loads the PDF library only when a PDF is made. */
export const browser: BreakdownBrowser = {
	make: async (input) => (await import("./breakdown-pdf.ts")).breakdownPdf(input),
	createUrl: (file) => URL.createObjectURL(file),
	revokeUrl: (url) => {
		URL.revokeObjectURL(url);
	},
	canShare: (file) => typeof navigator.canShare === "function" && navigator.canShare({ files: [file] }),
	share: (file) => navigator.share({ files: [file] }),
};

/** The words of a date field: a range that runs backwards is refused on the last day. */
export function rangeError(form: Pick<BreakdownForm, "from" | "to">): string | undefined {
	const { from, to } = form;
	return isIsoDate(from) && isIsoDate(to) && compareDates(from, to) > 0 ? W.badRange : undefined;
}

/** Turns the choices into the report request, leaving out a day that isn't complete. */
export function queryOf(form: BreakdownForm): BreakdownQuery {
	const at = form.pick.indexOf(":");
	const kind = form.pick.slice(0, at);
	const value = form.pick.slice(at + 1);
	return {
		...(kind === "fund"
			? { pick: { kind: "fund", id: value } }
			: kind === "tag"
				? { pick: { kind: "tag", tag: value } }
				: {}),
		...(isIsoDate(form.from) ? { from: form.from } : {}),
		...(isIsoDate(form.to) ? { to: form.to } : {}),
	};
}

/** "beach-trip-2026-12-03.pdf": the heading as a file name, with the day it was made. */
export function fileName(heading: string, day: string): string {
	const words = heading
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 60);
	return `${words === "" ? "breakdown" : words}-${day}.pdf`;
}

/** The state and actions behind the Spending breakdown. */
export function createBreakdownController(source: DataSource, host: BreakdownBrowser = browser) {
	const state = signal<LoadState>({ kind: "loading" });
	const form = signal<BreakdownForm>(EMPTY_FORM);
	const pdf = signal<PdfState>({ kind: "none" });
	const shareError = signal("");
	/** The count of the latest read and of the latest PDF: an answer that is no longer the latest is dropped. */
	let latest = 0;
	let making = 0;

	function drop(): void {
		making += 1;
		if (pdf.value.kind === "ready") host.revokeUrl(pdf.value.url);
		pdf.value = { kind: "none" };
		shareError.value = "";
	}

	async function load(): Promise<void> {
		const mine = ++latest;
		drop();
		state.value = { kind: "loading" };
		try {
			const page = await source.breakdown(queryOf(form.value));
			if (mine !== latest) return;
			state.value = { kind: "ready", page };
			if (form.value.heading === "" && page.report !== undefined) {
				form.value = { ...form.value, heading: page.report.title };
			}
		} catch (error) {
			if (mine !== latest) return;
			const message =
				error instanceof DataSourceError && error.message !== "" ? error.message : W.loadErrorBody;
			state.value = { kind: "error", message };
		}
	}

	/** Picks what to report on, or a day of the range, and reads again (unless the range runs backwards). */
	function choose(change: Partial<Pick<BreakdownForm, "pick" | "from" | "to">>): Promise<void> {
		const heading = change.pick === undefined ? form.value.heading : "";
		const attach = change.pick === undefined ? form.value.attach : {};
		form.value = { ...form.value, ...change, heading, attach };
		if (rangeError(form.value) !== undefined) {
			drop();
			return Promise.resolve();
		}
		return load();
	}

	/**
	 * The files of the ticked receipts, one at a time: a phone holds few of them at once comfortably. It stops once the PDF
	 * it is for (`mine`) is no longer wanted.
	 */
	async function filesOf(
		receipts: readonly BreakdownReceipt[],
		mine: number,
	): Promise<BreakdownPdfReceipt[]> {
		const out: BreakdownPdfReceipt[] = [];
		for (const { id, lineId, name, dayText, amountCents } of receipts) {
			if (mine !== making) break;
			const { type, data } = await source.receiptFile(id);
			const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
			out.push({ lineId, name, dayText, amountCents, type, data: bytes });
		}
		return out;
	}

	function write(change: Partial<Pick<BreakdownForm, "heading" | "includeNotes" | "attach">>): void {
		drop();
		form.value = { ...form.value, ...change };
	}

	async function make(): Promise<void> {
		const now = state.value;
		if (now.kind !== "ready" || pdf.value.kind === "making") return;
		const { report, today } = now.page;
		const heading = form.value.heading.trim();
		if (report === undefined || heading === "" || rangeError(form.value) !== undefined) return;
		drop();
		const mine = making;
		pdf.value = { kind: "making" };
		// Read again first: a receipt moved or a line split elsewhere since this page loaded must not be sent as it was.
		let fresh: BreakdownPage;
		try {
			fresh = await source.breakdown(queryOf(form.value));
		} catch {
			if (mine !== making) return;
			pdf.value = { kind: "failed", message: W.recheckFailed };
			return;
		}
		if (mine !== making) return;
		if (JSON.stringify(fresh.report) !== JSON.stringify(report)) {
			state.value = { kind: "ready", page: fresh };
			pdf.value = { kind: "failed", message: W.changed };
			return;
		}
		let receipts: BreakdownPdfReceipt[];
		try {
			receipts = await filesOf(
				report.receipts.filter((r) => attaches(r, form.value)),
				mine,
			);
		} catch {
			if (mine !== making) return;
			pdf.value = { kind: "failed", message: W.receiptFailed };
			return;
		}
		if (mine !== making) return;
		try {
			const made = await host.make({
				title: heading,
				periodText: report.periodText,
				madeText: envelopeDay(today),
				figures: report.figures,
				lines: report.lines,
				includeNotes: form.value.includeNotes,
				receipts,
			});
			if (mine !== making) return;
			const file = new File([made.bytes], fileName(heading, today), { type: "application/pdf" });
			pdf.value = {
				kind: "ready",
				url: host.createUrl(file),
				file,
				pages: made.pages,
				unopened: made.unopened,
			};
		} catch {
			if (mine !== making) return;
			pdf.value = { kind: "failed", message: W.failed };
		}
	}

	async function share(): Promise<void> {
		if (pdf.value.kind !== "ready") return;
		shareError.value = "";
		try {
			await host.share(pdf.value.file);
		} catch (error) {
			// Closing the share sheet is not a failure.
			if (error instanceof Error && error.name === "AbortError") return;
			shareError.value = W.shareFailed;
		}
	}

	return {
		state,
		form,
		pdf,
		shareError,
		load,
		choose,
		write,
		make,
		share,
		canShare: (file: File): boolean => host.canShare(file),
		/** Leaving the page: the PDF's address is let go. */
		close: drop,
	};
}
