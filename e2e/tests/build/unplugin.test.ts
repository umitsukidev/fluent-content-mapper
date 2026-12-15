import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { expect, inject, it } from "vitest";

it("exposes the raw plugin factory through the packaged unplugin entry", async () => {
	const source = `
		import unplugin from "fluent-content-mapper/unplugin";
		console.log(typeof unplugin.raw);
	`;
	const { stdout } = await promisify(execFile)(
		process.execPath,
		["--input-type=module", "-e", source],
		{
			cwd: inject("consumerRoot"),
		},
	);
	expect(stdout.trim()).toBe("function");
});
