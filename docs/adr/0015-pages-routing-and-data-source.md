# 0015. Pages, a tiny router, and one data-source module

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

Partner's page is the first real screen. It needs a path per page, and it must read and write through the one
`DataSource` interface so the API-backed source can replace the mock without touching a page.

## Decision

- **Router:** the current path is a signal (`router.ts`), `navigate` changes it and the address bar, and the pages
  are one list in `routes.tsx` (`route-match.ts` is the pure matching, tested in Node). No library: there are a
  handful of exact paths, no nested routes. The query string is kept on `navigate`, so the mock switches survive.
- **`/` is a landing:** it reads the session and replaces itself with that role's page (`landingByRole`). Both roles
  land on Partner's page (`/spend`); the admin reaches the dashboard (`/dashboard`) with Switch page, and either
  role can open the other's page by its address.
- **Switch page:** a route with a `nav` label is listed in the header's "Switch page" navigation, driven by the
  registry (`navLinks`). Phone width: a compact row of plain links. From 56rem: a native `<details>` menu (Escape and
  leaving it close it). Links are real `<a href>` (they keep the query string); a plain click changes the page
  without a reload and moves focus to `main`.
- **A page = a controller + components.** The controller (`createSpendController`) holds the page's signals and
  talks to the `DataSource`; every money rule is `@home-budget/core` (parse the amount, `partnerHome`,
  `partnerCheck`); components only show signals. Tests drive the controller in Node and the page in a browser.
- **`src/data/index.ts` chooses the source.** The mock is the default and is loaded on demand (its own chunk). The
  `?mock=`, `?as=` and `?now=` switches work only while the source is the mock (`VITE_DATA_SOURCE` not `api`), so
  a build on the API ignores them.
- **Focus after Check** goes to the answer's heading (focusable by script only), and after Add it or a saved note to
  the confirmation (a `role="status"` region that exists before its text does). Layout effects do the moves, so
  there's no frame where focus is lost.

## Consequences

- Adding a page is a route (with a `nav` label if it belongs in Switch page) plus a component; `/gallery` and "page not found" use the same list.
- The mock's in-memory writes live for one page load (one source per load), so they survive a change of route.
- No undo yet: the data-source interface has no "remove entry".
