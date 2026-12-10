// Smoke check in a real browser, against the LOCAL Worker only: the app built for the API source
// (`npm run app:build:local`), a freshly reset local D1 (never --remote) and the stub login.
//
//   npm run app:build:local && npm run smoke:local
//
// What it drives, as Morticia (phone, 390px): Check a purchase, Add it, see it in Recently added, Undo it, Add it again,
// Move money between two envelopes, reload and see both persisted. Then as Gomez (desktop): the dashboard and
// Partner's page with the Member's row, and the Reconcile page (local demo rows): Skip this one, Still coming, Drop this?
// asking first, a reload, the page on a phone (last run, Pull now, history folded), and "This page is for the admin" for Morticia. The clock is pinned (`now=`, the seed's Thursday) so every run reads the same.
//
// Output: screenshots and two silent .webm files (Add it -> Undo on a phone; Skip -> Still coming on the Reconcile page)
// into SMOKE_OUT (default: a folder in the OS temp dir),
// a ✓ / ✗ line per check, exit code 1 when any check fails. Other scripts (and the end-to-end tests' own run) can
// import `startLocalWorker` to get the same server.
//
// Environment: SMOKE_PORT (default 8791), SMOKE_OUT, SMOKE_SKIP_RESET=1 (keep the local D1 as it is),
// SMOKE_NO_SERVER=1 (use a Worker already running at SMOKE_PORT), SMOKE_SKIP_BUILD=1 (serve apps/web/dist as it is),
// PLAYWRIGHT_BROWSERS_PATH (where the browsers are). The run builds the local-API app itself (`app:build:local`) before it
// starts its own Worker, because the Worker serves whatever is in apps/web/dist and the demo build (mock data, `app:build`)
// would pass the first checks and then lose the entries on a reload. It stops with a clear message if it finds the demo build.
// The Reconcile demo rows are applied on every start (they only add what is missing). A database that was not reset may
// already have those rows pressed; the run then stops and says so instead of waiting on buttons that are gone.
// It refuses to start when something already answers on the port, and stops the Worker on Ctrl+C or a kill.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.SMOKE_PORT ?? 8791);
const ORIGIN = `http://127.0.0.1:${PORT}`;
/** The seed's Thursday, 10:00 in the household's zone. */
export const SMOKE_NOW = "2026-12-03T15:00:00Z";

/** Is anything answering HTTP on this origin? */
async function answers(origin) {
	try {
		await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(2_000) });
		return true;
	} catch {
		return false;
	}
}

/** Adds the local Reconcile demo rows to the local D1. Safe to repeat: it only adds what is not there. */
export function seedDemoRows() {
	execFileSync("npm", ["run", "db:seed:demo:local", "-w", "@home-budget/worker"], {
		cwd: root,
		stdio: "ignore",
	});
}

/**
 * Refuses when something already answers on the port. Resets the local D1 (wipe, migrate, seed; unless `reset` is off) and starts `wrangler dev` on `port`. Returns `{ origin, stop }`. `demo` also adds (on every start, reset or not)
 * the local Reconcile demo rows (Didn't post, Drop this?, Not at bank: `apps/worker/src/dev/demo-reconcile.ts`); the ordinary
 * seed has none, so end-to-end tests of Partner's page can leave it off.
 */
