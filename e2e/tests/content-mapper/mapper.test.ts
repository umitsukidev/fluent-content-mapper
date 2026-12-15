import { execFile } from "node:child_process";
import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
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
	it("type-checks valid .ftl imports, attributes, NUMBER/DATETIME, createMessages, and sharedTerms", async () => {
		await using tmp = await mkdtempDisposable(
			path.join(inject("consumerRoot"), "fluent-mapper-e2e-"),
		);
		const root = tmp.path;

		await mkdir(path.join(root, "src/locales/en"), { recursive: true });
		await mkdir(path.join(root, "src/locales/ja"), { recursive: true });

		await writeFile(
			path.join(root, "tsconfig.json"),
			JSON.stringify(
				{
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
							options: {
								defaultLocale: "ja",
								sharedTerms: {
									en: ["./src/locales/en/terms.ftl"],
									ja: ["./src/locales/ja/terms.ftl"],
								},
							},
						},
					],
					include: ["src"],
				},
				null,
				"\t",
			),
		);

		await writeFile(
			path.join(root, "src/locales/en/terms.ftl"),
			"-brand = Fluent { $variant }\n",
		);
		await writeFile(
			path.join(root, "src/locales/ja/terms.ftl"),
			"-brand = Fluent { $variant }\n",
		);

		const enFtl = [
			'app-title = { -brand(variant: "Portal") }',
			"save-button = Save",
			"welcome = Welcome, { $name }!",
			"language = Lang: { $locale }",
			"button = { button.label }",
			"    .label = Save",
			"item-count = { NUMBER($count) } items",
			"updated-at = Updated { DATETIME($date) }",
			"login-input =",
			"    .placeholder = Email",
			"    .aria-label = Email address",
			"search-box = Search",
			"    .placeholder = Type...",
			"different = English",
			"    .name = Name",
			"    .shared = Shared { $first }",
			"group =",
			"    .english = English",
			"typed = { $count }",
			"sparse = Sparse",
		].join("\n");

		const jaFtl = [
			'app-title = { -brand(variant: "ポータル") }',
			"save-button = 保存",
			"welcome = ようこそ、{ $name } さん！",
			"language = 言語：{ $locale }",
			"button = { button.label }",
			"    .label = 保存",
			"item-count = { NUMBER($count) } 件",
			"updated-at = 更新 { DATETIME($date) }",
			"login-input =",
			"    .placeholder = メール",
			"    .aria-label = メールアドレス",
			"search-box = 検索",
			"    .placeholder = キーワード...",
			"different = { $locale }",
			"    .length = Length",
			"    .shared = Shared { $second }",
			"group =",
			"    .japanese = 日本語",
			"typed = { NUMBER($count) }",
			"sparse = Sparse",
			"    .extra = Extra",
		].join("\n");

		await writeFile(path.join(root, "src/locales/en/common.ftl"), "close = Close\n");
		await writeFile(path.join(root, "src/locales/ja/common.ftl"), "close = 閉じる\n");
		await writeFile(path.join(root, "src/locales/en/messages.ftl"), enFtl);
		await writeFile(path.join(root, "src/locales/ja/messages.ftl"), jaFtl);

		await writeFile(
			path.join(root, "src/main.ts"),
			[
				'import { bindLocale, createAsyncMessages, createMessages, setLocale, setLocaleResolver } from "fluent-content-mapper";',
				"import {",
				"  appTitle,",
				"  button,",
				"  itemCount,",
				"  language,",
				"  loginInput,",
				"  saveButton,",
				"  searchBox,",
				"  updatedAt,",
				"  welcome,",
				'} from "./locales/en/messages.ftl";',
				'import * as enCommon from "./locales/en/common.ftl";',
				'import * as en from "./locales/en/messages.ftl";',
				'import * as jaCommon from "./locales/ja/common.ftl";',
				'import * as ja from "./locales/ja/messages.ftl";',
				"",
				"const a: string = appTitle();",
				"const b: string = saveButton();",
				'const c: string = welcome({ name: "Alice" });',
				"const d: string = itemCount({ count: 42 });",
				"const e: string = updatedAt({ date: new Date() });",
				"const f: string = loginInput.placeholder();",
				"const g: string = loginInput.ariaLabel();",
				"const h: string = searchBox();",
				"const i: string = searchBox.placeholder();",
				"const btn: string = button();",
				"const btnLabel: string = button.label();",
				'const lang: string = language({ locale: "ja" });',
				"",
				"const single = createMessages([enCommon, en]);",
				"const choice = Math.random() ? en : ja;",
				"createMessages([choice, enCommon]);",
				"createMessages([enCommon, choice]);",
				"createAsyncMessages(() => [Promise.resolve(choice), Promise.resolve(enCommon)]);",
				"createAsyncMessages(() => [Promise.resolve(enCommon), Promise.resolve(choice)]);",
				"const singleClose: string = single.close();",
				'const singleWelcome: string = single.welcome({ name: "Alice" });',
				"const t = createMessages({ en: [enCommon, en], ja: [jaCommon, ja] });",
				'setLocale("ja");',
				"setLocaleResolver(() => undefined);",
				'const j: string = t.welcome({ name: "太郎" });',
				'const k: string = t.welcome({ name: "Alice" }, { locale: "en" });',
				"const closeJa: string = t.close();",
				'const bound = bindLocale(t, "ja");',
				'const l: string = bound.language({ locale: "en" });',
				'const mixed: string = t.different({ locale: "value" });',
				'const shared: string = t.different.shared({ first: "one", second: "two" });',
				"const optional: string | undefined = t.different.name();",
				"const groupOptional: string | undefined = t.group.japanese();",
				"const sparse: string | undefined = t.sparse.extra();",
				"const typed: string = t.typed({ count: 1 });",
				"",
				"const singleLoader = createAsyncMessages(() => [",
				'  import("./locales/en/common.ftl"),',
				'  import("./locales/en/messages.ftl"),',
				"]);",
				"const loader = createAsyncMessages({",
				'  en: () => [import("./locales/en/common.ftl"), import("./locales/en/messages.ftl")],',
				'  ja: () => [import("./locales/ja/common.ftl"), import("./locales/ja/messages.ftl")],',
				"});",
				'const regional = createAsyncMessages({ "ja-JP": () => [Promise.resolve(ja)], "zh-Hant-TW": () => [Promise.resolve(en)] });',
				"async function checkLoaded() {",
				'  await regional.preload("JA");',
				'  (await regional.load("ja")).different.length();',
				'  (await regional.load("zh-HANT")).different.name();',
				"  const loadedSingle = await singleLoader.load();",
				"  const singleAsyncClose: string = loadedSingle.close();",
				'  const loaded = await loader.load("ja");',
				'  const loadedClose: string = loaded.close({}, {locale: "ja"});',
				'  const dynamic = await loader.load(Math.random() ? "en" : "ja");',
				'  dynamic.different({locale: "en"}, {locale: "ja"});',
				'  dynamic.different.shared({first: "a", second: "b"});',
				'  const exact: string = loaded.different({ locale: "value" });',
				"  const exactAttr: string = loaded.different.length();",
				"  void [singleAsyncClose, loadedClose, exact, exactAttr];",
				"}",
				"void [singleClose, singleWelcome, closeJa, singleLoader, loader, checkLoaded, mixed, shared, optional, groupOptional, sparse, typed];",
				"void [a, b, c, d, e, f, g, h, i, j, k, l, btn, btnLabel, lang];",
				"",
			].join("\n"),
		);

		const outcome = await runTsc(root);
		expect(outcome.exitCode, `stdout:\n${outcome.stdout}\nstderr:\n${outcome.stderr}`).toBe(0);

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
