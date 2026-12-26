# home-budget

A simple family cash-flow app: it forecasts what's safe to spend, keeps weekly envelopes, and syncs with the
bank. It runs on Cloudflare Workers + D1, and it's built to be accessible by default.

It is built for one household and is in real use. These pages say how each part works, the money rules it follows and
why it is built the way it is. Every example uses the made-up Addams household.

## What's here

- [Supported devices](./devices): where the app has to work and look right.
- [Accessibility](./accessibility): the WCAG target and the rules every page follows.
- [Design research](./design-research): what good budgeting, admin-page, menu and dashboard design looks like, with sources, and what it means for the page redesigns.
- [Help and Emergency](./help-and-emergency): the plain-language pages for the people who use the app, and how they are built.
- [Partner's page](./partner-page): "Can I spend this?" for the member: the answers, Add it, Undo, Move money and the message to the admin.
- [Year in review](./year-review): where a year's money went: by envelope and store, what the funds saved, and seven plain-English insights, with what counts, privacy and limits.
- [Spending breakdown](./breakdown): one fund's or one tag's spending as a PDF to send to someone, and what it leaves out.
- [Monthly recap](./recap): how last month went against the average of the six before it, by envelope, store and owner, on the page and in Discord, with what counts, privacy and limits.
- [The dashboard](./dashboard): the admin's page, from the verdict at the top to Add a charge, and what a member sees of it.
- [Warning flags](./flags): the things the app warns about (an unusual or doubled charge, a new subscription, a missing bill, an envelope running out), and the mark you set yourself.
- [Insights widgets](./insights): "Where is the money going?" as five dashboard cards, made by plain rules with no AI.
- [The Lynx Ledger](./ledger-page): the day-by-day view, the Danger zone, moving between days and Add a transaction.
- [The Reconcile page](./reconcile-page): what each button does, what needs a decision, the last run and the run history.
- [The Aliases page](./aliases-page): the admin's list of bank words that name a merchant, what a new Match would catch, and Try a bank line.
- [The Merchant cleanup page](./cleanup-page): the admin's step-by-step screen for bank names no alias catches: name each place once, skip, or go back; one alias per step.
- [The Cards page](./cards-page): the admin's list of cards (last four digits, whose, from which day to which day), End and Remove, and a look-up of whose a pasted bank line is.
- [The Tags page](./tags): the household's short list of tags on purpose (Bill, Subscription, Gift), how a note's `#word` is read against it, and the usage numbers for Insights.
- [The Recurring items page](./recurring-page): the admin's list of bills, paychecks and transfers that repeat, with add, change, End and Remove, and when each rule falls.
- [The Settings editor](./settings-page): the admin's form for the household settings: effective-dated changes, going live asking first, and the admin's phone number kept masked.
- [The Envelopes page](./envelopes-page): making, changing, closing and reopening custom and fund envelopes, private ones, and what the server checks.
- [Sale events](./sale-events): a one-off sale (Black Friday) with its own budget: tag purchases with its word, read what is left in words, a warning when over, and the leftover once it has closed.
- [The Money movements page](./money-movements-page): the admin's list of words that mean a transfer, a loan or an allowance, what a new Match would catch, and Try a bank line.
- [The Household setup wizard](./setup-wizard): the admin's first run, step by step: people, bank, paydays, envelopes and settings, saved through the pages' own routes, and the note that asks to finish.
- [Planned costs](./planned-costs): costs the household knows are coming: needs feed the forecast on their day, and a want gets a "Can we afford it?" answer.
- [Christmas](./christmas): a gift list for each year, a budget for each buyer, days till Christmas and gifts bought; the admin closes a year.
- [Reminders](./reminders): free-form reminders (text and a day) the household shares; due and overdue ones show in the app, and Bob pings Discord once on the day.
- [Receipts](./receipts): a photo or PDF of what was bought, read by Bob into a form that a person checks, with a warning when the items don't add up to the total.
- [Savings plans](./savings-plans): the planner: how long to save for something and what to set aside, goals on envelopes, private plans, and the one way a plan is written.
- [What if](./what-if): try a raise, a job loss, a skipped bill or a new expense without saving anything, see the balance line move, and how long the money would last if income stopped.
- [Debts](./debts): what the household owes, when each debt is paid off, the plan that clears store deals before their deadlines, and what to set aside from each paycheck.
- [College](./college): what college may cost each kid, what the 529 savings may cover, the school years with two in college at once, and the monthly saving that would cover it.
- [Retirement](./retirement): retirement accounts and Social Security estimates, and what they may make a month, as ranges in today's dollars.
- [Taxes](./taxes): the year's tax forms in one list, which have arrived, where each lives, and the few numbers a photo can't carry, for H&R Block (no tax is ever worked out, and no Social Security number is kept).
- [The Bill calendar](./bill-calendar): a month of what is due each day and what comes in, with each day's ending balance and where it stands against the cushion.
- [Bob](./bob): the helper that explains the numbers and proposes small changes for you to confirm: how an answer is made, the tools, the chips, the validator that keeps every number from the facts, and how to add a tool.
- [Money rules](./money-rules): the rules the money math follows, each with a worked example, and what is and isn't built.
- [Importing the history](./import): the one-time tool that loads a spreadsheet download into the local database, checks it, and compares it with the bank, and writes the checked data as a file you load into the real app. The load itself isn't run by any tool here.
- [Data model and roles](./data-model): the tables, what an Admin and a Member may read and do, how sign-in works and the `now` override.
- [Hourly jobs](./hourly-jobs): the one hourly trigger and how it decides which jobs are due.
- [Deploying](./deploy): releasing and deploying the app, the demo and the public demo on Cloudflare, their secrets, and the generated config they use.
- [Operations runbook](./ops-runbook): the nightly encrypted backup, the restore drill, key custody, the monthly off-site copy and the alerts.
- [Report a problem](./report-a-problem): the Account page's row and Discord's `/bug` that file one GitHub issue, what is cleaned out of the words, the hourly limit, and the click-by-click setup.
- [The Discord bot](./discord-bot): the slash commands and messages in your private server, how to set the bot up click by click, and why its one address is public.
- [Forward a bill by email](./bill-email): forward a bill to the app's bills address and Bob sets that month's amount, or asks you to check it; the click-by-click setup and the safety rules.
- Developer notes, moved out of the folders' `CLAUDE.md` files: the Worker ([config and database](./dev/worker-setup), [the API](./dev/worker-api), [page by page](./dev/worker-pages), [bank, jobs and backup](./dev/worker-jobs), [Discord and Bob](./dev/worker-bots)), the web app ([shell and data source](./dev/web-shell), [page by page](./dev/web-pages)), [core, module by module](./dev/core-modules) and [lint](./dev/lint).
- [Threat model](./security/threat-model): the risks, what controls them today and what's still missing.
- [Hardening status](./security/hardening): what is built (cookies, headers, rate limits, secrets, input, audit log), what is not and why, and where each is proved.
- [Decisions](./adr/): architecture decision records (ADRs), one per decision, with the reasons.
- For agents and reviewers: [Zones](./ZONES) (what an agent may do where) and [tasks agents could not land](./IMPOSSIBLE).

## The code

- **App:** [benweese/home-budget](https://github.com/benweese/home-budget), a TypeScript monorepo
  (`packages/*`, `apps/worker`, `apps/web`, `apps/landing`, and these docs in `docs/`).
- **End-to-end and accessibility tests:** [benweese/home-budget-e2e](https://github.com/benweese/home-budget-e2e).
- Releases and the changelog come from the commit history ([releases](https://github.com/benweese/home-budget/releases)).

This site is edited through pull requests only, like the code.
