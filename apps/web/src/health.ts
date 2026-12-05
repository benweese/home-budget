/** What the shell shows about the API. */
export type ApiStatus = "checking" | "ok" | "unavailable";

/** Asks the Worker's health route. Anything but `{ status: "ok" }` counts as unavailable. */
export async function checkHealth(fetchFn: typeof fetch = fetch): Promise<ApiStatus> {
	try {
		const res = await fetchFn("/api/health", { cache: "no-store" });
		if (!res.ok) return "unavailable";
		const body: unknown = await res.json();
		return typeof body === "object" && body !== null && "status" in body && body.status === "ok"
			? "ok"
			: "unavailable";
	} catch {
		return "unavailable";
	}
}

/** The words for each status (never colour alone). */
export const statusText: Record<ApiStatus, string> = {
	checking: "Checking the connection…",
	ok: "Connected",
	unavailable: "Can't reach the server right now",
};

/** What the demo says when no server answers: that is how the public demo is built (the files only), not a fault. */
export const DEMO_NO_SERVER_TEXT = "Demo data: nothing you do here is saved.";

/**
 * The footer's line. On the demo (mock) build a missing server is normal: the public demo is served as files only, with no
 * Worker behind it, so "Can't reach the server" would read as a fault on a page that is working. Every other state, and every
 * other build, says what `statusText` says (a demo run next to a Worker still reads "Connected").
 */
export function statusLine(status: ApiStatus, demo: boolean): string {
	return demo && status === "unavailable" ? DEMO_NO_SERVER_TEXT : statusText[status];
}
