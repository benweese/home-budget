// Accessibility and security checks for the app shell, served the way it really runs: starts `wrangler dev`
// for apps/worker (Workers Static Assets serves apps/web/dist with its _headers, the Worker answers /api/*),
// waits for /api/health, runs the shared checks (scripts/a11y-check.mjs) including the CSP header, then
// stops wrangler. Run after `npm run app:build` (it refuses a build older than the code: stale-build-lib.ts).
//
// Fast by design (it was one 15-minute sequential run): the gallery is checked as its parts (`/gallery?part=<name>`,
// apps/web/src/gallery-parts.ts), page states are checked APP_A11Y_CONCURRENCY at a time (default 3), and CI splits the
// run over A11Y_SHARD=<n>/<count> jobs (scripts/a11y-shard-lib.ts: every page state is in exactly one shard; each
// shard also runs the few-second shell checks). The whole /gallery page (about 70,000 nodes) is checked on its own by `--gallery`
// (`npm run app:a11y:gallery`, nightly). A11Y_TIMING=1 prints where the time went.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { finish, runA11yChecks } from "./a11y-check.mjs";
import { GALLERY_PARTS } from "../apps/web/src/gallery-parts.ts";
import { buildTime, newestSource, staleReason } from "./stale-build-lib.ts";

const fullGallery = process.argv.includes("--gallery");
const concurrency = Number(process.env.APP_A11Y_CONCURRENCY ?? 3);

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// The run checks apps/web/dist, so a build older than the code (an edit since `npm run app:build`) would check the old
// page. Refuse it; APP_A11Y_ALLOW_STALE=1 skips this on purpose.
const stale =
	process.env.APP_A11Y_ALLOW_STALE === "1" ? undefined : staleReason(buildTime(root), newestSource(root));
if (stale !== undefined) {
	console.log(`✗ the app build is stale: ${stale} (APP_A11Y_ALLOW_STALE=1 skips this check)`);
	process.exit(1);
}

// APP_A11Y_PORT lets a second run sit beside something else that already holds the default port.
const PORT = Number(process.env.APP_A11Y_PORT ?? 8799);
const origin = `http://127.0.0.1:${PORT}`;

const wrangler = spawn(
	"npx",
	["--no-install", "wrangler", "dev", "--port", String(PORT), "--ip", "127.0.0.1", "--log-level", "warn"],
	{
		cwd: path.join(root, "apps/worker"),
		env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "true" },
		stdio: "inherit",
	},
);
const stop = () => wrangler.kill("SIGTERM");
process.on("exit", stop);

// Wait up to 60 s for the Worker to answer.
let ready = false;
for (let i = 0; i < 120 && !ready; i++) {
	try {
		const res = await fetch(`${origin}/api/health`);
		// Only the Worker answers {status:"ok"}; a stray server on the port would send HTML.
		ready = res.ok && (res.headers.get("content-type") ?? "").includes("json");
	} catch {
		await new Promise((r) => setTimeout(r, 500));
	}
}
if (!ready) {
	console.log("✗ wrangler dev didn't answer /api/health within 60 s");
	stop();
	process.exit(1);
}

/** The checks on the running app that need no page list (every shard runs them): SPA fallback, the shell reaches the API, installable. */
async function shellChecks() {
	// The SPA fallback must serve the shell for an unknown, non-API path.
	const fallback = await fetch(`${origin}/some/unknown/page`);
	const fallbackOk = fallback.ok && (await fallback.text()).includes('id="app"');
	console.log(
		fallbackOk
			? "✓ unknown paths get the app shell (SPA fallback)"
			: `✗ unknown path returned HTTP ${fallback.status} without the shell`,
	);

	// The shell must reach the Worker: its status line turns to "Connected".
	const { chromium } = await import("playwright");
	const smoke = await chromium.launch();
	const smokePage = await smoke.newPage();
	await smokePage.goto(`${origin}/`);
	const connected = await smokePage
		.locator('[data-api-status="ok"]')
		.waitFor({ timeout: 10_000 })
		.then(() => true)
		.catch(() => false);
	console.log(
		connected ? "✓ the shell reaches the API (status: Connected)" : "✗ the shell never showed Connected",
	);

	// Installable. Chromium must find and parse the manifest (DevTools Page.getAppManifest: URL found, no parse
	// errors), and the parsed manifest must meet Chrome's install criteria: a name, start_url, a standalone-type
	// display, and 192px + 512px "any" icons that load. (Page.getInstallabilityErrors isn't usable: in headless
	// Chromium it returns no errors even with no manifest. Lighthouse dropped its PWA audit in v12.)
	const installProblems = [];
	try {
		const cdp = await smokePage.context().newCDPSession(smokePage);
		const appManifest = await cdp.send("Page.getAppManifest");
		if (!appManifest.url) installProblems.push("Chromium found no manifest link on the page");
		for (const e of appManifest.errors ?? []) installProblems.push(`manifest parse error: ${e.message}`);
		let parsed = {};
		if (appManifest.url) {
			try {
				parsed = JSON.parse(appManifest.data);
			} catch {
				installProblems.push("manifest isn't valid JSON");
			}
		}
		const manifestRes = appManifest.url ? await fetch(appManifest.url) : undefined;
		const manifestType = manifestRes?.headers.get("content-type") ?? "";
		if (manifestRes && !/json/.test(manifestType))
			installProblems.push(`manifest served as "${manifestType}"`);
		if (!parsed.name && !parsed.short_name) installProblems.push("manifest has no name");
		if (!parsed.start_url) installProblems.push("manifest has no start_url");
		if (!["standalone", "fullscreen", "minimal-ui"].includes(parsed.display))
			installProblems.push(`display is "${parsed.display}", not standalone`);
		const icons = Array.isArray(parsed.icons) ? parsed.icons : [];
		for (const size of ["192x192", "512x512"]) {
			const icon = icons.find((i) => i.sizes === size && (i.purpose ?? "any").split(" ").includes("any"));
			if (!icon) installProblems.push(`no ${size} icon with purpose "any"`);
		}
		for (const icon of icons) {
			const res = await fetch(new URL(icon.src, appManifest.url || origin));
			if (!res.ok) installProblems.push(`icon ${icon.src}: HTTP ${res.status}`);
		}
	} catch (error) {
		installProblems.push(
			`install check couldn't finish: ${error instanceof Error ? error.message : String(error)}`,
		);
	} finally {
		await smoke.close();
	}
	console.log(
		installProblems.length === 0
			? "✓ installable (Chromium finds and parses the manifest; name, start_url, standalone, 192 + 512 icons load)"
			: `✗ not installable:\n    ${installProblems.join("\n    ")}`,
	);
	return { fallbackOk, connected, installProblems };
}

// Partner's page (/spend) in every state it can show. The ?mock= / ?as= switches work because the app runs on the
// mock data source (apps/web/src/data/index.ts). Pages are checked as loaded; "interactions" are states reached by
// using the form: each answer, a pull offer, problems, a saved entry, a saved note.
const SPEND = "spend";
/** Fills the form and presses Check. */
const check =
	(amount, note, { day, envelope } = {}) =>
	async (page) => {
		await page.getByLabel("Amount", { exact: true }).fill(amount);
		await page.getByLabel("What is it?").fill(note);
		if (day) {
			await page.getByRole("radio", { name: "Pick a day" }).click();
			await page.getByLabel("Which day?").fill(day);
		}
		if (envelope) await page.getByLabel("Which envelope?").selectOption({ label: envelope });
		await page.getByRole("button", { name: "Check" }).click();
	};
