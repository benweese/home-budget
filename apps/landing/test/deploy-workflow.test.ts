import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isPlainHttpsHost } from "../vite.config.ts";

// The Deploy workflow is read as plain text: this guards the wiring that puts the landing page out with every deploy.
const workflow = readFileSync(new URL("../../../.github/workflows/deploy.yml", import.meta.url), "utf8");
const steps = workflow.split(/^(?= {6}- )/m).filter((part) => /^ {6}- /.test(part));
const named = (name: string): string => {
	const step = steps.find((part) => part.startsWith(`      - name: ${name}\n`));
	if (step === undefined) throw new Error(`deploy.yml has no step "${name}"`);
	return step;
};
const indexOfStep = (name: string): number => steps.indexOf(named(name));
/** A step's `run: |` block, without the indentation: what bash is handed on the runner. */
const script = (name: string): string => {
	const [, block] = named(name).split(/^ {8}run: \|\n/m);
	if (block === undefined) throw new Error(`the step "${name}" has no run block`);
	const lines: string[] = [];
	for (const line of block.split("\n")) {
		if (line !== "" && !line.startsWith("          ")) break;
		lines.push(line.slice(10));
	}
	return lines.join("\n");
};

const CHECK = "Check the landing page has the demo's address";
const BUILD = "Build the landing page";
const DEPLOY = "Deploy the landing page";

describe("the deploy workflow: the landing page", () => {
	it("goes out unless the box is unticked", () => {
		const input = workflow.split("      deploy_landing:\n")[1]?.split("      login_change:\n")[0];
		expect(input).toContain("        default: true\n");
		expect(workflow).toMatch(/^ {6}DEPLOY_LANDING: \$\{\{ inputs\.deploy_landing == true \}\}$/m);
		for (const name of [CHECK, BUILD, DEPLOY])
			expect(named(name), name).toMatch(/^ {8}if: env\.DEPLOY_LANDING == 'true'$/m);
	});

	it("stops a missing address before anything is released or changed, dry runs included", () => {
		expect(indexOfStep(CHECK)).toBeLessThan(indexOfStep("Merge the release PR"));
		expect(indexOfStep(CHECK)).toBeLessThan(indexOfStep("Apply the database migrations"));
		expect(named(CHECK)).not.toContain("DRY_RUN");
		expect(named(CHECK)).not.toContain("dry_run");
	});

	it("comes after the demo", () => {
		expect(indexOfStep(BUILD)).toBeGreaterThan(indexOfStep("Deploy the demo"));
		expect(indexOfStep(DEPLOY)).toBeGreaterThan(indexOfStep(BUILD));
	});

	it("builds with the demo's address from the environment's secret, with no Cloudflare token in reach", () => {
		expect(named(BUILD)).toContain("VITE_DEMO_URL: ${{ secrets.DEMO_URL }}");
		expect(named(BUILD)).toContain("run: npm run landing:build:deploy");
		expect(named(BUILD)).not.toContain("CLOUDFLARE");
	});

	it("deploys the landing config, and a dry run gets no credentials", () => {
		const step = named(DEPLOY);
		expect(step).toContain("wrangler deploy --dry-run -c ../landing/wrangler.jsonc");
		expect(step).toContain("wrangler deploy -c ../landing/wrangler.jsonc");
		for (const name of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"])
			expect(step).toContain(`${name}: \${{ inputs.dry_run != true && secrets.${name} || '' }}`);
	});

	it.each(["Deploy the demo", DEPLOY])(
		"%s: keeps the account's workers.dev subdomain out of the public log, without hiding a failure",
		(name) => {
			// `shell: bash` is what turns pipefail on, so a failed wrangler still fails the step through the filter.
			expect(named(name)).toMatch(/^ {8}shell: bash$/m);
			const [, filter] = /\| (sed -E '.*')$/m.exec(script(name)) ?? [];
			if (filter === undefined) throw new Error("the deploy output isn't filtered");
			const out = execFileSync("bash", ["-c", filter], {
				input: "  https://some-worker.some-one.workers.dev\nCurrent Version ID: 1\n",
				encoding: "utf8",
			});
			expect(out).not.toContain("some-one");
			expect(out).toContain("Current Version ID: 1");
		},
	);

	it("accepts the same addresses the landing build does", () => {
		const run = (url: string): boolean => {
			try {
				execFileSync("bash", ["-e", "-c", script(CHECK)], { env: { DEMO_URL: url }, stdio: "pipe" });
				return true;
			} catch {
				return false;
			}
		};
		for (const good of ["https://demo.example.com", "https://demo.example.com/", "https://a-1.example.app"])
			expect([run(good), isPlainHttpsHost(good)], good).toEqual([true, true]);
		for (const bad of [
			"",
			"demo.example.com",
			"http://demo.example.com",
			"https://demo",
			"https://demo.example.com/path",
			"https://demo.example.com?x=1",
			"https://Demo.example.com",
			"https://-demo.example.com",
			"https://demo.example.123",
			"https://demo.example.com\nhttps://demo.example.com",
		])
			expect([run(bad), isPlainHttpsHost(bad)], JSON.stringify(bad)).toEqual([false, false]);
	});
});
