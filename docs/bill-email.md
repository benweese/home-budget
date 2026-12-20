# Forward a bill by email

Forward a utility bill to the app's bills address and Budget Bob reads the **amount due** and the **due date**, finds the
recurring bill it belongs to, and either sets **that month's** amount or asks you to check it in Discord. It is **off until
you finish the setup below** (no allowlist means the handler reads nothing).

The rules are MR-340 in [Money rules](./money-rules#forwarded-bills); the safety design is
[ADR 0050](./adr/0050-forwarded-bills-by-email). Everything here uses made-up names (the Addams household, `example.com`).

## What happens when you forward a bill

1. You forward the bill from **your own address** (one of the addresses on the allowlist) to `bills@<your domain>`.
2. The Worker checks who sent it. An address that is not on the allowlist, a `From:` header that is not the same address as the
   sender, or a message whose `Authentication-Results` header (when there is one) says SPF, DKIM or DMARC failed, is **dropped
   without a reply** (one line in the audit log; nothing else). Cloudflare itself already turns away mail that fails the sender
   domain's DMARC policy before it reaches the Worker; that is the extent of its checking, so the Worker does not rely on it.
   **The allowlist alone can be forged**: what keeps a forged bill small is the checks in step 3 to 5, and today nothing is
   ever written (see the note below).
3. Bob reads the message. It looks only for a figure right after "amount due", "total due", "balance due", "amount owed",
   "payment of" or "autopay of", and for a date after "due", "pay by" or "will be drawn on". "Save $10" and "$5 off" are never
   read, and neither is a credit (`-$50.00`, `($50.00)`, `$50.00 CR`). If two different amounts or two dates turn up, it reads nothing for that part: it never guesses. A slash date is read the US way, month first (`01/06/2027` is January 6); one that can't be a date (`13/03/2026`, `02/30/2026`) reads as no date.
4. It finds the recurring bill whose **name** (or merchant name) appears in the email. Two bills from one vendor are told apart
   by the due day and then the amount.
5. Then, in your Discord channel:
   - **A normal bill** (due near the bill's usual day, and not more than 50% and $100.00 away from the last amount):
     "Set Cobweb Power & Light for December 2026 to $84.12 (from your email). To undo, put that month's line back to its usual
     amount on the Lynx Ledger." Only that month changes; the bill's rule is never edited.
   - **A big change, a far-off date, or no date:** "Check this bill: ..." and **nothing changes**. Set it by hand if it is right.
   - **Can't read it or can't tell which bill:** one line saying so (for a bill it can't place, it says what it looked for and how
     many of your bills it compared with, never the email's own words); nothing changes. See [Troubleshooting](#troubleshooting).

> **Today:** setting one month from an email is not switched on: the per-occurrence writer records a signed-in person (`changed_by` and the request row are NOT NULL keys to people, with no system person) and keys on the schedule's own date, which an email does not have (ADR 0050). Until it is, Bob reads the bill, records
> what it would have set, and says "Found ... Setting one month from an email isn't switched on yet, so nothing was changed."
> Everything else (the allowlist, the checks, the Check lines) works now.

Nothing from the email is kept: no body, subject or address. The audit log holds the outcome, the bill's id, the month, the
amount, what Discord answered and a short hash of the message id. Sending the same message twice sets it once (two copies arriving at the same instant
can both get through; that is harmless). The Worker writes at most 20 audit lines and posts at most 5 Discord lines an hour: more
mail than that in an hour is ignored until the hour has passed.

## What deploying does by itself

Deploying this change does **nothing visible**. The Worker gains an `email` handler, but no mail reaches it until a routing rule
sends an address to the Worker, and the handler reads nothing until the `BILL_EMAIL_ALLOWLIST` secret exists. There is no
migration, no new binding and no change to the Worker's config or the deploy workflow: an `email()` export needs no
`wrangler` setting, and a deploy leaves secrets and routing rules alone.

Once both exist, for each email the Worker: checks the sender against the allowlist (otherwise drops it silently), reads the
amount and date, finds the one recurring bill, and posts one line to Discord ("Found ...", "Check this bill ...", or "couldn't
read it"). Today it **never changes an amount**: the per-month writer is a stub (see the note above), so a normal bill gets
"Found ... nothing was changed".

## Setup, click by click (once)

Cloudflare's own pages are the reference ([route your first email](https://developers.cloudflare.com/email-service/get-started/route-emails/),
[routing rules](https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/)). Menu names move around:
the steps below say **(unverified)** where this page could not be checked against the live dashboard. Use your own domain where
it says `<your-domain>`; never put it in the repository. You need the Worker [deployed](./deploy) and a domain on your
Cloudflare account.

1. **Turn on Email Routing.** Open [this link](https://dash.cloudflare.com/?to=/:account/email-service/routing) (**unverified** link; or
   go to your account, then **Compute & AI** > **Email Service** > **Email Routing**). Choose your domain, then **Enable Email
   Routing** (or **Get started**).
2. **Add its DNS records.** Cloudflare lists the MX and SPF records it needs. Choose **Add records and enable**. **(unverified)**
   This changes where the domain's mail goes: do it only on a domain or subdomain that does not carry your everyday mail.
3. **Create the bills address.** Open the **Routing Rules** tab > **Create address** (or **Create routing rule**). In
   **Custom address** type `bills` (so it is `bills@<your-domain>`). **(unverified labels)**
4. **Route it to the Worker.** In **Action** choose **Send to a Worker**, in **Destination** pick `home-budget` (the deployed
   Worker's name), then **Save**. A Worker destination needs no verified address. (CLI alternative: `npx wrangler email routing
rules create`, see `npx wrangler email routing --help`.)
5. **Say who may send bills.** The `BILL_EMAIL_ALLOWLIST` secret is the household's addresses, comma-separated, for example
   `gomez@example.com,morticia@example.com` (real addresses only here, never in a file). Either run in `apps/worker`:
   `npx wrangler secret put BILL_EMAIL_ALLOWLIST -c wrangler.generated.jsonc`, paste the list, press Enter; or in the
   dashboard open **Workers & Pages** > `home-budget` > **Settings** > **Variables and Secrets** > **Add**, Type **Secret**,
   Variable name `BILL_EMAIL_ALLOWLIST`, paste the list, **Deploy** (**unverified** path). It must be a secret, not a variable.
6. **Verify.** In **Email Routing** the address shows as active. Forward a bill (below).

### Test it by forwarding a bill

1. From an address on the allowlist, forward a real bill email (the whole message, not as an attachment) to `bills@<your-domain>`.
2. Within a minute, the Discord channel (the one `DISCORD_WEBHOOK_URL` posts to) gets one line.
3. Expect "Found `<bill>` for `<month>` ... nothing was changed" for a normal bill, "Check this bill: ..." for a big change or a
   missing/far date, or one line saying it could not read it or tell which bill. Any of these means it works.
4. Mail from an address that is not on the allowlist gets **no reply and no Discord line** (on purpose; one audit line only).
5. Nothing shows in Discord if `DISCORD_WEBHOOK_URL` is not set; the audit log still records it.

To turn it off: delete the routing rule (step 4) or delete the `BILL_EMAIL_ALLOWLIST` secret.

The Wrangler `addresses` setting could create the routing rule at deploy time, but this repository does not use it: the local
`wrangler.jsonc` stays free of account details and no config here touches Email Routing or DNS.

## Forwarding tips

- Forward **the whole message** (not as an attachment). A plain-text or HTML part is fine; a PDF attachment is not read.
- The vendor's name has to appear in the email (the subject or body) and be a recurring bill's name or its merchant name in the
  app. A bill name of three letters (a utility called "LES") matches as a whole word, never inside another word ("unless", "lessons"). A name of fewer than three letters never matches, and neither does a name that is only a very common word ("the", "and", "for", "gas", "pay", "inc" and a few more): give it a longer name or an alias on the Recurring page.
- Forward from the address on the allowlist. Mail "sent on behalf of" another address, or from a mailing list, may fail the
  sender check and is dropped.

## Trying it locally (no account, no Email Routing)

The tests call the handler with a fake message (`apps/worker/test/email/`). To try it by hand, `wrangler dev` exposes a local
email endpoint (see Cloudflare's [local development for Email Workers](https://developers.cloudflare.com/email-routing/email-workers/local-development/);
the same example is in the [Email Service changelog](https://developers.cloudflare.com/email-service/platform/changelog/)).
Set `BILL_EMAIL_ALLOWLIST=gomez@example.com` in `apps/worker/.dev.vars`, start `npm run dev -w @home-budget/worker`, then:

```sh
curl -X POST 'http://localhost:8787/cdn-cgi/local/email' \
  --url-query 'from=gomez@example.com' --url-query 'to=bills@bills.example' \
  --header 'Content-Type: application/json' \
  --data-raw 'From: Gomez <gomez@example.com>
To: bills@bills.example
Subject: Fwd: Your Cobweb Power & Light bill
Message-ID: <local-1@example.com>
Content-Type: text/plain

Amount due: $84.12
Due Dec 15, 2026'
```

The `From:` header must be the same address as `from=`. **(unverified here:** the endpoint and request shape follow the example in
the changelog entry above; the dedicated local-development page was not reachable from this session and this command was not run
in this change. The automated tests are what cover the handler.) Nothing is sent to Discord unless a webhook is set.

## Troubleshooting

Forwarded a bill and nothing (or the wrong thing) came back? Read the newest audit lines. In the D1 console (**Storage & databases** >
**D1** > your database > **Console**), run:

```sql
SELECT at, action, after FROM audit_log WHERE table_name='bill_email' ORDER BY id DESC LIMIT 5;
```

`action` is `bill-email-` plus the outcome. `after` is JSON: `outcome`, a `reason`, the bill's `recurringId`, `month`, `amountCents`
and `post`. `post` is what happened to the Discord line, so you can tell "it never tried" from "Discord said no":

| `post`      | Meaning                                                                                                                                                                                                                       | What to do                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `sent`      | Discord took the line.                                                                                                                                                                                                        | Look in the channel the webhook posts to.                                |
| `off`       | `DISCORD_WEBHOOK_URL` is not set.                                                                                                                                                                                             | Set the secret (see [Deploy](./deploy)).                                 |
| `bad-url`   | The secret is not a Discord webhook address.                                                                                                                                                                                  | Paste the full webhook URL again; no spaces, no extra path.              |
| `failed`    | Discord, the network or its rate limit said no. `postWhy` says which: `http-429` (rate limit), `http-404` (the webhook was deleted: make a new one), `http-401`/`http-403` (the webhook was revoked), `timeout` or `network`. | Fix what `postWhy` says; a one-off `timeout` or `network` needs nothing. |
| `capped`    | 5 lines were already posted this hour.                                                                                                                                                                                        | Wait an hour; the audit lines are still all written.                     |
| (no `post`) | Nothing is posted for this outcome (a drop, a duplicate, an error).                                                                                                                                                           | See the next table.                                                      |

| `outcome` / `reason`                                                       | Why                                                                                                                                 | What to do                                                                                                  |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `unmatched` / `none`                                                       | No recurring bill's name appears as whole words in the email's subject or body. The Discord line says how many bills were compared. | Give the item a name that matches the vendor (at least 3 letters), or add the vendor's wording as an alias. |
| `unmatched` / `ambiguous`                                                  | More than one bill fits (two bills from one vendor with a similar day and amount).                                                  | Make the names more specific, or set the month by hand on the Lynx Ledger.                                  |
| `unread` / `no-amount`, `ambiguous-amount`, `zero-amount`, `too-large`     | No single "amount due" figure was found.                                                                                            | Set it by hand; forward the whole message, not a PDF.                                                       |
| `check` / `no-date`, `date-far`, `big-change`                              | Found the bill but a person should confirm.                                                                                         | Set it on the Lynx Ledger if it is right.                                                                   |
| `drop` / `sender-not-allowed`, `auth-failed`, `from-mismatch`, `too-large` | Stopped at the door, silently on purpose.                                                                                           | Forward from an address on the allowlist.                                                                   |
| `error`                                                                    | A bug; `reason` is its class name.                                                                                                  | Report it; the mail was not bounced.                                                                        |
| no line at all                                                             | The feature is off (no `BILL_EMAIL_ALLOWLIST`), or 20 lines were already written this hour.                                         | Set the secret, or wait an hour.                                                                            |

The line is written just after the post, so a crash in between would leave a Discord line and no audit line.

## Limits

- Weekly items and paychecks are never matched; only bills that take money out.
- One due date and one amount per email. A statement with several accounts is "can't read it".
- The check thresholds (50%, $100.00, 10 days, 5 days) are constants in core, not Settings (a Setting would change what past
  emails meant).
