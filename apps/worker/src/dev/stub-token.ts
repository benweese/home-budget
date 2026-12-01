/**
 * Builds the unsigned stub token the Worker accepts when `AUTH_MODE=stub` (local development and tests only). It is
 * shaped like a `Cf-Access-Jwt-Assertion` token (header.payload.signature, base64url) with the login's `sub`; the
 * signature is a placeholder, because the stub never checks it. Nothing in the Worker's request path imports this.
 */

const encode = (value: unknown): string =>
	btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");

/** A stub token for the login whose `access_subject` is `subject`. */
export function stubToken(subject: string): string {
	return `${encode({ alg: "none", typ: "JWT" })}.${encode({ sub: subject, iss: "stub", stub: true })}.${encode("unsigned")}`;
}
