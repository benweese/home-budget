# 0052. A shorter menu: three hubs for bills, goals and reports

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

The flat sidebar of [ADR 0032](./0032-flat-sidebar-and-account-page) assumed six everyday pages. It reached fourteen, plus
Account, and on a phone the Menu panel had to be scrolled. Three layouts were prototyped: headings inside the same list
(nothing moves, the list stays as long), three hub pages (a shorter list, one more press for the pages inside), and a grid of
tiles. The owner picked the hubs.

## Decision

- The menu has eight entries: Can I spend this?, Dashboard, The Lynx Ledger, Envelopes, **Bills and dates**, **Goals**,
  **Reports**, Ask Bob, then the Account link at the foot.
- A hub is a page (`/bills`, `/goals`, `/reports`) listing its pages: one native link and one plain line each, drawn like the
  Account page's lists. Bills and dates holds Bill calendar, Reminders, Planned costs and Receipts. Goals holds Savings plans,
  Christmas, Debts, Retirement and College. Reports holds Monthly recap, Year in review, Spending breakdown, What if and Taxes (wide screens only).
  Every page keeps its address.
- Monthly recap, Year in review and Spending breakdown move from the Account page to Reports, and Retirement moves from the
  admin's Account page to Goals, where both people see it (a Member reads it, only the admin changes it).
- The routes table says it all: a hub is a route with `hub`, a page inside one has `home` set to it and an `about` line. A new
  page is one entry; the hub lists it and the menu marks the hub. Hubs never list an admin-only page.
- A hub's entry carries the counts of the pages inside it (what is due, on Bills and dates) and is marked
  `aria-current="true"` while you are on one of them.
- On a phone the third tab of the bottom bar is **Goals** in place of Savings plans ([ADR 0033](./0033-phone-bottom-tab-bar)),
  marked as the current section on Savings plans, Christmas, Debts, Retirement and College.

## Consequences

- The menu fits a phone screen without scrolling at default text size.
- Nine pages that were in the menu are one press further away (the three from the Account page are no further). Nothing is nested more than once.
- No folding groups, pop-ups or remembered state, as before.

## Update (2026-12-29)

Ask Bob is no longer a menu entry: the page was removed, and Bob is the box at the top of Can I spend this? and three other
pages ([ADR 0033](./0033-phone-bottom-tab-bar)). The menu has seven entries.
