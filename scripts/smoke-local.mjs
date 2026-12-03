// Smoke check in a real browser, against the LOCAL Worker only: the app built for the API source
// (`npm run app:build:local`), a freshly reset local D1 (never --remote) and the stub login.
//
//   npm run app:build:local && npm run smoke:local
//
// What it drives, as Morticia (phone, 390px): Check a purchase, Add it, see it in Recently added, Undo it, Add it again,
// Move money between two envelopes, reload and see both persisted. Then as Gomez (desktop): the dashboard and
// Partner's page with the Member's row. The clock is pinned (`now=`, the seed's Thursday) so every run reads the same.
//
// Output: screenshots and one silent .webm of Add it -> Undo into SMOKE_OUT (default: a folder in the OS temp dir),
// a ✓ / ✗ line per check, exit code 1 when any check fails. Other scripts (and the end-to-end tests' own run) can
// import `startLocalWorker` to get the same server.
//
// Environment: SMOKE_PORT (default 8791), SMOKE_OUT, SMOKE_SKIP_RESET=1 (keep the local D1 as it is),
// SMOKE_NO_SERVER=1 (use a Worker already running at SMOKE_PORT), SMOKE_SKIP_BUILD=1 (serve apps/web/dist as it is),
// PLAYWRIGHT_BROWSERS_PATH (where the browsers are). The run builds the local-API app itself (`app:build:local`) before it
// starts its own Worker, because the Worker serves whatever is in apps/web/dist and the demo build (mock data, `app:build`)
// would pass the first checks and then lose the entries on a reload. It stops with a clear message if it finds the demo build.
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

/** Resets the local D1 (wipe, migrate, seed) and starts `wrangler dev` on `port`. Returns `{ origin, stop }`. */
export async function startLocalWorker({ port = PORT, reset = true } = {}) {
	const origin = `http://127.0.0.1:${port}`;
	if (reset) {
		execFileSync("npm", ["run", "db:reset:local", "-w", "@home-budget/worker"], {
			cwd: root,
			stdio: "ignore",
		});
	}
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
	const stop = () => {
		try {
			process.kill(-wrangler.pid, "SIGTERM");
		} catch {
			// already gone
		}
	};
	process.on("exit", stop);
	for (let i = 0; i < 120; i++) {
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
	const server =
		process.env.SMOKE_NO_SERVER === "1"
			? { origin: ORIGIN, stop: () => undefined }
			: await startLocalWorker({ reset: process.env.SMOKE_SKIP_RESET !== "1" });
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
		if ((await page.getByText("Demo data.").count()) > 0) {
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
		process.exit(1);
	});
}
