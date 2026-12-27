# apps/web

The front end: Preact + Signals, built by Vite into `dist/`, which the Worker serves as static assets. Each rule says when it applies and why; the long notes are in `docs/dev/`.

## Pages and data

- **Writing a page** (`src/pages/<name>/`): a controller (signals, talks to the `DataSource`), a pure View component whose props are state, view, `ui` and focus (so `/gallery` and the tests can draw every state), a `*-words.ts` file and a CSS file imported in `main.tsx` after `app.css`. Keep page sheets after `app.css` so a page's own border can override the shared card edge.
- **Reading or writing data:** only through `getDataSource()`, never `fetch` in a page. A new `DataSource` method goes into the interface, the mock, the API source and the shared contract test (`test/contract/data-source-contract.ts`) in one change, or the two sources drift.
- **Money:** no money maths in a page; call core's view model on the snapshot. Draw every figure with `Money` / `MoneyParts`, and never hand-write a sign or colour an amount (MR-160), so out and in read the same everywhere.
- **Sentences** come from core's view models or the page's `*-words.ts`, never inline in a component. Help and Emergency never name a password vault, an address or any credential.
- **A person is named on screen only with `AvatarName`**, so the name never shows without the avatar and never gets cut.
- **A drag is only a shortcut** (ADR 0023): every move also works by key and by a button or form field (WCAG 2.5.7), on desktop too.
- **Navigation:** on a phone the bottom tab bar (`TabBar.tsx`, ADR 0033: four page tabs (Can I spend this?, The Lynx Ledger, Goals, Ask Bob) and a Menu button that holds the rest, Envelopes and the Dashboard included; icons only with hidden full names, `TAB_BAR_SHOWS_WORDS` flips the words on) is the thumb's way to the four daily pages and the Menu opens the same panel; its model is `tab-bar.ts`, so a new page never needs the bar edited. No page adds its own fixed or sticky box at the bottom of the screen (the bar covers it; a test fails for one), and nothing in a page reads the header for a Menu button. The sidebar is the one way between the everyday pages, and the Account page (`/account`) is the one hub for the rest (the admin's editors, Settings, Help, Log out): no "Back to ..." and no other new in-page link to another page. The only other links are the Ledger's Search button, envelope cards to their charges, the hub pages' rows, the Help footer and the one "Open the setup steps" button on the Finish setting up note (it has no other way in for someone who doesn't know the Account page); don't add more. A new page is one entry in `routes.tsx` (made with `lazyPage` and exported from `other-pages.ts`, so it stays out of the first script): a `nav` label puts it in the sidebar, `home: "bills"`, `"goals"` or `"reports"` (with `about`) a row on that hub page (ADR 0052; prefer a hub to a new sidebar entry), `home: "account"` (with `about`) a row on the Account page, and a test fails for a page that is reachable from neither.
- **Mock switches** (`?mock=`, `?as=`) are dev and test only and inert in an API build; the stub login code exists only in the `localdev` build. Don't read a switch from the address anywhere else.

## Look and accessibility

- **Sizes in rem, breakpoints in the page's own text size** (`useMatchMedia`, `useRemWide`, container queries): a media query counts rem as 16px, so 200% text escapes it. Check 320px and 402px at 100%, 200% and 300% text; nothing scrolls sideways.
- **Grid tracks** use `minmax(0, 1fr)`, or large text pushes the page wider than the screen.
- **DOM order is the focus order:** never reorder with CSS for the sighted layout.
- **Words before colour:** every status has text (`statusText` in `src/health.ts`).
- **No disabled style on `Button`:** pass `unavailableReason` (aria-disabled plus a linked, visible reason).
- **A write button** makes its request id once per press and reuses it on a retry until the server answers, so a retry writes once. A new press gets a new id.
- **Text from Bob or a model** is drawn as plain text (one `<p>` per line), never as HTML.
- **A button's `aria-label`** contains its visible text (WCAG 2.5.3), or voice control can't say it.
- **The dashboard edit grid** loads gridstack only through its dynamic import and never its CSS; Preact renders the cards once, in a fixed order, and the library owns their positions.
- **A control that disappears when pressed** (Clear the search, Show all) hands focus to a named target, or focus is lost.
- **Strict CSP:** no inline script or style, no `style=""`; draw SVG geometry with attributes. Setting styles through the CSSOM is fine.
- **A new state** goes on `/gallery` inside `State` (a visible caption plus `StateScope`), and a repeated landmark gets `aria-labelledby={useLabelledBy(titleId)}`, or axe's `landmark-unique` fails.
- **`vite.config.ts` dedupes `preact`:** the docs workspace hoists Preact 10, and without the dedupe `@preact/signals` binds to it and signal updates never re-render.

## Tests and dev

- Pure helpers run in Node (`test/*.test.ts`); components run in a real browser (`test/components/`, `vitest.components.config.ts`), because layout and CSS geometry need one.
- Dev: `npm run dev:web` (vite build --watch) and `npm run dev:worker` in two terminals. Run `npm run app:a11y` after changing a page.

## Notes (read before touching that area)

- Entry, header and sidebar, shared look, components, list kit, avatars, routes and menu, demo build, gallery, PWA, data source and mock switches: `docs/dev/web-shell.md`
- Page by page (Ask Bob, envelopes, dashboard and its editor, admin editors, Account, Reconcile, Help, Ledger and Search, flags, savings plans): `docs/dev/web-pages.md`
