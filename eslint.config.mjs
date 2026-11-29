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
	// Security rules (replaced CodeQL in the private-repo plan; kept now that the repos stay public).
	security.configs.recommended,
	// Typed record lookups (e.g. toneIcon[tone]) are checked by TypeScript; this rule only flags them.
	{ rules: { "security/detect-object-injection": "off" } },
	// Build scripts and tests read and write known paths; the regex rule misfires on simple test patterns.
	{
		files: ["**/scripts/**", "**/test/**", "**/*.test.ts"],
		rules: { "security/detect-non-literal-fs-filename": "off", "security/detect-unsafe-regex": "off" },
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
