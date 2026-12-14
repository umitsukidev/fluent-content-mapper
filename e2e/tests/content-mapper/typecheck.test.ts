import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { expect, inject, it } from "vitest";

it("type checks all fixture projects with the packaged Content Mapper", async () => {
	const fixtures = path.join(inject("consumerRoot"), "fixtures");
	const projects = (await readdir(fixtures, { withFileTypes: true }))
		.filter((entry) => entry.isDirectory())
		.map((entry) => path.join(entry.name, "tsconfig.json"))
		.sort();
	expect(projects.length).toBeGreaterThan(0);

	try {
		await promisify(execFile)("tsc", ["-b", "--runExternalCode", "--noEmit", ...projects], {
			cwd: fixtures,
		});
	} catch (error) {
		// TypeScript writes compiler diagnostics to stdout, which execFile omits from its error message.
		if (error instanceof Error && "stdout" in error) error.message += "\n" + error.stdout;
		throw error;
	}
});
