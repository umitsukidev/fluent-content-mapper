import { execFile } from "node:child_process";
import { mkdir, mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { describe, expect, inject, it } from "vitest";

import { fixture } from "../../consumer.ts";

const execFileAsync = promisify(execFile);

interface ExecOutcome {
	exitCode: number;
	stdout: string;
	stderr: string;
}

async function runTsc(cwd: string): Promise<ExecOutcome> {
	const tscBin = path.resolve(process.cwd(), "node_modules/typescript/lib/tsc.js");
	try {
		const { stdout, stderr } = await execFileAsync(
			process.execPath,
			[tscBin, "--noEmit", "--runExternalCode"],
			{ cwd },
		);
		return { exitCode: 0, stdout, stderr };
	} catch (error) {
		const err = error as { code?: number; stdout?: string; stderr?: string };
		return {
			exitCode: typeof err.code === "number" ? err.code : 1,
			stdout: err.stdout ?? "",
			stderr: err.stderr ?? "",
		};
	}
}

describe("TypeScript 7.1 Content Mapper E2E (tsc --noEmit --runExternalCode)", () => {
	it("reports invalid message combinations, arguments, attributes, and locales", async () => {
		await using tmp = await fixture(inject("consumerRoot"), "content-mapper");
		const root = tmp.path;
		const enFtl = await readFile(path.join(root, "src/locales/en/messages.ftl"), "utf8");

		await writeFile(path.join(root, "src/locales/en/dup.ftl"), "welcome = Duplicate\n");
		await writeFile(path.join(root, "src/locales/ja/missing.ftl"), "other = Other\n");
		await writeFile(
			path.join(root, "src/locales/ja/shape.ftl"),
			enFtl.replace("different = English", "different ="),
		);
		await writeFile(
			path.join(root, "src/invalid.ts"),
			[
				'import { createAsyncMessages, createMessages } from "fluent-content-mapper";',
				'import * as dup from "./locales/en/dup.ftl";',
				'import * as en from "./locales/en/messages.ftl";',
				'import * as ja from "./locales/ja/messages.ftl";',
				'import * as missing from "./locales/ja/missing.ftl";',
				'import * as shape from "./locales/ja/shape.ftl";',
				"createMessages([en, dup]);",
				"createMessages({ en: [en], missing: [missing] });",
				"createMessages({ en: [en], shape: [shape] });",
				"createMessages({ en: [en, dup], ja: [ja] });",
				'createAsyncMessages(() => [import("./locales/en/messages.ftl"), import("./locales/en/dup.ftl")]);',
				'createAsyncMessages({ en: () => [import("./locales/en/messages.ftl")], missing: () => [import("./locales/ja/missing.ftl")] });',
				'createAsyncMessages({ en: () => [import("./locales/en/messages.ftl")], shape: () => [import("./locales/ja/shape.ftl")] });',
				'createAsyncMessages({ en: () => [import("./locales/en/messages.ftl"), import("./locales/en/dup.ftl")], ja: () => [import("./locales/ja/messages.ftl")] });',
				"const t = createMessages({ en: [en], ja: [ja] });",
				't.different.shared({ first: "one" });',
				"const required: string = t.group.japanese();",
				't.typed({ count: "wrong" });',
				"void required;",
				"const widened = [en, shape];",
				"createMessages(widened);",
				"createMessages([]);",
				"createMessages({ en: [] });",
				'en.saveButton({ locale: "ja" });',
				't.saveButton({ locale: "ja" });',
				'en.loginInput.placeholder({ locale: "ja" });',
				"const choice = Math.random() ? dup : missing;",
				"createMessages([choice, en]);",
				"createMessages([en, choice]);",
				"createAsyncMessages(() => [Promise.resolve(choice), Promise.resolve(en)]);",
				"createAsyncMessages(() => [Promise.resolve(en), Promise.resolve(choice)]);",
				"createAsyncMessages(() => [Math.random() ? Promise.resolve(dup) : Promise.resolve(missing), Promise.resolve(en)]);",
				"createAsyncMessages(() => [Promise.resolve(en), Math.random() ? Promise.resolve(dup) : Promise.resolve(missing)]);",
				'const loader = createAsyncMessages({ "en-US": () => [Promise.resolve(en)], "en-GB": () => [Promise.resolve(en)], ja: () => [Promise.resolve(ja)] });',
				'loader.load("en");',
				'loader.preload("EN");',
				'loader.load("ja-JP");',
				'loader.preload("fr");',
				'loader.load(Math.random() ? "ja" : "fr");',
			].join("\n"),
		);
		const invalid = await runTsc(root);
		expect(invalid.exitCode).not.toBe(0);
		for (const line of [
			7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 18, 21, 22, 23, 24, 25, 26, 28, 29, 30, 31, 32, 33,
			35, 36, 37, 38, 39,
		]) {
			expect(invalid.stdout).toContain(`invalid.ts(${line},`);
		}
	});

	it("reports TypeScript errors on invalid argument types", async () => {
		await using tmp = await mkdtempDisposable(
			path.join(inject("consumerRoot"), "fluent-mapper-ts-err-"),
		);
		const root = tmp.path;

		await mkdir(path.join(root, "src"), { recursive: true });

		await writeFile(
			path.join(root, "tsconfig.json"),
			JSON.stringify({
				compilerOptions: {
					target: "ESNext",
					module: "ESNext",
					moduleResolution: "bundler",
					strict: true,
					skipLibCheck: true,
				},
				contentMappers: [
					{
						package: "fluent-content-mapper",
						extensions: [".ftl"],
					},
				],
				include: ["src"],
			}),
		);

		await writeFile(
			path.join(root, "src/messages.ftl"),
			"item-count = { NUMBER($count) } items\n",
		);
		await writeFile(
			path.join(root, "src/main.ts"),
			[
				'import { itemCount } from "./messages.ftl";',
				'itemCount({ count: "not-a-number" });',
				"",
			].join("\n"),
		);

		const outcome = await runTsc(root);
		expect(outcome.exitCode).not.toBe(0);
		const combined = `${outcome.stdout}\n${outcome.stderr}`;
		expect(combined).toContain("not assignable to type 'number'");
	});

	it("reports Fluent diagnostics on FTL syntax and reference errors", async () => {
		await using tmp = await mkdtempDisposable(
			path.join(inject("consumerRoot"), "fluent-mapper-ftl-err-"),
		);
		const root = tmp.path;

		await mkdir(path.join(root, "src"), { recursive: true });

		await writeFile(
			path.join(root, "tsconfig.json"),
			JSON.stringify({
				compilerOptions: {
					target: "ESNext",
					module: "ESNext",
					moduleResolution: "bundler",
					strict: true,
					skipLibCheck: true,
				},
				contentMappers: [
					{
						package: "fluent-content-mapper",
						extensions: [".ftl"],
					},
				],
				include: ["src"],
			}),
		);

		await writeFile(
			path.join(root, "src/messages.ftl"),
			"ok = OK\nbad-ref = { -missing-term }\n",
		);
		await writeFile(
			path.join(root, "src/main.ts"),
			['import { ok } from "./messages.ftl";', "void ok();", ""].join("\n"),
		);

		const outcome = await runTsc(root);
		expect(outcome.exitCode).not.toBe(0);
		const combined = `${outcome.stdout}\n${outcome.stderr}`;
		expect(combined).toContain("fluent-content-mapper1004");
		expect(combined).toContain("missing-term");
	});

	it("reports option diagnostic code 1008 via tsc when sharedTerms option is invalid", async () => {
		await using tmp = await fixture(inject("consumerRoot"), "isolation");
		await writeFile(
			path.join(tmp.path, "tsconfig.json"),
			JSON.stringify({
				compilerOptions: {
					target: "ESNext",
					module: "ESNext",
					moduleResolution: "bundler",
					strict: true,
					noEmit: true,
					types: [],
					skipLibCheck: true,
				},
				contentMappers: [
					{
						package: "fluent-content-mapper",
						extensions: [".ftl"],
						options: {
							sharedTerms: 12345,
						},
					},
				],
			}),
		);

		const outcome = await runTsc(tmp.path);
		expect(outcome.exitCode).not.toBe(0);
		const combined = `${outcome.stdout}\n${outcome.stderr}`;
		expect(combined).toContain("fluent-content-mapper1008");
		expect(combined).toContain("sharedTerms");
	});
});
