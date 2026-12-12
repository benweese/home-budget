/**
 * How many warning flags are open, for the sidebar's badge on **Dashboard**. Every page shows it, so it can't wait for the dashboard
 * to open: the shell reads the flags once after sign-in ({@link readOpenFlags}), and every flags controller (the dashboard's, the
 * Lynx Ledger's) reports what it has read or changed ({@link reportOpenFlags}), so an answer or an Undo on any page
 * moves the number at once. The count goes into `navCounts` (the badge slot the sidebar already has); nothing here draws.
 * A read that fails leaves no number, so no badge, and says nothing: the flags card has its own words for that.
 */

import type { FlagsView } from "@home-budget/core";
import { navCounts } from "../../nav-counts.ts";
import { PATHS } from "../../paths.ts";
import type { FlagsSource } from "./flags-controller.ts";

/** Flags raised and not answered: the ones shown and the ones past the card's cap. */
export const openFlagsOf = (view: FlagsView): number => view.flags.length + view.moreCount;

/** Counts every sign-out or person switch, so a controller can tell that the person it started a read or a press for has gone. */
let generation = 0;

/** Which person's session this is, as a number that {@link clearOpenFlags} moves on: take it before a read or a press, hand it to the report. */
export const flagsGeneration = (): number => generation;

/** Counts every report, so a slow read that was started before a press doesn't write an older number over it. */
let reports = 0;

/** The flags view of the latest read, shared by whoever asks while a read is still out (one request, not two). */
let reading: { readonly source: FlagsSource; readonly promise: Promise<FlagsView> } | undefined;

/**
 * Says how many flags are open, from a view a controller has just read or changed. Given the `generation` it took before the read
 * or press, it says nothing if the person has changed since (a late answer must not write the old person's number back).
 */
export function reportOpenFlags(view: FlagsView, since?: number): void {
	if (since !== undefined && since !== generation) return;
	reports += 1;
	navCounts.value = { ...navCounts.value, [PATHS.dashboard]: openFlagsOf(view) };
}

/** Forgets the count (a different person is signed in): no badge until the next read. */
export function clearOpenFlags(): void {
	reports += 1;
	generation += 1;
	navCounts.value = Object.fromEntries(
		Object.entries(navCounts.value).filter(([path]) => path !== PATHS.dashboard),
	);
}

/** Reads the flags; a call made while an earlier read of the same source is still out gets that read's answer. */
export function readFlagsShared(source: FlagsSource): Promise<FlagsView> {
	if (reading?.source === source) return reading.promise;
	const promise = source.flagsSnapshot().finally(() => {
		if (reading?.promise === promise) reading = undefined;
	});
	reading = { source, promise };
	return promise;
}

/**
 * The shell's one read, once the person is known. It does nothing when a page has already said how many are open, ignores its own
 * answer if a press changed the count while it was out, and swallows a failure (no badge, no error).
 */
export async function readOpenFlags(load: () => Promise<FlagsSource>): Promise<void> {
	if (navCounts.value[PATHS.dashboard] !== undefined) return;
	const before = reports;
	try {
		const view = await readFlagsShared(await load());
		if (reports === before) reportOpenFlags(view);
	} catch {
		// No number, no badge.
	}
}
