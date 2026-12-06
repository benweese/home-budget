# 0024. Discord alerts by channel webhook, one message per tick

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

The only signals that something broke were the dashboard's job-health line and Cloudflare's Issues list, which nobody
looks at unprompted (the audit called this out: nobody is told when something fails). The owner already uses a Discord
server and asked for the messaging and logging to go there. No bot, channel layout or earlier Discord setup was recorded
anywhere, so the simplest thing that works was chosen.

## Decision

- **A channel webhook, not a bot.** A webhook is one address that can only post into one channel: no bot account, no
  token with read rights, no gateway connection, no library. The address is the Worker secret `DISCORD_WEBHOOK_URL`: never a
  var, never in a config file, a log or an answer. It is read in two places only (the hourly trigger and the crash alert), and a
  source test says so. A value that isn't a `discord.com` webhook address is never posted to.
- **Outbound and one-way.** Nothing in Discord can reach the app. There is no command, no reply and no household chat: the
  plan keeps messaging out of the app (Signal or iMessage), and the "Text" button stays an `sms:` link.
- **One message per tick.** A tick that ran something sends a single post with a line per job (so the webhook's rate
  limit, about thirty a minute, is never close); a tick that ran nothing says nothing. A crashed request is throttled to one
  alert per ten minutes per isolate.
- **Words, never values.** Lines are job names, codes, counts and the app's own plain sentences (the three error classes
  written to hold no value). No amount, name, note, bank text or id. `allowed_mentions` is empty, so no text can ping anyone.
- **Never in the way.** A post has a five second limit, never throws, never logs and is not retried. A failed post changes
  nothing about the job that already ran, and the invocation still fails as before when a job failed, so Cloudflare's Issues
  alert stays a working second path.

## Consequences

- Discord (a third party) learns when the app pulled, backed up or failed, and roughly how many lines moved. That is the
  accepted price of hearing about a failure without opening anything.
- Anyone with the webhook address can post fake notices to the channel. It can't read anything. If it leaks: delete the webhook
  in Discord and make a new one.
- A later chat or button (a bot) would be a new decision with its own ADR.
