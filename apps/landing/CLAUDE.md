# apps/landing

The front door: a static landing page (`index.html`) and a 404 (`404.html`), plain HTML and one CSS file, built by Vite
into `dist/` and served by its own assets-only Worker (`wrangler.jsonc`). ADR 0022; deploy steps: docs/deploy.md.

- **No script, no inline style, no third-party origin.** `public/_headers` is `default-src 'none'` plus this origin's styles,
  images and font. `test/page.test.ts` and `npm run landing:a11y` fail on a `<script>`, a `style=` or an outside link.
- **Always dark, one product.** `src/landing.css` imports `@home-budget/ui-tokens` (tokens + base) and uses only `--hb-*` values;
  the day cards, tags, chips, buttons and answer cards copy the app's (`ledger.css`, `components.css`). When the app's look
  changes, change the copy here too. No light theme, no theme control.
- **The demo's address is `%DEMO_URL%`**, filled in from `VITE_DEMO_URL` by `vite.config.ts` (placeholder `demo.example.com` in an ordinary
  build; `--mode deploy` throws without it). Never write the real demo host, the app's host or the domain in this folder: a test greps for it.
- **The sample week is typed in, and tested.** `test/sample.test.ts` recomputes every balance, in/out line, headline, answer and
  envelope from the entries in integer cents. Change a figure in the HTML and the test tells you what else has to move.
  Fictional data only (the Addams household).
- Words: plain language; "aims to meet WCAG 2.2 AA", never "accessible" or "compliant". Bob is decoration (`alt=""`); every answer
  has an icon and words. Mascot art (brand doc): `bob-desk` hero, `bob-hello` demo, `bob-oops` 404.
- Edit `index.html` directly. Prettier wraps it; the tests squeeze whitespace (`readHtml`), so they don't care how.
- Check: `npm run landing:build && npm run landing:a11y`.
