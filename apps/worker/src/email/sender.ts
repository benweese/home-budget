/**
 * Who may send a bill to the Worker's `email()` handler. Email is weakly authenticated: the envelope sender can be forged by
 * anyone who can reach the address, so two layers stand in front of the parser (see docs/bill-email.md and the ADR):
 *
 * 1. the envelope sender must be on the allowlist, a Worker secret (`BILL_EMAIL_ALLOWLIST`, comma-separated addresses; never
 *    in a file), and
 * 2. when the message carries an `Authentication-Results` header, it must show SPF, DKIM or DMARC passing and none failing.
 *
 * Nothing here reads the body. Anything that fails is dropped without a reply (a reply would tell a stranger the address works).
 */

/** The addresses a secret names: lower case, one `@` each, nothing with spaces or angle brackets. Others are dropped. */
export function parseAllowlist(value: string | undefined): readonly string[] {
	if (value === undefined) return [];
	return value
		.split(/[\s,;]+/)
		.map((entry) => entry.toLowerCase())
		.filter((entry) => /^[^@\s<>]+@[^@\s<>]+$/.test(entry));
}

/** The envelope sender as a bare lower-case address ("<a@b>" becomes "a@b"). */
export function bareAddress(from: string): string {
	return from.trim().replace(/^<|>$/g, "").toLowerCase();
}

/** True only when the envelope sender is exactly one of the allowed addresses (no domain-wide match). */
export function senderAllowed(from: string, allowlist: readonly string[]): boolean {
	return allowlist.includes(bareAddress(from));
}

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
