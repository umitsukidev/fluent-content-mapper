import { mkdir, mkdtempDisposable, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { build } from "vite";
import { describe, expect, it } from "vitest";

import fluent from "./vite.js";

async function linkDependencies(root: string): Promise<void> {
	await mkdir(path.join(root, "node_modules"), { recursive: true });
	await symlink(process.cwd(), path.join(root, "node_modules", "fluent-content-mapper"), "dir");
	await symlink(
		path.resolve(process.cwd(), "node_modules/@fluent"),
		path.join(root, "node_modules", "@fluent"),
		"dir",
	);
}

describe("fluent Vite plugin", () => {
	it("compiles single-locale .ftl imports, executes runtime formatting, and tree-shakes unused messages", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-vite-single-"));
		const root = tmp.path;
		await linkDependencies(root);
		await mkdir(path.join(root, "src"), { recursive: true });

		await writeFile(
			path.join(root, "src/messages.ftl"),
			[
				"-brand = Fluent Mapper",
				"app-title = { -brand } Portal",
				"welcome = Welcome, { $name }!",
				"language = Lang: { $locale }",
				"button = { button.label }",
				"    .label = Save",
				"item-count = { NUMBER($count) } items",
				"login-input =",
				"    .placeholder = Enter email",
				"    .aria-label = Email address",
				"search-box = Search",
				"    .placeholder = Type...",
				"unused-message = UNUSED_MESSAGE_SENTINEL_12345",
				"",
			].join("\n"),
		);

		await writeFile(
			path.join(root, "src/entry.ts"),
			[
				'import { appTitle, button, itemCount, language, loginInput, searchBox, welcome } from "./messages.ftl";',
				"export function run() {",
				"  return {",
				"    appTitle: appTitle(),",
				'    welcome: welcome({ name: "Alice" }),',
				'    language: language({ locale: "ja" }),',
				"    button: button(),",
				"    itemCount: itemCount({ count: 1500 }),",
				"    placeholder: loginInput.placeholder(),",
				"    ariaLabel: loginInput.ariaLabel(),",
				"    searchValue: searchBox(),",
				"    searchPlaceholder: searchBox.placeholder(),",
				"  };",
				"}",
				"",
			].join("\n"),
		);

		await build({
			root,
			logLevel: "silent",
			plugins: [fluent({ defaultLocale: "en" })],
			build: {
				outDir: "out",
				minify: false,
				lib: {
					entry: path.join(root, "src/entry.ts"),
					formats: ["es"],
					fileName: () => "bundle.mjs",
				},
				rolldownOptions: {
					external: ["@fluent/bundle"],
				},
			},
		});

		const bundleCode = await readFile(path.join(root, "out/bundle.mjs"), "utf8");
		expect(bundleCode).not.toContain("UNUSED_MESSAGE_SENTINEL_12345");

		const mod = (await import(pathToFileURL(path.join(root, "out/bundle.mjs")).href)) as {
			run: () => Record<string, string>;
		};
		expect(mod.run()).toEqual({
			appTitle: "Fluent Mapper Portal",
			welcome: "Welcome, Alice!",
			language: "Lang: ja",
			button: "Save",
			itemCount: "1,500 items",
			placeholder: "Enter email",
			ariaLabel: "Email address",
			searchValue: "Search",
			searchPlaceholder: "Type...",
		});
	});

	it("auto-loads sharedTerms from tsconfig.json (per-locale), tree-shakes unused terms, and runs createMessages/createAsyncMessages", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-vite-multi-"));
		const root = tmp.path;
		await linkDependencies(root);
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
							sharedTerms: {
								en: ["./src/locales/en/terms.ftl"],
								ja: ["./src/locales/ja/terms.ftl"],
							},
						},
					},
				],
			}),
		);

		await writeFile(
			path.join(root, "src/locales/en/terms.ftl"),
			"-brand = Acme EN\n-unused-term = UNUSED_SHARED_TERM_999\n",
		);
		await writeFile(
			path.join(root, "src/locales/ja/terms.ftl"),
			"-brand = アクメ JA\n-unused-term = UNUSED_SHARED_TERM_JA_999\n",
		);

		await writeFile(
			path.join(root, "src/locales/en/messages.ftl"),
			"greeting = { -brand }: Hello, { $name }!\n",
		);
		await writeFile(
			path.join(root, "src/locales/ja/messages.ftl"),
			"greeting = { -brand }: こんにちは、{ $name } さん！\n",
		);

		await writeFile(
			path.join(root, "src/entry.ts"),
			[
				'import { createAsyncMessages, createMessages, setLocale } from "fluent-content-mapper";',
				'import * as en from "./locales/en/messages.ftl";',
				'import * as ja from "./locales/ja/messages.ftl";',
				"",
				"export async function run() {",
				"  const t = createMessages({ en, ja });",
				'  setLocale("en");',
				'  const enText = t.greeting({ name: "Alice" });',
				'  const jaOverride = t.greeting({ name: "太郎" }, { locale: "ja" });',
				"",
				"  const loader = createAsyncMessages({",
				'    en: () => import("./locales/en/messages.ftl"),',
				'    ja: () => import("./locales/ja/messages.ftl"),',
				"  });",
				'  const asyncJa = await loader.load("ja");',
				'  const asyncJaText = asyncJa.greeting({ name: "花子" });',
				"  return { enText, jaOverride, asyncJaText };",
				"}",
				"",
			].join("\n"),
		);

		await build({
			root,
			logLevel: "silent",
			plugins: [fluent({ defaultLocale: "en" })],
			build: {
				outDir: "out",
				minify: false,
				lib: {
					entry: path.join(root, "src/entry.ts"),
					formats: ["es"],
				},
				rolldownOptions: {
					external: ["@fluent/bundle"],
					output: {
						entryFileNames: "entry.mjs",
						chunkFileNames: "chunk-[name].mjs",
					},
				},
			},
		});

		const outFiles = await readdir(path.join(root, "out"));
		expect(outFiles.some((f) => f.startsWith("chunk-"))).toBe(true);
		const allBundleCode = (
			await Promise.all(outFiles.map((f) => readFile(path.join(root, "out", f), "utf8")))
		).join("\n");

		expect(allBundleCode).not.toContain("UNUSED_SHARED_TERM_999");
		expect(allBundleCode).not.toContain("UNUSED_SHARED_TERM_JA_999");

		const mod = (await import(pathToFileURL(path.join(root, "out/entry.mjs")).href)) as {
			run: () => Promise<{ enText: string; jaOverride: string; asyncJaText: string }>;
		};
		expect(await mod.run()).toEqual({
			enText: "Acme EN: Hello, Alice!",
			jaOverride: "アクメ JA: こんにちは、太郎 さん！",
			asyncJaText: "アクメ JA: こんにちは、花子 さん！",
		});
	});

	it("auto-loads common array sharedTerms from tsconfig.json", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-vite-array-"));
		const root = tmp.path;
		await linkDependencies(root);
		await mkdir(path.join(root, "src"), { recursive: true });

		await writeFile(
			path.join(root, "tsconfig.json"),
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						extensions: [".ftl"],
						options: {
							defaultLocale: "ja",
							sharedTerms: ["./src/terms.ftl"],
						},
					},
				],
			}),
		);

		await writeFile(path.join(root, "src/terms.ftl"), "-short = FM\n-brand = { -short } Pro\n");
		await writeFile(path.join(root, "src/messages.ftl"), "title = { -brand } Docs\n");
		await writeFile(
			path.join(root, "src/entry.ts"),
			[
				'import { title } from "./messages.ftl";',
				"export function run() {",
				"  return title();",
				"}",
				"",
			].join("\n"),
		);

		await build({
			root,
			logLevel: "silent",
			plugins: [fluent({ defaultLocale: "en" })],
			build: {
				outDir: "out",
				minify: false,
				lib: {
					entry: path.join(root, "src/entry.ts"),
					formats: ["es"],
					fileName: () => "entry.mjs",
				},
				rolldownOptions: {
					external: ["@fluent/bundle"],
				},
			},
		});

		const mod = (await import(pathToFileURL(path.join(root, "out/entry.mjs")).href)) as {
			run: () => string;
		};
		expect(mod.run()).toBe("FM Pro Docs");
	});
});
