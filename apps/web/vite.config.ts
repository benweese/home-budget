import preact from "@preact/preset-vite";
import { defineConfig } from "vite";

// Builds the front end into dist/, which the Worker serves as static assets (see apps/worker/wrangler.jsonc).
// `--mode localdev` (npm run app:build:local) is the one build with the local stub login: it uses the API data source and
// switches on `VITE_LOCAL_LOGIN`. Every other mode pins that switch off, even when the variable is set in the shell,
// so a production bundle can't carry a login (test/bundle.test.ts builds both and looks).
// `--mode publicdemo` (npm run app:build:public-demo) is the one build whose demo household follows today's date
// (`VITE_FOLLOW_TODAY`); every other mode pins that off too.
export default defineConfig(({ mode }) => ({
	plugins: [preact()],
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
