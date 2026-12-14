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
   read, and neither is a credit (`-$50.00`, `($50.00)`, `$50.00 CR`). If two different amounts or two dates turn up, or a date
   like `03/04/2026` could be March 4 or April 3, it reads nothing for that part: it never guesses.
4. It finds the recurring bill whose **name** (or merchant name) appears in the email. Two bills from one vendor are told apart
   by the due day and then the amount.
5. Then, in your Discord channel:
   - **A normal bill** (due near the bill's usual day, and not more than 50% and $100.00 away from the last amount):
     "Set Cobweb Power & Light for December 2026 to $84.12 (from your email). To undo, put that month's line back to its usual
     amount on the Lynx Ledger." Only that month changes; the bill's rule is never edited.
   - **A big change, a far-off date, or no date:** "Check this bill: ..." and **nothing changes**. Set it by hand if it is right.
   - **Can't read it or can't tell which bill:** one line saying so; nothing changes.

> **Today:** setting one month from an email is not switched on: the per-occurrence writer needs a person and the schedule's own date, which an email does not have (ADR 0050). Until it is, Bob reads the bill, records
> what it would have set, and says "Found ... Setting one month from an email isn't switched on yet, so nothing was changed."
> Everything else (the allowlist, the checks, the Check lines) works now.

Nothing from the email is kept: no body, subject or address. The audit log holds the outcome, the bill's id, the month, the
amount and a short hash of the message id. Sending the same message twice sets it once (two copies arriving at the same instant
can both get through; that is harmless). The Worker writes at most 20 audit lines and posts at most 5 Discord lines an hour: more
mail than that in an hour is ignored until the hour has passed.

## Setup, click by click (once)

Steps marked **(unverified)** are menu paths this page could not confirm against a live dashboard; the Cloudflare documentation
for Email Routing is the reference ([Email Routing rules](https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/),
[route your first email](https://developers.cloudflare.com/email-service/get-started/route-emails/)). Use your own domain
where this says `<your domain>`; do not put it in the repository.

You need the Worker already [deployed](./deploy) and a domain on your Cloudflare account.

1. **Turn on Email Routing for your domain.** Open the [Cloudflare dashboard](https://dash.cloudflare.com/), select your account,
   then go to **Compute** > **Email Service** > **Email Routing**
   ([direct link](https://dash.cloudflare.com/?to=/:account/email-service/routing)), select your domain, and follow the
   prompt to enable Email Routing. It asks to add its mail records to the domain's DNS: **(unverified)** accept them only if
   you are not already using this domain for other email (they would replace where its mail goes). Use a domain or subdomain
   that does not receive your everyday mail.
2. **Make the bills address and send it to the Worker.** On the same page open the **Routing Rules** tab and choose **Create
   routing rule**. In **Email pattern** type `bills` and pick your domain (that makes `bills@<your domain>`). In **Action**
   choose **Send to a Worker**, and in **Worker** pick `home-budget` (the name of the deployed Worker). Choose **Save**.
   A rule that sends to a Worker needs no verified destination address; a destination address is only for "Send to an
   email" rules. (If you ever add one: **Destination Addresses**, enter the address, then open the verification email
   Cloudflare sends and choose **Verify email address**.)
3. **Say who may send bills.** Put the household's addresses in the `BILL_EMAIL_ALLOWLIST` secret, separated by commas, for
   example `gomez@example.com,morticia@example.com` (use the real addresses only here, never in a file). Either:
   - from a terminal in `apps/worker`: `npx wrangler secret put BILL_EMAIL_ALLOWLIST -c wrangler.generated.jsonc`, paste the
     list when asked, press Enter (the same way as the other secrets in [Deploying](./deploy)); or
   - in the dashboard: **Workers & Pages** > `home-budget` > **Settings** > **Variables and Secrets** > **Add**, type
     **Secret**, name `BILL_EMAIL_ALLOWLIST` **(unverified path)**, paste the list, **Deploy**.
     It must be a **secret**, not a plain variable. Without it the handler is off.
4. **Check it.** Forward any bill from an allowed address to `bills@<your domain>`. Within a minute the Discord channel
   (the one the `DISCORD_WEBHOOK_URL` secret posts to) gets one line. ✅ A line starting "Found", "Set" or "Check this bill",
   or one saying it couldn't read the email, means it works. ✅ A message from any other address gets **no reply and no Discord
   line** (that is on purpose). Nothing appears in Discord if `DISCORD_WEBHOOK_URL` is not set; the audit log still records it.

To turn it off: delete the routing rule (step 2) or delete the `BILL_EMAIL_ALLOWLIST` secret.

The Wrangler `addresses` setting could create the routing rule for you at deploy time, but this repository does not use it: the
local `wrangler.jsonc` stays free of account details and no config here touches Email Routing or DNS.

## Forwarding tips

- Forward **the whole message** (not as an attachment). A plain-text or HTML part is fine; a PDF attachment is not read.
- The vendor's name has to appear in the email (the subject or body) and be a recurring bill's name or its merchant name in the
  app. A bill named with fewer than four letters never matches: give it a longer name on the Recurring page.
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

## Limits

- Weekly items and paychecks are never matched; only bills that take money out.
- One due date and one amount per email. A statement with several accounts is "can't read it".
- The check thresholds (50%, $100.00, 10 days, 5 days) are constants in core, not Settings (a Setting would change what past
  emails meant).