export async function startLocalWorker({ port = PORT, reset = true, demo = false } = {}) {
	const origin = `http://127.0.0.1:${port}`;
	// Never reset a database (or start a second Worker) under something that is already running on this port.
	if (await answers(origin)) {
		throw new Error(
			`Something already answers on ${origin}. Stop it, or set SMOKE_PORT to a free port (SMOKE_NO_SERVER=1 uses a running Worker as it is).`,
		);
	}
	if (reset) {
		execFileSync("npm", ["run", "db:reset:local", "-w", "@home-budget/worker"], {
			cwd: root,
			stdio: "ignore",
		});
	}
	if (demo) seedDemoRows();
	const wrangler = spawn(
		"npx",
		[
			"--no-install",
			"wrangler",
			"dev",
			"--local",
			"--port",
			String(port),
			"--ip",
			"127.0.0.1",
			"--log-level",
			"warn",
		],
		{
			cwd: path.join(root, "apps/worker"),
			env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "true" },
			stdio: "inherit",
			// Its own process group, so stopping it also stops workerd under it.
			detached: true,
		},
	);
	let startFailure;
	wrangler.on("error", (error) => {
		startFailure = `Couldn't start wrangler dev: ${error.message}`;
	});
	wrangler.on("exit", (code, signal) => {
		startFailure ??= `wrangler dev stopped before it was ready (${signal ?? `exit code ${String(code)}`}).`;
	});
	const stop = () => {
		try {
			process.kill(-wrangler.pid, "SIGTERM");
		} catch {
			// already gone
		}
	};
	process.on("exit", stop);
	// Ctrl+C or a kill leaves no Worker behind.
	for (const [signal, code] of [
		["SIGINT", 130],
		["SIGTERM", 143],
	]) {
		process.once(signal, () => {
			stop();
			process.exit(code);
		});
	}
	for (let i = 0; i < 120; i++) {
		if (startFailure !== undefined) {
			stop();
			throw new Error(startFailure);
		}
		try {
			const res = await fetch(`${origin}/api/health`);
			if (res.ok && (res.headers.get("content-type") ?? "").includes("json")) return { origin, stop };
		} catch {
			// not up yet
		}
		await new Promise((r) => setTimeout(r, 500));
	}
	stop();
	throw new Error("wrangler dev didn't answer /api/health within 60 s");
}

