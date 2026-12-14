import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import { observe } from "./e2e/dev.ts";

const include = ["e2e/*.test.ts"];
export default defineConfig({
	test: {
		globalSetup: "./e2e/setup.ts",
		maxWorkers: 3,
		projects: [
			{ test: { name: "build", include, testTimeout: 35000 } },
			{
				test: {
					name: "dev",
					include,
					exclude: [
						"e2e/node.test.ts",
						"e2e/typecheck.test.ts",
						"e2e/mapper.test.ts",
						"e2e/protocol.test.ts",
						"e2e/loader.test.ts",
						"e2e/lsp.test.ts",
					],
					testTimeout: 35000,
					browser: {
						enabled: true,
						headless: true,
						screenshotFailures: false,
						provider: playwright(),
						instances: [{ browser: "chromium" }],
						commands: { observe },
					},
				},
			},
		],
	},
});
