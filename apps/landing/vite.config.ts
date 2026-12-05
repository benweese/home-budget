import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

// Builds the landing page (index.html and 404.html) into dist/. Plain HTML and CSS: no script, no framework.
// The demo's address is the one value that can't live in this public repository, so the pages carry `%DEMO_URL%`
// and the build fills it in from the shell variable `VITE_DEMO_URL` (no .env file is read, so a build can't pick the
// address up from a stray file). A normal build uses a placeholder host (`demo.example.com`);
// `--mode deploy` (npm run landing:build:deploy) refuses to build without the variable.
const PLACEHOLDER_DEMO = "https://demo.example.com/";

/** `https://` plus a lowercase DNS name (labels of letters, digits and hyphens, a letters-only last label), at most one trailing slash. */
export function isPlainHttpsHost(value: string): boolean {
	const m = /^https:\/\/([a-z0-9.-]+?)\/?$/.exec(value);
	const labels = (m?.[1] ?? "").split(".");
	const good = (label: string): boolean =>
		label.length >= 1 &&
		label.length <= 63 &&
		/^[a-z0-9-]+$/.test(label) &&
		!label.startsWith("-") &&
		!label.endsWith("-");
	return labels.length >= 2 && labels.every(good) && /^[a-z]{2,}$/.test(labels.at(-1) ?? "");
}

export function demoUrl(mode: string, env: Record<string, string | undefined>): string {
	const given = env["VITE_DEMO_URL"]?.trim() ?? "";
	if (given === "") {
		if (mode === "deploy")
			throw new Error("Set VITE_DEMO_URL to the demo's address (https://...) before a deploy build.");
		return PLACEHOLDER_DEMO;
	}
	if (!isPlainHttpsHost(given))
		throw new Error("VITE_DEMO_URL must look like https://host/ (no path, no query).");
	return given.endsWith("/") ? given : `${given}/`;
}

export default defineConfig(({ mode }) => {
	const demo = demoUrl(mode, process.env);
	const fill: Plugin = {
		name: "landing-fill-demo-url",
		transformIndexHtml: (html) => html.replaceAll("%DEMO_URL%", demo),
	};
	return {
		plugins: [fill],
		envDir: false,
		build: {
			outDir: "dist",
			emptyOutDir: true,
			assetsInlineLimit: 0,
			rolldownOptions: {
				input: {
					index: resolve(import.meta.dirname, "index.html"),
					notFound: resolve(import.meta.dirname, "404.html"),
				},
			},
		},
	};
});
