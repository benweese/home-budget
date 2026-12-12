# 0032. A flat sidebar, and the Account page as the hub for the rest

- **Status:** Accepted (the Menu button in the header on a phone is superseded by [ADR 0033](./0033-phone-bottom-tab-bar))
- **Date:** 2026-12-12
- **Supersedes:** the parts of [ADR 0031](./0031-a-grouped-sidebar-replaces-the-top-menu) about the three groups (Daily,
  Manage, Bob), the open-or-closed memory in `localStorage`, and the avatar menu at the sidebar's foot. What still stands
  there: the sidebar is a 15rem column from 74rem and a modal panel below it, measured in the page's own rem; the count slot on
  a link; the routes table is the one source; the links are real `<a href>`s; there is no `role="menu"`.

## Context

ADR 0031 gave the sidebar three folding groups and a pop-up at the foot. In use the folds were state to open, close and
remember, the Manage group held six pages the admin visits now and then, and the pop-up was one more thing to open, close
and lose (a household that is low vision pays for every extra control, most at 200% and 300% text). The owner picked, from
the options in the nav research, the flat list ("A2") and the foot as a link to the Account page ("B3").

## Decision

- **One flat list.** The sidebar is one `<nav aria-label="Switch page">` with one `<ul>`: Can I spend this?, Dashboard, The
  Lynx Ledger, Envelopes, Savings plans, Ask Bob, in the routes table's order. No groups, folds or headings, nothing
  remembered on the device (`sidebar-state.ts` and the `hb-sidebar-groups:` key are gone). The count slot stays; a later
  change feeds the Dashboard's flag count. There is no Manage link in the sidebar.
- **The foot is one plain link** to the Account page: the avatar, the name and a second line "Account and settings", 44px or
  more. On Account it is `aria-current="page"`; on Settings or any Manage page it has the same bar and bold words and its
  written name ends ", current section", with no `aria-current` (it is not the page you are on). With no name on file or a
  session that can't be read it is a plain "Account" link. The pop-up (`AccountMenu`, `use-disclosure.ts`) is removed.
- **The Account page is the hub.** After the name and role it lists the pages it leads to as labelled sections of rows, each a
  link and one plain line: "Manage" (admin: Reconcile, Aliases, Cards, Tags, Recurring, Money movements), then "Settings and
  help" (Settings for the admin, Help and emergency for everyone). Then your details, and last Switch person with Log out
  (the real app only). A row that has no page of its own (a later "Report a problem") is one entry in `ACCOUNT_EXTRA_LINKS`.
- **The routes table says where a page is reached from.** `home: "account"` (a row on the Account page, with `about`, and
  `accountSection` for the Manage editors) or `home: "foot"` (the Account page itself) replace `group` and `accountMenu`. A test
  holds every page to being reachable from the sidebar, the Account page or the foot, so a page can't be orphaned.
- **The "no in-page links to other pages" rule gets one sanctioned hub**: the Account page. Nothing else changes.

## Consequences

- Nothing to fold, remember or lose; at 200% text and 402px the whole list is about one row of scrolling, where three folds
  and a pop-up took about three.
- The admin's editors are one tap deeper (foot, then the row), and Log out is one tap deeper than before.
- Settings and the editors are no longer in the sidebar, so the page you are on is not marked there; the foot link carries
  "current section" instead.
- The old per-person `hb-sidebar-groups:<personId>` entries in `localStorage` are removed once, when the app loads
  (`legacy-storage.ts`; a refusing or missing storage is ignored), so no one keeps dead keys on a shared device.
- Log out is the last card on the Account page, one scroll below the lists at large text; moving it higher is left open.
- The end-to-end helpers that opened the Manage group or the avatar menu follow the new path (tag-gated, so they pass against
  both versions of the app).
- Alternatives left out: keeping a pop-up at the foot with Settings, Help and Log out in it (a control to open, close and lose
  focus from); the avatar in the header (the header grows to three rows at 200% text); a bottom tab bar on a phone (a separate
  decision, taken in [ADR 0033](./0033-phone-bottom-tab-bar) as icons without words: five labelled tabs break mid-word at 200% text and take 17% of the screen).
