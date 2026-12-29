/**
 * The gallery is one very large page (tens of thousands of DOM nodes), and axe reads every node at every width.
 * `/gallery?part=<name>` shows only that part's sections, so `npm run app:a11y` scans the parts (small pages, run
 * in parallel shards) on every pull request; plain `/gallery` still shows everything (the nightly check, the
 * unit tests and the end-to-end tests use it). Every section id on the gallery is in exactly one part
 * (`test/components/Gallery.test.tsx` checks it), and `scripts/app-a11y.mjs` reads this list, so a new part is
 * scanned without touching the script.
 *
 * Sections are named by their heading's id. A new section goes into the part of the page it shows.
 */
export const GALLERY_PARTS = {
	components: {
		title: "Components",
		sections: [
			"g-buttons",
			"g-fields",
			"g-answers",
			"g-banners",
			"g-links",
			"g-people",
			"g-money",
			"g-header",
			"g-desktop",
			"g-help",
			"g-icons",
		],
	},
	spend: { title: "Partner's page", sections: ["g-recent", "g-spend-tax", "g-move", "g-envelopes"] },
	reconcile: { title: "Reconcile", sections: ["g-reconcile"] },
	dashboard: { title: "Dashboard", sections: ["g-dash", "g-dash-edit"] },
	insights: { title: "Insights widgets", sections: ["g-insights"] },
	ledger: { title: "Lynx Ledger", sections: ["g-ledger", "g-find", "g-search", "g-rule-offer"] },
	settings: { title: "Settings and Account", sections: ["g-settings", "g-account"] },
	setup: { title: "Household setup", sections: ["g-setup"] },
	values: { title: "Settings editor", sections: ["g-values"] },
	aliases: { title: "Aliases", sections: ["g-aliases"] },
	tidy: { title: "Tidy up with Bob", sections: ["g-tidy"] },
	cleanup: { title: "Merchant cleanup", sections: ["g-cleanup"] },
	cards: { title: "Cards", sections: ["g-cards"] },
	tags: { title: "Tags", sections: ["g-tags"] },
	recurring: { title: "Recurring items", sections: ["g-recurring"] },
	envelopes: { title: "Envelopes", sections: ["g-envelopes-page", "g-envelope-charges"] },
	weekly: { title: "Envelopes: weekly amounts", sections: ["g-weekly-amount"] },
	sales: { title: "Envelopes: sale events", sections: ["g-sale-events"] },
	movements: { title: "Money movements", sections: ["g-movements"] },
	bob: { title: "Ask Bob", sections: ["g-bob"] },
	report: { title: "Report a problem", sections: ["g-report"] },
	flags: { title: "Flags", sections: ["g-flags"] },
	plans: { title: "Savings plans", sections: ["g-plans"] },
	debts: { title: "Debts", sections: ["g-debts"] },
	college: { title: "College", sections: ["g-college"] },
	retirement: { title: "Retirement", sections: ["g-retirement"] },
	taxes: { title: "Taxes", sections: ["g-taxes"] },
	christmas: { title: "Christmas", sections: ["g-christmas"] },
	planned: { title: "Planned costs", sections: ["g-planned"] },
	reminders: { title: "Reminders", sections: ["g-reminders"] },
	receipts: { title: "Receipts", sections: ["g-receipts"] },
	whatif: { title: "What if", sections: ["g-what-if"] },
	yearReview: { title: "Year in review", sections: ["g-year-review"] },
	netWorth: { title: "Net worth", sections: ["g-net-worth"] },
	recap: { title: "Monthly recap", sections: ["g-recap"] },
	breakdown: { title: "Spending breakdown", sections: ["g-breakdown"] },
	billCalendar: { title: "Bill calendar", sections: ["g-bill-calendar"] },
} as const satisfies Record<string, { title: string; sections: readonly string[] }>;

/** The name of one part of the gallery, as `?part=` takes it. */
export type GalleryPartName = keyof typeof GALLERY_PARTS;

/** The part named by a query string (`?part=ledger`), or `undefined` for the whole gallery (also for a name that isn't a part). */
export function galleryPartFrom(search: string): GalleryPartName | undefined {
	const name = new URLSearchParams(search).get("part");
	return Object.keys(GALLERY_PARTS).find((key): key is GalleryPartName => key === name);
}
