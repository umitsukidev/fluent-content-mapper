import { it, describe, expect } from "vitest";
import { commands } from "vitest/browser";

import { updateScenarios } from "./changes.ts";
import type { Bundler } from "./targets.ts";
declare module "vitest/browser" {
	interface BrowserCommands {
		observe(target: Bundler, index: number): Promise<string[]>;
	}
}
export function devSuite(target: Bundler) {
	describe(target, () => {
		for (const [index, scenario] of updateScenarios(target).entries()) {
			it("dev: " + scenario.name, async () => {
				expect(await commands.observe(target, index)).toEqual([
					scenario.initial,
					...scenario.changes.flatMap((step) =>
						step.expected !== undefined ? [step.expected] : [],
					),
				]);
			});
		}
	});
}
