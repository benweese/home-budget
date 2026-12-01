/**
 * The one small interface the pages read and write through. The mock (`mock-data-source.ts`) implements it
 * now, over the Addams household with an in-memory store; the API implements the same interface once it exists,
 * so no page ever knows which one it has. Money rules never live in a page: a page reads a {@link Snapshot} and
 * hands it to `@home-budget/core`'s view models (`partnerHome`, `partnerCheck`); a write comes back as the same
 * core result type the Worker's own re-check produces.
 */

import type {
	AddChargeResult,
	AvatarKey,
	DashboardSnapshot,
	MoveRequest,
	MoveResult,
	PartnerAddRequest,
	PartnerAddResult,
	PartnerSnapshot,
	SaveNoteRequest,
	SaveNoteResult,
	SpendRequest,
} from "@home-budget/core";

export type Role = "admin" | "member";

/**
 * Who is using the app. `displayNames` maps every person id to the name shown (never hard-coded in a page);
 * `avatars` maps every person id to their built-in avatar key, or null for "show initials".
 */
export interface Session {
	readonly role: Role;
	readonly personId: string;
	readonly displayNames: Readonly<Record<string, string>>;
	readonly avatars: Readonly<Record<string, AvatarKey | null>>;
}

/**
 * Everything Partner's page reads, as plain JSON: the API returns exactly this and the mock builds the same
 * thing, so a page can't tell them apart.
 */
export type Snapshot = PartnerSnapshot;

/** Add it. `requestId` makes a double tap or a retry write once; the second call returns the first result. */
export interface AddEntryRequest extends PartnerAddRequest {
	readonly requestId: string;
}
export type AddEntryResult = PartnerAddResult;

/** Add a charge from the dashboard. `requestId` makes a double tap or a retry write once, as for {@link AddEntryRequest}. */
export interface AddChargeRequest extends SpendRequest {
	readonly requestId: string;
}

/** A plain move between envelopes, and (optionally) the id of the press, so a retry of it writes once. */
export interface MoveEnvelopesRequest extends MoveRequest {
	readonly requestId?: string;
}

export interface DataSource {
	session(): Promise<Session>;
	/** Rejects with {@link DataSourceError} when the data can't be read. */
	partnerSnapshot(): Promise<Snapshot>;
	/**
	 * Everything the admin's dashboard reads, as plain JSON (Partner's snapshot plus the dashboard's own facts). Rejects with
	 * {@link DataSourceError} when the data can't be read. Both pages read one store: a charge added from either shows in both.
	 */
	dashboardSnapshot(): Promise<DashboardSnapshot>;
	/**
	 * Add a charge: writes the entry as the person adding it, with no spend check and no pull (core's
	 * `dashboardAddCharge`). A request that isn't good writes nothing and comes back as problems.
	 */
	addCharge(request: AddChargeRequest): Promise<AddChargeResult>;
	/**
	 * Add it: writes the entry, and an accepted pull as a move in the same step, after re-checking on current data.
	 * Nothing is written when the answer changed: the result says so and carries the new answer.
	 */
	addEntry(request: AddEntryRequest): Promise<AddEntryResult>;
	/** Needs a note: saves "<App> - <what>" into a Venmo entry's note. */
	saveNote(request: SaveNoteRequest): Promise<SaveNoteResult>;
	/**
	 * A plain move between two weekly envelopes this week (a pull rides along with `addEntry` instead). Hand in the
	 * `requestId` of the press so a retry of it writes once; without one every call is a new move.
	 */
	moveBetweenEnvelopes(request: MoveEnvelopesRequest): Promise<MoveResult>;
	/** The server's current moment: the clock every check runs on (a device clock can be wrong). */
	now(): Date;
}

/** What a failed API call knew: the HTTP status and the API's error code (the mock has neither). */
export interface DataSourceErrorDetails {
	readonly status?: number;
	readonly code?: string;
}

/** A read or write that couldn't happen (offline, server error): the page shows its words and a retry. */
export class DataSourceError extends Error {
	readonly status: number | undefined;
	readonly code: string | undefined;

	constructor(message: string, details: DataSourceErrorDetails = {}) {
		super(message);
		this.name = "DataSourceError";
		this.status = details.status;
		this.code = details.code;
	}
}
