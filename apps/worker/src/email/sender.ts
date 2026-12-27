/**
 * Who may send a bill to the Worker's `email()` handler. Email is weakly authenticated: the envelope sender can be forged by
 * anyone who can reach the address, so two layers stand in front of the parser (see docs/bill-email.md and the ADR):
 *
 * 0. addresses are ASCII only (a look-alike such as the Kelvin sign lower-cases to a plain letter and must never match);
 * 1. the envelope sender must be on the allowlist, a Worker secret (`BILL_EMAIL_ALLOWLIST`, comma-separated addresses; never
 *    in a file), and
 * 2. when the message carries an `Authentication-Results` header, it must show SPF, DKIM or DMARC passing and none failing.
 *
 * The allowlist ALONE is spoofable: the envelope sender can be forged, and a message with no `Authentication-Results` header is
 * let in on it. The handler adds a header-From check ({@link headerFromAddress} must equal the envelope sender) and caps; the
 * rest of the damage limit is the amount and date gates (ADR 0050).
 *
 * Nothing here reads the body. Anything that fails is dropped without a reply (a reply would tell a stranger the address works).
 */

const NOT_ASCII = /[^\x20-\x7e]/;
const asciiLower = (text: string): string =>
	text.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));

/** The addresses a secret names: lower case, one `@` each, nothing with spaces, angle brackets or non-ASCII. Others are dropped. */
export function parseAllowlist(value: string | undefined): readonly string[] {
	if (value === undefined) return [];
	return value
		.split(/[\s,;]+/)
		.filter((entry) => !NOT_ASCII.test(entry))
		.map(asciiLower)
		.filter((entry) => /^[^@\s<>]+@[^@\s<>]+$/.test(entry));
}

/** The envelope sender as a bare ASCII lower-case address ("<A@b>" becomes "a@b"); "" for anything with a non-ASCII character. */
export function bareAddress(from: string): string {
	const bare = from.trim().replace(/^<|>$/g, "");
	return NOT_ASCII.test(bare) ? "" : asciiLower(bare);
}

/**
 * The one address in a `From:` header ("Gomez <a@b>", "a@b", quoted names and (comments) allowed), lower-cased, or null when the
 * header holds none, more than one, or anything that is not a plain ASCII address.
 */
export function headerFromAddress(value: string | null): string | null {
	if (value === null || value.length > 1000) return null;
	const plain = value.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\([^()]*\)/g, " ");
	if (/[,;]/.test(plain)) return null;
	const angle = /<([^<>\s]*)>\s*$/.exec(plain)?.at(1);
	if (angle === undefined && /[<>]/.test(plain)) return null;
	if (angle !== undefined && plain.indexOf("<") !== plain.lastIndexOf("<")) return null;
	const candidate = (angle ?? plain).trim();
	if (!/^[^@\s<>"]+@[^@\s<>"]+$/.test(candidate)) return null;
	const address = bareAddress(candidate);
	return address === "" ? null : address;
}

/** True only when the envelope sender is exactly one of the allowed addresses (no domain-wide match). */
export function senderAllowed(from: string, allowlist: readonly string[]): boolean {
	const address = bareAddress(from);
	return address !== "" && allowlist.includes(address);
}

/** What the `Authentication-Results` header says about the sender. */
export type AuthVerdict =
	/** The header says a check passed and none failed. */
	| "pass"
	/** The header says a check failed, or says nothing passed. */
	| "fail"
	/** There is no `Authentication-Results` header (the allowlist is then the only gate). */
	| "absent";

const BAD = new Set(["fail", "softfail", "permerror", "temperror", "policy"]);

/** What an `Authentication-Results` header value says (several headers arrive joined with commas). */
export function authVerdict(header: string | null): AuthVerdict {
	if (header === null || header.trim() === "") return "absent";
	let passed = false;
	for (const m of header.matchAll(/\b(?:spf|dkim|dmarc)\s*=\s*([a-z]+)/gi)) {
		const result = m[1]?.toLowerCase() ?? "";
		if (BAD.has(result)) return "fail";
		if (result === "pass") passed = true;
	}
	return passed ? "pass" : "fail";
}
