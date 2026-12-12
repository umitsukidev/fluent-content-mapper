import { it, describe, inject, expect } from "vitest";
import { commands } from "vitest/browser";

import { scenarios } from "./changes.ts";
import type { Bundler } from "./targets.ts";
declare module "vitest/browser" {
	interface BrowserCommands {
		observe(target: Bundler, index: number): Promise<string[]>;
	}
}
for (const target of inject("targets")) {
	if (target === "node") continue;
	describe(target, () => {
		for (const [index, scenario] of scenarios.entries()) {
			it("dev: " + scenario.name, async () => {
				expect(await commands.observe(target, index)).toEqual([
					scenario.initial,
					...scenario.changes.map((step) => step.expected),
				]);
			});
		}
	});
}
