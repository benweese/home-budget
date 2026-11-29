import js from "@eslint/js";
import globals from "globals";
import prettier from "eslint-config-prettier";
import security from "eslint-plugin-security";
import tseslint from "typescript-eslint";

export default tseslint.config(
	{
		ignores: [
			"**/node_modules/",
			"**/dist/",
			"coverage/",
			"**/.wrangler/",
			"**/worker-configuration.d.ts",
			"docs/.vitepress/dist/",
			"docs/.vitepress/cache/",
		],
	},
	js.configs.recommended,
	tseslint.configs.strictTypeChecked,
	// Security rules, alongside CodeQL.
	security.configs.recommended,
	// The front end and tests only look up typed records (e.g. toneIcon[tone]), which TypeScript checks. The rule
	// stays on elsewhere, e.g. for the Worker, where keys can come from request JSON.
	{
		files: ["apps/web/**", "**/test/**", "**/*.test.ts"],
		rules: { "security/detect-object-injection": "off" },
	},
	// Build scripts (incl. the repo-root scripts/ a11y and CSP checks) and tests read and write paths they build
	// themselves, not user input.
	{
		files: ["**/scripts/**", "**/test/**", "**/*.test.ts"],
		rules: { "security/detect-non-literal-fs-filename": "off" },
	},
	{
		languageOptions: {
			parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
		},
	},
	{
		files: ["**/*.mjs"],
		extends: [tseslint.configs.disableTypeChecked],
		languageOptions: { globals: globals.node },
	},
	// The accessibility scripts also run code in the browser through page.evaluate().
	{
		files: ["docs/scripts/**/*.mjs", "scripts/**/*.mjs"],
		languageOptions: { globals: { ...globals.node, ...globals.browser } },
	},
	prettier,
);
