import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import { observe } from "./dev.ts";

export default defineConfig({
	test: {
		globalSetup: "./setup.ts",
		maxWorkers: 3,
		projects: [
			{
				test: {
					name: "build",
					include: ["tests/build/*.test.ts"],
					testTimeout: 35000,
				},
			},
			{
				test: {
					name: "dev",
					include: ["tests/dev/*.test.ts"],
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
					include: ["tests/content-mapper/*.test.ts"],
					testTimeout: 35000,
				},
			},
			{
				test: {
					name: "typecheck",
					include: ["tests/typecheck/*.test.ts"],
					testTimeout: 35000,
				},
			},
			{
				test: {
					name: "lsp",
					include: ["tests/lsp/*.test.ts"],
					testTimeout: 35000,
				},
			},
		],
	},
});
