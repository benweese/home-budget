# Budget Bob logos for Cloudflare Access

Ready-to-upload PNGs for the Cloudflare Access login page and the App Launcher tile. They are also served over
HTTPS from the public demo, under `/brand/cloudflare-access/`.

| File                   | Size    | What it is                                                     |
| ---------------------- | ------- | -------------------------------------------------------------- |
| `access-logo-512.png`  | 512x512 | The app icon (same art as `/icons/budget-bob-icon-512.png`)    |
| `access-logo-256.png`  | 256x256 | The same icon, smaller, if a smaller file is wanted            |
| `access-logo-wide.png` | 640x160 | Icon plus the words "Budget Bob" in light text on the charcoal |

## Which to use where

- **Access login page** (Zero Trust > Reusable components > Custom pages > Access login page > Manage): the page
  takes an organization name, a logo, header and footer text and a background colour. Suggested values:
  - Organization name: `Budget Bob`
  - Logo: upload `access-logo-wide.png` (or `access-logo-512.png` for the icon alone)
  - Background colour: `#16181d` (the brand's charcoal, so the logo's own background disappears into the page)
- **App Launcher tile** (Access > Applications > edit the app > Experience settings > Show application in App
  Launcher > Use custom logo): this takes a link to an image served over HTTPS. Use the HTTPS address of
  `access-logo-512.png` (or `access-logo-256.png`) once the public demo is online.

Cloudflare's documentation does not state a required pixel size or file format for these logos, so none is assumed
here. The sizes above are the brand's own. If the dashboard rejects a file, try the other one.

## How they were made

`access-logo-512.png` is the brand's 512 icon unchanged; `access-logo-256.png` is that icon scaled down;
`access-logo-wide.png` is the icon (112px) beside the words "Budget Bob" in Atkinson Hyperlegible Next (bold, the
self-hosted font) in `#efece6` on `#16181d`, rendered in a browser at 640x160. `test/cloudflare-logos.test.ts`
checks that the files exist, are PNGs, and have the sizes in the table.
