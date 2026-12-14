import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import { observe } from "./e2e/dev.ts";

export default defineConfig({
	test: {
		globalSetup: "./e2e/setup.ts",
		maxWorkers: 3,
		projects: [
			{
				test: {
					name: "build",
					include: ["e2e/tests/build/*.test.ts"],
					testTimeout: 35000,
				},
			},
			{
				test: {
					name: "dev",
					include: ["e2e/tests/dev/*.test.ts"],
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
			{
				test: {
					name: "content-mapper",
					include: ["e2e/tests/content-mapper/*.test.ts"],
					testTimeout: 35000,
				},
			},
			{
				test: {
					name: "typecheck",
					include: ["e2e/tests/typecheck/*.test.ts"],
					testTimeout: 35000,
				},
			},
			{
				test: {
					name: "lsp",
					include: ["e2e/tests/lsp/*.test.ts"],
					testTimeout: 35000,
				},
			},
		],
	},
});
