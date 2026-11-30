/**
 * The stub login's token, for the local build only (see `local-login.ts`; nothing else imports this). It is shaped like
 * a `Cf-Access-Jwt-Assertion` token: header.payload.signature, base64url, with the login's `sub` as the payload. The
 * signature is a placeholder: a Worker with `AUTH_MODE=stub` decodes the token and never checks it. Public by design.
 * The Worker's own tests check that the Worker accepts what this makes.
 */

/** The seeded people the local Worker knows by stub login: person → the login's subject (as in the Worker's dev logins). */
export const LOCAL_LOGINS: Readonly<Record<string, string>> = {
	gomez: "dev-gomez",
	morticia: "dev-morticia",
};

/** Who you are when the address says nothing and nothing was chosen before this tab: the owner. */
export const DEFAULT_LOGIN = "gomez";

const base64url = (value: unknown): string =>
	btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");

/** The unsigned stub token for a login subject (header.payload.signature; the Worker never checks the last part). */
export function stubToken(subject: string): string {
	return `${base64url({ alg: "none", typ: "JWT" })}.${base64url({ sub: subject, iss: "stub", stub: true })}.${base64url("unsigned")}`;
}
