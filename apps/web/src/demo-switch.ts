/**
 * The demo's person switch. The demo has no login of its own: pressing "Logged in as <name>" in the header makes the
 * app run as the other person, without a reload (so focus stays on the button). The person is the `as` switch in the
 * query (the mock data source reads it), so switching rewrites the address in place (same page, the other switches
 * kept, no new history entry) and bumps `demoEpoch`; the shell reads the session again and the page is built again from
 * a fresh in-memory household, exactly as a reload would.
 */

import { signal } from "@preact/signals";
import type { Role } from "./data/data-source.ts";

/** Counts the switches: the shell re-reads who is using the app, and the page starts over, when it changes. */
export const demoEpoch = signal(0);

/** The address for the same page as `role`: path and every other switch kept, `as` replaced. */
export function addressAs(role: Role, pathname: string, search: string): string {
	const params = new URLSearchParams(search);
	params.set("as", role);
	return `${pathname}?${params.toString()}`;
}

/** Makes the demo run as `role`. */
export function switchDemoTo(role: Role): void {
	history.replaceState(null, "", addressAs(role, location.pathname, location.search));
	demoEpoch.value += 1;
}
