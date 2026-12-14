# 0050. Forwarded bills by email: an allowlist, no guessing, a threshold and no bodies kept

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

A household member should be able to forward a utility bill to the app and have that month's amount set from it, instead of
typing it. Inbound email is the weakest door the app has: the sender of an email can be forged by anyone who learns the
address, and a bill's text is written by a stranger (and full of offers with dollar figures). The Worker's `email()` handler
(Cloudflare Email Routing, "Send to a Worker") is called for every message that reaches the address, and a handler that throws
bounces the message back to whoever sent it.

## Decision

- **Who:** the envelope sender must be exactly one address on the `BILL_EMAIL_ALLOWLIST` Worker secret (comma-separated; a
  secret, never a file, so no real address is ever in the repository). When the message has an `Authentication-Results` header it
  must show SPF, DKIM or DMARC passing and none failing. A message with no such header is let in on the allowlist alone: we have
  not confirmed that Email Routing always adds one, and a header a sender writes themselves proves nothing, so it is a second
  layer and never the only one. With no allowlist the handler is off and reads nothing.
- **What if not:** a silent drop, never a reply (a reply tells a stranger the address works, and `setReject` is a bounce). One
  audit line, at most 20 an hour, so a flood can't fill the log.
- **Never guess:** the parser (MR-340) reads only an amount that follows a "pay this" label, ignores offers and money already
  paid, and returns nothing when two amounts or two dates disagree. A bill is matched to one recurring item by its name (or
  merchant and alias words) appearing as whole words; anything but exactly one candidate is left alone.
- **A threshold before a write:** a result that is more than 50% and more than $100.00 from the item's last actual (or whose
  due date is far from the item's day, or that has no date) is not written: Discord gets "Check this bill" and a person sets it.
  A normal result sets **that month's occurrence only**, never the recurring rule (rule tables are written by people only).
- **Keep nothing:** no body, subject, sender or address is stored. An audit line holds the outcome, a reason word, the item's id,
  a month, cents and the first 16 hex digits of SHA-256 of the message id. The same message id twice is handled once.
- **Never throw:** every failure ends in an `error` audit line and a normal return, so mail is never bounced by a bug.
- **One seam for the write:** `setOccurrenceAmount(env, recurringId, month, cents)` in `src/email/occurrence.ts` is the only
  place a month is set. Per-occurrence overrides are separate work; until they are on `main` it is a stub that records a
  proposal and says nothing changed. Swapping in the real writer changes that one function.
- **No new table or migration:** audit lines are the record.

## Consequences

- A person with the allowlisted address (or control of that mailbox) can post a bill. That is the trust boundary; the threshold
  and the "set one month only, with an undo hint" keep a wrong or forged bill small and visible.
- A bill the parser can't read gets one Discord line asking a person to set it by hand: nothing is guessed to be helpful.
- A vendor with a name under 4 letters never matches (too common to trust); give the item a longer alias or set it by hand.
- Email Routing setup is by hand in the Cloudflare dashboard (`docs/bill-email.md`); no config in this repository touches
  Email Routing, DNS or an account.

## Alternatives considered

- **Reject at SMTP time** (`setReject`): tells the sender the rule; a silent drop leaks less.
- **Trust the header alone:** a header is text anyone can write.
- **Let a model read the bill:** a model's number must never reach a write (MR-227); fixed rules can be tested to the cent.
- **Store the email for later review:** a bill holds an account number and an address; keeping nothing is the safe default.
