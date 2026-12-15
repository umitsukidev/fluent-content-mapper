import { expect, inject, it } from "vitest";

import { buildSuite } from "../../build.ts";
import { viteQueries } from "../../changes.ts";
import { build, execute, fixture } from "../../consumer.ts";
import { watchSuite } from "../../watch.ts";

buildSuite("vite");
watchSuite("vite");

// Only Vite's library build is expected to inline the ?url asset and expose
// the same source through ?raw. Other bundlers may interpret these flags differently.
it(viteQueries.name, async () => {
	await using tmp = await fixture(inject("consumerRoot"), viteQueries.fixture);
	await build(tmp.path, "vite");
	expect((await execute(tmp.path, "vite")).result).toBe(viteQueries.initial);
});
