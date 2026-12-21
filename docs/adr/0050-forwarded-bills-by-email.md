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
  secret, never a file, so no real address is ever in the repository). Addresses are ASCII only: a look-alike such as the Kelvin
  sign (which lower-cases to a plain `k`) never matches. The parsed `From:` header must be one address equal to the envelope
  sender, so a forged envelope with a different header (or the reverse) is dropped. When the message has an
  `Authentication-Results` header it must show SPF, DKIM or DMARC passing and none failing; a message with no such header is let in
  on the allowlist and the From check alone. With no allowlist the handler is off and reads nothing.
- **The allowlist alone is spoofable, and we say so.** Anyone who learns an allowed address can try to send as it, and the
  `From:` check only compares two things the same sender writes. What limits the damage is the rest of the design: Cloudflare
  rejects mail that fails the sender domain's own DMARC policy before it reaches the Worker (it is not a check we can see or
  rely on for a domain with no policy); a forged bill still needs a labelled amount, a matching recurring item, a due date within
  10 days of that item's day and an amount within 50% or $100.00 of the last actual (anything else is only a "Check this bill"
  line); a write changes one month, never the rule; and the write is the Ledger's own one-date edit (see below). The caps below bound
  what a flood can do.
- **What if not:** a silent drop, never a reply (a reply tells a stranger the address works, and `setReject` is a bounce).
- **Caps, per hour:** at most 20 audit lines of any kind (10 of them for dropped mail, so strangers can't use up the room for a
  real bill) and 5 Discord posts. Past the 20-line cap a message is ignored before it is read: no parse, no write, no post, no
  line. Past 5 posts the lines are still written (with `post: "capped"`) and nothing more is posted until the hour passes (a real bill is then only in the
  audit log; set it on the Ledger).
- **Bounded work:** the raw stream is counted as it is read (not trusted from `rawSize`) and cancelled at 1 MiB; at most 100,000
  characters of text or HTML are read; the HTML-to-text pass is one linear scan (a tag is at most 2,000 characters, an unclosed
  script, style or comment drops the rest), because a Worker that runs out of CPU cannot catch it and the message would bounce.
  Tests assert that a megabyte of unclosed tags finishes in well under a second.
- **Never guess:** the parser (MR-340) reads only an amount that follows a "pay this" label, ignores offers and money already
  paid, and returns nothing when two amounts or two dates disagree, when an amount is negative or in brackets or marked `CR` or "credit"
  (a credit, never owed), and when a date is not a real date. A slash date is read month/day (US household; this amends the first design, which
  read `03/04/2026` as no date); the 10-day check against the item's day still stops a wrong month being written. A bill is matched to one recurring item by its name (or
  merchant and alias words) appearing as whole words; anything but exactly one candidate is left alone.
- **A threshold before a write:** a result that is more than 50% and more than $100.00 from the item's last actual (or whose
  due date is far from the item's day, or that has no date) is not written: Discord gets "Check this bill" and a person sets it.
  A normal result sets **that month's occurrence only**, never the recurring rule (rule tables are written by people only).
- **Keep nothing:** no body, subject, sender or address is stored. An audit line holds the outcome, a reason word, the item's id,
  a month, cents, what Discord answered (`post`: `sent`, `off`, `bad-url`, `failed` or `capped`) and the first 16 hex digits of
  SHA-256 of the message id. The same message id twice is handled once. The `audit_log` is append-only (a trigger refuses an
  UPDATE), so the line is written **after** the post, with its answer: a crash between the two leaves a post and no line.
- **Never throw:** every failure ends in an `error` audit line and a normal return, so mail is never bounced by a bug.
- **One seam for the write:** `setOccurrenceAmount(env, recurringId, month, cents)` in `src/email/occurrence.ts` is the only
  place a month is set. It was a stub until the owner chose a reserved system person (**Decision, 2026-12-20**): the app
  creates `system-bob-email` the first time a bill is set (no role, archived from the start, so no list, picker or count shows it, and it cannot sign in; no migration, so no seed or count has to know about it) as the
  actor the change row and the request's work row need. The writer reads the Ledger as the household's admin, finds the item's one
  planned date in the due date's month (`billOccurrenceInMonth` in core), runs `occurrenceEditCheck` and saves through the route's
  `occurrenceWrite` with that actor and the message's id hash as the request id, so a retry writes once and the Put it back on the
  Ledger undoes it. It writes nothing, and says why, when the date is not open, is one of several, or is already that amount.
- **Check-then-act races, accepted:** the hour caps, the duplicate check and the line that follows are separate statements on
  D1, not one transaction. Two copies of the same message delivered at the same instant can both pass the duplicate check (two
  Discord lines; the same amount is set once more and the second is refused as already that amount), and a burst can overshoot a cap by
  a line or two. A message with no `Message-ID` is identified by a hash of its date, subject and size, so two different messages
  that agree on all three look like one: the second is ignored as a duplicate. Both are safe failures (nothing extra is written).
- **No new table or migration:** audit lines are the record; the reserved person is written on first use.

## Consequences

- A person with the allowlisted address (or control of that mailbox) can post a bill. That is the trust boundary; the threshold
  and the "set one month only, with an undo hint" keep a wrong or forged bill small and visible.
- A bill the parser can't read gets one Discord line asking a person to set it by hand: nothing is guessed to be helpful.
- A vendor name matches only as whole words, and only with 3 or more letters (a utility called "LES" works; "unless" does not match it). Names under 3 letters, and names that are only a very common word (a short stop-list such as "the", "gas", "pay"), never match by themselves: give the item a longer alias or set it by hand. A 3-letter name still needs the same date and amount checks and exactly one candidate.
- Email Routing setup is by hand in the Cloudflare dashboard (`docs/bill-email.md`); no config in this repository touches
  Email Routing, DNS or an account.

## Alternatives considered

- **Reject at SMTP time** (`setReject`): tells the sender the rule; a silent drop leaks less.
- **Trust the header alone:** a header is text anyone can write.
- **Let a model read the bill:** a model's number must never reach a write (MR-227); fixed rules can be tested to the cent.
- **Store the email for later review:** a bill holds an account number and an address; keeping nothing is the safe default.
