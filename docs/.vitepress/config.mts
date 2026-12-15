import { defineConfig } from "vitepress";

// Docs site (= the project wiki), published to GitHub Pages under /home-budget/. Always dark (brand tokens in
// theme/custom.css). Edited only through pull requests.
export default defineConfig({
	title: "Budget Bob",
	description: "A simple family cash-flow app on Cloudflare Workers + D1, accessible by default.",
	lang: "en-US",
	base: "/home-budget/",
	cleanUrls: true,
	lastUpdated: true,
	appearance: "force-dark",
	srcExclude: ["README.md", "scripts/**"],
	head: [
		["meta", { name: "color-scheme", content: "dark" }],
		// Raster favicons only (the brand has no SVG source). `base` is not added to head hrefs.
		["link", { rel: "icon", href: "/home-budget/favicon.ico", sizes: "32x32 48x48" }],
		["link", { rel: "icon", href: "/home-budget/favicon-32.png", sizes: "32x32", type: "image/png" }],
		["link", { rel: "icon", href: "/home-budget/favicon-48.png", sizes: "48x48", type: "image/png" }],
		["link", { rel: "apple-touch-icon", href: "/home-budget/budget-bob-icon-192.png" }],
	],
	themeConfig: {
		// The brand mark before the site title; the title beside it names the site, so the image is decoration.
		logo: { src: "/budget-bob-icon-192.png", alt: "" },
		nav: [
			{ text: "Overview", link: "/" },
			{ text: "Decisions", link: "/adr/" },
			{ text: "Accessibility", link: "/accessibility" },
		],
		sidebar: [
			{
				text: "About",
				items: [
					{ text: "Overview", link: "/" },
					{ text: "Supported devices", link: "/devices" },
					{ text: "Accessibility", link: "/accessibility" },
					{ text: "Design research", link: "/design-research" },
					{ text: "Money rules", link: "/money-rules" },
					{ text: "Data model and roles", link: "/data-model" },
					{ text: "Help and Emergency", link: "/help-and-emergency" },
					{ text: "Importing the history", link: "/import" },
					{ text: "Hourly jobs", link: "/hourly-jobs" },
					{ text: "Tasks agents could not land", link: "/IMPOSSIBLE" },
					{ text: "Zones: what an agent may do where", link: "/ZONES" },
				],
			},
			{
				text: "Using the app",
				items: [
					{ text: "Partner's page", link: "/partner-page" },
					{ text: "The dashboard", link: "/dashboard" },
					{ text: "Warning flags", link: "/flags" },
					{ text: "Insights widgets", link: "/insights" },
					{ text: "Year in review", link: "/year-review" },
					{ text: "The Lynx Ledger", link: "/ledger-page" },
					{ text: "The Reconcile page", link: "/reconcile-page" },
					{ text: "The Aliases page", link: "/aliases-page" },
					{ text: "The Cards page", link: "/cards-page" },
					{ text: "The Tags page", link: "/tags" },
					{ text: "The Recurring items page", link: "/recurring-page" },
					{ text: "The Settings editor", link: "/settings-page" },
					{ text: "The Envelopes page", link: "/envelopes-page" },
					{ text: "The Money movements page", link: "/money-movements-page" },
					{ text: "Savings plans", link: "/savings-plans" },
					{ text: "What if", link: "/what-if" },
					{ text: "The Bill calendar", link: "/bill-calendar" },
					{ text: "Report a problem", link: "/report-a-problem" },
					{ text: "Bob", link: "/bob" },
					{ text: "Deploying", link: "/deploy" },
					{ text: "Operations runbook", link: "/ops-runbook" },
					{ text: "The Discord bot", link: "/discord-bot" },
					{ text: "Forward a bill by email", link: "/bill-email" },
				],
			},
			{
				text: "For developers",
				items: [
					{ text: "Worker: config and database", link: "/dev/worker-setup" },
					{ text: "Worker: the API", link: "/dev/worker-api" },
					{ text: "Worker: page by page", link: "/dev/worker-pages" },
					{ text: "Worker: bank, jobs and backup", link: "/dev/worker-jobs" },
					{ text: "Worker: Discord and Bob", link: "/dev/worker-bots" },
					{ text: "Web: shell and data source", link: "/dev/web-shell" },
					{ text: "Web: page by page", link: "/dev/web-pages" },
					{ text: "Core: module by module", link: "/dev/core-modules" },
					{ text: "Lint: how it is split", link: "/dev/lint" },
				],
			},
			{
				text: "Security",
				items: [
					{ text: "Threat model", link: "/security/threat-model" },
					{ text: "Hardening status", link: "/security/hardening" },
				],
			},
			{
				text: "Decisions (ADRs)",
				link: "/adr/",
				items: [
					{ text: "0001 Record decisions", link: "/adr/0001-record-architecture-decisions" },
					{ text: "0002 Stack", link: "/adr/0002-stack" },
					{ text: "0003 npm workspaces", link: "/adr/0003-npm-workspaces" },
					{ text: "0004 Plain CSS custom properties", link: "/adr/0004-css-custom-properties" },
					{ text: "0005 Unit test runner", link: "/adr/0005-unit-test-runner" },
					{ text: "0006 Money in integer cents", link: "/adr/0006-money-integer-cents" },
					{ text: "0007 TypeScript strictness", link: "/adr/0007-typescript-strictness" },
					{
						text: "0008 Squash merge + releases",
						link: "/adr/0008-squash-conventional-commits-release-please",
					},
					{ text: "0009 Actions supply chain", link: "/adr/0009-actions-supply-chain" },
					{ text: "0010 Typography", link: "/adr/0010-typography-and-reader-settings" },
					{ text: "0011 Serving + CSP", link: "/adr/0011-serving-and-security-headers" },
					{ text: "0012 Component kit", link: "/adr/0012-component-kit" },
					{ text: "0013 PWA manifest", link: "/adr/0013-pwa-manifest-no-service-worker" },
					{ text: "0014 D1 data model", link: "/adr/0014-d1-data-model" },
					{ text: "0015 Pages, router, data source", link: "/adr/0015-pages-routing-and-data-source" },
					{ text: "0016 View models in core", link: "/adr/0016-view-models-in-core" },
					{ text: "0017 History import", link: "/adr/0017-history-import" },
					{
						text: "0018 Roles, stub sign-in, clock",
						link: "/adr/0018-roles-stub-sign-in-and-the-clock",
					},
					{ text: "0019 Nightly backup", link: "/adr/0019-nightly-encrypted-backup" },
					{ text: "0021 Public demo", link: "/adr/0021-public-demo-is-files-only" },
					{ text: "0022 The landing page", link: "/adr/0022-the-landing-page" },
					{ text: "0020 The Lynx Ledger page", link: "/adr/0020-the-lynx-ledger-page" },
					{ text: "0026 Discord bot", link: "/adr/0026-discord-bot-over-http-interactions" },
					{ text: "0027 Bob: one model, facts-only", link: "/adr/0027-bob-one-model-facts-only-numbers" },
					{ text: "0029 Savings plans on envelopes", link: "/adr/0029-savings-plans-on-envelopes" },
					{
						text: "0034 What if is a copy of the forecast",
						link: "/adr/0034-what-if-is-a-copy-of-the-forecast",
					},
					{
						text: "0035 The runway follows the scenario",
						link: "/adr/0035-what-if-runway-follows-the-scenario-links-and-cuts",
					},
					{ text: "0050 Forwarded bills by email", link: "/adr/0050-forwarded-bills-by-email" },
				],
			},
		],
		// No search for now: VitePress's local search dialog fails axe (nested interactive controls, label/name
		// mismatch), and the sidebar covers a site this size. Revisit with VitePress 2.
		socialLinks: [
			{ icon: "github", link: "https://github.com/benweese/home-budget", ariaLabel: "home-budget on GitHub" },
		],
		editLink: {
			pattern: "https://github.com/benweese/home-budget/edit/main/docs/:path",
			text: "Suggest a change to this page",
		},
		outline: { level: [2, 3] },
	},
});