async function main() {
	const out = path.resolve(process.env.SMOKE_OUT ?? path.join(os.tmpdir(), "budget-bob-smoke"));
	mkdirSync(out, { recursive: true });
	let failed = 0;
	const check = (ok, words) => {
		console.log(`${ok ? "✓" : "✗"} ${words}`);
		if (!ok) failed += 1;
	};

	if (process.env.SMOKE_NO_SERVER !== "1" && process.env.SMOKE_SKIP_BUILD !== "1") {
		execFileSync("npm", ["run", "app:build:local"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
	}
	let server;
	if (process.env.SMOKE_NO_SERVER === "1") {
		if (!(await answers(ORIGIN))) {
			throw new Error(
				`SMOKE_NO_SERVER=1 but nothing answers on ${ORIGIN}. Start the local Worker first, or unset it.`,
			);
		}
		seedDemoRows();
		server = { origin: ORIGIN, stop: () => undefined };
	} else {
		server = await startLocalWorker({ reset: process.env.SMOKE_SKIP_RESET !== "1", demo: true });
	}
	const { chromium } = await import("playwright");
	const browser = await chromium.launch();
	const url = (page, who) => `${server.origin}/${page}?login=${who}&now=${SMOKE_NOW}`;
	const shot = async (page, name) => page.screenshot({ path: path.join(out, name), fullPage: true });

	try {
		// ---- Morticia on a phone: Add it, Recently added, Undo (recorded), Add it again, Move money, reload.
		const videoDir = path.join(out, "video-tmp");
		rmSync(videoDir, { recursive: true, force: true });
		const phone = await browser.newContext({
			viewport: { width: 390, height: 844 },
			recordVideo: { dir: videoDir, size: { width: 390, height: 844 } },
		});
		const page = await phone.newPage();
		const pause = (ms) => page.waitForTimeout(ms);
		await page.goto(url("spend", "morticia"));
		await page.getByRole("button", { name: "Check" }).waitFor({ timeout: 15_000 });
		// The demo build has the "Logged in as" button in the header (it loads after the page, so give it a moment).
		const demoLogin = await page
			.getByRole("button", { name: /^Logged in as / })
			.waitFor({ timeout: 3000 })
			.then(
				() => true,
				() => false,
			);
		if (demoLogin) {
			throw new Error(
				"The app being served is the demo build (mock data, no server). Build the local-API app with `npm run app:build:local` (a plain `npm run app:build` makes the demo build), then run again.",
			);
		}
		await pause(800);
		await shot(page, "phone-spend-start.png");

		const fill = async (amount, note) => {
			await page.getByLabel("Amount").fill(amount);
			await page.getByLabel("What is it?").fill(note);
			await page.getByRole("button", { name: "Check" }).click();
		};
		await fill("15", "wool socks");
		await page.getByRole("button", { name: "Add it" }).waitFor();
		await pause(900);
		await shot(page, "phone-spend-answer.png");
		await page.getByRole("button", { name: "Add it" }).click();
		await page.getByText(/^Added \$15/).waitFor({ timeout: 10_000 });
		const addedWords =
			(
				await page
					.getByText(/^Added \$15/)
					.first()
					.textContent()
			)?.trim() ?? "";
		check(
			/^Added \$15\.00 for "wool socks"/.test(addedWords),
			`Check a purchase, then Add it: the page says "${addedWords}"`,
		);
		const row = page.locator(".spend-recent li").filter({ hasText: "wool socks" });
		await row.waitFor({ timeout: 10_000 });
		check((await row.count()) === 1, "Recently added shows the new row (from the API's snapshot)");
		check(
			(await row.getByRole("button", { name: /^Undo wool socks/ }).count()) === 1,
			"the row offers Undo, and says who added it",
		);
		await pause(1200);
		await shot(page, "phone-spend-added.png");

		await row.getByRole("button", { name: /^Undo wool socks/ }).click();
		await page.getByText("Undone. The entry is archived, not deleted.").first().waitFor({ timeout: 10_000 });
		await pause(1500);
		check(
			(await page.locator(".spend-recent li").filter({ hasText: "wool socks" }).count()) === 0,
			"Undo takes the row off the list",
		);
		await shot(page, "phone-spend-undone.png");
		const video = page.video();
		await phone.close();
		const recorded = await video.path();
		renameSync(recorded, path.join(out, "phone-add-it-then-undo.webm"));
		rmSync(videoDir, { recursive: true, force: true });

		// A second context so the recording ends at Undo: add again, move money, reload.
		const again = await browser.newContext({ viewport: { width: 390, height: 844 } });
		const p2 = await again.newPage();
		await p2.goto(url("spend", "morticia"));
		await p2.getByRole("button", { name: "Check" }).waitFor({ timeout: 15_000 });
		await p2.getByLabel("Amount").fill("12");
		await p2.getByLabel("What is it?").fill("oolong tea");
		await p2.getByRole("button", { name: "Check" }).click();
		await p2.getByRole("button", { name: "Add it" }).click();
		await p2.getByText(/^Added \$12/).waitFor({ timeout: 10_000 });

		const cardsUnmoved = await p2.locator(".spend-envelopes").first().innerText();
		const moveCard = p2.locator(".spend-move");
		await moveCard.scrollIntoViewIfNeeded();
		await moveCard.getByLabel("From envelope").selectOption({ index: 1 });
		await moveCard.getByLabel("To envelope").selectOption({ index: 2 });
		await moveCard.getByLabel("How much to move?").fill("10");
		await moveCard.getByRole("button", { name: "Move money" }).click();
		await p2.getByText(/^Moved \$10\.00 from /).waitFor({ timeout: 10_000 });
		const moved =
			(
				await p2
					.getByText(/^Moved \$10\.00 from /)
					.first()
					.textContent()
			)?.trim() ?? "";
		const words = /^Moved \$10\.00 from (.+) to (.+)\.$/.exec(moved);
		check(words !== null && words[1] !== words[2], `Move money between two different envelopes: "${moved}"`);
		const cardsBefore = await p2.locator(".spend-envelopes").first().innerText();
		check(cardsBefore !== cardsUnmoved, "the envelope cards changed when the money moved");
		await shot(p2, "phone-spend-moved.png");

		await p2.reload();
		await p2.getByRole("button", { name: "Check" }).waitFor({ timeout: 15_000 });
		const rowAfter = p2.locator(".spend-recent li").filter({ hasText: "oolong tea" });
		await rowAfter.waitFor({ timeout: 10_000 });
		check((await rowAfter.count()) === 1, "after a reload the added entry is still in Recently added");
		const cardsAfter = await p2.locator(".spend-envelopes").first().innerText();
		check(
			cardsAfter === cardsBefore,
			"after a reload the envelope cards show the same numbers (the move persisted)",
		);
		await shot(p2, "phone-spend-after-reload.png");
		await again.close();

		// ---- Gomez on a desktop: the dashboard, and Partner's page with Morticia's row (he may undo it).
		const desk = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const d = await desk.newPage();
		await d.goto(url("dashboard", "gomez"));
		await d.getByRole("heading", { level: 1 }).waitFor({ timeout: 15_000 });
		await d.waitForLoadState("networkidle");
		await shot(d, "desktop-dashboard.png");
		await d.goto(url("spend", "gomez"));
		const seen = d.locator(".spend-recent li").filter({ hasText: "oolong tea" });
		await seen.waitFor({ timeout: 15_000 });
		check(
			(await seen.getByRole("button", { name: /^Undo oolong tea/ }).count()) === 1,
			"the admin sees the Member's row and may undo it",
		);
		await d.waitForLoadState("networkidle");
		await shot(d, "desktop-spend-admin.png");
		await desk.close();

		// ---- Reconcile, as Gomez on a desktop (recorded): Skip this one, Still coming, Drop this? asks first.
		const recDir = path.join(out, "video-tmp");
		rmSync(recDir, { recursive: true, force: true });
		const recCtx = await browser.newContext({
			viewport: { width: 1280, height: 900 },
			recordVideo: { dir: recDir, size: { width: 1280, height: 900 } },
		});
		const r = await recCtx.newPage();
		const pauseR = (ms) => r.waitForTimeout(ms);
		await r.goto(url("reconcile", "gomez"));
		await r.getByRole("heading", { level: 1, name: "Reconcile" }).waitFor({ timeout: 15_000 });
		const group = (name) =>
			r.locator("section.rec-group").filter({ has: r.getByRole("heading", { level: 3, name }) });
		const countOf = async (name) => {
			const text = (await group(name).getByRole("heading", { level: 3 }).textContent()) ?? "";
			return Number(/\((\d+)\)/.exec(text)?.[1] ?? Number.NaN);
		};
		const startingState =
			"The Reconcile demo rows aren't in their starting state (three Didn't post, one Drop this?, one Not at bank): a database that was not reset has them pressed already. Run again without SMOKE_SKIP_RESET.";
		await group("Didn't post")
			.waitFor({ timeout: 10_000 })
			.catch(() => {
				throw new Error(startingState);
			});
		await pauseR(1200);
		if ((await countOf("Didn't post")) !== 3 || (await group("Drop this?").count()) !== 1) {
			throw new Error(startingState);
		}
		const status = r.locator(".rec-status");
		check((await countOf("Didn't post")) === 3, "Reconcile lists three Didn't post items");
		check((await group("Drop this?").count()) === 1, "Reconcile lists the Drop this? item");
		check(
			(await group("Not at bank").count()) === 1,
			"Reconcile lists the Not at bank item (read only, no buttons)",
		);
		check(
			(await group("Not at bank").getByRole("button").count()) === 0,
			"the Not at bank item has no buttons",
		);
		await shot(r, "desktop-reconcile-start.png");

		await r.getByRole("button", { name: /^Skip this one: Cauldron repair/ }).click();
		await status.getByText("Skipped. It's archived, not deleted").waitFor({ timeout: 10_000 });
		const skipWords = ((await status.innerText()) ?? "").trim();
		check(
			skipWords.includes("Skipped. It's archived, not deleted, and the item it came from carries on."),
			`Skip this one says: "${skipWords}"`,
		);
		check((await r.getByText("Cauldron repair").count()) === 0, "the skipped item is gone from the list");
		check((await countOf("Didn't post")) === 2, "the Didn't post count went from 3 to 2");
		await pauseR(1800);
		await r.getByRole("button", { name: /^Still coming: Bat feed delivery/ }).click();
		await status.getByText("Okay, it's still coming.").waitFor({ timeout: 10_000 });
		check(
			(await r.getByText("Bat feed delivery").count()) === 0,
			"Still coming takes the item off the list (the cap starts over)",
		);
		check((await countOf("Didn't post")) === 1, "the Didn't post count went from 2 to 1");
		await pauseR(1800);
		await shot(r, "desktop-reconcile-after-presses.png");

		await r.getByRole("button", { name: /^Drop this\?: Wolfsbane Wholesale/ }).click();
		await r.getByText("Drop this? It is archived, not deleted.").waitFor({ timeout: 5_000 });
		check(
			(await r.getByRole("button", { name: /^Yes, drop it/ }).count()) === 1,
			"Drop this? asks first (Yes, drop it)",
		);
		await shot(r, "desktop-reconcile-drop-asks.png");
		await r.getByRole("button", { name: /^No, keep it/ }).click();
		await r
			.getByText("Drop this? It is archived, not deleted.")
			.waitFor({ state: "detached", timeout: 5_000 });
		check(
			(await r.getByText("Wolfsbane Wholesale").count()) >= 1,
			"No, keep it leaves the item where it was",
		);
		await pauseR(1200);
		const recVideo = r.video();
		await recCtx.close();
		renameSync(await recVideo.path(), path.join(out, "desktop-reconcile-skip-then-still-coming.webm"));
		rmSync(recDir, { recursive: true, force: true });

		const after = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const ra = await after.newPage();
		await ra.goto(url("reconcile", "gomez"));
		await ra.getByRole("heading", { level: 1, name: "Reconcile" }).waitFor({ timeout: 15_000 });
		await ra.locator("section.rec-group").first().waitFor({ timeout: 10_000 });
		check(
			(await ra.getByText("Cauldron repair").count()) === 0 &&
				(await ra.getByText("Bat feed delivery").count()) === 0,
			"after a reload the skipped and still-coming items stay off the list",
		);
		check(
			(await ra.getByText("Wolfsbane Wholesale").count()) >= 1,
			"after a reload the kept item is still listed",
		);
		const reloaded = ra
			.locator("section.rec-group")
			.filter({ has: ra.getByRole("heading", { level: 3, name: "Didn't post" }) });
		check(
			/\(1\)/.test((await reloaded.getByRole("heading", { level: 3 }).textContent()) ?? ""),
			"after a reload one Didn't post item is left",
		);
		await shot(ra, "desktop-reconcile-after-reload.png");
		await after.close();

		// Forced colours (what Windows high contrast does), the same page.
		const forced = await browser.newContext({
			viewport: { width: 1280, height: 900 },
			forcedColors: "active",
		});
		const fp = await forced.newPage();
		await fp.goto(url("reconcile", "gomez"));
		await fp.getByRole("heading", { level: 1, name: "Reconcile" }).waitFor({ timeout: 15_000 });
		await fp.locator("section.rec-group").first().waitFor({ timeout: 10_000 });
		await shot(fp, "desktop-reconcile-forced-colours.png");
		await forced.close();

		// A phone: the admin gets the page (last run, Pull now, the history folded); Morticia gets "This page is for the admin".
		const small = await browser.newContext({ viewport: { width: 390, height: 844 } });
		const sp = await small.newPage();
		await sp.goto(url("reconcile", "gomez"));
		await sp.getByRole("heading", { level: 1, name: "Reconcile" }).waitFor({ timeout: 15_000 });
		await sp
			.getByRole("heading", { level: 2, name: "Last run" })
			.waitFor({ state: "visible", timeout: 10_000 });
		check(
			await sp.getByRole("button", { name: "Pull now", exact: true }).isVisible(),
			"on a phone the admin sees Pull now",
		);
		check(
			(await sp.getByText("This screen is desktop only").count()) === 0,
			"on a phone there is no desktop-only card",
		);
		check(
			(await sp.locator("details.rec-history[open]").count()) === 0,
			"on a phone the history starts folded",
		);
		await shot(sp, "phone-reconcile.png");
		await small.close();
		const member = await browser.newContext({ viewport: { width: 390, height: 844 } });
		const mp = await member.newPage();
		await mp.goto(url("reconcile", "morticia"));
		await mp
			.getByRole("heading", { level: 1, name: "This page is for the admin" })
			.waitFor({ timeout: 15_000 });
		check(
			(await mp.locator(".rec-group").count()) === 0,
			'Morticia sees none of the page, only "This page is for the admin"',
		);
		await shot(mp, "phone-reconcile-member.png");
		await member.close();
	} finally {
		await browser.close();
		server.stop();
	}
	console.log(
		failed === 0 ? `\nSmoke check passed. Files in ${out}` : `\n${failed} check(s) failed. Files in ${out}`,
	);
	process.exit(failed === 0 ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	main().catch((error) => {
		console.error(error);
		if (process.env.SMOKE_SKIP_RESET === "1" || process.env.SMOKE_NO_SERVER === "1") {
			console.error(
				"\nThe local database was not reset for this run, so rows from an earlier run (the entries it added, the demo rows it pressed) can be in the way. Run it again without SMOKE_SKIP_RESET / SMOKE_NO_SERVER.",
			);
		}
		process.exit(1);
	});
}
