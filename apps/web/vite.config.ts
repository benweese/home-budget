import preact from "@preact/preset-vite";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

/**
 * `public/_headers` is the real app's policy and ships as written. The public demo's copy also lets one outside script
 * load: the Web Analytics beacon Cloudflare's proxy adds to its page. The beacon reports to the site's own
 * `/cdn-cgi/rum`, which `connect-src 'self'` already covers. Fails the build if the line it edits has changed.
 */
function allowAnalyticsBeacon(): Plugin {
	const own = "script-src 'self';";
	const withBeacon = "script-src 'self' https://static.cloudflareinsights.com;";
	let file = "";
	return {
		name: "public-demo-analytics-csp",
		apply: "build",
		configResolved(config) {
			file = path.resolve(config.root, config.build.outDir, "_headers");
		},
		writeBundle() {
			// The path is the build's own output folder, not user input.
			// eslint-disable-next-line security/detect-non-literal-fs-filename
			const headers = readFileSync(file, "utf8");
			if (!headers.includes(own)) throw new Error(`public/_headers no longer says "${own}"`);
			// eslint-disable-next-line security/detect-non-literal-fs-filename
			writeFileSync(file, headers.replace(own, withBeacon));
		},
	};
}

// Builds the front end into dist/, which the Worker serves as static assets (see apps/worker/wrangler.jsonc).
// `--mode localdev` (npm run app:build:local) is the one build with the local stub login: it uses the API data source and
// switches on `VITE_LOCAL_LOGIN`. Every other mode pins that switch off, even when the variable is set in the shell,
// so a production bundle can't carry a login (test/bundle.test.ts builds both and looks).
// `--mode publicdemo` (npm run app:build:public-demo) is the one build whose demo household follows today's date
// (`VITE_FOLLOW_TODAY`); every other mode pins that off too. It is also the one build whose CSP lets Cloudflare's
// analytics beacon load.
export default defineConfig(({ mode }) => ({
	plugins: [preact(), ...(mode === "publicdemo" ? [allowAnalyticsBeacon()] : [])],
	// One Preact in the bundle. The docs workspace pulls in Preact 10 (through VitePress) and npm hoists it to the
	// repo root, so without this @preact/signals resolves that copy and signal updates never re-render the app's
	// Preact 11 components.
	resolve: { dedupe: ["preact"] },
	define: {
		"import.meta.env.VITE_LOCAL_LOGIN": JSON.stringify(mode === "localdev" ? "1" : ""),
		"import.meta.env.VITE_FOLLOW_TODAY": JSON.stringify(mode === "publicdemo" ? "1" : ""),
		...(mode === "localdev" ? { "import.meta.env.VITE_DATA_SOURCE": JSON.stringify("api") } : {}),
	},
	build: { outDir: "dist", emptyOutDir: true, sourcemap: true },
}));
