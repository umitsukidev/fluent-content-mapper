import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import { observe } from "./dev.ts";
import { targets } from "./targets.ts";
const requested = process.env.FLUENT_CONTENT_MAPPER_E2E_TARGETS?.split(",").filter(Boolean) ?? [];
for (const name of requested)
	if (!targets.some((target) => target === name)) throw new Error("Unknown target " + name);
const selected = targets.filter((target) => !requested.length || requested.includes(target));
const bundling = selected.some((target) => target !== "node");
export default defineConfig({
	test: {
		testTimeout: 35000,
		provide: { targets: selected },
		projects: [
			{
				extends: true,
				test: {
					name: "build",
					include: ["e2e/build.test.ts", ...(bundling ? ["e2e/watch.test.ts"] : [])],
				},
			},
			...(bundling
				? [
						{
							extends: true as const,
							test: {
								name: "dev",
								include: ["e2e/dev.browser.ts"],
								browser: {
									enabled: true,
									headless: true,
									screenshotFailures: false,
									provider: playwright(),
									instances: [{ browser: "chromium" as const }],
									commands: { observe },
								},
							},
						},
					]
				: []),
		],
	},
});
declare module "vitest" {
	interface ProvidedContext {
		targets: typeof targets;
	}
}