/** Waits for the page to load, then runs the steps. */
const onSpend =
	(...steps) =>
	async (page) => {
		await page.getByRole("button", { name: "Check" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
/** Phone width only: the envelope cards start collapsed on the dashboard and Partner's page, behind a toggle. From 60rem there is none. */
const openEnvelopes = async (page) => {
	const toggle = page.getByRole("button", { name: "Envelopes this week" });
	if ((await toggle.count()) > 0 && (await toggle.getAttribute("aria-expanded")) === "false")
		await toggle.click();
};
const seeHeading = (name) => (page) =>
	page.getByRole("heading", { level: 2, name, exact: true }).waitFor({ timeout: 5_000 });
/** A page link inside the header's "Switch page" menu (other links on a page can have the same words). */
const menuLink = (page, name) =>
	page.getByRole("navigation", { name: "Switch page" }).getByRole("link", { name, exact: true });
/** The Dashboard link: its name carries the count of open flags once there is one ("Dashboard, 7 flags"), so it can't be matched exactly. */
const dashboardMenuLink = (page) =>
	page.getByRole("navigation", { name: "Switch page" }).getByRole("link", { name: "Dashboard" });
/** Opens the page navigation where it is the phone's panel (the bottom tab bar's Menu tab, ADR 0033); on a wide screen the sidebar is already there. */
const openPageMenu = async (page) => {
	const button = page.locator("#tab-bar-menu");
	if ((await button.count()) > 0 && (await page.locator("dialog.site-panel[open]").count()) === 0) {
		await button.click();
		await page.locator("dialog.site-panel[open]").waitFor();
	}
};
/** The sidebar foot's one link to the Account page (ADR 0032): on a phone it is inside the Menu panel, which is opened first. */
const footLink = (page) => page.locator(".sidebar-foot-link");
/** Opens the Account page through the foot link (the admin's editors, Settings and Help are listed there). */
const openAccountPage = async (page) => {
	await openPageMenu(page);
	await footLink(page).click();
	await page.getByRole("heading", { level: 1, name: "Your account" }).waitFor({ timeout: 10_000 });
};
/** A row of the Account page's lists (the admin's editors, Settings, Help and emergency). */
const accountRow = (page, name) => page.locator(".acct-links").getByRole("link", { name, exact: true });
/** Opens a hub (ADR 0052) from the Menu and waits for its page. Its link and its rows may carry a count ("Reminders, 2 due"). */
const openHub = async (page, hub) => {
	await openPageMenu(page);
	await page
		.getByRole("navigation", { name: "Switch page" })
		// eslint-disable-next-line security/detect-non-literal-regexp -- a page name written in this file
		.getByRole("link", { name: new RegExp(`^${hub}`) })
		.click();
	await page.getByRole("heading", { level: 1, name: hub, exact: true }).waitFor({ timeout: 10_000 });
};
// eslint-disable-next-line security/detect-non-literal-regexp -- a page name written in this file
const hubRow = (page, name) => page.locator(".hub").getByRole("link", { name: new RegExp(`^${name}`) });
// A valid 1x1 PNG, for the upload states.
const TINY_PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
	"base64",
);
const press = (name) => (page) => page.getByRole("button", { name }).click();
const interactions = [
	{ name: "spend: Yes", path: SPEND, forced: true, run: onSpend(check("40", "shoes"), seeHeading("Yes")) },
	{
		name: "spend: Yes with an envelope",
		path: SPEND,
		run: onSpend(check("12.50", "lunch", { envelope: "Eating out" }), seeHeading("Yes")),
	},
	{
		name: "spend: Ask",
		path: SPEND,
		forced: true,
		run: onSpend(check("7100", "car repair", { day: "2026-12-05" }), seeHeading("Ask Gomez")),
	},
	{
		name: "spend: Ask (stale numbers)",
		path: `${SPEND}?mock=stale`,
		run: onSpend(check("40", "shoes"), seeHeading("Ask Gomez")),
	},
	{ name: "spend: No", path: `${SPEND}?mock=lock`, run: onSpend(check("20", "shoes"), seeHeading("No")) },
	{
		name: "spend: No, Log it anyway?",
		path: `${SPEND}?mock=lock`,
		run: onSpend(check("20", "shoes"), seeHeading("No"), press("Add it"), (p) =>
			p.getByText("Already spent it?").waitFor(),
		),
	},
	{
		name: "spend: Unknown",
		path: `${SPEND}?mock=unknown`,
		run: onSpend(check("30", "gift", { day: "2027-03-20" }), seeHeading("Unknown")),
	},
	{
		name: "spend: pull offer",
		path: `${SPEND}?mock=over`,
		forced: true,
		run: onSpend(check("30", "snacks", { envelope: "Groceries" }), seeHeading("Over the envelope")),
	},
	{
		name: "spend: pull accepted",
		path: `${SPEND}?mock=over`,
		run: onSpend(
			check("30", "snacks", { envelope: "Groceries" }),
			seeHeading("Over the envelope"),
			(p) =>
				p
					.getByRole("button", { name: /^Yes, take/ })
					.first()
					.click(),
			(p) => p.getByText(/^Okay: /).waitFor(),
		),
	},
	{
		name: "spend: pull declined",
		path: `${SPEND}?mock=over`,
		run: onSpend(check("30", "snacks", { envelope: "Groceries" }), press("No thanks"), seeHeading("Yes")),
	},
	{
		name: "spend: a bad amount",
		path: SPEND,
		run: onSpend(check("abc", "shoes"), (p) => p.getByText(/^Enter an amount/).waitFor()),
	},
	{
		name: "spend: a day the core refuses",
		path: SPEND,
		run: onSpend(check("10", "lunch", { day: "2020-01-01" }), (p) => p.getByText(/too far back/).waitFor()),
	},
	{
		name: "spend: Add it blocked (no note)",
		path: SPEND,
		run: onSpend(check("40", ""), (p) => p.getByText(/^Add a short note first/).waitFor()),
	},
	{
		name: "spend: entry added",
		path: SPEND,
		forced: true,
		run: onSpend(check("40", "shoes"), press("Add it"), (p) => p.getByText(/^Added \$40/).waitFor()),
	},
	{
		name: "spend: entry added, then Undo from its message",
		path: SPEND,
		forced: true,
		run: onSpend(
			check("15", "socks"),
			press("Add it"),
			(p) => p.getByText(/^Added \$15/).waitFor(),
			press("Undo adding socks, $15.00"),
			(p) => p.getByText("Undone. The entry is archived, not deleted.").waitFor(),
		),
	},
	{
		name: "spend: Recently added, many rows (one Undo, not theirs, locked, changed, private)",
		path: `${SPEND}?mock=recent`,
		forced: true,
		run: onSpend((p) => p.getByRole("heading", { level: 2, name: "Recently added" }).waitFor()),
	},
	{
		name: "spend: Recently added as the admin",
		path: `${SPEND}?mock=recent&as=admin`,
		run: onSpend((p) => p.getByRole("button", { name: "Undo tea, $7.00" }).waitFor()),
	},
	{
		name: "spend: Undo from the list",
		path: `${SPEND}?mock=recent`,
		forced: true,
		run: onSpend(press("Undo socks, $15.00"), (p) =>
			p.getByText("Undone. The entry is archived, not deleted.").waitFor(),
		),
	},
	{
		name: "spend: money moved between envelopes",
		path: SPEND,
		forced: true,
		run: onSpend(
			(p) => p.getByLabel("From envelope").selectOption({ label: "Shopping, $58.00 left" }),
			(p) => p.getByLabel("To envelope").selectOption({ label: "Eating out" }),
			(p) => p.getByLabel("How much to move?").fill("10"),
			press("Move money"),
			(p) => p.getByText("Moved $10.00 from Shopping to Eating out.").waitFor(),
		),
	},
	{
		name: "spend: move with nothing picked (a problem on every field)",
		path: SPEND,
		forced: true,
		run: onSpend(press("Move money"), (p) => p.getByText("Pick the envelope to take it from.").waitFor()),
	},
	{
		name: "spend: move of more than is left, and of the same envelope twice",
		path: SPEND,
		run: onSpend(
			(p) => p.getByLabel("From envelope").selectOption({ label: "Shopping, $58.00 left" }),
			(p) => p.getByLabel("To envelope").selectOption({ label: "Shopping" }),
			(p) => p.getByLabel("How much to move?").fill("58.01"),
			press("Move money"),
			(p) => p.getByText("Pick a different envelope to put it in.").waitFor(),
			(p) => p.getByLabel("To envelope").selectOption({ label: "Groceries" }),
			press("Move money"),
			(p) => p.getByText("Shopping only has $58.00 left.").waitFor(),
		),
	},
	{
		name: "spend: move refused on out-of-date numbers",
		path: `${SPEND}?mock=stale`,
		forced: true,
		run: onSpend(
			(p) => p.getByLabel("From envelope").selectOption({ index: 1 }),
			(p) => p.getByLabel("To envelope").selectOption({ index: 2 }),
			(p) => p.getByLabel("How much to move?").fill("1"),
			press("Move money"),
			(p) => p.getByText("Numbers may be out of date, so nothing was moved.").waitFor(),
		),
	},
	{
		name: "spend: note saved",
		path: SPEND,
		run: onSpend(
			(p) => p.getByLabel(/^What was the Venmo payment for\? \(sent /).fill("swim lessons"),
			(p) => p.getByRole("button", { name: /^Save note for Venmo, sent / }).click(),
			(p) => p.getByText(/^Saved: Venmo/).waitFor(),
		),
	},
	{
		name: "spend: note needs words",
		path: SPEND,
		run: onSpend(
			(p) => p.getByRole("button", { name: /^Save note for Venmo, sent / }).click(),
			(p) => p.getByText("Type what it was for.").waitFor(),
		),
	},
	{
		name: "spend: more envelopes open",
		path: SPEND,
		run: onSpend(openEnvelopes, (p) => p.getByText(/^More envelopes/).click()),
	},
	{
		name: "spend: envelopes open (the phone's toggle; wide screens have none)",
		path: SPEND,
		run: onSpend(openEnvelopes),
	},
	{
		name: "spend: error, Try again",
		path: `${SPEND}?mock=error`,
		run: (p) => p.getByRole("button", { name: "Try again" }).waitFor(),
	},
];

// The interactions above assert amounts as typed, so they run on a household with no sales tax (?tax=off).
const untaxed = (path) => `${path}${path.includes("?") ? "&" : "?"}tax=off`;
for (const interaction of interactions) {
	if (interaction.name.startsWith("spend: ") && interaction.path.startsWith(SPEND)) {
		interaction.path = untaxed(interaction.path);
	}
}
/** Ticks the "No sales tax" box before the check. */
const noSalesTax = (page) => page.getByRole("checkbox", { name: /^No sales tax on this/ }).check();
interactions.push(
	{
		name: "spend tax: Yes, with the price, the sales tax and the total",
		path: SPEND,
		forced: true,
		run: onSpend(check("40", "shoes"), seeHeading("Yes"), (p) =>
			p.getByText(/^Sales tax \(Lincoln, NE 7\.25%\)/).waitFor(),
		),
	},
	{
		name: "spend tax: bought in Sioux Falls (the state taxes groceries), place named next to Sales tax",
		path: SPEND,
		forced: true,
		run: onSpend(
			(p) => p.getByLabel("Where are you buying this?").selectOption("sioux-falls-sd"),
			(p) => p.getByText(/^South Dakota taxes groceries/).waitFor(),
			check("40", "shoes"),
			seeHeading("Yes"),
			(p) => p.getByText(/^Sales tax \(Sioux Falls, SD 6\.2%\)/).waitFor(),
		),
	},
	{
		name: "spend tax: Yes, the box ticked (no sales tax)",
		path: SPEND,
		forced: true,
		run: onSpend(noSalesTax, check("40", "groceries"), seeHeading("Yes"), (p) =>
			p.getByText("None", { exact: true }).waitFor(),
		),
	},
	{
		name: "spend tax: over the envelope with the tax in",
		path: `${SPEND}?mock=over`,
		forced: true,
		run: onSpend(check("30", "snacks", { envelope: "Groceries" }), seeHeading("Over the envelope")),
	},
	{
		name: "spend tax: entry added with the tax in the total",
		path: SPEND,
		forced: true,
		run: onSpend(check("40", "shoes"), press("Add it"), (p) =>
			p.getByText("Added $42.90 ($40.00 plus $2.90 sales tax)", { exact: false }).waitFor(),
		),
	},
	{
		name: "spend tax: entry added with no sales tax",
		path: SPEND,
		run: onSpend(noSalesTax, check("40", "groceries"), press("Add it"), (p) =>
			p.getByText(/^Added \$40\.00/).waitFor(),
		),
	},
);

// The admin's dashboard (/dashboard) in every state it can show, and the pages around it (Switch page, /reconcile).
const DASH = "dashboard?as=admin";
const onDash =
	(...steps) =>
	async (page) => {
		await page.getByRole("button", { name: "Add charge" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
/** Whether the page shows the wide grid (from 56rem): the edit controls are a toolbar for the picked card there, a bar on each card on a phone. */
const isWide = (page) => (page.viewportSize()?.width ?? 0) >= 900;
const editDashboard = async (page) => {
	await page.getByRole("button", { name: "Edit dashboard" }).click();
	// The drag editor is loaded the first time; its cards are on the page once it has taken them on.
	if (isWide(page)) await page.locator(".grid-stack-item").first().waitFor({ timeout: 10_000 });
};
/** On the wide grid a card is picked (the button over it) before its Move, Width and Height toolbar acts on it; on a phone every card has its own bar. Hide needs no pick: every card has its own. */
const pickCard = (title) => async (page) => {
	if (isWide(page))
		await page
			.getByRole("button", { name: `${title}, `, exact: false })
			.first()
			.click();
};
const addCharge =
	(amount, note, { day } = {}) =>
	async (page) => {
		await page.getByLabel("Amount", { exact: true }).fill(amount);
		await page.getByLabel("What is it?").fill(note);
		if (day !== undefined) await page.getByLabel("Which day?").fill(day);
		await page.getByRole("button", { name: "Add charge" }).click();
	};
// Reconcile (admin; every width). Below 40rem the history is one closed disclosure, so a step that needs its filter or
// its table opens it first (`openHistory`).
const RECON = "reconcile?as=admin";
/** On a phone, opens the folded history (a no-op where it is a plain card). */
const openHistory = async (page) => {
	const fold = page.locator("details.rec-history");
	if ((await fold.count()) > 0 && (await fold.getAttribute("open")) === null)
		await fold.locator("summary").click();
};
const onReconcile =
	(...steps) =>
	async (page) => {
		await page.getByRole("heading", { level: 1, name: "Reconcile" }).first().waitFor({ timeout: 10_000 });
		await page.getByRole("heading", { level: 2, name: "Last run" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
interactions.push(
	{
		name: "dashboard: Show the numbers open",
		path: DASH,
		forced: true,
		run: onDash((p) => p.getByText("Show the numbers").click()),
	},
	{
		name: "dashboard: Edit dashboard, the edit controls, Move, Width, Hide on each card and the Hidden cards list showing",
		path: DASH,
		forced: true,
		run: onDash(editDashboard, pickCard("Balance chart"), (p) =>
			p.getByRole("button", { name: "Move up, Balance chart" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "dashboard: a card moved with its button, Moved and Back to the usual layout on",
		path: DASH,
		run: onDash(
			editDashboard,
			pickCard("Balance chart"),
			(p) => p.getByRole("button", { name: "Move up, Balance chart" }).click(),
			(p) =>
				p
					.getByText(/^Moved Balance chart up\./)
					.first()
					.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "dashboard: a card hidden with its own Hide, Undo and the Hidden cards list with its Add button",
		path: DASH,
		run: onDash(
			editDashboard,
			(p) => p.getByRole("button", { name: "Hide Savings" }).click(),
			(p) => p.getByRole("button", { name: "Add Savings" }).waitFor({ timeout: 5_000 }),
			(p) => p.getByRole("button", { name: "Undo hiding Savings" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		// The Insights widgets (MR-230): Highlights is on for both people; the other four are added from the list and read the one shared answer.
		name: "dashboard: the four other Insights widgets added, each with its figures and bars",
		path: DASH,
		run: onDash(
			editDashboard,
			async (p) => {
				for (const title of [
					"This month vs last month",
					"Spend by envelope",
					"Top stores",
					"Last few months",
				]) {
					await p.getByRole("button", { name: `Add ${title}` }).click();
					await p.getByText(`Added ${title}.`).first().waitFor({ timeout: 5_000 });
				}
			},
			(p) => p.locator(".dash-bar").first().waitFor({ timeout: 10_000 }),
		),
	},
	{
		name: "dashboard: At a glance and the chart's settings open",
		path: DASH,
		run: onDash(
			editDashboard,
			pickCard("Balance chart"),
			(p) => p.getByText("Settings, Balance chart").click(),
			pickCard("At a glance"),
			(p) => p.getByText("Settings, At a glance").click(),
			(p) => p.getByRole("checkbox", { name: "Scariest day" }).click(),
			(p) => p.getByText("At a glance now shows 3 tiles.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "dashboard: a card moved with Shift and an arrow",
		path: DASH,
		run: onDash(
			editDashboard,
			async (p) => {
				// A phone's bar has Move up; a wide card is the button that picks it.
				const target = isWide(p)
					? p.getByRole("button", { name: /^Add a charge, / })
					: p.getByRole("button", { name: "Move up, Add a charge" });
				await target.focus();
			},
			(p) => p.keyboard.press("Shift+ArrowUp"),
			(p) =>
				p
					.getByText(/^Moved Add a charge up\./)
					.first()
					.waitFor({ timeout: 5_000 }),
		),
	},
	{
		// The drag editor (Gridstack, loaded on the first press of Edit dashboard): a real mouse drag and a corner drag. The scan that
		// follows includes the CSP check, so a style the library wrote that the policy blocks fails here. Wide screens only.
		name: "dashboard: a card dragged and its corner dragged on the wide grid",
		path: DASH,
		run: onDash(editDashboard, async (p) => {
			if (!isWide(p)) return;
			const card = p.locator('.grid-stack-item[data-dash-id="savings"]');
			// Centred in the window, clear of the edit bar that sticks to the top.
			await card.evaluate((el) => {
				el.scrollIntoView({ block: "center" });
			});
			const box = await card.boundingBox();
			if (box === null) throw new Error("no Savings card");
			const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
			await p.mouse.move(from.x, from.y);
			await p.mouse.down();
			await p.mouse.move(from.x + box.width + 24, from.y, { steps: 12 });
			await p.mouse.up();
			await p
				.getByText(/^Moved Savings\./)
				.first()
				.waitFor({ timeout: 5_000 });
			const corner = await p
				.locator('.grid-stack-item[data-dash-id="savings"] .ui-resizable-se')
				.boundingBox();
			if (corner === null) throw new Error("no resize handle");
			const at = { x: corner.x + corner.width / 2, y: corner.y + corner.height / 2 };
			await p.mouse.move(at.x, at.y);
			await p.mouse.down();
			await p.mouse.move(at.x, at.y + 96, { steps: 12 });
			await p.mouse.up();
			await p
				.getByText(/^Savings is now \d+ rows tall\./)
				.first()
				.waitFor({ timeout: 5_000 });
		}),
	},
	{
		name: "dashboard: Show the numbers open (below zero)",
		path: `${DASH}&mock=bad`,
		run: onDash((p) => p.getByText("Show the numbers").click()),
	},
	{
		name: "dashboard: more envelopes open",
		path: DASH,
		run: onDash(openEnvelopes, (p) => p.getByText(/^More envelopes/).click()),
	},
	{
		name: "dashboard: envelopes open (the phone's toggle; wide screens have none)",
		path: DASH,
		run: onDash(openEnvelopes),
	},
	{
		name: "dashboard: charge added",
		path: DASH,
		forced: true,
		run: onDash(addCharge("12.50", "lunch"), (p) => p.getByText(/^Added \$12\.50/).waitFor()),
	},
	{
		name: "dashboard: a bad amount",
		path: DASH,
		run: onDash(addCharge("abc", "lunch"), (p) => p.getByText(/^Enter an amount/).waitFor()),
	},
	{
		name: "dashboard: no day",
		path: DASH,
		run: onDash(addCharge("5", "lunch", { day: "" }), (p) => p.getByText("Pick a day.").waitFor()),
	},
	{
		name: "dashboard: a charge the core refuses",
		path: DASH,
		run: onDash(addCharge("5", "lunch", { day: "2020-01-01" }), (p) =>
			p.getByText("Nothing was added").waitFor(),
		),
	},
	{
		name: "dashboard: the Menu open (the panel on a phone, the sidebar on desktop)",
		path: DASH,
		run: onDash(async (p) => {
			await openPageMenu(p);
			await menuLink(p, "Can I spend this?").waitFor();
		}),
	},
	{
		name: "dashboard: the sidebar is one flat list of the eight entries, with no group and no Manage link",
		path: DASH,
		run: onDash(async (p) => {
			await openPageMenu(p);
			for (const name of [
				"Can I spend this?",
				"Dashboard",
				"The Lynx Ledger",
				"Envelopes",
				"Bills and dates",
				"Goals",
				"Reports",
				"Ask Bob",
			])
				await (
					name === "Dashboard"
						? dashboardMenuLink(p)
						: name === "Bills and dates"
							? p
									.getByRole("navigation", { name: "Switch page" })
									// eslint-disable-next-line security/detect-non-literal-regexp -- a page name written in this file
									.getByRole("link", { name: new RegExp(`^${name}`) })
							: menuLink(p, name)
				).waitFor();
			const extra = await p
				.getByRole("navigation", { name: "Switch page" })
				.locator("summary, details")
				.count();
			if (extra > 0) throw new Error("the sidebar still has groups");
			if ((await menuLink(p, "Manage").count()) > 0) throw new Error("the sidebar has a Manage link");
		}),
	},
	{
		name: "dashboard: the Account page lists Manage (the editors) and Settings for the admin",
		path: DASH,
		run: onDash(async (p) => {
			await openAccountPage(p);
			for (const name of ["Reconcile", "Aliases", "Cards", "Tags", "Recurring", "Money movements"])
				await accountRow(p, name).waitFor();
			await accountRow(p, "Settings").waitFor();
			await accountRow(p, "Help and emergency").waitFor();
			// On Account the foot link is the current page (on a phone it is inside the panel: open it to look).
			await openPageMenu(p);
			const current = await footLink(p).getAttribute("aria-current");
			if (current !== "page") throw new Error("the foot link is not the current page on Account");
			if ((await p.locator("dialog.site-panel[open]").count()) > 0) await p.keyboard.press("Escape");
		}),
	},
	{
		name: "account: a Manage page is the foot link's current section (no aria-current), and a row opens it",
		path: "account?as=admin",
		run: async (p) => {
			await p.getByRole("heading", { level: 1, name: "Your account" }).waitFor({ timeout: 10_000 });
			await accountRow(p, "Aliases").waitFor({ timeout: 10_000 });
			await accountRow(p, "Aliases").click();
			await p.getByRole("heading", { level: 1, name: "Aliases" }).waitFor({ timeout: 10_000 });
			await openPageMenu(p);
			const state = await footLink(p).evaluate((el) => ({
				current: el.getAttribute("aria-current"),
				section: el.classList.contains("sidebar-foot-link--section"),
				text: el.textContent,
			}));
			if (state.current !== null || !state.section || !/current section$/.test(state.text ?? ""))
				throw new Error(`the foot link does not mark a Manage page (${JSON.stringify(state)})`);
			if ((await p.locator("dialog.site-panel[open]").count()) > 0) await p.keyboard.press("Escape");
		},
	},
	{
		name: "dashboard: on a phone Escape closes the Menu panel and focus returns to the Menu tab",
		path: DASH,
		run: onDash(async (p) => {
			if ((await p.locator("#tab-bar-menu").count()) === 0) return;
			await openPageMenu(p);
			await p.keyboard.press("Escape");
			await p.locator("dialog.site-panel[open]").waitFor({ state: "detached" });
			const back = await p.evaluate(() => document.activeElement?.id === "tab-bar-menu");
			if (back !== true) throw new Error("focus did not return to the Menu tab");
		}),
	},
	{
		name: "dashboard: the foot is one plain Account link (the person's name, no pop-up)",
		path: DASH,
		run: onDash(async (p) => {
			await openPageMenu(p);
			await footLink(p).waitFor();
			const info = await footLink(p).evaluate((el) => ({
				tag: el.tagName,
				href: el.getAttribute("href"),
				text: el.textContent,
				pop: el.closest(".sidebar-foot")?.querySelector("details, summary, button") !== null,
			}));
			if (info.tag !== "A" || !/^\/account/.test(info.href ?? "") || info.pop)
				throw new Error(`the foot is not one plain link (${JSON.stringify(info)})`);
			if (!/^Gomez\s?Account and settings$/.test(info.text ?? ""))
				throw new Error(`the foot link says "${info.text}"`);
		}),
	},
	{
		name: "spend: a member's Account page has no Manage list and no Settings",
		path: "spend",
		run: onSpend(async (p) => {
			await openAccountPage(p);
			await accountRow(p, "Help and emergency").waitFor();
			for (const name of ["Settings", "Reconcile", "Aliases"])
				if ((await accountRow(p, name).count()) > 0) throw new Error(`a member sees ${name}`);
		}),
	},
	{
		name: "dashboard: the foot link at the largest text stays on screen",
		path: DASH,
		run: onDash(async (p) => {
			await p.evaluate(() => document.documentElement.style.setProperty("font-size", "310%", "important"));
			// The sidebar gives way to the bottom bar's Menu tab once the page has measured the larger text: wait for it.
			await p.locator("#tab-bar-menu").waitFor();
			await openPageMenu(p);
			await footLink(p).waitFor();
			const edge = await footLink(p).evaluate((el) => {
				const box = el.getBoundingClientRect();
				return { left: box.left, right: box.right, width: innerWidth };
			});
			if (edge.left < 0 || edge.right > edge.width + 0.5)
				throw new Error(
					`the foot link runs off the screen (left ${String(edge.left)}, right ${String(edge.right)}, screen ${String(edge.width)})`,
				);
		}),
	},
	{
		// At the largest text even a desktop-wide window gets the panel (a rem is the page's own). The open panel must stay
		// inside the screen and the page must not scroll sideways.
		name: "dashboard: the Menu open at the largest text stays on screen",
		path: DASH,
		run: onDash(async (p) => {
			await p.evaluate(() => document.documentElement.style.setProperty("font-size", "310%", "important"));
			// The sidebar gives way to the bottom bar's Menu tab once the page has measured the larger text: wait for it.
			await p.locator("#tab-bar-menu").waitFor();
			await openPageMenu(p);
			await menuLink(p, "Can I spend this?").waitFor();
			const edge = await p.evaluate(() => {
				const panel = document.querySelector("dialog.site-panel, .site-sidebar")?.getBoundingClientRect();
				return panel === undefined
					? undefined
					: {
							left: panel.left,
							right: panel.right,
							width: innerWidth,
							scroll: document.documentElement.scrollWidth,
						};
			});
			if (edge === undefined) throw new Error("the open Menu has no panel");
			if (edge.left < 0 || edge.right > edge.width + 0.5 || edge.scroll > edge.width + 0.5)
				throw new Error(
					`the open Menu runs off the screen (left ${String(edge.left)}, right ${String(edge.right)}, screen ${String(edge.width)}, page ${String(edge.scroll)})`,
				);
		}),
	},
	{
		// The bottom tab bar (ADR 0033) at the largest text: still one row, never taking over the screen, nothing sideways, and the end
		// of the page scrolls clear of it. At this text size even a desktop-wide window gets the bar.
		name: "dashboard: the tab bar at the largest text is one row and the end of the page clears it",
		path: DASH,
		run: onDash(async (p) => {
			await p.evaluate(() => document.documentElement.style.setProperty("font-size", "310%", "important"));
			await p.locator("#tab-bar-menu").waitFor();
			// The bar publishes its height (`--hb-tabbar-h`, the page's bottom padding) from a ResizeObserver, a moment after the
			// text grew: scroll to the end only once the padding matches the bar, or a slow runner scrolls before it does.
			await p.waitForFunction(() => {
				const published = parseFloat(document.documentElement.style.getPropertyValue("--hb-tabbar-h"));
				const height = document.querySelector("nav.tab-bar")?.getBoundingClientRect().height ?? Number.NaN;
				return Math.abs(published - height) < 0.5;
			});
			await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
			const bar = await p.evaluate(() => {
				const nav = document.querySelector("nav.tab-bar");
				const tabs = [...(nav?.querySelectorAll(".tab-bar-tab") ?? [])].map((t) => t.getBoundingClientRect());
				const box = nav?.getBoundingClientRect();
				const footer = document.querySelector(".site-footer")?.getBoundingClientRect();
				return {
					tabs: tabs.length,
					rows: new Set(tabs.map((t) => Math.round(t.top))).size,
					barTop: box?.top,
					barHeight: box?.height,
					footerBottom: footer?.bottom,
					height: innerHeight,
					sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
				};
			});
			if (bar.tabs !== 5 || bar.rows !== 1)
				throw new Error(`the tab bar is not one row of five (${JSON.stringify(bar)})`);
			if ((bar.barHeight ?? 999) > bar.height * 0.25)
				throw new Error(`the tab bar takes too much of the screen (${JSON.stringify(bar)})`);
			if ((bar.footerBottom ?? 9999) > (bar.barTop ?? 0) + 0.5)
				throw new Error(`the page's end is under the tab bar (${JSON.stringify(bar)})`);
			if (bar.sideways > 0)
				throw new Error(`the page scrolls sideways with the tab bar (${String(bar.sideways)}px)`);
		}),
	},
	{
		name: "reconcile: Skip this one (the item leaves, the status says so)",
		path: RECON,
		forced: true,
		run: onReconcile(press("Skip this one: Thing's manicure, Mon, Nov 23"), (p) =>
			p.getByText(/^Skipped\./).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reconcile: Still coming",
		path: RECON,
		run: onReconcile(press("Still coming: Thing's manicure, Mon, Nov 23"), (p) =>
			p.getByText(/^Okay, it's still coming/).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reconcile: Ended",
		path: RECON,
		run: onReconcile(press("Ended: Thing's manicure, Mon, Nov 23"), (p) =>
			p.getByText(/^Ended\./).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reconcile: Drop this? asks first",
		path: RECON,
		forced: true,
		run: onReconcile(press("Drop this?: Cobweb subscription box, Fri, Nov 20"), (p) =>
			p.getByRole("button", { name: /^Yes, drop it/ }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reconcile: Drop this? then Yes, drop it",
		path: RECON,
		run: onReconcile(press("Drop this?: Cobweb subscription box, Fri, Nov 20"), press(/^Yes, drop it/), (p) =>
			p.getByText(/^Dropped\./).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reconcile: Undo the last reconcile asks first",
		path: RECON,
		forced: true,
		run: onReconcile(press("Undo the last reconcile"), (p) =>
			p.getByRole("button", { name: /^Yes, undo it/ }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reconcile: Undo the last reconcile, then Yes, undo it",
		path: RECON,
		run: onReconcile(press("Undo the last reconcile"), press(/^Yes, undo it/), (p) =>
			p
				.getByText(/^Undone\. /)
				.first()
				.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reconcile: the last run was already undone",
		path: `${RECON}&mock=undone`,
		run: onReconcile((p) =>
			p
				.getByText(/^Undone /)
				.first()
				.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reconcile: the Activity list opened (a phone's folded disclosure, Show more and a filter)",
		path: RECON,
		run: onReconcile(
			async (p) => {
				const fold = p.locator("details.rec-activity-fold");
				if ((await fold.count()) > 0 && (await fold.getAttribute("open")) === null)
					await fold.locator("summary").click();
			},
			(p) => p.getByText(/^Showing 25 of 32 changes\./).waitFor({ timeout: 5_000 }),
			(p) => p.getByRole("radio", { name: "Reconcile", exact: true }).check(),
			(p) => p.getByText(/^Showing \d+ of \d+ changes\./).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reconcile: the history opened (a phone's folded disclosure, the pulls table and Show more)",
		path: RECON,
		run: onReconcile(openHistory, (p) =>
			p.getByRole("table", { name: /Bank pulls/ }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reconcile: Pull now answers right under the button",
		path: RECON,
		run: onReconcile(
			(p) => p.getByRole("button", { name: "Pull now", exact: true }).click(),
			(p) => p.getByText(/^Pulled and saved\./).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reconcile: the run filter (Dry runs)",
		path: RECON,
		run: onReconcile(
			openHistory,
			(p) => p.getByRole("radio", { name: /^Dry runs/ }).check(),
			(p) => p.getByText(/^Showing 2 of 2 runs\./).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reconcile: a filter with nothing in it",
		path: `${RECON}&mock=cleanrun`,
		run: onReconcile(
			openHistory,
			(p) => p.getByRole("radio", { name: /^Failed runs/ }).check(),
			(p) => p.getByText("No runs match this filter.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reconcile: error, Try again",
		path: `${RECON}&mock=error`,
		run: async (p) => {
			await p.getByRole("heading", { level: 1, name: "Reconcile" }).first().waitFor({ timeout: 10_000 });
			await p.getByRole("button", { name: "Try again" }).first().waitFor({ timeout: 10_000 });
		},
	},
	{
		name: "reconcile: the Account page lists Reconcile and the foot link is the current section (admin), on a phone too",
		path: "reconcile?as=admin",
		run: async (p) => {
			await p.getByRole("heading", { level: 1, name: "Reconcile" }).first().waitFor({ timeout: 10_000 });
			await openPageMenu(p);
			await footLink(p).waitFor();
			if (!(await footLink(p).evaluate((el) => el.classList.contains("sidebar-foot-link--section"))))
				throw new Error("the foot link does not mark Reconcile's section");
			// The open panel on a phone would cover the page, which is its job, not a finding.
			if ((await p.locator("dialog.site-panel[open]").count()) > 0) await p.keyboard.press("Escape");
		},
	},
	{
		name: "spend: the Account page has no Reconcile for a member",
		path: "spend",
		run: onSpend(async (p) => {
			await openPageMenu(p);
			await menuLink(p, "Can I spend this?").waitFor();
			if ((await menuLink(p, "Reconcile").count()) > 0)
				throw new Error("a member sees Reconcile in the sidebar");
			if ((await p.locator("dialog.site-panel[open]").count()) > 0) await p.keyboard.press("Escape");
			await openAccountPage(p);
			if ((await accountRow(p, "Reconcile").count()) > 0) throw new Error("a member sees Reconcile");
		}),
	},
	{
		name: "spend: the demo login flips to the other person and back",
		path: "spend",
		run: onSpend(async (p) => {
			await p.getByRole("button", { name: "Logged in as Morticia" }).click();
			await p.getByRole("button", { name: "Logged in as Gomez" }).waitFor();
			await p.getByText("Now logged in as Gomez.").waitFor({ state: "attached" });
		}),
	},
	{
		name: "spend: the admin has no in-page link to the dashboard (the menu is the way)",
		path: "spend?as=admin",
		run: onSpend(async (p) => {
			if ((await p.getByRole("link", { name: "Open the dashboard" }).count()) > 0) {
				throw new Error("Partner's page still has an Open the dashboard link");
			}
			await openPageMenu(p);
			await dashboardMenuLink(p).waitFor();
		}),
	},
	{
		name: "dashboard: error, Try again",
		path: `${DASH}&mock=error`,
		run: (p) => p.getByRole("button", { name: "Try again" }).waitFor(),
	},
);

// Account (a signed-in person's own name, picture, phone and cards): each section's mistakes, saves and two-step removals.
// The digit runs are built from parts so no phone or card number sits in this file.
const ACCOUNT = "account?as=member";
const ACCOUNT_PHONE = ["555", "010", "4567"].join("");
const ACCOUNT_CARD = ["77", "01"].join("");
const onAccount =
	(...steps) =>
	async (page) => {
		await page.getByRole("heading", { level: 2, name: "Your name" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const largestText = (page) =>
	page.evaluate(() => document.documentElement.style.setProperty("font-size", "310%", "important"));
const fitsTheScreen = async (page) => {
	const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
	if (wide > 1) throw new Error(`the page scrolls sideways by ${String(wide)}px at the largest text`);
};
const fillIn = (label, value) => (page) =>
	page.getByRole("textbox", { name: label, exact: true }).fill(value);
interactions.push(
	{
		name: "account: a blank name saved (the mistake on its field)",
		path: ACCOUNT,
		forced: true,
		run: onAccount(fillIn("Name", ""), press("Save name"), (p) =>
			p
				.getByRole("textbox", { name: "Name", exact: true })
				.and(p.locator('[aria-invalid="true"]'))
				.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "account: a name saved (status takes focus)",
		path: ACCOUNT,
		forced: true,
		run: onAccount(fillIn("Name", "Mortimer"), press("Save name"), (p) =>
			p.getByText("Saved. You are now Mortimer.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "account: an avatar colour and icon picked and saved",
		path: ACCOUNT,
		run: onAccount(
			(p) => p.getByRole("radio", { name: "Teal" }).click(),
			(p) => p.getByRole("radio", { name: "Leaf" }).click(),
			press("Save avatar"),
			(p) => p.getByText("Saved. Your avatar is updated.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "account: a picture chosen (shrunk in the browser, not sent yet)",
		path: ACCOUNT,
		run: onAccount(
			(p) =>
				p.getByLabel("Or upload your own picture").setInputFiles({
					name: "me.png",
					mimeType: "image/png",
					buffer: TINY_PNG,
				}),
			(p) => p.getByText("Your picture is ready.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "account: a file that is not a picture (the mistake on its field)",
		path: ACCOUNT,
		run: onAccount(
			(p) =>
				p.getByLabel("Or upload your own picture").setInputFiles({
					name: "notes.txt",
					mimeType: "text/plain",
					buffer: Buffer.from("not a picture"),
				}),
			(p) => p.locator('[aria-invalid="true"]').first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "account: a phone with too few digits (the mistake on its field)",
		path: ACCOUNT,
		run: onAccount(fillIn("New phone number", "12345"), press("Save phone"), (p) =>
			p.locator('[aria-invalid="true"]').first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "account: a phone saved, Ends in shown",
		path: ACCOUNT,
		forced: true,
		run: onAccount(fillIn("New phone number", ACCOUNT_PHONE), press("Save phone"), (p) =>
			p.getByText(/^Ends in /).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "account: Remove my phone asks first",
		path: ACCOUNT,
		run: onAccount(
			fillIn("New phone number", ACCOUNT_PHONE),
			press("Save phone"),
			press("Remove my phone"),
			(p) => p.getByRole("button", { name: "Yes, remove it" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "account: a card added, masked",
		path: ACCOUNT,
		forced: true,
		run: onAccount(fillIn("Last four digits of a card", ACCOUNT_CARD), press("Add card"), (p) =>
			p.getByText(`Card ending ${ACCOUNT_CARD}`).first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "account: a card with too few digits (the mistake on its field)",
		path: ACCOUNT,
		run: onAccount(fillIn("Last four digits of a card", "12"), press("Add card"), (p) =>
			p.locator('[aria-invalid="true"]').first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "account: Remove a card asks first, then Yes, remove it",
		path: ACCOUNT,
		forced: true,
		run: onAccount(
			fillIn("Last four digits of a card", ACCOUNT_CARD),
			press("Add card"),
			press(`Remove card ending ${ACCOUNT_CARD}`),
			(p) => p.getByRole("button", { name: "No, keep it" }).waitFor({ timeout: 5_000 }),
			press("Yes, remove it"),
			(p) => p.getByText(`Removed the card ending ${ACCOUNT_CARD}.`).waitFor({ timeout: 5_000 }),
		),
	},
	// The two-step questions at the largest text size (310%): the question, its two buttons and the status box must all fit
	// the screen (no sideways scroll) and pass the same scan as the rest.
	{
		name: "account: Remove my phone asks first, at the largest text",
		path: ACCOUNT,
		run: onAccount(
			fillIn("New phone number", ACCOUNT_PHONE),
			press("Save phone"),
			(p) => p.getByRole("button", { name: "Remove my phone" }).waitFor({ timeout: 5_000 }),
			largestText,
			press("Remove my phone"),
			(p) => p.getByRole("button", { name: "Yes, remove it" }).waitFor({ timeout: 5_000 }),
			fitsTheScreen,
		),
	},
	{
		name: "account: Remove a card asks first, at the largest text",
		path: ACCOUNT,
		run: onAccount(
			fillIn("Last four digits of a card", ACCOUNT_CARD),
			press("Add card"),
			(p) => p.getByText(`Card ending ${ACCOUNT_CARD}`).first().waitFor({ timeout: 5_000 }),
			largestText,
			press(`Remove card ending ${ACCOUNT_CARD}`),
			(p) => p.getByRole("button", { name: "Yes, remove it" }).waitFor({ timeout: 5_000 }),
			fitsTheScreen,
		),
	},
);

// Aliases: the form, the catches panel, Remove's two steps, Try a bank line, and the menu.
const ALIASES = "aliases?as=admin";
const onAliases =
	(...steps) =>
	async (page) => {
		await page.getByRole("button", { name: "Add an alias" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const typeAlias = (match, merchant) => async (page) => {
	await page.getByLabel("Match", { exact: true }).fill(match);
	await page.getByLabel("Canonical merchant").fill(merchant);
};
interactions.push(
	{
		name: "aliases: the add form open",
		path: ALIASES,
		forced: true,
		run: onAliases(press("Add an alias"), (p) => p.getByRole("heading", { name: "New alias" }).waitFor()),
	},
	{
		name: "aliases: a blank form saved (every mistake on its field)",
		path: ALIASES,
		run: onAliases(press("Add an alias"), press("Save alias"), (p) =>
			p.getByText("Enter the name to use for this merchant.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "aliases: what a Match would catch (becomes, another alias wins)",
		path: ALIASES,
		forced: true,
		run: onAliases(press(/^Edit Graveside$/), (p) =>
			p.getByText("Another alias wins: Graveside Fuel.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "aliases: a tie between two aliases",
		path: ALIASES,
		run: onAliases(press("Add an alias"), typeAlias("Graveside", "Graveside Anything"), (p) =>
			p
				.getByText(/^Tied with another alias/)
				.first()
				.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "aliases: the question Also apply to 3 earlier entries?",
		path: ALIASES,
		forced: true,
		run: onAliases(
			press("Add an alias"),
			typeAlias("Cobweb", "Cobweb Subscription Box"),
			press("Save alias"),
			(p) => p.getByText("Also apply to 3 earlier entries?").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "aliases: Yes, apply to 3, then the saved alias says what was applied",
		path: ALIASES,
		forced: true,
		run: onAliases(
			press("Add an alias"),
			typeAlias("Cobweb", "Cobweb Subscription Box"),
			press("Save alias"),
			press("Yes, apply to 3"),
			(p) => p.getByText("Saved Cobweb Subscription Box.").waitFor({ timeout: 5_000 }),
			(p) => p.getByText("Applied to 3 entries.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "aliases: Remove asks first",
		path: ALIASES,
		forced: true,
		run: onAliases(press("Edit ATM"), press("Remove ATM"), (p) =>
			p.getByRole("button", { name: "Yes, remove it" }).waitFor(),
		),
	},
	{
		name: "aliases: Remove then Yes, remove it",
		path: ALIASES,
		run: onAliases(press("Edit ATM"), press("Remove ATM"), press("Yes, remove it"), (p) =>
			p.getByText("It no longer matches anything.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "aliases: a filter that finds nothing",
		path: ALIASES,
		run: onAliases(
			(p) => p.getByLabel("Find an alias").fill("zzzz"),
			(p) => p.getByText("No match. No alias has those words.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "aliases: two mistakes make a summary with a link for each field",
		path: ALIASES,
		forced: true,
		run: onAliases(press("Add an alias"), press("Save alias"), (p) =>
			p.getByRole("heading", { name: "There is a problem" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "aliases: Show Needs fixing, with nothing that needs fixing",
		path: ALIASES,
		run: onAliases(
			(p) => p.getByRole("radio", { name: "Needs fixing" }).click(),
			(p) => p.getByText("Nothing needs fixing.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "aliases: Try a bank line (an alias, then a money movement)",
		path: ALIASES,
		forced: true,
		run: onAliases(
			// The fold under the list starts shut: open it by its heading.
			(p) => p.getByText("Paste a line from the bank", { exact: true }).click(),
			(p) => p.getByLabel("Bank line", { exact: true }).fill("Purchase authorized on 12/03 RAVENS ROOST NJ"),
			press("Try it"),
			(p) => p.getByText(/from the alias "Ravens Roost"/).waitFor({ timeout: 5_000 }),
			(p) => p.getByLabel("Bank line", { exact: true }).fill("Online transfer to mortgage escrow"),
			press("Try it"),
			(p) => p.getByText("A money movement: mortgage payback.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "aliases: Merge aliases, two picked, then the panel",
		path: ALIASES,
		forced: true,
		run: onAliases(
			press("Merge aliases"),
			(p) => p.getByRole("checkbox", { name: /^Pick/ }).nth(2).click(),
			(p) => p.getByRole("checkbox", { name: /^Pick/ }).nth(3).click(),
			press(/^Merge 2 aliases$/),
			(p) => p.getByRole("heading", { name: /^Merge 2 aliases into one$/ }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "aliases: the Account page lists Aliases for the admin",
		path: ALIASES,
		run: onAliases(async (p) => {
			await openAccountPage(p);
			await accountRow(p, "Aliases").waitFor();
		}),
	},
);

// Cards: the form, the End box, Remove's two steps, the look-up box, and the menu.
const CARDS = "cards?as=admin";
const onCards =
	(...steps) =>
	async (page) => {
		await page.getByRole("button", { name: "Add a card" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const typeCard = (last4, owner) => async (page) => {
	await page.getByLabel("Last 4 digits", { exact: true }).fill(last4);
	await page.getByLabel("Belongs to", { exact: true }).selectOption({ label: owner });
};
interactions.push(
	{
		name: "cards: the add form open",
		path: CARDS,
		forced: true,
		run: onCards(press("Add a card"), (p) => p.getByRole("heading", { name: "New card" }).waitFor()),
	},
	{
		name: "cards: a blank form saved (every mistake on its field)",
		path: CARDS,
		run: onCards(press("Add a card"), press("Save card"), (p) =>
			p.getByText("Enter the last 4 digits of the card.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "cards: a saved card",
		path: CARDS,
		forced: true,
		run: onCards(press("Add a card"), typeCard("2468", "Gomez"), press("Save card"), (p) =>
			p.getByText("Saved Card ending 2468.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "cards: the End box",
		path: CARDS,
		forced: true,
		run: onCards(press(/^Edit Card ending 1313,/), press(/^End Card ending 1313,/), (p) =>
			p.getByLabel("Day it ends", { exact: true }).waitFor(),
		),
	},
	{
		name: "cards: a card ended on a day",
		path: CARDS,
		run: onCards(
			press(/^Edit Card ending 1313,/),
			press(/^End Card ending 1313,/),
			(p) => p.getByLabel("Day it ends", { exact: true }).fill("2026-12-31"),
			press("End on this day"),
			(p) => p.getByText(/^Ended Card ending 1313\./).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "cards: Remove asks first",
		path: CARDS,
		forced: true,
		run: onCards(press(/^Edit Card ending 1313,/), press(/^Remove Card ending 1313,/), (p) =>
			p.getByRole("button", { name: "Yes, remove it" }).waitFor(),
		),
	},
	{
		name: "cards: Remove then Yes, remove it",
		path: CARDS,
		run: onCards(
			press(/^Edit Card ending 1031,/),
			press(/^Remove Card ending 1031,/),
			press("Yes, remove it"),
			(p) => p.getByText("Removed Card ending 1031.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "cards: a filter that finds nothing",
		path: CARDS,
		run: onCards(
			(p) => p.getByLabel("Find a card").fill("zzzz"),
			(p) => p.getByText("No card has those words.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "cards: Look up (a card in use, then a card nobody listed)",
		path: CARDS,
		forced: true,
		run: onCards(
			(p) =>
				p
					.getByLabel("Bank line", { exact: true })
					.fill("Purchase authorized on 12/03 CORNER SHOP NJ Card 1313"),
			press("Look it up"),
			(p) => p.getByText("Card ending 1313 belongs to Gomez.").first().waitFor({ timeout: 5_000 }),
			(p) =>
				p
					.getByLabel("Bank line", { exact: true })
					.fill("Purchase authorized on 12/03 CORNER SHOP NJ Card 3333"),
			press("Look it up"),
			(p) =>
				p
					.getByText(/reconcile flags it/)
					.first()
					.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "cards: the Account page lists Cards for the admin",
		path: CARDS,
		run: onCards(async (p) => {
			await openAccountPage(p);
			await accountRow(p, "Cards").waitFor();
		}),
	},
);

// Tags: the form, the archive question, the words used in notes but not on the list, and the menu.
const TAGS = "tags?as=admin";
const onTags =
	(...steps) =>
	async (page) => {
		await page.getByRole("button", { name: "Add a tag" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const typeTag = (name, label) => async (page) => {
	await page.getByLabel("Name", { exact: true }).fill(name);
	await page.getByLabel("Label", { exact: true }).fill(label);
};
interactions.push(
	{
		name: "tags: the add form open",
		path: TAGS,
		forced: true,
		run: onTags(press("Add a tag"), (p) => p.getByRole("heading", { name: "New tag" }).waitFor()),
	},
	{
		name: "tags: a blank form saved (every mistake on its field)",
		path: TAGS,
		run: onTags(press("Add a tag"), press("Save tag"), (p) =>
			p.getByText("Enter the label people will read, like Subscription.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "tags: a saved tag",
		path: TAGS,
		forced: true,
		run: onTags(press("Add a tag"), typeTag("pets", "Pets"), press("Save tag"), (p) =>
			p.getByText("Saved #pets.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "tags: Archive asks first",
		path: TAGS,
		forced: true,
		run: onTags(press("Edit #gift"), press("Archive #gift"), (p) =>
			p.getByRole("button", { name: "Yes, archive it" }).waitFor(),
		),
	},
	{
		name: "tags: Archive then Yes, archive it",
		path: TAGS,
		run: onTags(press("Edit #gift"), press("Archive #gift"), press("Yes, archive it"), (p) =>
			p.getByText("Archived #gift.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "tags: a word used in notes, added to the list",
		path: TAGS,
		forced: true,
		run: onTags(press("Add to the tag list: #pumpkins"), (p) =>
			p.getByRole("heading", { name: "New tag" }).waitFor(),
		),
	},
	{
		name: "tags: a filter that finds nothing",
		path: TAGS,
		run: onTags(
			(p) => p.getByLabel("Find a tag (name, label or note)").fill("zzzz"),
			(p) => p.getByText("No tag has those words.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "tags: the Account page lists Tags for the admin",
		path: TAGS,
		run: onTags(async (p) => {
			await openAccountPage(p);
			await accountRow(p, "Tags").waitFor();
		}),
	},
);

// Recurring items: the page opens on Upcoming; most steps first switch to All items. The form (new, and a new rule on a running item), the
// preview, End's day box and Remove's two steps (both in the item's form, after its Edit button), the Back button, and the menu.
const RECURRING = "recurring?as=admin";
const onRecurring =
	(...steps) =>
	async (page) => {
		await page.getByRole("button", { name: "Add an item" }).waitFor({ timeout: 10_000 });
		await page.getByRole("radio", { name: "All items" }).click();
		await page.getByRole("heading", { level: 2, name: "The list" }).waitFor({ timeout: 5_000 });
		for (const step of steps) await step(page);
	};
/** The same, but on Upcoming (the first look), where the steps start. */
const onRecurringUpcoming =
	(...steps) =>
	async (page) => {
		await page.getByRole("button", { name: "Add an item" }).waitFor({ timeout: 10_000 });
		await page.getByRole("heading", { level: 2, name: "Coming up" }).waitFor({ timeout: 5_000 });
		for (const step of steps) await step(page);
	};
const typeItem = (name, amount) => async (page) => {
	await page.getByLabel("Name", { exact: true }).fill(name);
	await page.getByLabel("Amount", { exact: true }).fill(amount);
	await page.getByLabel("On this day of the month").selectOption("12");
};
interactions.push(
	{
		name: "recurring: the add form open (with the preview)",
		path: RECURRING,
		forced: true,
		run: onRecurring(press("Add an item"), (p) =>
			p.getByRole("heading", { level: 3, name: "When it falls" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "recurring: a blank form saved (every mistake on its field)",
		path: RECURRING,
		run: onRecurring(press("Add an item"), press("Save item"), (p) =>
			p.getByText("Enter a name.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "recurring: a good form says what saving does",
		path: RECURRING,
		forced: true,
		run: onRecurring(press("Add an item"), typeItem("Cobweb dusting", "45.00"), (p) =>
			p.getByText("What saving does.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "recurring: a new amount on a running item (entries already placed)",
		path: RECURRING,
		run: onRecurring(
			press(/^Edit Mortgage set-aside$/),
			(p) => p.getByLabel("Amount", { exact: true }).fill("800.00"),
			(p) => p.getByText("Heads up").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "recurring: a saved item",
		path: RECURRING,
		forced: true,
		run: onRecurring(press("Add an item"), typeItem("Cobweb dusting", "45.00"), press("Save item"), (p) =>
			p.getByText("Saved Cobweb dusting.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "recurring: End asks for a day",
		path: RECURRING,
		forced: true,
		run: onRecurring(press(/^Edit Crypt insurance$/), press(/^End Crypt insurance$/), (p) =>
			p.getByLabel("End on this day").waitFor(),
		),
	},
	{
		name: "recurring: End on a good day",
		path: RECURRING,
		run: onRecurring(
			press(/^Edit Crypt insurance$/),
			press(/^End Crypt insurance$/),
			(p) => p.getByLabel("End on this day").fill("2026-12-31"),
			press(/^End it for Crypt insurance$/),
			(p) => p.getByText("Crypt insurance now ends Dec 31, 2026.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "recurring: the End box offers No end for an item with a last day",
		path: RECURRING,
		forced: true,
		run: onRecurring(
			press(/^Edit Crypt insurance$/),
			press(/^End Crypt insurance$/),
			(p) => p.getByLabel("End on this day").fill("2026-12-31"),
			press(/^End it for Crypt insurance$/),
			(p) => p.getByText("Crypt insurance now ends Dec 31, 2026.").waitFor({ timeout: 5_000 }),
			press(/^Edit Crypt insurance$/),
			press(/^End Crypt insurance$/),
			(p) => p.getByRole("button", { name: /^No end for Crypt insurance$/ }).waitFor(),
		),
	},
	{
		name: "recurring: No end clears the last day",
		path: RECURRING,
		run: onRecurring(
			press(/^Edit Crypt insurance$/),
			press(/^End Crypt insurance$/),
			(p) => p.getByLabel("End on this day").fill("2026-12-31"),
			press(/^End it for Crypt insurance$/),
			(p) => p.getByText("Crypt insurance now ends Dec 31, 2026.").waitFor({ timeout: 5_000 }),
			press(/^Edit Crypt insurance$/),
			press(/^End Crypt insurance$/),
			press(/^No end for Crypt insurance$/),
			(p) => p.getByText("Crypt insurance no longer has a last day.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "recurring: Remove asks first",
		path: RECURRING,
		forced: true,
		run: onRecurring(press(/^Edit Crypt insurance$/), press(/^Remove Crypt insurance$/), (p) =>
			p.getByRole("button", { name: "Yes, remove it" }).waitFor(),
		),
	},
	{
		name: "recurring: Remove then Yes, remove it",
		path: RECURRING,
		run: onRecurring(
			press(/^Edit Crypt insurance$/),
			press(/^Remove Crypt insurance$/),
			press("Yes, remove it"),
			(p) => p.getByText("Removed Crypt insurance.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "recurring: Upcoming, the first look",
		path: RECURRING,
		forced: true,
		run: onRecurringUpcoming((p) =>
			p.getByText("coming up in the next 30 days.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "recurring: Edit on an upcoming line opens the form, Back (a phone) or Cancel (wide) returns",
		path: RECURRING,
		run: onRecurringUpcoming(
			press(/^Edit Crypt insurance, /),
			(p) => p.getByRole("heading", { name: "Change an item" }).waitFor({ timeout: 5_000 }),
			async (p) => {
				// A phone covers the list with the form and a Back button; from 56rem the form sits beside the list and Cancel closes it.
				const back = p.getByRole("button", { name: "Back to the list" });
				await (
					(await back.count()) > 0 ? back : p.getByRole("button", { name: "Cancel", exact: true })
				).click();
			},
			(p) => p.getByRole("heading", { level: 2, name: "Coming up" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "recurring: the form's End and Remove, after Edit on an upcoming line",
		path: RECURRING,
		forced: true,
		run: onRecurringUpcoming(press(/^Edit Crypt insurance, /), press(/^Remove Crypt insurance$/), (p) =>
			p.getByRole("button", { name: "Yes, remove it" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "recurring: a filter that finds nothing",
		path: RECURRING,
		run: onRecurring(
			(p) => p.getByLabel("Find an item").fill("zzzz"),
			(p) => p.getByText("No item has those words.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "recurring: the Account page lists Recurring for the admin",
		path: RECURRING,
		run: onRecurring(async (p) => {
			await openAccountPage(p);
			await accountRow(p, "Recurring").waitFor();
		}),
	},
);

// Envelopes: the add form, a blank form saved, a saved envelope, and (each after the row's Edit button, in the form's "More for this envelope") Close asking first then closing, Reopen, a fund's money forms, the Member's page (add, change, save) and its charges link, and the menu.
const ENVELOPES = "envelopes?as=admin";
const onEnvelopes =
	(...steps) =>
	async (page) => {
		await page.getByRole("button", { name: "Add an envelope" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
interactions.push(
	{
		name: "envelopes: the add form open",
		path: ENVELOPES,
		forced: true,
		run: onEnvelopes(press("Add an envelope"), (p) =>
			p.getByRole("heading", { name: "New envelope" }).waitFor(),
		),
	},
	{
		name: "envelopes: a blank form saved (every mistake on its field)",
		path: ENVELOPES,
		run: onEnvelopes(press("Add an envelope"), press("Save envelope"), (p) =>
			p.getByText("Enter a name.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "envelopes: a saved envelope",
		path: ENVELOPES,
		forced: true,
		run: onEnvelopes(
			press("Add an envelope"),
			(p) => p.getByLabel("Name", { exact: true }).fill("Spring picnic"),
			(p) => p.getByLabel("Last day", { exact: true }).fill("2027-02-01"),
			(p) => p.getByLabel("Total", { exact: true }).fill("150"),
			press("Save envelope"),
			(p) => p.getByText("Added Spring picnic.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "envelopes: Edit shows the tag locked and a heads-up for a total under what is spent",
		path: ENVELOPES,
		run: onEnvelopes(
			press("Edit Family reunion"),
			(p) => p.getByLabel("Total", { exact: true }).fill("100"),
			(p) => p.getByText("Heads up").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "envelopes: Close asks first",
		path: ENVELOPES,
		forced: true,
		run: onEnvelopes(press("Edit Family reunion"), press("Close Family reunion"), (p) =>
			p.getByRole("button", { name: "Yes, close it" }).waitFor(),
		),
	},
	{
		name: "envelopes: Close then Yes, close it",
		path: ENVELOPES,
		run: onEnvelopes(
			press("Edit Family reunion"),
			press("Close Family reunion"),
			press("Yes, close it"),
			(p) => p.getByText("Closed Family reunion.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "envelopes: Reopen a closed envelope",
		path: ENVELOPES,
		run: onEnvelopes(press("Edit Science fair"), press("Reopen Science fair"), (p) =>
			p.getByText("Reopened Science fair.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "envelopes: a fund's money back from savings form open",
		path: ENVELOPES,
		forced: true,
		run: onEnvelopes(
			press("Edit Uncle Fester's gift"),
			press("Money back from savings for Uncle Fester's gift"),
			(p) => p.getByRole("heading", { name: "Money back from savings for Uncle Fester's gift" }).waitFor(),
		),
	},
	{
		name: "envelopes: a fund's blank money back saved (the mistake on its field)",
		path: ENVELOPES,
		run: onEnvelopes(
			press("Edit Uncle Fester's gift"),
			press("Money back from savings for Uncle Fester's gift"),
			press("Save money back"),
			(p) => p.getByText("Enter an amount in dollars and cents, like 12.50.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "envelopes: a fund's money back saved",
		path: ENVELOPES,
		forced: true,
		run: onEnvelopes(
			press("Edit Uncle Fester's gift"),
			press("Money back from savings for Uncle Fester's gift"),
			(p) => p.getByLabel("Amount", { exact: true }).fill("40"),
			press("Save money back"),
			(p) =>
				p.getByText("Recorded money back from savings for Uncle Fester's gift.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "envelopes: a check back over what the fund holds is refused on its field",
		path: ENVELOPES,
		run: onEnvelopes(
			press("Edit Uncle Fester's gift"),
			press("Give money back from Uncle Fester's gift"),
			(p) => p.getByLabel("Amount", { exact: true }).fill("999"),
			press("Save check back"),
			(p) =>
				p.getByText("The fund holds only $250.00. Give back that much or less.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "envelopes: a fund's check back saved",
		path: ENVELOPES,
		run: onEnvelopes(
			press("Edit Uncle Fester's gift"),
			press("Give money back from Uncle Fester's gift"),
			(p) => p.getByLabel("Amount", { exact: true }).fill("50"),
			press("Save check back"),
			(p) => p.getByText("Recorded a check back from Uncle Fester's gift.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "envelopes: the Member's page (Add and Edit on the custom ones, the Admin's private envelope hidden, the weekly card says who changes their amounts)",
		path: "envelopes?as=member",
		forced: true,
		run: async (page) => {
			await page.getByText("Gomez made a private envelope").waitFor({ timeout: 10_000 });
			await page
				.getByText("Only the admin can close one for the week or change its amount.")
				.waitFor({ timeout: 5_000 });
			await page.getByRole("button", { name: "Add an envelope" }).waitFor({ timeout: 5_000 });
			await page
				.getByRole("button", { name: "Edit Family reunion", exact: true })
				.waitFor({ timeout: 5_000 });
			// No button on the weekly envelopes or on the Admin's private one: nothing says Edit for them.
			const forbidden = await page
				.getByRole("button", { name: /^(Edit|Close|Reopen) (Groceries|Shopping|Eating out|Gomez)/ })
				.count();
			if (forbidden !== 0)
				throw new Error(`a Member has ${String(forbidden)} button(s) on a locked envelope`);
		},
	},
	{
		name: "envelopes: the Member's add form open (the Private box says only she sees its name)",
		path: "envelopes?as=member",
		forced: true,
		run: async (page) => {
			await page.getByRole("button", { name: "Add an envelope" }).waitFor({ timeout: 10_000 });
			await press("Add an envelope")(page);
			await page.getByRole("heading", { name: "New envelope" }).waitFor();
			await page.getByText("Only you see its name and tag.").waitFor({ timeout: 5_000 });
		},
	},
	{
		name: "envelopes: the Member changes one the Admin made (the Private box is the Admin's)",
		path: "envelopes?as=member",
		run: async (page) => {
			await page
				.getByRole("button", { name: "Edit Family reunion", exact: true })
				.waitFor({ timeout: 10_000 });
			await press("Edit Family reunion")(page);
			await page
				.getByText("Only Gomez can change whether this envelope is private.")
				.waitFor({ timeout: 5_000 });
		},
	},
	{
		name: "envelopes: the Member saves an envelope",
		path: "envelopes?as=member",
		run: async (page) => {
			await page.getByRole("button", { name: "Add an envelope" }).waitFor({ timeout: 10_000 });
			await press("Add an envelope")(page);
			await page.getByLabel("Name", { exact: true }).fill("Spring picnic");
			await page.getByLabel("Last day", { exact: true }).fill("2027-02-01");
			await page.getByLabel("Total", { exact: true }).fill("150");
			await press("Save envelope")(page);
			await page.getByText("Added Spring picnic.").waitFor({ timeout: 5_000 });
		},
	},
	{
		name: "envelopes: the Member follows See the charges",
		path: "envelopes?as=member",
		run: async (page) => {
			await page.getByText("Gomez made a private envelope").waitFor({ timeout: 10_000 });
			await page.getByRole("link", { name: "See the charges for Uncle Fester's gift" }).click();
			await page.getByRole("heading", { level: 1, name: "Uncle Fester's gift" }).waitFor({ timeout: 10_000 });
		},
	},
	{
		name: "envelopes: the Menu lists Envelopes for both (on a phone it is not a tab: Goals is)",
		path: ENVELOPES,
		run: onEnvelopes(async (p) => {
			if ((await p.locator("#tab-bar-menu").count()) > 0) {
				const bar = p.getByRole("navigation", { name: "Pages", exact: true });
				await bar.getByRole("link", { name: "Goals", exact: true }).waitFor();
				if ((await bar.getByRole("link", { name: "Envelopes", exact: true }).count()) > 0)
					throw new Error("Envelopes is still a tab in the bottom bar");
			}
			await openPageMenu(p);
			await p.getByRole("link", { name: "Envelopes" }).first().waitFor();
		}),
	},
);

// Ask Bob (/bob): the first visit, a suggested question and its answer, a typed question (the demo answers suggested questions only), the Member's list, and the menu.
const BOB = "bob?as=admin";
const onBob =
	(...steps) =>
	async (page) => {
		await page.getByRole("button", { name: "When is the next payday?" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const askTyped = (text) => async (page) => {
	await page.getByLabel("Your question").fill(text);
	await page.getByRole("button", { name: "Ask Bob", exact: true }).click();
};
interactions.push(
	{
		name: "bob: a suggested question is answered",
		path: BOB,
		forced: true,
		run: onBob(press("When is the next payday?"), (p) =>
			p.getByText(/^Next payday is/).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "bob: an answer of several lines",
		path: BOB,
		run: onBob(press("What is left in each envelope?"), (p) =>
			p.getByText(/^Groceries: /).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "bob: two questions, the newest on top",
		path: BOB,
		run: onBob(
			press("When is the next payday?"),
			(p) => p.getByText(/^Next payday is/).waitFor({ timeout: 5_000 }),
			press("How are the funds doing?"),
			(p) => p.locator(".bob-turns > li").nth(1).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "bob: a typed question gets the demo's plain answer",
		path: BOB,
		forced: true,
		run: onBob(askTyped("Can we afford a trip?"), (p) =>
			p.getByText(/^Typing your own question needs the real app/).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "bob: the Member is offered every question, answered",
		path: "bob?as=member",
		run: onBob(press("What is left in each envelope?"), (p) =>
			p.getByText(/^Groceries: /).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "bob: the Menu lists Ask Bob for both",
		path: BOB,
		run: onBob(async (p) => {
			await openPageMenu(p);
			await p.getByRole("link", { name: "Ask Bob" }).first().waitFor();
		}),
	},
);

// Report a problem (/report): the form with the page prefilled, a blank Send (the error on its field), words typed, sent (the logged number), the limit, a failed send, and the resting page when reporting isn't set up.
const REPORT = "report?as=member";
const onReport =
	(...steps) =>
	async (page) => {
		await page
			.getByLabel("What went wrong?")
			.or(page.getByText("Reporting isn't set up yet"))
			.first()
			.waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const typeReport = (page) => page.getByLabel("What went wrong?").fill("The Save button does nothing.");
interactions.push(
	{
		name: "report: the form",
		path: REPORT,
		forced: true,
		run: onReport(),
	},
	{
		name: "report: a blank Send says what is missing",
		path: REPORT,
		forced: true,
		run: onReport(press("Send report"), (p) => p.getByText("Say what went wrong first.").first().waitFor()),
	},
	{
		name: "report: words typed (the counter)",
		path: REPORT,
		run: onReport(typeReport, (p) =>
			p
				.getByText(/characters left/u)
				.first()
				.waitFor(),
		),
	},
	{
		name: "report: sent, with the logged number",
		path: "report?as=admin",
		forced: true,
		run: onReport(typeReport, press("Send report"), (p) => p.getByText("Report sent").first().waitFor()),
	},
	{
		name: "report: the limit",
		path: "report?as=member&bugreport=limit",
		forced: true,
		run: onReport(typeReport, press("Send report"), (p) =>
			p.getByText("That's enough reports for now").first().waitFor(),
		),
	},
	{
		name: "report: a failed send keeps the words",
		path: "report?as=member&bugreport=fail",
		forced: true,
		run: onReport(typeReport, press("Send report"), (p) =>
			p.getByText("The report wasn't sent").first().waitFor(),
		),
	},
	{
		name: "report: not set up",
		path: "report?as=member&bugreport=off",
		forced: true,
		run: onReport(),
	},
);

// Bill calendar (/bill-calendar): this month for both people, the month where the forecast ends, and a month beyond it. The page
// reads the demo's day, which an earlier page in the same browser may have moved, so these wait for the page and then walk
// forward by what it says, never by a month's name.
const onBillCalendar =
	(...steps) =>
	async (page) => {
		await page.getByRole("heading", { name: "Bill calendar", level: 1 }).waitFor({ timeout: 10_000 });
		await page.getByRole("button", { name: "Next month" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
/** Presses Next month until `text` is on the page (at most six months), so the walk follows the forecast, not a date. */
const nextUntil = (text) => async (page) => {
	for (let i = 0; i < 6; i++) {
		if (await page.getByText(text).first().isVisible()) return;
		await press("Next month")(page);
	}
	await page.getByText(text).first().waitFor({ timeout: 5_000 });
};
interactions.push(
	{
		name: "bill calendar: the Member's month",
		path: "bill-calendar?as=member",
		forced: true,
		run: onBillCalendar(),
	},
	{
		name: "bill calendar: the Admin's month",
		path: "bill-calendar?as=admin",
		run: onBillCalendar(),
	},
	{
		name: "bill calendar: a month where the forecast ends",
		path: "bill-calendar?as=member",
		run: onBillCalendar(nextUntil("Days after that are")),
	},
	{
		name: "bill calendar: a month beyond the forecast",
		path: "bill-calendar?as=member",
		forced: true,
		run: onBillCalendar(nextUntil("past the forecast")),
	},
);

// Debts (/debts): the Member's list (read only), the admin's with its buttons, a store-deal reminder at 60 days and at 30 days and past due, a plan that never pays off, extra money typed, every kind's form, a mistake on its field, a debt added, Mark paid off asking first, and nothing yet.
const DEBTS = "debts?as=admin";
const onDebts =
	(...steps) =>
	async (page) => {
		await page.getByRole("heading", { name: "What you owe", level: 2 }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const pickKind = (label) => async (page) => {
	await page.getByLabel("What kind of debt is it?").selectOption({ label });
};
interactions.push(
	{
		name: "debts: the Member's list, read only",
		path: "debts?as=member",
		forced: true,
		run: onDebts((p) => p.getByText("Only the admin adds or changes a debt.").waitFor({ timeout: 5_000 })),
	},
	{
		name: "debts: the admin's list with a store deal reminder",
		path: DEBTS,
		forced: true,
		run: onDebts((p) => p.getByRole("heading", { name: "Store deals to watch" }).waitFor({ timeout: 5_000 })),
	},
	{
		name: "debts: reminders at 30 days and past the deadline",
		path: "debts?as=admin&debts=promo",
		run: onDebts((p) => p.getByText("Past the deadline").first().waitFor({ timeout: 5_000 })),
	},
	{
		name: "debts: a debt that never pays off",
		path: "debts?as=member&debts=never",
		forced: true,
		run: onDebts((p) =>
			p.getByText("Does not pay off at these payments").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "debts: one of every kind",
		path: "debts?as=admin&debts=kinds",
		run: onDebts(),
	},
	{
		name: "debts: extra money a month typed",
		path: DEBTS,
		run: onDebts(
			(p) => p.getByLabel("Extra each month").fill("250"),
			(p) => p.getByText("with $250.00 extra a month").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "debts: extra money that is not an amount",
		path: DEBTS,
		run: onDebts(
			(p) => p.getByLabel("Extra each month").fill("lots"),
			(p) => p.getByText("like 12.50").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "debts: Add a debt open (a credit card)",
		path: DEBTS,
		forced: true,
		run: onDebts(press("Add a debt"), (p) =>
			p.getByRole("heading", { name: "Add a debt", level: 2 }).waitFor(),
		),
	},
	{
		name: "debts: the form for a store deal",
		path: DEBTS,
		run: onDebts(press("Add a debt"), pickKind("Store deal"), (p) =>
			p.getByLabel("Deadline of the deal").waitFor(),
		),
	},
	{
		name: "debts: the form for a loan with an end day",
		path: DEBTS,
		run: onDebts(press("Add a debt"), pickKind("Loan with an end day"), (p) =>
			p.getByLabel("Day of the last payment").waitFor(),
		),
	},
	{
		name: "debts: the form for money owed to a person",
		path: DEBTS,
		run: onDebts(press("Add a debt"), pickKind("Owed to a person")),
	},
	{
		name: "debts: every mistake on its field",
		path: DEBTS,
		forced: true,
		run: onDebts(press("Add a debt"), press("Save the debt"), (p) =>
			p.getByText("Type a name for this debt.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "debts: a debt added",
		path: DEBTS,
		run: onDebts(
			press("Add a debt"),
			(p) => p.getByLabel("Name", { exact: true }).fill("Test Card"),
			(p) => p.getByLabel("What is owed now").fill("500"),
			(p) => p.getByLabel("Yearly rate (%)").fill("20"),
			(p) => p.getByLabel("Payment each month").fill("25"),
			press("Save the debt"),
			(p) => p.getByRole("heading", { name: "Test Card" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "debts: Change a debt",
		path: DEBTS,
		run: onDebts(press("Change Example Card"), (p) =>
			p.getByRole("heading", { name: "Change this debt" }).waitFor(),
		),
	},
	{
		name: "debts: Mark paid off asks first",
		path: DEBTS,
		forced: true,
		run: onDebts(press("Mark paid off: Uncle Fester"), (p) =>
			p.getByText("Mark this debt paid off?").waitFor(),
		),
	},
	{
		name: "debts: marked paid off",
		path: DEBTS,
		run: onDebts(press("Mark paid off: Uncle Fester"), press("Yes, mark Uncle Fester paid off"), (p) =>
			p.getByText("Marked paid off.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "debts: none yet",
		path: "debts?as=admin&debts=empty",
		run: onDebts((p) => p.getByRole("heading", { name: "No debts yet" }).waitFor()),
	},
);

// College (/college): the admin's page (two kids in college at once), the Member's read-only one, a kid in college now and one finished, no kids
// yet, the add form and every mistake on its field, a kid added, a kid changed, Remove asking first, a kid removed and the assumptions.
const COLLEGE = "college?as=admin";
const onCollege =
	(...steps) =>
	async (page) => {
		await page.getByRole("heading", { name: "Kids", exact: true, level: 2 }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const fillCollegeKid = async (page) => {
	await page.getByLabel("Name", { exact: true }).fill("Kid D");
	await page.getByLabel("Birth month").selectOption({ label: "April" });
	await page.getByLabel("Birth year").fill("2015");
	await page.getByLabel("529 balance").fill("1000");
};
interactions.push(
	{
		name: "college: the latest bank lines opened",
		path: COLLEGE,
		forced: true,
		run: onCollege(async (p) => {
			await p.locator(".bank-lines summary").first().click();
			await p.getByText("Counted as a deposit").first().waitFor();
		}),
	},
	{
		name: "college: the Member's page, read only",
		path: "college?as=member",
		forced: true,
		run: onCollege((p) => p.getByText("The admin can change them.").waitFor({ timeout: 5_000 })),
	},
	{
		name: "college: two kids in college at once",
		path: COLLEGE,
		forced: true,
		run: onCollege((p) => p.getByText("Two kids are in college at once").waitFor({ timeout: 5_000 })),
	},
	{
		name: "college: in college now and finished",
		path: "college?as=admin&college=edges",
		run: onCollege((p) => p.getByText("College finished").first().waitFor({ timeout: 5_000 })),
	},
	{
		name: "college: Add a kid open",
		path: COLLEGE,
		forced: true,
		run: onCollege(press("Add a kid"), (p) =>
			p.getByRole("heading", { name: "Add a kid", level: 2 }).waitFor(),
		),
	},
	{
		name: "college: every mistake on its field",
		path: COLLEGE,
		forced: true,
		run: onCollege(press("Add a kid"), press("Save"), (p) =>
			p.getByText("Type a name.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "college: a kid added",
		path: "college?as=admin&college=empty",
		run: onCollege(press("Add a kid"), fillCollegeKid, press("Save"), (p) =>
			p.getByRole("heading", { name: "Kid D" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "college: Change a kid",
		path: COLLEGE,
		run: onCollege(press("Change Kid A"), (p) => p.getByRole("heading", { name: "Change Kid A" }).waitFor()),
	},
	{
		name: "college: Remove asks first",
		path: COLLEGE,
		forced: true,
		run: onCollege(press("Remove Kid C"), (p) => p.getByText("Remove Kid C?").waitFor()),
	},
	{
		name: "college: a kid removed",
		path: COLLEGE,
		run: onCollege(press("Remove Kid C"), press("Yes, remove Kid C"), (p) =>
			p.getByText("Removed Kid C.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "college: the assumptions form",
		path: COLLEGE,
		forced: true,
		run: onCollege(press("Change assumptions"), (p) =>
			p.getByRole("heading", { name: "Change assumptions", level: 2 }).waitFor(),
		),
	},
);

// Retirement (/retirement): the Member's read-only view, the admin's with its buttons, a slider moved, the January reminder, over a
// contribution limit, nothing yet, each kind of form, a mistake on its field and Remove asking first.
const RETIREMENT = "retirement?as=admin";
const onRetirement =
	(...steps) =>
	async (page) => {
		await page.getByRole("heading", { name: "Assumptions", level: 2 }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
interactions.push(
	{
		name: "retirement: the Member's view, read only",
		path: "retirement?as=member",
		forced: true,
		run: onRetirement((p) => p.getByText(/^Only an Admin can change these/).waitFor({ timeout: 5_000 })),
	},
	{
		name: "retirement: the admin's view",
		path: RETIREMENT,
		forced: true,
		run: onRetirement(),
	},
	{
		name: "retirement: a slider moved",
		path: RETIREMENT,
		run: onRetirement(
			(p) => p.getByRole("slider", { name: "Gomez's retirement age" }).fill("58"),
			(p) => p.getByRole("button", { name: "Save 58 as Gomez's target" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "retirement: the January reminder",
		path: "retirement?as=admin&retirement=due",
		run: onRetirement((p) =>
			p.getByText("Pull Social Security estimates from ssa.gov").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "retirement: over a contribution limit",
		path: "retirement?as=admin&retirement=over",
		run: onRetirement((p) =>
			p
				.getByText(/ limit of \$/)
				.first()
				.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "retirement: balances gone stale",
		path: "retirement?as=admin&retirement=stale",
		run: onRetirement((p) =>
			p
				.getByText(/^Update this month's balance/)
				.first()
				.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "retirement: nothing yet",
		path: "retirement?as=admin&retirement=empty",
		run: onRetirement((p) => p.getByRole("heading", { name: "Nothing entered yet" }).waitFor()),
	},
	{
		name: "retirement: a new account's form, every mistake on its field",
		path: RETIREMENT,
		forced: true,
		run: onRetirement(press("Add an account for Gomez"), press("Save"), (p) =>
			p.getByText("Enter a name.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "retirement: this month's balance",
		path: RETIREMENT,
		run: onRetirement(press("Update balance: Sample 401(k)"), (p) =>
			p.getByRole("heading", { name: "Update balance for Sample 401(k)" }).waitFor(),
		),
	},
	{
		name: "retirement: the birth month form",
		path: RETIREMENT,
		run: onRetirement(press("Birth month for Gomez"), (p) => p.getByLabel("Birth year").waitFor()),
	},
	{
		name: "retirement: the Social Security estimate form",
		path: RETIREMENT,
		run: onRetirement(press("Social Security estimate for Morticia"), (p) =>
			p.getByLabel("Monthly at 67").waitFor(),
		),
	},
	{
		name: "retirement: the assumptions form",
		path: RETIREMENT,
		run: onRetirement(press("Change assumptions"), (p) =>
			p.getByLabel("Growth after inflation, % a year").waitFor(),
		),
	},
	{
		name: "retirement: the latest bank lines opened",
		path: RETIREMENT,
		forced: true,
		run: onRetirement(
			(p) => p.locator(".bank-lines summary").first().click(),
			(p) => p.getByText("Counted as a deposit").first().waitFor(),
		),
	},
	{
		name: "retirement: Remove asks first",
		path: RETIREMENT,
		forced: true,
		run: onRetirement(press("Remove Example IRA"), (p) =>
			p.getByRole("button", { name: "Keep it" }).waitFor(),
		),
	},
);

// Taxes (/taxes, a wide screen only: a phone shows the "desktop only" card, which is all these check there): the Member's list, the admin's with its
// buttons, reminders, no year yet, a year with no forms, every form entered, the numbers off a W-2 and a 1098, a mistake on its box, a form added,
// its details changed, the appointment, starting the next year, Remove asking first, a form marked received, and a copied worksheet line.
const TAXES = "taxes?as=admin";
const onTaxes =
	(...steps) =>
	async (page) => {
		if (!isWide(page)) {
			await page
				.getByRole("heading", { name: "This screen is desktop only", level: 2 })
				.waitFor({ timeout: 10_000 });
			return;
		}
		await page.getByRole("heading", { name: "Forms to collect", level: 2 }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const onTaxesYearless =
	(...steps) =>
	async (page) => {
		if (!isWide(page)) {
			await page
				.getByRole("heading", { name: "This screen is desktop only", level: 2 })
				.waitFor({ timeout: 10_000 });
			return;
		}
		for (const step of steps) await step(page);
	};
interactions.push(
	{
		name: "taxes: the Member's list, read only: the result and no numbers",
		path: "taxes?as=member&taxes=owed",
		forced: true,
		run: onTaxes((p) =>
			p
				.getByText(
					"Only the admin adds or changes a form, and only the admin sees the numbers copied off them.",
				)
				.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "taxes: the result of the return typed, and its form with mistakes",
		path: "taxes?as=admin&taxes=owed",
		forced: true,
		run: onTaxes(
			press("Change the result of the return"),
			(p) => p.getByLabel("What did the return come to?").selectOption(""),
			(p) => p.getByLabel("Amount, in dollars").fill("lots"),
			press("Save the result"),
			(p) => p.getByText("Say whether it is a refund or an amount owed.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "taxes: a childcare form with no provider tax ID warns",
		path: TAXES,
		forced: true,
		run: onTaxes(press("Enter the numbers: Sample Daycare"), (p) =>
			p.getByText("No provider tax ID is saved.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "taxes: the admin's list, the reminders and the worksheet",
		path: TAXES,
		forced: true,
		run: onTaxes((p) => p.getByRole("heading", { name: "Worksheet for H&R Block", level: 2 }).waitFor()),
	},
	{
		name: "taxes: every form entered",
		path: "taxes?as=admin&taxes=done",
		run: onTaxes((p) =>
			p.getByRole("heading", { name: "Worksheet for H&R Block", level: 2 }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "taxes: a year that is set aside (read only, with Bring it back)",
		path: "taxes?as=admin&taxes=aside",
		forced: true,
		run: onTaxes(press("Read tax year 2024"), (p) =>
			p.getByRole("button", { name: "Bring it back" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "taxes: deleting a year asks first, in the page",
		path: "taxes?as=admin&taxes=old",
		forced: true,
		run: onTaxes(press("Read tax year 2019"), press("Delete this year for good"), (p) =>
			p.getByText("Delete this tax year for good?").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "taxes: no tax year yet",
		path: "taxes?as=admin&taxes=none",
		forced: true,
		run: onTaxesYearless((p) =>
			p.getByRole("heading", { name: "No tax year yet", level: 2 }).waitFor({ timeout: 10_000 }),
		),
	},
	{
		name: "taxes: a year with no forms",
		path: "taxes?as=admin&taxes=empty",
		run: onTaxes((p) => p.getByRole("heading", { name: "No forms yet" }).waitFor()),
	},
	{
		name: "taxes: the numbers off a W-2 with its box 12",
		path: TAXES,
		forced: true,
		run: onTaxes(press("Enter the numbers: Sample Bakery"), press("Add a code"), (p) =>
			p.getByLabel("Box 12 code 1", { exact: true }).waitFor(),
		),
	},
	{
		name: "taxes: the numbers off a 1098",
		path: TAXES,
		run: onTaxes(press("Change the numbers: Sample Mortgage Co"), (p) =>
			p.getByLabel("Box 1: Mortgage interest received", { exact: true }).waitFor(),
		),
	},
	{
		name: "taxes: a mistake on its box",
		path: TAXES,
		forced: true,
		run: onTaxes(
			press("Enter the numbers: Sample Retirement Plan"),
			(p) => p.getByLabel("Payer name", { exact: true }).fill(""),
			(p) => p.getByLabel("Box 1: Gross distribution", { exact: true }).fill("lots"),
			press("Save the numbers"),
			(p) => p.getByText("Type the payer's name.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "taxes: numbers saved and marked entered",
		path: TAXES,
		run: onTaxes(
			press("Enter the numbers: Sample County Notice"),
			(p) => p.getByLabel("Total paid", { exact: true }).fill("1000"),
			(p) => p.getByLabel("Portion that is tax", { exact: true }).fill("600"),
			press("Save the numbers"),
			press("Mark received: Sample County Notice"),
			press("Mark entered: Sample County Notice"),
			(p) => p.getByText("Entered").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "taxes: Mark entered unavailable, with its reason",
		path: TAXES,
		forced: true,
		run: onTaxes((p) =>
			p.getByText("Save the numbers from the form before marking it entered.").first().waitFor(),
		),
	},
	{
		name: "taxes: a form added",
		path: TAXES,
		run: onTaxes(
			press("Add a form"),
			(p) => p.getByLabel("Name", { exact: true }).fill("Sample Hospital"),
			press("Save the form"),
			(p) => p.getByRole("heading", { name: "Sample Hospital" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "taxes: Add a form with a mistake on its field",
		path: TAXES,
		forced: true,
		run: onTaxes(press("Add a form"), press("Save the form"), (p) =>
			p.getByText("Type a name for this form, like the employer's name.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "taxes: a form's details changed",
		path: TAXES,
		run: onTaxes(press("Change details: Sample Bakery"), (p) =>
			p.getByRole("heading", { name: "Change this form's details" }).waitFor(),
		),
	},
	{
		name: "taxes: the appointment",
		path: TAXES,
		run: onTaxes(press("Set or change the appointment"), (p) =>
			p.getByLabel("Day of the appointment").waitFor(),
		),
	},
	{
		name: "taxes: start the next year",
		path: TAXES,
		forced: true,
		run: onTaxes(press("Start tax year 2026"), (p) =>
			p.getByRole("heading", { name: "Start a tax year" }).waitFor(),
		),
	},
	{
		name: "taxes: Remove asks first",
		path: TAXES,
		forced: true,
		run: onTaxes(press("Remove: Sample Daycare"), (p) =>
			p.getByText("Remove this form from the list?").waitFor(),
		),
	},
	{
		name: "taxes: a form marked received",
		path: TAXES,
		run: onTaxes(press("Mark received: Sample Retirement Plan"), (p) =>
			p.getByText("Saved.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "taxes: another year",
		path: "taxes?as=member",
		run: onTaxes(
			(p) => p.getByLabel("Tax year", { exact: true }).selectOption("2024"),
			press("Show this year"),
			(p) => p.getByRole("heading", { name: "Taxes 2024", level: 2 }).waitFor({ timeout: 5_000 }),
		),
	},
);

// Savings plans (/plans): the Member's list, the Admin's (the private plan as an amount only), the form open, every mistake on its field, a Check with its options, a plan saved, nothing fitting, Close asking first and closing, money set aside, and the menu.
const PLANS = "plans?as=member";
const onPlans =
	(...steps) =>
	async (page) => {
		await page.getByRole("button", { name: "Start a plan" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const fillPlan = (name, cost) => async (page) => {
	await page.getByLabel("What is it?").fill(name);
	await page.getByLabel("What does it cost?").fill(cost);
};
interactions.push(
	{
		name: "plans: the Member's list",
		path: PLANS,
		forced: true,
		run: onPlans(),
	},
	{
		name: "plans: the Admin's list, the private plan as an amount only",
		path: "plans?as=admin",
		forced: true,
		run: onPlans((p) => p.getByRole("heading", { name: "Private plan" }).waitFor({ timeout: 5_000 })),
	},
	{
		name: "plans: Start a plan open",
		path: PLANS,
		forced: true,
		run: onPlans(press("Start a plan"), (p) =>
			p.getByRole("heading", { name: "Start a plan", level: 2 }).waitFor(),
		),
	},
	{
		name: "plans: a Check with nothing typed (the button says why)",
		path: PLANS,
		run: onPlans(press("Start a plan"), (p) =>
			p.getByText("Fill in what it is and what it costs").first().waitFor(),
		),
	},
	{
		name: "plans: a mistake on its field",
		path: PLANS,
		run: onPlans(press("Start a plan"), fillPlan("Weather vane", "lots"), press("Check"), (p) =>
			p.getByText("like 12.50").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "plans: a Check shows the options as radio choices",
		path: PLANS,
		forced: true,
		run: onPlans(press("Start a plan"), fillPlan("Weather vane", "600"), press("Check"), (p) =>
			p.getByRole("group", { name: "Pick how to save" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "plans: a plan saved",
		path: PLANS,
		forced: true,
		run: onPlans(
			press("Start a plan"),
			fillPlan("Weather vane", "600"),
			press("Check"),
			(p) => p.getByRole("group", { name: "Pick how to save" }).waitFor({ timeout: 5_000 }),
			press("Save the plan"),
			(p) => p.getByText("Started the plan").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "plans: a private plan saved",
		path: PLANS,
		run: onPlans(
			press("Start a plan"),
			fillPlan("Surprise lamp", "300"),
			(p) => p.getByRole("checkbox", { name: "Keep this plan private" }).check(),
			press("Check"),
			(p) => p.getByRole("group", { name: "Pick how to save" }).waitFor({ timeout: 5_000 }),
			press("Save the plan"),
			(p) => p.getByRole("heading", { name: "Surprise lamp" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "plans: little free, so the options read tight",
		path: "plans?as=member&plans=lean",
		forced: true,
		run: onPlans(press("Start a plan"), fillPlan("Big boat", "9000"), press("Check"), (p) =>
			p.getByText("Tight").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "plans: nothing fits",
		path: "plans?as=member&plans=lean",
		run: onPlans(press("Start a plan"), fillPlan("Castle", "1000000"), press("Check"), (p) =>
			p.getByRole("group", { name: "Nothing fits right now" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "plans: no plans yet",
		path: "plans?as=member&plans=empty",
		run: onPlans((p) => p.getByRole("heading", { name: "No plans yet" }).waitFor()),
	},
	{
		name: "plans: Change a plan",
		path: PLANS,
		run: onPlans(press("Change Greenhouse for the roses"), (p) =>
			p.getByRole("heading", { name: "Change this plan" }).waitFor(),
		),
	},
	{
		name: "plans: Close asks first",
		path: PLANS,
		forced: true,
		run: onPlans(press("Close Anniversary surprise"), (p) => p.getByText("Close this plan?").waitFor()),
	},
	{
		name: "plans: Close then Yes, close it",
		path: PLANS,
		run: onPlans(press("Close Anniversary surprise"), press("Yes, close it"), (p) =>
			p.getByRole("heading", { name: "Closed plans" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "plans: money set aside",
		path: PLANS,
		run: onPlans(press(/I set this aside: .*Greenhouse for the roses/), (p) =>
			p.getByText("Set aside").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "plans: the Menu's Goals page lists Savings plans for both",
		path: PLANS,
		run: onPlans(async (p) => {
			await openHub(p, "Goals");
			await hubRow(p, "Savings plans").waitFor();
		}),
	},
);

// Planned costs (/planned-costs): the admin's list (every row his), the Member's (only her own rows), no list yet, the list out of date, the add form and every
// mistake on its field, a cost saved, a change, Remove asking first and removing, and the menu.
const PLANNED = "planned-costs?as=admin&planned=list";
const onPlanned =
	(...steps) =>
	async (page) => {
		await page.getByRole("heading", { name: "Needs", level: 2 }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
interactions.push(
	{
		name: "planned costs: the admin's list with a Yes, a No and a Needs a day",
		path: PLANNED,
		forced: true,
		run: onPlanned(),
	},
	{
		name: "planned costs: the Member's list",
		path: "planned-costs?as=member&planned=list",
		forced: true,
		run: onPlanned(),
	},
	{
		name: "planned costs: numbers out of date",
		path: "planned-costs?as=admin&planned=list&mock=stale",
		run: onPlanned(),
	},
	{
		name: "planned costs: nothing planned yet",
		path: "planned-costs?as=admin&planned=empty",
		run: async (p) => {
			await p.getByRole("heading", { name: "Nothing planned yet" }).waitFor({ timeout: 10_000 });
		},
	},
	{
		name: "planned costs: Add a planned cost open",
		path: PLANNED,
		forced: true,
		run: onPlanned(press("Add a planned cost"), (p) =>
			p.getByRole("heading", { name: "Add a planned cost", level: 2 }).waitFor(),
		),
	},
	{
		name: "planned costs: every mistake on its field, with the summary",
		path: PLANNED,
		run: onPlanned(press("Add a planned cost"), press("Save"), (p) =>
			p.getByRole("heading", { name: "There is a problem" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "planned costs: a cost saved",
		path: PLANNED,
		forced: true,
		run: onPlanned(
			press("Add a planned cost"),
			async (p) => {
				await p.getByLabel("What is it?").fill("Mausoleum paint");
				await p.getByLabel("What does it cost?").fill("75.50");
				await p.getByRole("radio", { name: "Want", exact: true }).check();
				await p.getByLabel("Event").fill("Spring sale");
			},
			press("Save"),
			(p) => p.getByText("Saved.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "planned costs: Change a cost",
		path: PLANNED,
		run: onPlanned(press(/^Change: Gargoyle repair/), (p) =>
			p.getByRole("heading", { name: "Change this planned cost", level: 2 }).waitFor(),
		),
	},
	{
		name: "planned costs: Remove asks first",
		path: PLANNED,
		run: onPlanned(press(/^Remove: Chandelier/), (p) =>
			p.getByText("Remove this planned cost?").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "planned costs: Remove then Yes, remove it",
		path: PLANNED,
		run: onPlanned(press(/^Remove: Chandelier/), press(/^Yes, remove it: Chandelier/), (p) =>
			p.getByText("Removed.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "planned costs: the Menu's Bills and dates page lists Planned costs for both",
		path: PLANNED,
		run: onPlanned(async (p) => {
			await openHub(p, "Bills and dates");
			await hubRow(p, "Planned costs").waitFor();
		}),
	},
);

// Christmas (/christmas): the admin's list and the Member's, nothing yet, over a budget, a closed year, the gift form and every mistake on its field, a gift
// added, marked bought, Remove asking first, the budget form, Close asking first and closing, and the menu.
const CHRISTMAS = "christmas?as=admin&christmas=list";
const onChristmas =
	(...steps) =>
	async (page) => {
		await page.getByRole("heading", { name: "Budget and spending", level: 2 }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
/** The same, on another of the page's sections. */
const onSection = (name, ...steps) => onChristmas(press(name), ...steps);
const onWishlist = (...steps) => onSection("Wishlist", ...steps);
interactions.push(
	{ name: "christmas: the card list", path: CHRISTMAS, forced: true, run: onSection("Cards") },
	{ name: "christmas: December plans", path: CHRISTMAS, forced: true, run: onSection("Plans") },
	{
		name: "christmas: a card with no name",
		path: CHRISTMAS,
		run: onSection("Cards", press("Add a card"), press("Save"), (p) =>
			p.getByText("Enter a name.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: Add a plan open",
		path: CHRISTMAS,
		forced: true,
		run: onSection("Plans", press("Add a plan"), (p) =>
			p.getByRole("heading", { name: "Add a plan", level: 2 }).waitFor(),
		),
	},
	{
		name: "christmas: removing a card asks first",
		path: CHRISTMAS,
		run: onSection("Cards", press(/^Remove: Lurch/), (p) =>
			p.getByText("Remove this card?").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: a plan ticked done",
		path: CHRISTMAS,
		run: onSection(
			"Plans",
			(p) => p.getByRole("checkbox", { name: /^Done See the lights/ }).check(),
			(p) =>
				p
					.getByText(/Marked as done/)
					.first()
					.waitFor({ timeout: 5_000 }),
		),
	},
	{ name: "christmas: the wishlist", path: CHRISTMAS, forced: true, run: onWishlist() },
	{ name: "christmas: shop and wrap", path: CHRISTMAS, forced: true, run: onSection("Shop and wrap") },
	{
		name: "christmas: a gift ticked wrapped",
		path: CHRISTMAS,
		run: onSection(
			"Shop and wrap",
			(p) => p.getByRole("checkbox", { name: "Wrapped Chess set for Pugsley" }).check(),
			(p) =>
				p
					.getByText(/Marked as wrapped/)
					.first()
					.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: a person added",
		path: CHRISTMAS,
		run: onWishlist(
			(p) => p.getByLabel("Name", { exact: true }).fill("Cousin Itt"),
			press("Add person"),
			(p) => p.getByText("Person added.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: removing a person asks first",
		path: CHRISTMAS,
		run: onWishlist(press(/^Remove this person: Stockings/), (p) =>
			p.getByText("Remove this person?").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: the admin's list with the days to go",
		path: CHRISTMAS,
		forced: true,
		run: onChristmas(),
	},
	{
		name: "christmas: the Member's list",
		path: "christmas?as=member&christmas=list",
		forced: true,
		run: onChristmas(),
	},
	{
		name: "christmas: a buyer over budget",
		path: "christmas?as=admin&christmas=over",
		run: onChristmas(),
	},
	{ name: "christmas: the buyer list", path: CHRISTMAS, forced: true, run: onSection("Buyers") },
	{
		name: "christmas: the Member's buyer list",
		path: "christmas?as=member&christmas=list",
		run: onSection("Buyers"),
	},
	{
		name: "christmas: add a buyer with a mistake",
		path: CHRISTMAS,
		forced: true,
		run: onSection(
			"Buyers",
			press("Add a buyer"),
			(p) => p.getByLabel("Name", { exact: true }).fill("Santa"),
			(p) => p.getByLabel("Ledger tag").fill("Not A Tag"),
			press("Save"),
			(p) => p.getByRole("heading", { name: "There is a problem" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: a buyer added",
		path: CHRISTMAS,
		run: onSection(
			"Buyers",
			press("Add a buyer"),
			(p) => p.getByLabel("Name", { exact: true }).fill("Cousin Itt"),
			press("Save"),
			(p) => p.getByText("Buyer added.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: remove a buyer asks first",
		path: CHRISTMAS,
		forced: true,
		run: onSection("Buyers", press("Remove: Santa"), (p) => p.getByText("Remove this buyer?").waitFor()),
	},
	{
		name: "christmas: a removed buyer",
		path: CHRISTMAS,
		forced: true,
		run: onSection("Buyers", press("Remove: Santa"), press("Yes, remove it: Santa"), (p) =>
			p.getByRole("heading", { name: "Removed buyers" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: a renamed Fund buyer and Ledger tags",
		path: "christmas?as=admin&christmas=tagged",
		forced: true,
		run: (p) => p.getByText("Tagged in Ledger").first().waitFor({ timeout: 5_000 }),
	},
	{
		name: "christmas: a closed year, read-only",
		path: "christmas?as=admin&christmas=closed",
		forced: true,
		run: onChristmas(),
	},
	{
		name: "christmas: nothing under the tree yet",
		path: "christmas?as=admin&christmas=empty",
		run: onWishlist((p) => p.getByRole("heading", { name: "Nothing under the tree yet" }).waitFor()),
	},
	{
		name: "christmas: Add a gift open",
		path: CHRISTMAS,
		forced: true,
		run: onWishlist(press("Add a gift"), (p) =>
			p.getByRole("heading", { name: "Add a gift", level: 2 }).waitFor(),
		),
	},
	{
		name: "christmas: every mistake on its field, with the summary",
		path: CHRISTMAS,
		run: onWishlist(press("Add a gift"), press("Save"), (p) =>
			p.getByRole("heading", { name: "There is a problem" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: a gift saved",
		path: CHRISTMAS,
		forced: true,
		run: onWishlist(
			press("Add a gift"),
			async (p) => {
				await p.getByLabel("Who is it for?").fill("Cousin Itt");
				await p.getByLabel("What is the gift?").fill("Tiny top hat");
				await p.getByLabel("Gift budget").fill("24.00");
				await p.getByLabel("Who is buying it?").selectOption("family");
			},
			press("Save"),
			(p) => p.getByText("Saved.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: a gift marked bought",
		path: CHRISTMAS,
		run: onWishlist(press(/^Mark bought: Black velvet cloak/), (p) =>
			p
				.getByText(/Marked as bought/)
				.first()
				.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: Remove asks first",
		path: CHRISTMAS,
		run: onWishlist(press(/^Remove: Chess set/), (p) =>
			p.getByText("Remove this gift?").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: a budget saved",
		path: CHRISTMAS,
		run: onChristmas(
			async (p) => {
				await p.getByLabel("Who buys?").selectOption("secret_santa");
				await p.getByLabel("Budget for the year").fill("40");
			},
			press("Save the budget"),
			(p) => p.getByText("Budget saved.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: Close asks first",
		path: CHRISTMAS,
		run: onChristmas(press("Close the year"), (p) =>
			p.getByText("Close this year?").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: Close then Yes, close it",
		path: CHRISTMAS,
		run: onChristmas(press("Close the year"), press("Yes, close it"), (p) =>
			p
				.getByText(/is wrapped up/)
				.first()
				.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "christmas: the Menu's Goals page lists Christmas for both",
		path: CHRISTMAS,
		run: onChristmas(async (p) => {
			await openHub(p, "Goals");
			await hubRow(p, "Christmas").waitFor();
		}),
	},
);

// Reminders (/reminders): the shared list (overdue, due today, coming and done) for both people, none yet, the add form and every mistake on its
// field, a reminder saved, a change, ticked off and put back, Remove asking first and removing, and the menu with its count.
const REMINDERS = "reminders?as=admin&reminders=list";
const onReminders =
	(...steps) =>
	async (page) => {
		await page.getByRole("heading", { name: "To do", level: 2 }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
interactions.push(
	{
		name: "reminders: the list with an overdue, a due-today, a coming and a done one",
		path: REMINDERS,
		forced: true,
		run: onReminders(),
	},
	{
		name: "reminders: the Member's list",
		path: "reminders?as=member&reminders=list",
		forced: true,
		run: onReminders(),
	},
	{
		name: "reminders: no reminders yet",
		path: "reminders?as=admin&reminders=empty",
		run: async (p) => {
			await p.getByRole("heading", { name: "No reminders yet" }).waitFor({ timeout: 10_000 });
		},
	},
	{
		name: "reminders: Add a reminder open",
		path: REMINDERS,
		forced: true,
		run: onReminders(press("Add a reminder"), (p) =>
			p.getByRole("heading", { name: "Add a reminder", level: 2 }).waitFor(),
		),
	},
	{
		name: "reminders: every mistake on its field, with the summary",
		path: REMINDERS,
		run: onReminders(press("Add a reminder"), press("Save"), (p) =>
			p.getByRole("heading", { name: "There is a problem" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reminders: a reminder saved",
		path: REMINDERS,
		forced: true,
		run: onReminders(
			press("Add a reminder"),
			async (p) => {
				await p.getByLabel("What to remember").fill("Polish the chandelier");
				await p.getByLabel("Day").fill("2026-12-09");
			},
			press("Save"),
			(p) => p.getByText("Saved.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reminders: Change a reminder",
		path: REMINDERS,
		run: onReminders(press(/^Change: Renew the hearse parking permit/), (p) =>
			p.getByRole("heading", { name: "Change this reminder", level: 2 }).waitFor(),
		),
	},
	{
		name: "reminders: Mark done, then Put back",
		path: REMINDERS,
		forced: true,
		run: onReminders(
			press(/^Mark done: Call the crypt insurance guy/),
			(p) => p.getByText("Marked done.").first().waitFor({ timeout: 5_000 }),
			press(/^Put back: Call the crypt insurance guy/),
			(p) => p.getByText("Put back on the list.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reminders: Remove asks first",
		path: REMINDERS,
		run: onReminders(press(/^Remove: Renew the hearse parking permit/), (p) =>
			p.getByText("Remove this reminder?").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reminders: Remove then Yes, remove it",
		path: REMINDERS,
		run: onReminders(
			press(/^Remove: Renew the hearse parking permit/),
			press(/^Yes, remove it: Renew the hearse parking permit/),
			(p) => p.getByText("Removed.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "reminders: the Menu's Bills and dates page lists Reminders with its count",
		path: REMINDERS,
		run: onReminders(async (p) => {
			await openHub(p, "Bills and dates");
			await hubRow(p, "Reminders").waitFor();
		}),
	},
);

// Receipts (/receipts): the ones to check beside the saved ones for both people, none yet, the check form with its photo, typing one in and
// every mistake on its field, the totals warning, Remove asking first, and a photo added and read.
const RECEIPTS = "receipts?as=member&receipts=list";
const onReceipts =
	(...steps) =>
	async (page) => {
		await page.getByRole("heading", { name: "Add a receipt", level: 2 }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const seeReceiptForm = (name) => (p) => p.getByRole("heading", { name, level: 2 }).waitFor();
/** The mock checks only a file's first bytes, so a tiny PDF is enough. */
const addReceiptFile = (page) =>
	page
		.getByLabel("Photo or PDF of the receipt")
		.setInputFiles({ name: "slip.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 x") });
interactions.push(
	{
		name: "receipts: one to check and two saved, one that doesn't add up",
		path: RECEIPTS,
		forced: true,
		run: onReceipts(),
	},
	{
		name: "receipts: none yet",
		path: "receipts?as=admin&receipts=empty",
		run: onReceipts((p) => p.getByRole("heading", { name: "No receipts yet" }).waitFor()),
	},
	{
		name: "receipts: checking one, with its photo and charges",
		path: RECEIPTS,
		forced: true,
		run: onReceipts(press(/^Check it: Crypt Hardware/), seeReceiptForm("Check this receipt"), (p) =>
			p.getByRole("img", { name: "The receipt you added" }).waitFor(),
		),
	},
	{
		name: "receipts: every mistake typing one in, with the summary",
		path: RECEIPTS,
		run: onReceipts(press("Type one in"), press("Save the receipt"), (p) =>
			p.getByRole("heading", { name: "There is a problem" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "receipts: lines that don't add up, with the box",
		path: RECEIPTS,
		forced: true,
		run: onReceipts(press("Type one in"), async (p) => {
			await p.getByLabel("Total", { exact: true }).fill("5.00");
			await p.getByLabel("Price").fill("4.00");
			await p.getByRole("checkbox", { name: "Save it even though it doesn't add up" }).waitFor();
		}),
	},
	{
		name: "receipts: a file added and read, waiting to be checked",
		path: "receipts?as=member&receipts=empty",
		run: onReceipts(addReceiptFile, seeReceiptForm("Check this receipt"), (p) =>
			p.getByRole("link", { name: "Download the PDF" }).waitFor(),
		),
	},
	{
		name: "receipts: gifts from one, two picked with their prices",
		path: `${RECEIPTS}&christmas=list`,
		forced: true,
		run: onReceipts(
			press(/^Mark gifts bought: Spooky Toys/),
			seeReceiptForm("Gifts from this receipt"),
			async (p) => {
				const gift = p.getByRole("combobox", { name: "Gift" });
				await gift.nth(0).selectOption("xmas-2");
				await gift.nth(1).selectOption("xmas-4");
				await p.getByRole("textbox", { name: "What it cost" }).nth(1).waitFor();
			},
		),
	},
	{
		name: "receipts: gifts, the same one twice and no price, with the summary",
		path: `${RECEIPTS}&christmas=list`,
		run: onReceipts(
			press(/^Mark gifts bought: Spooky Toys/),
			seeReceiptForm("Gifts from this receipt"),
			async (p) => {
				const gift = p.getByRole("combobox", { name: "Gift" });
				await gift.nth(0).selectOption("xmas-2");
				await gift.nth(1).selectOption("xmas-2");
				await p.getByRole("textbox", { name: "What it cost" }).nth(0).fill("");
				await press("Mark as bought")(p);
				await p.getByRole("heading", { name: "There is a problem" }).waitFor({ timeout: 5_000 });
			},
		),
	},
	{
		name: "receipts: gifts marked, with the way to the Christmas list",
		path: `${RECEIPTS}&christmas=list`,
		run: onReceipts(
			press(/^Mark gifts bought: Spooky Toys/),
			seeReceiptForm("Gifts from this receipt"),
			async (p) => {
				await p.getByRole("combobox", { name: "Gift" }).nth(0).selectOption("xmas-2");
				await press("Mark as bought")(p);
				await p.getByRole("link", { name: "See the Christmas list" }).waitFor({ timeout: 5_000 });
			},
		),
	},
	{
		name: "receipts: Remove asks first",
		path: RECEIPTS,
		run: onReceipts(press(/^Remove: Spooky Toys/), (p) =>
			p.getByText("Remove this receipt?").waitFor({ timeout: 5_000 }),
		),
	},
);

// The docked Ask Bob box (under the heading of Can I spend this?, the Dashboard, the Ledger and Envelopes): its suggested questions in the
// fold, an answer in place, a typed question (the demo says it needs the real app), Ask with nothing typed, Close, and the Member's box.
const dockField = (page) => page.getByRole("textbox", { name: "Ask Bob", exact: true });
const openDockFold = (page) => page.getByText("Suggested questions", { exact: true }).click();
const onDock =
	(...steps) =>
	async (page) => {
		await dockField(page).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
interactions.push(
	{
		name: "dock: Can I spend this? with the box idle, the fold open",
		path: "spend?as=admin",
		forced: true,
		run: onDock(openDockFold, (p) =>
			p.getByRole("button", { name: "What bills are coming up?" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "dock: a suggested question is answered in place (Member)",
		path: "spend?as=member",
		forced: true,
		run: onDock(openDockFold, press("When is the next payday?"), (p) =>
			p.getByText(/^Next payday is/).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "dock: an answer of several lines on the Dashboard",
		path: "dashboard?as=admin",
		run: onDock(openDockFold, press("What is left in each envelope?"), (p) =>
			p.getByText(/^Groceries: /).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "dock: a typed question gets the demo's plain answer, then Close",
		path: "ledger?as=admin",
		forced: true,
		run: onDock(
			async (p) => {
				await dockField(p).fill("Can we afford a trip?");
				await p.getByRole("button", { name: "Ask", exact: true }).click();
			},
			(p) => p.getByText(/^Typing your own question needs the real app/).waitFor({ timeout: 5_000 }),
			press("Close Bob's answer"),
		),
	},
	{
		name: "dock: Ask with nothing typed says so on the field",
		path: "envelopes?as=member",
		run: onDock(
			(p) => p.getByRole("button", { name: "Ask", exact: true }).click(),
			(p) => p.getByText("Type a question first.").waitFor({ timeout: 5_000 }),
		),
	},
);

// One envelope's charges (/envelopes/<id>): reached from an envelope card, the week buttons, a card link by keyboard, and every state of the page.
const CHARGES = "envelopes/groceries?as=admin";
const onCharges =
	(...steps) =>
	async (page) => {
		await page
			.getByRole("heading", { level: 1, name: "Groceries", exact: true })
			.waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
interactions.push(
	{
		name: "envelope charges: the week before",
		path: CHARGES,
		forced: true,
		run: onCharges(press("Previous week"), (p) =>
			p.getByRole("heading", { level: 2, name: /Last week/ }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "envelope charges: back to this week, the next-week button says why it is held",
		path: CHARGES,
		run: onCharges(press("Previous week"), press("Next week"), (p) =>
			p.getByText("This is the latest week.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "envelope charges: opened from a card on Partner's page",
		path: "spend?as=admin",
		run: async (page) => {
			await page.getByRole("button", { name: "Check" }).waitFor({ timeout: 10_000 });
			await openEnvelopes(page);
			await page.getByRole("link", { name: /^Groceries.*see the charges$/ }).click();
			await page
				.getByRole("heading", { level: 1, name: "Groceries", exact: true })
				.waitFor({ timeout: 5_000 });
		},
	},
	{
		name: "envelope charges: opened from a card by the keyboard",
		path: "spend?as=admin",
		run: async (page) => {
			await page.getByRole("button", { name: "Check" }).waitFor({ timeout: 10_000 });
			await openEnvelopes(page);
			await page.getByRole("link", { name: /^Groceries.*see the charges$/ }).focus();
			await page.keyboard.press("Enter");
			await page
				.getByRole("heading", { level: 1, name: "Groceries", exact: true })
				.waitFor({ timeout: 5_000 });
		},
	},
	{
		name: "envelope charges: opened from a row on the Envelopes page",
		path: "envelopes?as=admin",
		run: async (page) => {
			await page.getByRole("button", { name: "Add an envelope" }).waitFor({ timeout: 10_000 });
			await page
				.getByRole("link", { name: /^See the charges.*Groceries/ })
				.first()
				.click();
			await page
				.getByRole("heading", { level: 1, name: "Groceries", exact: true })
				.waitFor({ timeout: 5_000 });
		},
	},
);

// Settings editor: the list of sections, each section open, a change form (good, mistaken, a later day), going live asking first, a saved change, waiting changes, and turn off, edit and remove.
const VALUES = "settings?as=admin";
const onValues =
	(...steps) =>
	async (page) => {
		await page.getByRole("heading", { level: 2, name: "Household settings" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
// Opens a section from the list (a phone shows it as a page of its own, a wide screen beside the list). Its title is the proof.
const SECTION_TITLES = new Map([
	["money", "Money"],
	["bank", "Bank"],
	["jobs", "Jobs"],
	["people", "People"],
	["words", "Words the app looks for"],
	["household", "Household"],
	["risky", "Risky changes"],
]);
const inSection = (id) => async (page) => {
	await page.locator(`button.sv-section-btn[data-sv-section="${id}"]`).click();
	await page
		.getByRole("heading", { level: 3, name: SECTION_TITLES.get(id), exact: true })
		.waitFor({ timeout: 5_000 });
};
const typeValue = (text) => async (page) => {
	await page.locator("form.sv-form input").first().fill(text);
};
interactions.push(
	{
		name: "settings editor: the cushion form open",
		path: VALUES,
		run: onValues(inSection("money"), press("Change cushion"), (p) =>
			p.getByRole("heading", { level: 5, name: "Change cushion" }).waitFor(),
		),
	},
	{
		name: "settings editor: a good cushion shows what saving would do",
		path: VALUES,
		run: onValues(inSection("money"), press("Change cushion"), typeValue("600"), (p) =>
			p.getByText("If you save").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "settings editor: an amount that isn't one is refused on its field",
		path: VALUES,
		run: onValues(inSection("money"), press("Change cushion"), typeValue("abc"), press("Save change"), (p) =>
			p.locator("form.sv-form [aria-invalid=true]").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "settings editor: a saved change",
		path: VALUES,
		run: onValues(inSection("money"), press("Change cushion"), typeValue("600"), press("Save change"), (p) =>
			p.getByText("Cushion saved").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "settings editor: going live asks first",
		path: VALUES,
		run: onValues(
			inSection("risky"),
			press("Change reconcile mode"),
			(p) => p.locator("form.sv-form select").selectOption("live"),
			press("Save change"),
			(p) => p.getByRole("button", { name: "Yes, turn on live" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "settings editor: going live, then Yes",
		path: VALUES,
		run: onValues(
			inSection("risky"),
			press("Change reconcile mode"),
			(p) => p.locator("form.sv-form select").selectOption("live"),
			press("Save change"),
			press("Yes, turn on live"),
			(p) => p.getByText("Reconcile mode saved").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "settings editor: the admin's phone form (the saved number isn't shown)",
		path: VALUES,
		run: onValues(inSection("people"), press("Change admin's phone number"), (p) =>
			p.getByText("The saved number isn't shown here.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "settings editor: Find a setting narrows the list and says how many",
		path: VALUES,
		run: onValues(
			(p) => p.getByRole("textbox", { name: "Find a setting" }).fill("cushion"),
			(p) => p.getByText("Showing 1 of 25.", { exact: false }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "settings editor: Find a setting with no match, then Clear",
		path: VALUES,
		run: onValues(
			(p) => p.getByRole("textbox", { name: "Find a setting" }).fill("zzzz"),
			press("Clear the search"),
			(p) => p.locator('button.sv-section-btn[data-sv-section="bank"]').waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "settings editor: two mistakes at once show There is a problem",
		path: VALUES,
		run: onValues(
			inSection("money"),
			press("Change cushion"),
			typeValue("abc"),
			(p) => p.locator("form.sv-form input[type=date]").fill("2026-01-01"),
			press("Save change"),
			(p) => p.getByRole("group", { name: /^There is a problem/ }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "settings editor: a section button opens its section",
		path: VALUES,
		run: onValues(inSection("risky"), (p) =>
			p.getByRole("heading", { level: 4, name: "Turn off a setting" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "settings editor: changes waiting for a day",
		path: `${VALUES}&settings=scheduled`,
		run: onValues(inSection("money"), (p) =>
			p.getByText("Starts Sun, Dec 20, 2026").first().waitFor({ timeout: 5_000 }),
		),
	},
	// Each section open, so axe reads every section's rows, the connection in Bank and Disconnect under the risky changes.
	...[...SECTION_TITLES.keys()].map((id) => ({
		name: `settings editor: the ${id} section open`,
		path: `${VALUES}&simplefin=connected`,
		run: onValues(inSection(id)),
	})),
	{
		name: "settings editor: Disconnect asks first, under the risky changes",
		path: `${VALUES}&simplefin=connected`,
		run: onValues(inSection("risky"), press("Disconnect"), (p) =>
			p.getByRole("button", { name: "Yes, disconnect" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "settings editor: the encryption key missing flags Bank in the list",
		path: `${VALUES}&simplefin=nokey`,
		run: onValues((p) => p.getByText("Needs a look").waitFor({ timeout: 5_000 })),
	},
	// Turn off, edit and remove. The save button's name is exact: the row buttons carry longer names with the same start.
	{
		name: "settings editor: the turn off form (only the day)",
		path: VALUES,
		run: onValues(inSection("risky"), press("Turn off admin's phone number"), (p) =>
			p.getByRole("heading", { level: 5, name: "Turn off admin's phone number" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "settings editor: a key that is turned off",
		path: `${VALUES}&settings=off`,
		run: onValues(inSection("money"), (p) => p.getByText("Turned off").first().waitFor({ timeout: 5_000 })),
	},
	{
		name: "settings editor: editing a waiting change",
		path: `${VALUES}&settings=scheduled`,
		run: onValues(
			inSection("money"),
			press("Edit cushion change on Sun, Dec 20, 2026"),
			(p) => p.getByRole("heading", { level: 5, name: "Edit the change to cushion" }).waitFor(),
			typeValue("650"),
			(p) => p.getByText("If you save").waitFor({ timeout: 5_000 }),
			press("Save edit"),
			(p) => p.getByText("Cushion change edited").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "settings editor: the question before removing a waiting change",
		path: `${VALUES}&settings=scheduled`,
		run: onValues(inSection("money"), press("Remove cushion change on Sun, Dec 20, 2026"), (p) =>
			p.getByRole("group", { name: "Remove this change?" }).waitFor({ timeout: 5_000 }),
		),
	},
);

// Money movements: the form, the catches panel and its warnings, Remove's two steps, Try a bank line, and the menu.
const MOVEMENTS = "money-movements?as=admin";
const onMovements =
	(...steps) =>
	async (page) => {
		await page.getByRole("button", { name: "Add a money movement" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const typeMovement = (match, moneyOut) => async (page) => {
	await page.getByLabel("Match", { exact: true }).fill(match);
	await page.getByLabel("When the money goes out, it is").selectOption(moneyOut);
};
interactions.push(
	{
		name: "money movements: the add form open",
		path: MOVEMENTS,
		forced: true,
		run: onMovements(press("Add a money movement"), (p) =>
			p.getByRole("heading", { level: 3, name: "New money movement" }).waitFor(),
		),
	},
	{
		name: "money movements: a blank form saved (every mistake on its field)",
		path: MOVEMENTS,
		run: onMovements(press("Add a money movement"), press("Save money movement"), (p) =>
			p.locator("[aria-invalid='true']").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "money movements: what a Match would catch (an alias names it today)",
		path: MOVEMENTS,
		forced: true,
		run: onMovements(press("Add a money movement"), typeMovement("Graveside", "savings out"), (p) =>
			p.getByText("Becomes Savings out.").first().waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "money movements: Remove asks first",
		path: MOVEMENTS,
		forced: true,
		run: onMovements(press("Edit to trust"), press("Remove to trust"), (p) =>
			p.getByRole("button", { name: "Yes, remove it" }).waitFor(),
		),
	},
	{
		name: "money movements: Remove then Yes, remove it",
		path: MOVEMENTS,
		run: onMovements(press("Edit to trust"), press("Remove to trust"), press("Yes, remove it"), (p) =>
			p.getByText("It no longer matches anything.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "money movements: a filter that finds nothing",
		path: MOVEMENTS,
		run: onMovements(
			(p) => p.getByLabel("Find a money movement").fill("zzzz"),
			(p) => p.getByText("No match. No money movement has those words.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "money movements: two mistakes make a summary with a link for each field",
		path: MOVEMENTS,
		forced: true,
		run: onMovements(press("Add a money movement"), press("Save money movement"), (p) =>
			p.getByRole("heading", { level: 4, name: "There is a problem" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "money movements: Show Needs fixing, with nothing that needs fixing",
		path: MOVEMENTS,
		run: onMovements(
			(p) => p.getByRole("radio", { name: "Needs fixing" }).click(),
			(p) => p.getByText("Nothing needs fixing.").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "money movements: Try a bank line",
		path: MOVEMENTS,
		forced: true,
		run: onMovements(
			(p) => p.getByLabel("Bank line", { exact: true }).fill("Online transfer to mortgage escrow"),
			press("Try it"),
			(p) =>
				p
					.getByText(/Mortgage payback/)
					.first()
					.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "money movements: the Account page lists Money movements for the admin",
		path: MOVEMENTS,
		run: onMovements(async (p) => {
			await openAccountPage(p);
			await accountRow(p, "Money movements").waitFor();
		}),
	},
);

// Help and Emergency: reached from the footer links on Partner's page and the dashboard, and from each other.
interactions.push(
	{
		name: "help: opened from Partner's page footer",
		path: SPEND,
		forced: true,
		run: onSpend(
			(p) =>
				p.getByRole("navigation", { name: "Help and emergency" }).getByRole("link", { name: "Help" }).click(),
			(p) => p.getByRole("heading", { level: 2, name: "What each answer means" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "emergency: opened from Partner's page footer",
		path: SPEND,
		run: onSpend(
			(p) =>
				p
					.getByRole("navigation", { name: "Help and emergency" })
					.getByRole("link", { name: "Emergency" })
					.click(),
			(p) => p.getByRole("heading", { level: 2, name: /cannot be reached$/ }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "help: opened from the dashboard footer",
		path: DASH,
		run: onDash(
			(p) =>
				p.getByRole("navigation", { name: "Help and emergency" }).getByRole("link", { name: "Help" }).click(),
			(p) => p.getByRole("heading", { level: 2, name: "What each answer means" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "emergency: opened from the Help card",
		path: "help",
		run: async (p) => {
			await p.getByRole("link", { name: "Open the Emergency page" }).click();
			await p.getByRole("heading", { level: 2, name: /cannot be reached$/ }).waitFor({ timeout: 5_000 });
		},
	},
	{
		name: "help: Try again after the data failed",
		path: "help?mock=error",
		run: async (p) => {
			await p.getByRole("button", { name: "Try again" }).click();
			await p.getByRole("button", { name: "Try again" }).waitFor({ timeout: 5_000 });
		},
	},
);

// The Lynx Ledger (/ledger): every state of the page, and the "Add a transaction" form open, with mistakes, as income, and
// refused on a locked day. A phone shows one day and a wide screen five; both widths are checked.
const LEDGER = "ledger?as=admin";
const onLedger =
	(...steps) =>
	async (page) => {
		await page.getByRole("button", { name: "Add a transaction", exact: true }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const openAdd = (page) => page.getByRole("button", { name: "Add a transaction", exact: true }).click();
// Edit, make Private and remove on the Lynx Ledger: press an entry (going back or ahead until its day is showing, a day at a
// time on a phone and a week at a time on a wide screen), then use its form. Each state is checked as the admin (Gomez) and
// as the member (Morticia) where the two see it differently.
const LEDGER_MEMBER = "ledger?as=member";
const WAY = {
	back: /^(Yesterday|Day before|Last week)/,
	ahead: /^(Tomorrow|Day after|Next week)/,
};
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Press the entry whose button starts "Edit <name>" or "View <name>", moving the days until it shows. */
const pressEntry =
	(name, way = "ahead", day = undefined) =>
	async (page) => {
		// eslint-disable-next-line security/detect-non-literal-regexp -- the name is escaped
		const entry = page.getByRole("button", { name: new RegExp(`^(Edit|View) ${escapeRe(name)}`) }).first();
		if (day !== undefined) {
			await page.getByLabel("Pick a day").fill(day);
			await page.getByRole("button", { name: "Show this day" }).click();
		}
		for (let step = 0; step < 14; step += 1) {
			if (await entry.isVisible()) break;
			await page
				.getByRole("button", { name: way === "back" ? WAY.back : WAY.ahead })
				.first()
				.click();
		}
		await entry.click();
	};
const showDay = (day) => async (page) => {
	await page.getByLabel("Pick a day").fill(day);
	await page.getByRole("button", { name: "Show this day" }).click();
};
const formTitle = (title) => (page) =>
	page.getByRole("heading", { level: 2, name: title }).waitFor({ timeout: 5_000 });
const seeText = (text) => (page) => page.getByText(text).first().waitFor({ timeout: 5_000 });
// Search the Ledger (/ledger/search): the matches by day, More filters open, one mistake and two, no match, and Show more.
const SEARCH = "ledger/search?as=admin";
const SEARCH_MEMBER = "ledger/search?as=member";
const onSearch =
	(...steps) =>
	async (page) => {
		await page.getByRole("textbox", { name: "Find in names and notes" }).waitFor({ timeout: 10_000 });
		for (const step of steps) await step(page);
	};
const findFor = (words) => (page) =>
	page.getByRole("textbox", { name: "Find in names and notes" }).fill(words);
const openMoreFilters = (page) => page.getByText("More filters", { exact: true }).click();
const seeResults = (name) => (page) =>
	page.getByRole("heading", { level: 2, name }).waitFor({ timeout: 5_000 });
const ledgerSearches = () => [
	{
		name: "ledger search: the matches by day (the admin)",
		path: SEARCH,
		forced: true,
		run: onSearch(findFor("gloom coffee"), press("Search"), seeResults(/^\d+ matches/)),
	},
	{
		name: "ledger search: the matches by day (the member)",
		path: SEARCH_MEMBER,
		run: onSearch(findFor("birthday present"), press("Search"), seeResults(/^1 match,/)),
	},
	{
		name: "ledger search: More filters open, every field",
		path: SEARCH,
		forced: true,
		run: onSearch(
			openMoreFilters,
			(p) => p.getByLabel("Smallest amount").fill("5"),
			seeText("Which way did the money go?"),
		),
	},
	{
		name: "ledger search: one mistake, on its field",
		path: SEARCH,
		run: onSearch(
			openMoreFilters,
			(p) => p.getByLabel("Smallest amount").fill("twelve"),
			press("Search"),
			seeText(/Enter an amount in dollars and cents/),
		),
	},
	{
		name: "ledger search: two mistakes, with the summary",
		path: SEARCH,
		forced: true,
		run: onSearch(
			openMoreFilters,
			(p) => p.getByLabel("Smallest amount").fill("twelve"),
			(p) => p.getByLabel("Largest amount").fill("many"),
			press("Search"),
			(p) => p.getByRole("group", { name: /There is a problem/ }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger search: no match, Clear the search",
		path: SEARCH,
		run: onSearch(
			findFor("zebra"),
			press("Search"),
			seeResults("No matches"),
			seeText(/No transactions match/),
		),
	},
	{
		name: "ledger search: every line, with Show more",
		path: SEARCH,
		run: onSearch(press("Search"), seeResults(/^\d+ matches/), press("Show more"), seeText("Showing 100 of")),
	},
];
const ledgerEdits = () => [
	{
		name: "ledger: edit a Planned transaction",
		path: LEDGER,
		forced: true,
		run: onLedger(pressEntry("Pugsley's school trip"), formTitle(/^Edit transaction: Pugsley/)),
	},
	{
		name: "ledger: edit a Pending bank charge (its amount is open, with why, and Remove)",
		path: LEDGER,
		run: onLedger(
			pressEntry("The Raven's Roost", "back"),
			formTitle(/^Edit transaction: The Raven/),
			seeText(/You can change it until it posts/),
			(p) => p.getByRole("button", { name: "Remove this transaction" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: edit income (only funds listed)",
		path: LEDGER_MEMBER,
		run: onLedger(
			pressEntry("Morticia's commission", "ahead", "2027-01-08"),
			formTitle(/^Edit transaction: Morticia/),
			seeText(/^Only a fund takes money in\./),
		),
	},
	{
		name: "ledger: set Pending by hand, Saved with Undo",
		path: LEDGER,
		forced: true,
		run: onLedger(
			pressEntry("Lurch Hardware"),
			(p) => p.getByLabel("Status").selectOption("pending"),
			press("Save changes"),
			seeText(/Saved\. Lurch Hardware, .*Pending\./),
			(p) => p.getByRole("button", { name: "Undo editing Lurch Hardware" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: move a transaction to the next day with Shift and an arrow, Moved with Undo",
		path: LEDGER,
		forced: true,
		run: onLedger(
			async (p) => {
				await p
					.getByRole("button", { name: /^Edit Lurch Hardware/ })
					.first()
					.focus();
				await p.keyboard.press("Shift+ArrowRight");
			},
			seeText("Moved Lurch Hardware to Fri Dec 4."),
			(p) => p.getByRole("button", { name: "Undo moving Lurch Hardware" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: Reorder lines on, a handle and Move up / Move down on every line",
		path: LEDGER,
		forced: true,
		run: onLedger(
			showDay("2026-12-02"),
			press("Reorder lines"),
			(p) => p.getByRole("button", { name: "Done reordering" }).waitFor({ timeout: 5_000 }),
			(p) => p.getByRole("button", { name: "Move down, Hearse insurance" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: reorder a line with Move down (said, and focus stays on the button)",
		path: LEDGER,
		forced: true,
		run: onLedger(
			showDay("2026-12-02"),
			press("Reorder lines"),
			press("Move down, Hearse insurance"),
			seeText("Moved Hearse insurance down. It is now 2 of 3."),
			// Focus is still on the button that was pressed (its name now says its new place).
			(p) =>
				p.waitForFunction(
					() => document.activeElement?.getAttribute("aria-label") === "Move down, Hearse insurance, 2 of 3",
					null,
					{ timeout: 5_000 },
				),
			(p) =>
				p.getByRole("button", { name: "Back to the usual order, Wed Dec 2" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: reorder a line with Shift and the up arrow, then Back to the usual order",
		path: LEDGER,
		run: onLedger(
			showDay("2026-12-02"),
			press("Reorder lines"),
			async (p) => {
				// More than one day has a Nevermore Pharmacy: take the one on Wed Dec 2.
				await p
					.getByRole("region", { name: "Wed Dec 2" })
					.getByRole("button", { name: /^View Nevermore Pharmacy/ })
					.focus();
				await p.keyboard.press("Shift+ArrowUp");
			},
			seeText("Moved Nevermore Pharmacy up. It is now 1 of 3."),
			press("Back to the usual order, Wed Dec 2"),
			seeText("Back in the usual order."),
		),
	},
	{
		name: "ledger: a line at the top can't go higher, said in words",
		path: LEDGER,
		run: onLedger(
			showDay("2026-12-02"),
			press("Reorder lines"),
			press("Move up, Hearse insurance"),
			seeText("Hearse insurance can't go any higher."),
		),
	},
	{
		// The button way to a day and a place (no drag): the form is on screen when the scan runs, so axe checks its two selects.
		name: "ledger: Move to a day opens a form (Day, Place in the day, Move, Cancel)",
		path: LEDGER,
		forced: true,
		run: onLedger(
			showDay("2026-12-03"),
			press("Reorder lines"),
			press(/^Move to a day, Gloom Coffee, 2 of 2/),
			(p) => p.getByRole("group", { name: "Move Gloom Coffee" }).waitFor({ timeout: 5_000 }),
			(p) => p.getByLabel("Place in the day").waitFor({ timeout: 5_000 }),
			seeText(/^Not listed: Tue Dec 1 \(posted and locked\)\./),
		),
	},
	{
		name: "ledger: Move to a day puts a line on another day at a place, said with Undo",
		path: LEDGER,
		run: onLedger(
			showDay("2026-12-03"),
			press("Reorder lines"),
			press(/^Move to a day, Gloom Coffee, 2 of 2/),
			(p) => p.getByLabel("Day", { exact: true }).selectOption("2026-12-05"),
			(p) => p.getByLabel("Place in the day").selectOption("2"),
			press("Move Gloom Coffee"),
			seeText(/^Moved Gloom Coffee to Sat Dec 5, position 2 of \d+\./),
			(p) => p.getByRole("button", { name: "Undo moving Gloom Coffee" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		// A real mouse drag of the handle onto a line of another day (wide screens only: a phone shows one day).
		name: "ledger: a line dragged by its handle onto a line of another day (wide screens)",
		path: LEDGER,
		run: onLedger(showDay("2026-12-03"), press("Reorder lines"), async (p) => {
			if (!isWide(p)) return;
			// Both the handle and the line to drop on must be on screen: a real mouse can't reach past the window.
			const gripAt = p.locator('[data-reorder-bar="led-056"] .ledger-grip');
			await gripAt.scrollIntoViewIfNeeded();
			const first = await gripAt.boundingBox();
			const second = await p.locator('[data-reorder-id="led-058"]').boundingBox();
			if (first === null || second === null) throw new Error("no handle or no line to drop on");
			// Scroll so the middle between the two is on screen.
			const viewHeight = p.viewportSize()?.height ?? 800;
			await p.evaluate(
				(by) => window.scrollBy(0, by),
				(first.y + first.height / 2 + second.y + second.height / 2) / 2 - viewHeight / 2,
			);
			const grip = await gripAt.boundingBox();
			const target = await p.locator('[data-reorder-id="led-058"]').boundingBox();
			if (grip === null || target === null) throw new Error("no handle or no line to drop on");
			await p.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
			await p.mouse.down();
			await p.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
			await p.mouse.up();
			await p
				.getByText(/^Moved Gloom Coffee to Sat Dec 5, position \d+ of \d+\./)
				.first()
				.waitFor({ timeout: 5_000 });
		}),
	},
	{
		name: "ledger: a move onto a locked day is refused in words",
		path: LEDGER,
		run: onLedger(
			async (p) => {
				await p.getByLabel("Pick a day").fill("2026-12-02");
				await p.getByRole("button", { name: "Show this day" }).click();
				await p
					.getByRole("button", { name: /^Edit The Raven's Roost/ })
					.first()
					.focus();
				await p.keyboard.press("Shift+ArrowLeft");
			},
			seeText(/Not moved\./),
		),
	},
	{
		name: "ledger: edit with mistakes, one summary and the first field marked",
		path: LEDGER,
		forced: true,
		run: onLedger(
			pressEntry("Lurch Hardware"),
			(p) => p.getByLabel("Amount", { exact: true }).fill("abc"),
			(p) => p.getByLabel("Which day?").fill("2030-01-01"),
			press("Save changes"),
			seeText(/^Nothing was saved/),
		),
	},
	{
		name: "ledger: edit a locked day is refused",
		path: LEDGER,
		run: onLedger(
			pressEntry("Lurch Hardware"),
			(p) => p.getByLabel("Which day?").fill("2026-12-01"),
			press("Save changes"),
			seeText(/is posted and locked/),
		),
	},
	{
		name: "ledger: a locked bank charge, read-only, Private on its own (the admin)",
		path: LEDGER,
		forced: true,
		run: onLedger(
			pressEntry("Graveside Grocer", "back"),
			formTitle("Graveside Grocer"),
			seeText(/Locked\./),
			(p) => p.getByRole("checkbox", { name: "Private" }).click(),
			(p) => p.getByRole("button", { name: "Save", exact: true }).click(),
			(p) => p.getByRole("button", { name: /^Undo/ }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: a locked bank charge, envelope and note fixed with one Save (the admin)",
		path: LEDGER,
		forced: true,
		run: onLedger(
			pressEntry("Graveside Grocer", "back"),
			formTitle("Graveside Grocer"),
			seeText(/You can still fix its envelope and note here/),
			(p) => p.getByLabel("What is it?").fill("Graveside Grocer - cake supplies"),
			(p) => p.getByLabel("Which envelope?").selectOption({ index: 1 }),
			(p) => p.getByRole("button", { name: "Save", exact: true }).click(),
			(p) => p.getByRole("button", { name: /^Undo/ }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: a Friday purchase the bank posted on Wednesday says so, in the entry and in its form",
		path: LEDGER,
		forced: true,
		run: onLedger(
			async (p) => {
				await p.getByLabel("Pick a day").fill("2026-11-27");
				await p.getByRole("button", { name: "Show this day" }).click();
			},
			(p) => p.getByText("Posted Wed Dec 2").first().waitFor({ timeout: 5_000 }),
			async (p) => {
				await p.getByRole("button", { name: /^View Graveside Grocer.*\$112\.40/ }).click();
			},
			(p) => p.getByText("Bank posted it").waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: a locked Venmo that needs a note keeps the note open (the member)",
		path: LEDGER_MEMBER,
		run: onLedger(
			pressEntry("Venmo", "back"),
			(p) => p.getByLabel("What is it?").waitFor({ timeout: 5_000 }),
			(p) => p.getByLabel("What is it?").fill("Venmo - birthday cake"),
			(p) => p.getByRole("button", { name: "Save", exact: true }).click(),
			seeText(/It no longer needs a note/),
		),
	},
	{
		name: "ledger: your own Private transaction (the member)",
		path: LEDGER_MEMBER,
		run: onLedger(pressEntry("Birthday present for Gomez"), (p) =>
			p.getByRole("checkbox", { name: "Private" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: someone else's Private transaction, read-only (the admin)",
		path: LEDGER,
		forced: true,
		run: onLedger(
			pressEntry("Private transaction"),
			formTitle("Private transaction"),
			seeText(/Only Morticia can undo it/),
		),
	},
	{
		name: "ledger: Unlock this line asks first (the admin)",
		path: LEDGER,
		forced: true,
		run: onLedger(
			pressEntry("Graveside Grocer", "back"),
			seeText(/Unlock it with the button below only to change its amount or day/),
			press("Unlock this line"),
			(p) => p.getByRole("group", { name: "Unlock this line?" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: an unlocked line is open, with its amount and day read-only and Lock it again (the admin)",
		path: LEDGER,
		forced: true,
		run: onLedger(
			pressEntry("Graveside Grocer", "back"),
			press("Unlock this line"),
			press("Yes, unlock it"),
			seeText(/Its amount and day stay the bank's/),
			(p) => p.getByRole("button", { name: "Lock it again" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: locked again after an unlock (the admin)",
		path: LEDGER,
		run: onLedger(
			pressEntry("Graveside Grocer", "back"),
			press("Unlock this line"),
			press("Yes, unlock it"),
			press("Lock it again"),
			seeText(/Locked again\./),
			(p) => p.getByRole("button", { name: "Unlock this line" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: a locked line says who can unlock it, and has no button (the member)",
		path: LEDGER_MEMBER,
		run: onLedger(pressEntry("Graveside Grocer", "back"), seeText(/Only Gomez can unlock it\./)),
	},
	{
		name: "ledger: Remove asks first",
		path: LEDGER,
		forced: true,
		run: onLedger(pressEntry("Gloom Coffee"), press("Remove this transaction"), (p) =>
			p.getByRole("group", { name: /^Remove Gloom Coffee/ }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: removed, with Undo",
		path: LEDGER,
		run: onLedger(
			pressEntry("Gloom Coffee"),
			press("Remove this transaction"),
			press("Yes, remove it"),
			(p) => p.getByRole("button", { name: "Undo removing Gloom Coffee" }).waitFor({ timeout: 5_000 }),
		),
	},
];
// Find and fix on the Lynx Ledger (admin only, MR-180): the panel, a search, a mistake, lines picked, an envelope chosen, the
// question, the result and Undo. The Venmo on Sun Nov 29 is a locked line with no envelope, so it can be fixed.
const FIND = "ledger?as=admin";
const openFind = (page) => page.getByRole("button", { name: "Find and fix", exact: true }).click();
const findDay = (day) => async (page) => {
	await page.getByLabel("From day").fill(day);
	await page.getByLabel("To day").fill(day);
	await page.getByRole("button", { name: "Search", exact: true }).click();
	await page.getByRole("heading", { level: 3, name: /lines? found/ }).waitFor({ timeout: 5_000 });
};
const findPick = async (page) => {
	await page.getByRole("checkbox", { name: /^Select all/ }).click();
	await page.getByText(/^\d+ lines? picked$/).waitFor({ timeout: 5_000 });
};
const findChoose = (label) => async (page) => {
	await page.getByLabel("Envelope for the lines picked").selectOption({ label });
	await page.getByRole("button", { name: "Review the change" }).click();
	await page.getByRole("group", { name: /^Put \d+ lines? in / }).waitFor({ timeout: 5_000 });
};
interactions.push(
	{
		name: "ledger: Find and fix open, the newest lines",
		path: FIND,
		forced: true,
		run: onLedger(openFind, (p) =>
			p.getByRole("heading", { level: 3, name: /lines found/ }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: Find and fix, no lines match",
		path: FIND,
		run: onLedger(
			openFind,
			(p) => p.getByLabel("Words in the note or the merchant").fill("zzzz-nothing"),
			(p) => p.getByRole("button", { name: "Search", exact: true }).click(),
			(p) => p.getByRole("heading", { level: 3, name: "No lines found" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: Find and fix, a mistake in the days",
		path: FIND,
		forced: true,
		run: onLedger(
			openFind,
			(p) => p.getByLabel("From day").fill("2026-12-01"),
			(p) => p.getByLabel("To day").fill("2026-11-01"),
			(p) => p.getByRole("button", { name: "Search", exact: true }).click(),
			(p) =>
				p
					.getByText(/The last day can't be before the first/)
					.first()
					.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: Find and fix, lines found for one day and picked",
		path: FIND,
		forced: true,
		run: onLedger(openFind, findDay("2026-11-29"), findPick),
	},
	{
		name: "ledger: Find and fix, the question before fixing",
		path: FIND,
		forced: true,
		run: onLedger(openFind, findDay("2026-11-29"), findPick, findChoose("Groceries")),
	},
	{
		name: "ledger: Find and fix, fixed with Undo this batch",
		path: FIND,
		run: onLedger(
			openFind,
			findDay("2026-11-29"),
			findPick,
			findChoose("Groceries"),
			press("Yes, fix them"),
			(p) => p.getByRole("button", { name: "Undo this batch" }).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: Find and fix, undone",
		path: FIND,
		run: onLedger(
			openFind,
			findDay("2026-11-29"),
			findPick,
			findChoose("Groceries"),
			press("Yes, fix them"),
			press("Undo this batch"),
			(p) =>
				p
					.getByText(/^Undone\./)
					.first()
					.waitFor({ timeout: 5_000 }),
		),
	},
);
interactions.push(
	{ name: "ledger: Add a transaction open", path: LEDGER, forced: true, run: onLedger(openAdd) },
	{
		name: "ledger: Add with tags ticked and a tag typed in the note",
		path: LEDGER,
		forced: true,
		run: onLedger(
			openAdd,
			(p) => p.getByLabel("What is it?").fill("Corner Grocer #gift"),
			(p) => p.getByRole("group", { name: "Tags", exact: true }).getByLabel("Bill", { exact: true }).click(),
			(p) =>
				p
					.getByLabel("What is it?")
					.inputValue()
					.then((v) =>
						v === "Corner Grocer #gift #bill" ? undefined : Promise.reject(new Error(`the note says ${v}`)),
					),
		),
	},
	{
		name: "ledger: Add, a tag that doesn't fit is refused in words",
		path: LEDGER,
		run: onLedger(
			openAdd,
			(p) => p.getByLabel("What is it?").fill("x".repeat(97)),
			(p) => p.getByRole("group", { name: "Tags", exact: true }).getByLabel("Bill", { exact: true }).click(),
			(p) => p.getByText(/^There isn't room for #bill/).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: Add with mistakes on every field",
		path: LEDGER,
		forced: true,
		run: onLedger(
			openAdd,
			(p) => p.getByLabel("Which day?").fill("2030-01-01"),
			press("Add transaction"),
			(p) => p.getByText(/^Nothing was added/).waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: Add income (only funds listed)",
		path: LEDGER,
		run: onLedger(
			openAdd,
			(p) => p.getByRole("radio", { name: "Income (money in)" }).click(),
			(p) => p.getByText(/^Only a fund takes money in\./).waitFor(),
		),
	},
	{
		name: "ledger: Add a locked day is refused",
		path: LEDGER,
		run: onLedger(
			openAdd,
			(p) => p.getByLabel("Amount", { exact: true }).fill("12.50"),
			(p) => p.getByLabel("What is it?").fill("coffee"),
			(p) => p.getByLabel("Which day?").fill("2026-12-01"),
			press("Add transaction"),
			(p) =>
				p
					.getByText(/is posted and locked/)
					.first()
					.waitFor({ timeout: 5_000 }),
		),
	},
	{
		name: "ledger: added, with Undo",
		path: LEDGER,
		forced: true,
		run: onLedger(
			openAdd,
			(p) => p.getByLabel("Amount", { exact: true }).fill("6.40"),
			(p) => p.getByLabel("What is it?").fill("tea"),
			press("Add transaction"),
			(p) => p.getByRole("button", { name: "Undo adding tea" }).waitFor({ timeout: 5_000 }),
		),
	},
	...ledgerEdits(),
	{ name: "ledger: Danger zone jump", path: LEDGER, run: onLedger(press("Danger zone")) },
	{
		name: "ledger: error, Try again",
		path: `${LEDGER}&mock=error`,
		run: async (p) => {
			await p.getByRole("button", { name: "Try again" }).click();
			await p.getByRole("button", { name: "Try again" }).waitFor({ timeout: 5_000 });
		},
	},
	...ledgerSearches(),
	{
		name: "breakdown: a fund picked and its PDF made",
		path: "breakdown",
		run: async (p) => {
			await p.getByLabel("What is it for?").selectOption("fund:fester");
			await p.getByRole("button", { name: "Make the PDF" }).click();
			await p.getByRole("link", { name: "Download the PDF" }).waitFor({ timeout: 10_000 });
		},
	},
);

// An open Menu panel is laid over the page, so it partly covers whatever sits under it, and axe's target-size rule reads that
// as "partially obscured" for a button the panel happens to cross (it moves with every link added). Only the interactions
// that open the panel are skipped (their names are listed here); the panel's own links keep the 44px check below, which does
// not depend on what is behind them. Every other interaction, the Account page's rows included, keeps the rule.
const PANEL_OPENING = [
	/the Menu\b/,
	/the sidebar is one flat list/,
	/the foot is one plain Account link/,
	/the foot link at the largest text/,
	/^dashboard: the Account page lists Manage/,
	/^account: a Manage page is the foot link's current section/,
	/^reconcile: the Account page lists Reconcile and the foot link/,
	/^spend: the Account page has no Reconcile for a member/,
];
for (const i of interactions) if (PANEL_OPENING.some((re) => re.test(i.name))) i.skipRules = ["target-size"];

const shell = await shellChecks();

// The gallery as pages: every part (the same sections as /gallery, in pieces a scan reads in seconds).
const galleryParts = Object.keys(GALLERY_PARTS).map((name) => `gallery?part=${name}`);

const result = await runA11yChecks({
	origin,
	base: "/",
	concurrency,
	pages: fullGallery
		? ["gallery"]
		: [
				"",
				...galleryParts,
				"spend",
				"spend?mock=stale",
				"spend?mock=empty",
				"spend?mock=over",
				"spend?mock=recent",
				"spend?mock=recent&as=admin",
				"spend?mock=loading",
				"spend?mock=error",
				"spend?as=admin",
				DASH,
				`${DASH}&mock=tight`,
				`${DASH}&mock=bad`,
				`${DASH}&mock=stale`,
				`${DASH}&mock=empty`,
				`${DASH}&mock=locked`,
				`${DASH}&mock=unlocked`,
				`${DASH}&mock=loading`,
				`${DASH}&mock=error`,
				"dashboard",
				"dashboard?mock=stale",
				"reconcile?as=admin",
				"reconcile?as=admin&mock=noruns",
				"reconcile?as=admin&mock=cleanrun",
				"reconcile?as=admin&mock=failedpull",
				"reconcile?as=admin&mock=undone",
				"reconcile?as=admin&mock=loading",
				"reconcile?as=admin&mock=error",
				"reconcile",
				"settings?as=admin",
				"settings?as=admin&simplefin=connected",
				"settings?as=admin&simplefin=nokey",
				"settings?as=admin&mock=error",
				"settings?as=admin&settings=scheduled",
				"settings?as=admin&settings=bare",
				"settings",
				"aliases?as=admin",
				"aliases?as=admin&aliases=empty",
				"aliases?as=admin&aliases=problems",
				"aliases?as=admin&mock=loading",
				"aliases?as=admin&mock=error",
				"aliases",
				"cards?as=admin",
				"cards?as=admin&cards=empty",
				"cards?as=admin&cards=problems",
				"cards?as=admin&mock=loading",
				"cards?as=admin&mock=error",
				"cards",
				"tags?as=admin",
				"tags?as=admin&tags=empty",
				"tags?as=admin&tags=problems",
				"tags?as=admin&mock=loading",
				"tags?as=admin&mock=error",
				"tags",
				"recurring?as=admin",
				"recurring?as=admin&recurring=empty",
				"recurring?as=admin&recurring=problems",
				"recurring?as=admin&recurring=history",
				"recurring?as=admin&mock=loading",
				"recurring?as=admin&mock=error",
				"recurring",
				"envelopes?as=admin",
				"envelopes?as=admin&envelopes=empty",
				"envelopes?as=admin&mock=loading",
				"envelopes?as=admin&mock=error",
				"envelopes?as=member",
				"envelopes",
				"envelopes/groceries?as=admin",
				"envelopes/groceries?as=member",
				"envelopes/groceries?as=admin&mock=over",
				"envelopes/shopping?as=admin",
				"envelopes/fester?as=admin",
				"envelopes/private-1?as=member",
				"envelopes/nope?as=admin",
				"envelopes/groceries?as=admin&mock=loading",
				"envelopes/groceries?as=admin&mock=error",
				"bob?as=admin",
				"bob?as=member",
				"bob?as=admin&mock=loading",
				"bob?as=admin&mock=error",
				"bob",
				"plans?as=member",
				"report?as=member",
				"plans?as=admin",
				"plans?as=member&plans=empty",
				"plans?as=member&plans=lean",
				"plans?as=member&mock=loading",
				"plans?as=member&mock=error",
				"debts?as=admin",
				"debts?as=member",
				"debts?as=admin&debts=empty",
				"debts?as=admin&mock=loading",
				"debts?as=admin&mock=error",
				"college?as=admin",
				"college?as=member",
				"college?as=admin&college=empty",
				"college?as=admin&college=edges",
				"college?as=admin&mock=loading",
				"college?as=admin&mock=error",
				"college",
				"retirement?as=admin",
				"retirement?as=member",
				"retirement?as=admin&retirement=empty",
				"retirement?as=admin&mock=loading",
				"retirement?as=admin&mock=error",
				"retirement",
				"plans",
				"planned-costs?as=admin&planned=list",
				"planned-costs?as=member&planned=list",
				"planned-costs?as=admin&planned=empty",
				"planned-costs?as=admin&planned=list&mock=stale",
				"planned-costs?as=admin&mock=loading",
				"planned-costs?as=admin&mock=error",
				"planned-costs",
				"reminders?as=admin&reminders=list",
				"reminders?as=member&reminders=list",
				"reminders?as=admin&reminders=empty",
				"reminders?as=admin&mock=loading",
				"reminders?as=admin&mock=error",
				"reminders",
				"receipts?as=member&receipts=list",
				"receipts?as=admin&receipts=list",
				"receipts?as=admin&receipts=empty",
				"receipts?as=admin&mock=loading",
				"receipts?as=admin&mock=error",
				"receipts",
				"report?as=member",
				"report?as=admin",
				"report?as=member&bugreport=off",
				"report?as=member&mock=loading",
				"report?as=member&mock=error",
				"money-movements?as=admin",
				"money-movements?as=admin&movements=empty",
				"money-movements?as=admin&movements=problems",
				"money-movements?as=admin&mock=loading",
				"money-movements?as=admin&mock=error",
				"money-movements",
				"bills?as=admin",
				"bills?as=member",
				"goals?as=member",
				"reports?as=admin",
				"reports?as=member",
				"account?as=admin",
				"account?as=member",
				"account?mock=error",
				"account?mock=loading",
				"help",
				"help?as=admin",
				"help?mock=error",
				"help?mock=loading",
				"emergency",
				"emergency?as=admin",
				"emergency?mock=error",
				"emergency?mock=loading",
				LEDGER,
				`${LEDGER}&mock=red`,
				`${LEDGER}&mock=clear`,
				`${LEDGER}&mock=stale`,
				`${LEDGER}&mock=empty`,
				`${LEDGER}&mock=loading`,
				`${LEDGER}&mock=error`,
				"ledger",
				SEARCH,
				SEARCH_MEMBER,
				`${SEARCH}&mock=error`,
				"some/unknown/page",
			],
	forcedPages: fullGallery
		? ["gallery"]
		: [
				"",
				...galleryParts,
				"settings?as=admin&simplefin=connected",
				"settings?as=admin&settings=scheduled",
				"aliases?as=admin",
				"aliases?as=admin&aliases=problems",
				"cards?as=admin",
				"cards?as=admin&cards=problems",
				"tags?as=admin",
				"tags?as=admin&tags=problems",
				"recurring?as=admin",
				"recurring?as=admin&recurring=problems",
				"envelopes?as=admin",
				"envelopes?as=member",
				"bill-calendar?as=admin",
				"bill-calendar?as=member",
				"bill-calendar?as=admin&mock=bad",
				"bill-calendar?as=member&mock=tight",
				"envelopes/groceries?as=admin",
				"envelopes/fester?as=admin",
				"bob?as=admin",
				"bob?as=member",
				"account?as=admin",
				"spend",
				"spend?mock=stale",
				"spend?mock=error",
				DASH,
				`${DASH}&mock=bad`,
				`${DASH}&mock=stale`,
				"dashboard",
				"reconcile?as=admin",
				"reconcile?as=admin&mock=failedpull",
				"reconcile",
				"help",
				"help?mock=error",
				"emergency",
				LEDGER,
				`${LEDGER}&mock=red`,
				`${LEDGER}&mock=stale`,
				"ledger",
				SEARCH,
			],
	interactions: fullGallery ? [] : interactions,
	inlineLinks: "main p",
	exemptTargets: ".skip-link",
	textSelector:
		"main h1, main h2, main h3, main p, main label, main button, main li, main dt, main dd, main td, main th, main figcaption, .site-header p, .site-footer p",
	chromeSelector: ".site-header *, .site-footer *",
	// The app's own pages also meet axe's best-practice rules (a gallery with several landmarks of one name failed in e2e).
	bestPractice: true,
	requireCsp: true,
});
stop();
finish(
	{
		failures:
			result.failures +
			(shell.fallbackOk ? 0 : 1) +
			(shell.connected ? 0 : 1) +
			(shell.installProblems.length === 0 ? 0 : 1),
		checks: result.checks + 3,
	},
	`app shell under wrangler dev × desktop + iPhone widths${process.env.A11Y_SHARD ? `, shard ${process.env.A11Y_SHARD}` : ""}${fullGallery ? ", the whole /gallery page" : ""}`,
);
