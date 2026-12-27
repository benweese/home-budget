import { ADMIN_FALLBACK_NAME, type PartnerHelp } from "@home-budget/core";
import type { Role } from "../../data/data-source.ts";
import { useLoaded } from "../../use-loaded.ts";

/**
 * What the pages show until the admin's name is read, or when it can't be: "the admin", no text link, and the words for
 * the person who is looking (`role`) when that is known. With no role the words are the member's and the Back link is
 * the neutral one.
 */
export function fallbackHelp(role: Role | undefined): PartnerHelp {
	return {
		admin: { id: undefined, name: ADMIN_FALLBACK_NAME, known: false },
		viewer: { id: "", name: undefined, isAdmin: role === "admin" },
	};
}

/** What the Help and Emergency pages know so far. */
export interface HelpState {
	/** Loading, error or ready for the admin's name and text link (not for the role). */
	readonly status: "loading" | "error" | "ready";
	readonly retry: () => void;
	readonly help: PartnerHelp;
	/** Who is looking: from the page's facts once they are read, else from the session; none when neither could be read. */
	readonly role: Role | undefined;
}

/**
 * Reads the two things the Help pages need and keeps them apart, so one failing never hides the other: the admin's name
 * and text link (`load`) and who is looking (`loadRole`, the session, which needs no snapshot). An admin whose snapshot
 * is slow or failed still gets the admin's words and Back link.
 */
export function useHelp(load: () => Promise<PartnerHelp>, loadRole: () => Promise<Role>): HelpState {
	const [state, retryHelp] = useLoaded(load);
	const [roleState, retryRole] = useLoaded(loadRole);
	const role: Role | undefined =
		state.kind === "ready"
			? state.value.viewer.isAdmin
				? "admin"
				: "member"
			: roleState.kind === "ready"
				? roleState.value
				: undefined;
	return {
		status: state.kind,
		retry: () => {
			retryHelp();
			if (roleState.kind === "error") retryRole();
		},
		help: state.kind === "ready" ? state.value : fallbackHelp(role),
		role,
	};
}
