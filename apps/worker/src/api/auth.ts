/**
 * Who is asking. Until Cloudflare Access verification exists (a later phase) the only way in is the stub: a
 * `Cf-Access-Jwt-Assertion`-shaped token whose payload is DECODED, NEVER VERIFIED, and only when the local
 * `AUTH_MODE` variable is exactly `stub`. Any other value, or none, refuses every sign-in (401): the default fails
 * closed, so a deployment that forgets the variable is locked, not open. The payload's `sub` is matched to a
 * person's `access_subject`; that person's role (admin / member) is the viewer's role.
 *
 * Role checks are `requireRole`; the list of what only an Admin may do is `ADMIN_ACTIONS` (`access.ts`).
 */

import { isNull, and, eq } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import { createDb, people, type Role } from "../db/index.ts";
import { adminActionLabel, type AdminAction } from "./access.ts";
import type { AppEnv, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";

/** The header Cloudflare Access puts the signed login token in. */
export const ACCESS_JWT_HEADER = "Cf-Access-Jwt-Assertion";

/** The value of `AUTH_MODE` that turns the unsigned stub on. */
export const STUB_AUTH_MODE = "stub";

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/**
 * The `sub` claim of a three-part token, read WITHOUT checking the signature, or undefined when the token isn't
 * shaped like one (three dot-separated base64url parts, JSON header and payload, a non-empty string `sub`).
 */
export function stubSubject(token: string): string | undefined {
	const parts = token.split(".");
	if (parts.length !== 3 || !parts.every((part) => BASE64URL.test(part))) return undefined;
	try {
		const [header, payload] = parts.slice(0, 2).map((part) => {
			const base64 = part.replaceAll("-", "+").replaceAll("_", "/");
			const bytes = Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")), (ch) =>
				ch.charCodeAt(0),
			);
			const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
			return parsed;
		});
		if (typeof header !== "object" || header === null || Array.isArray(header)) return undefined;
		if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return undefined;
		const sub: unknown = "sub" in payload ? payload.sub : undefined;
		return typeof sub === "string" && sub.length > 0 ? sub : undefined;
	} catch {
		return undefined;
	}
}

const signIn = (): ApiError => new ApiError(401, "unauthorized", "Sign in to use the budget.");

/** Reads the login, finds the person and sets `viewer` and `db`. Every API route but `/api/health` runs behind it. */
export const authenticate = createMiddleware<AppEnv>(async (c, next) => {
	if (c.env.AUTH_MODE !== STUB_AUTH_MODE) throw signIn();
	const token = c.req.header(ACCESS_JWT_HEADER);
	const subject = token === undefined ? undefined : stubSubject(token);
	if (subject === undefined) throw signIn();
	const db = createDb(c.env.DB);
	const person = await db
		.select()
		.from(people)
		.where(and(eq(people.accessSubject, subject), isNull(people.archivedAt)))
		.get();
	// A known login with no person, or a person with no role (a child), has nothing to open.
	if (person === undefined || person.role === null) {
		throw new ApiError(403, "forbidden", "This login doesn't have access to the budget.");
	}
	const viewer: Viewer = { id: person.id, name: person.name, role: person.role };
	c.set("db", db);
	c.set("viewer", viewer);
	await next();
});

/**
 * Lets a request through only for `role` (an Admin passes every check; a Member only the checks for Members).
 * `action` says what is being refused, in words for the message. Put it before input validation, so a refused
 * person learns nothing about the route's inputs.
 */
export function requireRole(role: Role, action: AdminAction) {
	return createMiddleware<AppEnv>(async (c, next) => {
		if (role === "admin" && c.get("viewer").role !== "admin") {
			throw new ApiError(403, "forbidden", `Only an Admin can ${adminActionLabel(action)}.`);
		}
		await next();
	});
}

/** The guard for the actions only an Admin may do. */
export const requireAdmin = (action: AdminAction) => requireRole("admin", action);
