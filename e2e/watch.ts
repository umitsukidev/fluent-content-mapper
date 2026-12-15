import { describe, it, expect, inject } from "vitest";

import { updateScenarios } from "./changes.ts";
import { execute, fixture, watch } from "./consumer.ts";
import type { Bundler } from "./targets.ts";
import { applyEdit } from "./updates.ts";

export function watchSuite(target: Bundler) {
	const base = inject("consumerRoot");
	describe(target, () => {
		it.each(updateScenarios(target))("watch: $name", async (scenario) => {
			await using tmp = await fixture(base, scenario.fixture);
			await using watcher = watch(tmp.path, target, false);
			async function check(expected: string) {
				await expect
					.poll(
						async () => {
							watcher.check();
							try {
								return (await execute(tmp.path, target)).result;
							} catch (error) {
								return String(error) + "\n" + watcher.log;
							}
						},
						{ timeout: 7000, interval: 150 },
					)
					.toBe(expected);
			}
			await check(scenario.initial);
			for (const { edit, expected, error } of scenario.changes) {
				const logStart = watcher.log.length;
				await applyEdit(tmp.path, edit);
				if (error !== undefined) {
					await expect
						.poll(
							() => {
								watcher.check();
								return watcher.log.slice(logStart);
							},
							{ timeout: 7000, interval: 100 },
						)
						.toMatch(error);
				}
				if (expected !== undefined) {
					watcher.check();
					await check(expected);
				}
			}
		});
	});
}
