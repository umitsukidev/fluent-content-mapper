import { execFile } from "node:child_process";
import { mkdir, mkdtempDisposable, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { describe, expect, inject, it } from "vitest";

const execFileAsync = promisify(execFile);

describe("Node.js direct execution loader (registerHooks)", () => {
	it("reports the resolved path of a missing shared term file", async () => {
		await using tmp = await mkdtempDisposable(
			path.join(inject("consumerRoot"), "fluent-node-missing-"),
		);
		await writeFile(path.join(tmp.path, "messages.ftl"), "hello = Hello\n");
		await writeFile(
			path.join(tmp.path, "run.mjs"),
			[
				'import { registerFluentHooks } from "fluent-content-mapper/node";',
				'using hooks = registerFluentHooks({ sharedTerms: ["./missing.ftl"] });',
				'await import("./messages.ftl");',
			].join("\n"),
		);
		await expect(
			execFileAsync(process.execPath, ["run.mjs"], { cwd: tmp.path }),
		).rejects.toMatchObject({
			stderr: expect.stringContaining(
				`[fluent] Shared term file not found: ${path.join(await realpath(tmp.path), "missing.ftl")}`,
			),
		});
	});

	it("loads .ftl and sharedTerms directly via registerFluentHooks and cleans up on dispose", async () => {
		await using tmp = await mkdtempDisposable(
			path.join(inject("consumerRoot"), "fluent-node-api-"),
		);
		const root = tmp.path;
		await mkdir(path.join(root, "src"), { recursive: true });

		await writeFile(
			path.join(root, "__fluent_content_mapper_shared_terms__.mjs"),
			"export default 42;",
		);
		await writeFile(path.join(root, "src/terms.ftl"), "-brand = Fluent Node\n");
		await writeFile(
			path.join(root, "src/messages.ftl"),
			[
				"app-title = { -brand } Runtime",
				"welcome = Hello, { $name }!",
				"login-input =",
				"    .placeholder = Email",
				"",
			].join("\n"),
		);
		await writeFile(path.join(root, "src/after-dispose.ftl"), "goodbye = Bye\n");

		await writeFile(
			path.join(root, "run.mjs"),
			[
				'import assert from "node:assert/strict";',
				'import { registerFluentHooks } from "fluent-content-mapper/node";',
				"",
				"let output;",
				"{",
				'  using _hooks = registerFluentHooks({ defaultLocale: "en", sharedTerms: ["./src/terms.ftl"] });',
				'  assert.equal((await import("./__fluent_content_mapper_shared_terms__.mjs")).default, 42);',
				'  const mod = await import("./src/messages.ftl");',
				"  output = {",
				"    appTitle: mod.appTitle(),",
				'    welcome: mod.welcome({ name: "Alice" }),',
				"    placeholder: mod.loginInput.placeholder(),",
				"  };",
				"}",
				"",
				"let disposedRejected = false;",
				"try {",
				'  await import("./src/after-dispose.ftl");',
				"} catch {",
				"  disposedRejected = true;",
				"}",
				"assert.equal(disposedRejected, true);",
				"console.log(JSON.stringify(output));",
				"",
			].join("\n"),
		);

		const { stdout } = await execFileAsync(process.execPath, [path.join(root, "run.mjs")], {
			cwd: root,
		});
		expect(JSON.parse(stdout.trim())).toEqual({
			appTitle: "\u2068Fluent Node\u2069 Runtime",
			welcome: "Hello, \u2068Alice\u2069!",
			placeholder: "Email",
		});
	});

	it("supports zero-config CLI execution with node --import fluent-content-mapper/node/register", async () => {
		await using tmp = await mkdtempDisposable(
			path.join(inject("consumerRoot"), "fluent-node-register-"),
		);
		const root = tmp.path;
		await mkdir(path.join(root, "src/locales/en"), { recursive: true });
		await mkdir(path.join(root, "src/locales/ja"), { recursive: true });

		await writeFile(
			path.join(root, "tsconfig.json"),
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						extensions: [".ftl"],
						options: {
							defaultLocale: "en",
							sharedTerms: {
								en: ["./src/locales/en/terms.ftl"],
								ja: ["./src/locales/ja/terms.ftl"],
							},
						},
					},
				],
			}),
		);
		await writeFile(path.join(root, "src/locales/en/terms.ftl"), "-brand = Fluent\n");
		await writeFile(path.join(root, "src/locales/ja/terms.ftl"), "-brand = フルーエント\n");
		await writeFile(
			path.join(root, "src/locales/en/messages.ftl"),
			"greeting = { -brand }: Hi { $name }\n",
		);
		await writeFile(
			path.join(root, "src/locales/ja/messages.ftl"),
			"greeting = { -brand }: こんにちは { $name }\n",
		);
		await writeFile(
			path.join(root, "entry.mjs"),
			[
				'import { createMessages } from "fluent-content-mapper";',
				'import * as en from "./src/locales/en/messages.ftl";',
				'import * as ja from "./src/locales/ja/messages.ftl";',
				"",
				"const t = createMessages({ en: [en], ja: [ja] });",
				"console.log(JSON.stringify({",
				'  en: t.greeting({ name: "Alice" }, { locale: "en" }),',
				'  ja: t.greeting({ name: "太郎" }, { locale: "ja" }),',
				"}));",
				"",
			].join("\n"),
		);

		const { stdout } = await execFileAsync(
			process.execPath,
			["--import", "fluent-content-mapper/node/register", path.join(root, "entry.mjs")],
			{ cwd: root },
		);
		expect(JSON.parse(stdout.trim())).toEqual({
			en: "\u2068Fluent\u2069: Hi \u2068Alice\u2069",
			ja: "\u2068フルーエント\u2069: こんにちは \u2068太郎\u2069",
		});
	});
});
