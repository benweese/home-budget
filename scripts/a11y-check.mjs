// Shared accessibility and security checks, run in Chromium against a site that's already being served.
// Used by docs/scripts/axe.mjs (the docs site) and scripts/app-a11y.mjs (the app, under `wrangler dev`).
//
// For every page: axe (WCAG 2.2 AA rule tags) at desktop and iPhone widths, the project's 44px target rule
// (axe's WCAG 2.2 rule only checks 24px; links inside running text are exempt, as WCAG 2.5.8 allows), and no
// Content-Security-Policy violations (console or securitypolicyviolation events). Then: base styles (the root
// falls back to 16px and the self-hosted font loads), every page at the largest text size (310% root, iPhone
// width: no sideways scroll, nothing cut off), and forced colours.
//
// Speed (the app has ~200 page states): `site.concurrency` page states are checked at once, each in its own page of
// a shared context, and their lines are printed in the same order a sequential run prints them. A11Y_SHARD=n/m
// (scripts/a11y-shard-lib.ts) checks only every m-th page, forced-colours page and interaction, so a CI matrix can split
// the run: each is in exactly one shard, with all of its checks (both widths, largest text, forced colours).
// A11Y_TIMING=1 prints how long each kind of check took and the slowest axe scans.
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";
import { parseShard, pickShard } from "./a11y-shard-lib.ts";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** A page section with more nodes than this is scanned on its own (see `report`). */
const MAX_SCAN_NODES = 6000;
const VIEWPORTS = [
	{ name: "desktop", viewport: { width: 1280, height: 900 } },
	{ name: "iphone", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
];

/**
 * @typedef {object} Site
 * @property {string} origin e.g. "http://127.0.0.1:8788"
 * @property {string} base path prefix, e.g. "/" or "/home-budget/"
 * @property {string[]} pages paths under base ("" = home)
 * @property {string[]} forcedPages paths to check in forced colours
 * @property {string} inlineLinks selector for running text whose links are exempt from the 44px rule
 * @property {string} exemptTargets selector for targets exempt from the 44px rule (skip links, heading anchors)
 * @property {string} textSelector text that must not be cut off at the largest size
 * @property {string} chromeSelector fixed-height chrome (nav bars, sidebars) checked for clipping
 * @property {boolean} [bestPractice] also run axe's best-practice rules (landmark-unique, region, heading-order...)
 * @property {boolean} [requireCsp] fail if the page response has no Content-Security-Policy header
 * @property {Interaction[]} [interactions] states reached by using a page (typing, pressing), each checked like a page
 * @property {number} [concurrency] page states checked at once (default 1)
 */

/**
 * @typedef {object} Interaction
 * @property {string} name shown in the output, e.g. "spend: Yes answer"
 * @property {string} path the page to open, under base (may carry a query)
 * @property {(page: import("playwright").Page) => Promise<void>} run gets the page to the state (type, press, wait)
 * @property {boolean} [forced] also check it in forced colours
 * @property {boolean} [alone] run it in a browser context of its own (it reads back what the page remembers, which the other checks of that width would change under it)
 * @property {string[]} [skipRules] axe rules to leave out of this state (say why where it is set)
 */

const firstLine = (error) => (error instanceof Error ? error.message.split("\n")[0] : String(error));

/** Runs every check; returns { failures, checks }. Prints ✓ / ✗ lines as it goes. */
export async function runA11yChecks(/** @type {Site} */ fullSite) {
	// A11Y_SHARD="2/3" runs every third check, so CI can run the three side by side (scripts/a11y-shard-lib.ts).
	const shard = parseShard(process.env.A11Y_SHARD);
	const site = {
		...fullSite,
		pages: pickShard(fullSite.pages, shard),
		forcedPages: pickShard(fullSite.forcedPages, shard),
		...(fullSite.interactions === undefined ? {} : { interactions: pickShard(fullSite.interactions, shard) }),
	};
	if (shard !== undefined) console.log(`Shard ${String(shard.index)} of ${String(shard.total)}`);
	const browser = await chromium.launch();
	let failures = 0;
	let checks = 0;
	const timing = Boolean(process.env.A11Y_TIMING);
	/** @type {Map<string, number>} busy seconds by kind of check */
	const busy = new Map();
	/** @type {[string, number, number][]} */
	const scans = [];
	const url = (p) => `${site.origin}${site.base}${p}`;

	/** Adds one check to the output lines `out`. */
	function extra(out, where, problems) {
		checks++;
		if (problems.length === 0) return out.push(`✓ ${where}`);
		failures++;
		out.push(`✗ ${where}`);
		for (const p of problems.slice(0, 5)) out.push(`    ${p}`);
	}

	/** Opens a page, collecting CSP violations from the console and securitypolicyviolation events. */
	async function open(context, p) {
		const page = await context.newPage();
		const csp = [];
		page.on("console", (m) => {
			if (/Content[- ]Security[- ]Policy/i.test(m.text())) csp.push(m.text().slice(0, 160));
		});
		await page.addInitScript(() => {
			document.addEventListener("securitypolicyviolation", (e) => {
				(window.__cspViolations ??= []).push(`${e.violatedDirective} blocked ${e.blockedURI || "inline"}`);
			});
		});
		const response = await page.goto(url(p));
		await page.waitForLoadState("networkidle");
		const fromEvents = await page.evaluate(() => window.__cspViolations ?? []);
		return { page, response, csp: [...new Set([...csp, ...fromEvents])] };
	}

	async function smallTargets(page) {
		return page.evaluate(
			({ inlineLinks, exemptTargets }) => {
				const out = [];
				for (const el of document.querySelectorAll(
					"a[href], button, input, select, textarea, [role=button], [tabindex]:not([tabindex='-1'])",
				)) {
					const r = el.getBoundingClientRect();
					const style = getComputedStyle(el);
					if (r.width === 0 || r.height === 0 || style.visibility === "hidden") continue;
					if (inlineLinks && el.closest(inlineLinks)) continue;
					if (exemptTargets && el.matches(exemptTargets)) continue;
					if (r.width < 44 || r.height < 44) {
						const label = (el.getAttribute("aria-label") || el.textContent || el.className || el.tagName)
							.trim()
							.replace(/\s+/g, " ")
							.slice(0, 40);
						out.push(`${el.tagName.toLowerCase()} "${label}" ${Math.round(r.width)}×${Math.round(r.height)}`);
					}
				}
				return out;
			},
			{ inlineLinks: site.inlineLinks, exemptTargets: site.exemptTargets },
		);
	}

	async function report(out, where, page, skipRules = []) {
		checks++;
		const started = Date.now();
		const scan = (narrow) => {
			const axe = new AxeBuilder({ page })
				.withTags(site.bestPractice ? [...TAGS, "best-practice"] : TAGS)
				// Only violations are read, so axe keeps one example node for the rest: a very large result is too big for the
				// browser to hand back ("Object is too large to be returned by value").
				.options({ resultTypes: ["violations"] })
				.disableRules(skipRules);
			narrow(axe);
			// A page with no frames is scanned in one go (legacy mode). The frame-by-frame scan loses its page
			// ("Execution context was destroyed") on a very large DOM such as /gallery, with no navigation at all.
			return (page.frames().length === 1 ? axe.setLegacyMode() : axe).analyze();
		};
		// Even legacy mode loses the page when the DOM is huge (the gallery draws every state of every page: tens of thousands of
		// nodes). Scan such a page in parts: everything outside its big sections, then each big section alone.
		const heavy = await page.evaluate((limit) => {
			const sections = [...document.querySelectorAll("section[id], section[aria-labelledby]")];
			return sections
				.filter((el) => el.querySelectorAll("*").length > limit && !el.parentElement?.closest("section"))
				.map((el) =>
					el.id ? `#${CSS.escape(el.id)}` : `[aria-labelledby="${el.getAttribute("aria-labelledby")}"]`,
				);
		}, MAX_SCAN_NODES);
		const results = [
			await scan((axe) => (heavy.length === 0 ? axe : axe.exclude(...heavy.map((sel) => [sel])))),
		];
		for (const sel of heavy) results.push(await scan((axe) => axe.include([sel])));
		const violations = results.flatMap((r) => r.violations);
		if (timing)
			scans.push([
				where,
				Date.now() - started,
				await page.evaluate(() => document.getElementsByTagName("*").length),
			]);
		const small = await smallTargets(page);
		if (violations.length === 0 && small.length === 0) return out.push(`✓ ${where}`);
		for (const v of violations) {
			failures++;
			out.push(`✗ ${where}: ${v.id} (${v.impact}) — ${v.help}`);
			for (const n of v.nodes.slice(0, 3))
				out.push(`    ${n.target.join(" ")}: ${n.failureSummary?.split("\n")[1]?.trim() ?? ""}`);
		}
		if (small.length) {
			failures++;
			out.push(`✗ ${where}: ${small.length} target(s) under 44×44px`);
			for (const t of process.env.A11Y_ALL ? small : small.slice(0, 5)) out.push(`    ${t}`);
		}
	}

	/** Problems at the largest text size: sideways scroll, cut-off text, clipped chrome. Sets the size on the page. */
	async function largestProblems(page) {
		// Through the CSSOM, not an injected <style>: the app's strict CSP (style-src 'self') blocks inline styles.
		await page.evaluate(() => document.documentElement.style.setProperty("font-size", "310%", "important"));
		return page.evaluate(
			({ textSelector, chromeSelector }) => {
				const out = [];
				const doc = document.documentElement;
				if (doc.scrollWidth > doc.clientWidth + 1)
					out.push(`page scrolls sideways (${doc.scrollWidth}px > ${doc.clientWidth}px)`);
				for (const el of document.querySelectorAll(textSelector)) {
					// Screen-reader-only text is clipped on purpose.
					if (el.matches(".visually-hidden, .sr-only")) continue;
					const style = getComputedStyle(el);
					const clips = ["hidden", "clip"].includes(style.overflowX) || style.textOverflow === "ellipsis";
					if (clips && el.scrollWidth > el.clientWidth + 1)
						out.push(`text cut off: "${(el.textContent ?? "").trim().slice(0, 40)}"`);
				}
				// Nested padding can leave a few letters per line (words broken in pieces): headings, paragraphs and
				// labels with real text must be at least five characters of body text wide.
				const rootSize = parseFloat(getComputedStyle(document.documentElement).fontSize);
				for (const el of document.querySelectorAll("main h1, main h2, main h3, main p, main label")) {
					const text = (el.textContent ?? "").trim();
					const r = el.getBoundingClientRect();
					if (text.length < 12 || r.width === 0 || el.matches(".visually-hidden, .sr-only")) continue;
					if (r.width < rootSize * 5)
						out.push(`text column too narrow (${Math.round(r.width)}px): "${text.slice(0, 40)}"`);
				}
				// Fixed-height chrome: any clipping box whose content is taller or wider than the box.
				for (const el of chromeSelector ? document.querySelectorAll(chromeSelector) : []) {
					const style = getComputedStyle(el);
					const r = el.getBoundingClientRect();
					if (r.width === 0 || r.height === 0 || style.visibility === "hidden") continue;
					// Screen-reader-only text is clipped on purpose; a box with no text hides nothing readable.
					if (el.matches(".visually-hidden, .sr-only") || !(el.textContent ?? "").trim()) continue;
					const clipsY = ["hidden", "clip"].includes(style.overflowY);
					const clipsX = ["hidden", "clip"].includes(style.overflowX);
					if (
						(clipsY && el.scrollHeight > el.clientHeight + 1) ||
						(clipsX && el.scrollWidth > el.clientWidth + 1)
					)
						out.push(
							`clipped in ${el.className || el.tagName}: "${(el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40)}"`,
						);
				}
				return out;
			},
			{ textSelector: site.textSelector, chromeSelector: site.chromeSelector },
		);
	}

	/** SVG text a reader can't see in forced colours: its outline painted over its letters, or outline and letters one colour. */
	async function forcedTextProblems(page) {
		return page.evaluate(() => {
			const out = [];
			for (const el of document.querySelectorAll("svg text")) {
				const r = el.getBoundingClientRect();
				if (r.width === 0 || r.height === 0) continue;
				const style = getComputedStyle(el);
				const outlined = style.stroke !== "none" && parseFloat(style.strokeWidth) > 0;
				if (!outlined) continue;
				const label = (el.textContent ?? "").trim().slice(0, 30);
				if (!style.paintOrder.startsWith("stroke")) out.push(`outline painted over the letters: "${label}"`);
				else if (style.stroke === style.fill) out.push(`outline and letters are one colour: "${label}"`);
			}
			return out;
		});
	}

	const contextFor = (vp) =>
		browser.newContext({
			colorScheme: "dark",
			viewport: vp.viewport,
			isMobile: vp.isMobile ?? false,
			hasTouch: vp.hasTouch ?? false,
		});
	const makeContext = {
		desktop: () => contextFor(VIEWPORTS[0]),
		iphone: () => contextFor(VIEWPORTS[1]),
		// Largest text: root font at 310% (about iOS's biggest Accessibility size) at iPhone width.
		largest: () => contextFor({ ...VIEWPORTS[1] }),
		// Forced colours (Windows High Contrast and similar).
		forced: () => browser.newContext({ forcedColors: "active", viewport: { width: 1280, height: 900 } }),
	};
	const contexts = {
		desktop: await makeContext.desktop(),
		iphone: await makeContext.iphone(),
		largest: await makeContext.largest(),
		forced: await makeContext.forced(),
	};

	/** The work, in the order its lines are printed: a task fills `out` and may close its own page. */
	const tasks = [];
	/** `label` names the task if it crashes; `out` is filled when it is done. */
	const task = (kind, label, run) => tasks.push({ kind, label, run, out: undefined });
	const { interactions = [], pages, forcedPages } = site;

	/**
	 * Opens an interaction's page and gets it to its state; says why when it can't. The checks of one kind share its
	 * browser context, so they share what a page remembers (local storage); an interaction that is `alone` gets a context
	 * of its own, made like the shared one and closed with its page.
	 */
	async function reach(out, where, shared, make, i) {
		const context = i.alone ? await make() : shared;
		let opened;
		try {
			opened = await open(context, i.path);
		} catch (error) {
			if (i.alone) await context.close();
			throw error;
		}
		const { page, csp } = opened;
		// Every caller closes the page it gets back (in a `finally`), which is what closes this context too.
		if (i.alone) page.once("close", () => void context.close());
		try {
			await i.run(page);
		} catch (error) {
			extra(out, where, [`couldn't reach this state: ${firstLine(error)}`]);
			await page.close();
			return undefined;
		}
		return { page, csp };
	}

	// Every page at both widths: axe + 44px targets + no CSP violations (+ the CSP header itself, if required).
	for (const vp of VIEWPORTS)
		for (const p of pages)
			task("pages", `[${vp.name}] ${site.base}${p}`, async (out) => {
				const where = `[${vp.name}] ${site.base}${p}`;
				const { page, response, csp } = await open(contexts[vp.name], p);
				try {
					if (!response || !response.ok())
						return extra(out, where, [`HTTP ${response?.status() ?? "no response"}`]);
					await report(out, where, page);
					const cspProblems = [...csp];
					if (site.requireCsp && !response.headers()["content-security-policy"])
						cspProblems.unshift("no Content-Security-Policy header on the page");
					extra(out, `${where} CSP`, cspProblems);
				} finally {
					await page.close();
				}
			});

	// States reached by using a page (an answer, an error, a confirmation): axe + 44px targets + CSP at both widths.
	for (const vp of VIEWPORTS)
		for (const i of interactions)
			task("interactions", `[${vp.name}] ${i.name}`, async (out) => {
				const where = `[${vp.name}] ${i.name}`;
				const reached = await reach(
					out,
					where,
					contexts[vp.name],
					vp.name === "desktop" ? makeContext.desktop : makeContext.iphone,
					i,
				);
				if (!reached) return;
				try {
					await report(out, where, reached.page, i.skipRules ?? []);
					const afterCsp = await reached.page.evaluate(() => window.__cspViolations ?? []);
					extra(out, `${where} CSP`, [...new Set([...reached.csp, ...afterCsp])]);
				} finally {
					await reached.page.close();
				}
			});

	// Base styles in Chromium: -apple-system-body is Safari-only, so the root must fall back to 16px, and the
	// self-hosted font must load and be used. Every shard runs it (it is a few seconds).
	task("base styles", "base styles", async (out) => {
		const context = await browser.newContext({ colorScheme: "dark" });
		const { page } = await open(context, site.pages[0] ?? "");
		await page.evaluate(() => document.fonts.ready);
		const base = await page.evaluate(() => ({
			rootSize: getComputedStyle(document.documentElement).fontSize,
			fontLoaded: document.fonts.check('16px "Atkinson Hyperlegible Next Variable"'),
			family: getComputedStyle(document.body).fontFamily,
		}));
		extra(
			out,
			"[chromium] root font-size falls back to 16px",
			base.rootSize === "16px" ? [] : [`root font-size is ${base.rootSize}`],
		);
		extra(
			out,
			"[chromium] Atkinson Hyperlegible Next is loaded and used",
			base.fontLoaded && base.family.includes("Atkinson Hyperlegible Next")
				? []
				: [`loaded=${base.fontLoaded}, body font-family=${base.family}`],
		);
		await context.close();
	});

	// Largest text at iPhone width: every page, then every interaction.
	for (const p of pages)
		task("largest text", `[largest text] ${site.base}${p}`, async (out) => {
			const { page } = await open(contexts.largest, p);
			try {
				extra(out, `[largest text] ${site.base}${p}`, await largestProblems(page));
			} finally {
				await page.close();
			}
		});
	for (const i of interactions)
		task("largest text", `[largest text] ${i.name}`, async (out) => {
			const where = `[largest text] ${i.name}`;
			const reached = await reach(out, where, contexts.largest, makeContext.largest, i);
			if (!reached) return;
			try {
				extra(out, where, await largestProblems(reached.page));
			} finally {
				await reached.page.close();
			}
		});

	for (const p of forcedPages)
		task("forced colours", `[forced colours] ${site.base}${p}`, async (out) => {
			const { page } = await open(contexts.forced, p);
			try {
				// axe's color-contrast rule reads the author colours, not the forced system palette Chromium actually
				// draws (e.g. LinkText on Canvas), so it reports false failures here. In forced colours the system sets
				// contrast; every other rule still runs.
				await report(out, `[forced colours] ${site.base}${p}`, page, ["color-contrast"]);
				extra(out, `[forced colours] ${site.base}${p} svg text`, await forcedTextProblems(page));
			} finally {
				await page.close();
			}
		});
	for (const i of interactions.filter((i) => i.forced))
		task("forced colours", `[forced colours] ${i.name}`, async (out) => {
			const where = `[forced colours] ${i.name}`;
			const reached = await reach(out, where, contexts.forced, makeContext.forced, i);
			if (!reached) return;
			try {
				await report(out, where, reached.page, ["color-contrast"]);
				extra(out, `${where} svg text`, await forcedTextProblems(reached.page));
			} finally {
				await reached.page.close();
			}
		});

	// Run them `concurrency` at a time; print each task's lines in task order as soon as everything before it is done.
	let printed = 0;
	const flush = () => {
		for (let t = tasks.at(printed); t?.out !== undefined; t = tasks.at(printed)) {
			for (const line of t.out) console.log(line);
			printed++;
		}
	};
	const queue = tasks.values();
	async function worker() {
		for (const t of queue) {
			const out = [];
			const started = Date.now();
			try {
				await t.run(out);
			} catch (error) {
				failures++;
				checks++;
				out.push(`✗ ${t.label}: the check itself failed: ${firstLine(error)}`);
			}
			busy.set(t.kind, (busy.get(t.kind) ?? 0) + Date.now() - started);
			t.out = out;
			flush();
		}
	}
	await Promise.all(Array.from({ length: Math.max(1, site.concurrency ?? 1) }, worker));

	await browser.close();
	if (timing) {
		console.log("\nTime spent by kind of check, added up over every page state (s):");
		for (const [kind, ms] of busy) console.log(`  ${(ms / 1000).toFixed(1).padStart(7)}  ${kind}`);
		console.log("Slowest axe scans (s, DOM nodes):");
		for (const [where, ms, nodes] of scans.sort((a, b) => b[1] - a[1]).slice(0, 12))
			console.log(`  ${(ms / 1000).toFixed(1).padStart(7)}  ${String(nodes).padStart(6)}  ${where}`);
	}
	return { failures, checks };
}

/** Prints the summary line and exits with 1 on any failure. */
export function finish({ failures, checks }, what) {
	console.log(
		failures
			? `\n${failures} problem(s) in ${checks} checks.`
			: `\nNo automated violations found in ${checks} checks (${what}; WCAG 2.2 AA rules, 44px targets, CSP, largest text, forced colours, base styles).`,
	);
	process.exit(failures ? 1 : 0);
}
