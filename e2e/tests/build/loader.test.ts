import { execFile } from "node:child_process";
import { realpath, unlink } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { describe, expect, inject, it } from "vitest";

import { fixture } from "../../consumer.ts";

const execFileAsync = promisify(execFile);

async function directLoaderFixture() {
	const tmp = await fixture(inject("consumerRoot"), "node-loader");
	try {
		// Exercise explicit hook options without falling back to the fixture's type-check config.
		await unlink(path.join(tmp.path, "tsconfig.json"));
		return tmp;
	} catch (error) {
		await tmp.remove();
		throw error;
	}
}

describe("Node.js direct execution loader (registerHooks)", () => {
	it("reports the resolved path of a missing shared term file", async () => {
		await using tmp = await directLoaderFixture();
		await unlink(path.join(tmp.path, "src/terms.ftl"));
		await expect(
			execFileAsync(process.execPath, ["entry.ts"], { cwd: tmp.path }),
		).rejects.toMatchObject({
			stderr: expect.stringContaining(
				`[fluent] Shared term file not found: ${path.join(await realpath(tmp.path), "src/terms.ftl")}`,
			),
		});
	});

	it("loads .ftl and sharedTerms directly via registerFluentHooks and cleans up on dispose", async () => {
		await using tmp = await directLoaderFixture();
		const root = tmp.path;
		const { stdout } = await execFileAsync(process.execPath, [path.join(root, "entry.ts")], {
			cwd: root,
		});
		expect(JSON.parse(stdout.trim())).toEqual({
			appTitle: "\u2068Fluent Node\u2069 Runtime",
			welcome: "Hello, \u2068Alice\u2069!",
			placeholder: "Email",
		});
	});

	it("isolates virtual shared-terms modules across hook re-registrations for the same tsconfig", async () => {
		await using tmp = await fixture(inject("consumerRoot"), "node-loader-reconfigure");
		const root = tmp.path;
		const { stdout } = await execFileAsync(process.execPath, [path.join(root, "entry.ts")], {
			cwd: root,
		});
		expect(JSON.parse(stdout.trim())).toEqual({
			first: "First: \u2068Terms A\u2069",
			second: "Second: \u2068Terms B\u2069",
			firstAgain: "First: \u2068Terms A\u2069",
		});
	});

	it("supports zero-config CLI execution with node --import fluent-content-mapper/node/register", async () => {
		await using tmp = await fixture(inject("consumerRoot"), "node-register");
		const root = tmp.path;
		const { stdout } = await execFileAsync(
			process.execPath,
			["--import", "fluent-content-mapper/node/register", path.join(root, "entry.ts")],
			{ cwd: root },
		);
		expect(JSON.parse(stdout.trim())).toEqual({
			en: "\u2068Fluent\u2069: Hi \u2068Alice\u2069",
			ja: "\u2068フルーエント\u2069: こんにちは \u2068太郎\u2069",
		});
	});
});
