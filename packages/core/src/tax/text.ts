/**
 * What a tax record's text may hold (MR-444, MR-445): plain, short, and never a Social Security number. Nothing here reads a
 * form; it is the one place that decides whether a typed word is allowed to be stored.
 *
 * The app has no field for a Social Security number, and the text fields that do exist refuse anything shaped like one
 * (`ddd-dd-dddd`, nine digits in a row, or those nine digits with spaces, dots or any dash between the groups), so a number
 * pasted into a name, a note or a label is turned away rather than saved.
 */

/** Control, format (zero-width, direction overrides), private-use and unassigned code points, and the line and paragraph separators. */
const NOT_PLAIN_TEXT = /[\p{C}\p{Zl}\p{Zp}]/u;

/**
 * Three, two and four digits, split by at most one space, dot or dash each (hyphen, the Unicode dashes U+2010 to U+2015, the minus
 * sign, and the no-break space), with no digit touching either end.
 */
const SPLIT_NINE =
	/(?<!\d)\d{3}[\s.\-\u2010-\u2015\u2212\u00a0]?\d{2}[\s.\-\u2010-\u2015\u2212\u00a0]?\d{4}(?!\d)/u;
/** Any run of nine digits or more (a phone-sized or longer number is no label either). */
const LONG_RUN = /\d{9,}/u;

/** An Employer Identification Number as typed: two digits, one dash, seven digits. */
const EIN_SHAPE = /^\d{2}-\d{7}$/u;

/** True when `text` holds something shaped like a Social Security number. Look-alike (full-width) digits count as digits. */
export function looksLikeSsn(text: string): boolean {
	const plain = text.normalize("NFKC");
	return SPLIT_NINE.test(plain) || LONG_RUN.test(plain);
}

/** The longest a name, a label or a child's name may be. */
export const TAX_TEXT_MAX = 60;
/** The longest a "where it lives" note may be. */
export const TAX_WHERE_MAX = 200;

export type TextCheck =
	{ readonly ok: true; readonly text: string } | { readonly ok: false; readonly error: string };

export const SSN_WORDS =
	"That looks like a Social Security number. Never type one here: leave it out and keep it where it already lives.";

/** Spaces trimmed and runs of spaces made one, so the same label is the same text however it was typed. */
const tidy = (text: string): string => text.trim().replace(/\s+/gu, " ");

/**
 * A name or label: plain text, tidied, 1 to `max` characters (`TAX_TEXT_MAX` by default), and not shaped like a Social Security
 * number. `blank` is the sentence for an empty one.
 */
export function taxTextCheck(typed: string, blank: string, max: number = TAX_TEXT_MAX): TextCheck {
	if (NOT_PLAIN_TEXT.test(typed.trim())) return { ok: false, error: "Use plain text, with no line breaks." };
	const text = tidy(typed);
	if (text === "") return { ok: false, error: blank };
	if (Array.from(text).length > max)
		return { ok: false, error: `Keep it to ${String(max)} characters or fewer.` };
	if (looksLikeSsn(text)) return { ok: false, error: SSN_WORDS };
	return { ok: true, text };
}

/** True when `text` is a web address that carries a sign-in (`user:pass@host`, or a token in the query), which a note never keeps. */
export function hasCredentialsInUrl(text: string): boolean {
	return (
		/[a-z][a-z0-9+.-]*:\/\/[^\s/?#]*@/iu.test(text) ||
		/[?&](?:token|key|secret|password|pass|auth|sig|signature|code)=/iu.test(text)
	);
}

/**
 * The "where it lives" note: where the paper or the file is kept ("Filen, Taxes 2025 folder"). It may be empty. Plain text of at
 * most `TAX_WHERE_MAX` characters; a web address with a sign-in or token in it is refused, and so is anything shaped like a
 * Social Security number.
 */
export function whereItLivesCheck(typed: string): TextCheck {
	if (NOT_PLAIN_TEXT.test(typed.trim())) return { ok: false, error: "Use plain text, with no line breaks." };
	const text = tidy(typed);
	if (Array.from(text).length > TAX_WHERE_MAX) {
		return { ok: false, error: `Keep it to ${String(TAX_WHERE_MAX)} characters or fewer.` };
	}
	if (looksLikeSsn(text)) return { ok: false, error: SSN_WORDS };
	if (hasCredentialsInUrl(text)) {
		return {
			ok: false,
			error:
				"Leave out any web address that has a password, key or token in it. Say where the file is instead.",
		};
	}
	return { ok: true, text };
}

/**
 * An Employer Identification Number (an employer's or a childcare provider's), typed `12-3456789`: two digits, one dash, seven
 * digits. Blank is allowed (`text` is ""). It is not a Social Security number and is refused when it is shaped like one
 * (`ddd-dd-dddd`, or nine digits with no dash), so a person's own number can't be saved here by mistake.
 */
export function einCheck(typed: string): TextCheck {
	const text = typed.trim();
	if (text === "") return { ok: true, text: "" };
	if (EIN_SHAPE.test(text)) return { ok: true, text };
	if (looksLikeSsn(text)) return { ok: false, error: SSN_WORDS };
	return { ok: false, error: "Type the 9-digit employer number like 12-3456789, or leave it blank." };
}
