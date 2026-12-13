# 0031. A grouped, collapsible sidebar replaces the top menu

- **Status:** Accepted (the groups, their remembered state and the foot pop-up are superseded by [ADR 0032](./0032-flat-sidebar-and-account-page); the Menu button in the header on a phone is superseded by [ADR 0033](./0033-phone-bottom-tab-bar); the column, the panel and the count slot stand)
- **Date:** 2026-12-10
- **Supersedes:** the two addenda to [ADR 0015](./0015-pages-routing-and-data-source) called "the page menu" (one hamburger at
  every width) and "the menu bar and the avatar menu" (a menu bar from 56rem, the hamburger below it), and the "Manage group"
  addendum's menu-bar and hamburger drawing. What still stands there: the routes table is the one source, the links are real
  `<a href>`s, Manage is for the admin only, there is no `role="menu"`.

## Context

The page list kept growing (Daily pages, the admin's editors, Ask Bob, soon a savings page, an inbox and more editors), and a
row of links with one Manage disclosure had run out of room. The owner asked for a left sidebar with grouped, collapsible
sections, the avatar menu at its foot and, on a phone, the same sidebar as a panel the Menu button opens.

## Decision

- **Three groups, from the routes table.** A route says `group: "Daily" | "Manage" | "Bob"`; no `group` means Daily, so a new
  everyday page lands in the right place without a line. `NAV_GROUPS` in `route-match.ts` is the order. Account and Settings stay
  in the avatar menu (`accountMenu: true`). A group with no pages for this person is not drawn.
- **A group is a native `<details>` / `<summary>`**, not a button with `aria-expanded`. The browser keeps the state, the Enter and
  Space keys and the hiding of the links, with no script of ours to get wrong; the summary is a 44px target and says expanded or
  collapsed. It is deliberately not `use-disclosure` (that is for pop-up menus that close on Escape and on a press outside: a
  sidebar group must stay open). Group names are not headings, so they do not crowd heading navigation; they are inside the one
  `<nav aria-label="Switch page">`.
- **Open or closed is remembered per person, per device**, in `localStorage` under `hb-sidebar-groups:<personId>` as
  `{"closed":["Bob"]}` (a missing group is open, so a first visit has every group open). With no person (the session not yet
  read) nothing is read or written; a storage that throws is ignored. The key holds no name and no money, only group names.
- **A count slot on a link** (`badge: { count, words }`): a drawn pill hidden from a screen reader (99+ over 99) and the same
  number in words inside the link's name. `nav-counts.ts` is the one signal a feature feeds: today the Dashboard link's count of open warning flags (`pages/flags/flags-count.ts`), later the inbox.
- **Wide: permanent, 15rem, from 74rem. Narrow: a panel.** Below the threshold the header's "Menu" button (three lines and the
  word, 44px) opens the same sidebar in a modal `<dialog>` at the left edge (no animation): focus moves in, Escape or Close or a press
  on the page behind closes it, focus returns to the Menu button (or goes to the page after a page is picked), the page behind is inert and
  does not scroll. A native modal dialog does the inertness, the Escape and the scroll lock with no script of our own to trap focus.
  The panel's content is only rendered while it is open, so there is never a second copy of the navigation in the page.
- **74rem, not 56rem.** The pages are laid out for a 56rem (tables) to 60rem (the Ledger, Partner's page) column; a 15rem sidebar
  from 56rem would leave them 41rem. From 74rem the page keeps 59rem. It is one constant (`SIDEBAR_FROM_REM`, with the same number
  in `app.css`'s container query) if the owner prefers another. The page-level tiers that would otherwise start inside the
  sidebar band (the three-column page layout, Reconcile's body, the editor beside a list) start 15rem later.
- **Measured in the page's own rem.** A media query counts a rem as the browser's default 16px, so 200% or 300% text would keep the
  sidebar and squeeze the page. The width test is a CSS container query on the shell box (container queries count the page's own
  rem), and the same width is read in script with a hidden probe element (`useRemWide`), so large text switches to the panel.
- **The locked page keeps its scrollbar's room** (`scrollbar-gutter: stable` while the panel is open), so a window just under 74rem does
  not measure as wide the moment the page's scrollbar goes, which would close the panel it just opened; the panel is `min(20rem, 100% - 44px)`
  wide (100% of a fixed box is the window without its scrollbar), so a strip of the page is always left to press on.
- **The demo login stays in the header** (the banner landmark), so the sidebar holds pages and the avatar only. The brand stays there too.

## Consequences

- One navigation to learn at every width, and room for more pages and groups; the admin's editors are one fold away, and
  what a person folds stays folded.
- The old menu bar, hamburger and `SiteNav` are gone; tests that asserted them assert the sidebar, and the end-to-end suite's
  `tests/support/menu.ts` helpers find the menu in either version.
- The wide page is 15rem narrower, so every wide layout was re-checked and three thresholds were shifted.
- A later change to the width is one constant and one query; a later group is one `NAV_GROUPS` entry.
- Alternatives left out: a button with `aria-expanded` (more code for the same behaviour); a media query for the width (wrong at
  large text); hover to open (not keyboard or touch friendly); an animated drawer (the app has no animation).
