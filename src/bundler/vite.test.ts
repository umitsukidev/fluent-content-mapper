import { mkdir, mkdtempDisposable, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { build, createServer } from "vite";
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
			appTitle: "\u2068Fluent Mapper\u2069 Portal",
			welcome: "Welcome, \u2068Alice\u2069!",
			language: "Lang: \u2068ja\u2069",
			button: "Save",
			itemCount: "\u20681,500\u2069 items",
			placeholder: "Enter email",
			ariaLabel: "Email address",
			searchValue: "Search",
			searchPlaceholder: "Type...",
		});
	});

	it("supports function property names as message attributes across locale wrappers", async () => {
		await using tmp = await mkdtempDisposable(
			path.join(os.tmpdir(), "fluent-vite-attributes-"),
		);
		const root = tmp.path;
		await linkDependencies(root);
		for (const locale of ["en", "ja"]) {
			await writeFile(
				path.join(root, `${locale}.ftl`),
				[
					`profile = ${locale} body { $user }`,
					`    .name = ${locale} name { $user }`,
					`    .length = ${locale} length`,
					`    .prototype = ${locale} prototype`,
					`    .call = ${locale} call`,
					`    .bind = ${locale} bind`,
					`    .this = ${locale} this`,
					"",
				].join("\n"),
			);
		}
		await writeFile(
			path.join(root, "entry.ts"),
			[
				'import { bindLocale, createMessages } from "fluent-content-mapper";',
				'import * as en from "./en.ftl";',
				'import * as ja from "./ja.ftl";',
				"const messages = createMessages({ en, ja });",
				'const bound = bindLocale(messages, "ja");',
				"function read(profile, options) {",
				"  return [profile({ user: 'Ada' }, options), profile.name({ user: 'Ada' }, options),",
				"    profile.length(options), profile.prototype(options), profile.call(options),",
				"    profile.bind(options), profile.this(options), Object.keys(profile).sort()];",
				"}",
				"export function run() {",
				"  return [read(en.profile), read(messages.profile, { locale: 'en' }),",
				"    read(bound.profile), read(bound.profile, { locale: 'en' })];",
				"}",
			].join("\n"),
		);
		await build({
			root,
			logLevel: "silent",
			plugins: [fluent({ defaultLocale: "en", useIsolating: false })],
			build: {
				outDir: "out",
				lib: {
					entry: path.join(root, "entry.ts"),
					formats: ["es"],
					fileName: () => "entry.mjs",
				},
				rolldownOptions: { external: ["@fluent/bundle"] },
			},
		});
		const mod = (await import(pathToFileURL(path.join(root, "out/entry.mjs")).href)) as {
			run: () => unknown[];
		};
		function expected(locale: string): unknown[] {
			return [
				`${locale} body Ada`,
				`${locale} name Ada`,
				`${locale} length`,
				`${locale} prototype`,
				`${locale} call`,
				`${locale} bind`,
				`${locale} this`,
				["bind", "call", "length", "name", "prototype", "this"],
			];
		}
		expect(mod.run()).toEqual([expected("en"), expected("en"), expected("ja"), expected("en")]);
	});

	it.each([
		{
			name: "default",
			config: undefined,
			vite: undefined,
			expected: "Hello, \u2068Alice\u2069!",
		},
		{ name: "tsconfig false", config: false, vite: undefined, expected: "Hello, Alice!" },
		{
			name: "vite false overrides tsconfig true",
			config: true,
			vite: false,
			expected: "Hello, Alice!",
		},
		{
			name: "vite true overrides tsconfig false",
			config: false,
			vite: true,
			expected: "Hello, \u2068Alice\u2069!",
		},
	])("applies isolation setting: $name", async ({ config, vite, expected }) => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-vite-isolation-"));
		const root = tmp.path;
		await linkDependencies(root);
		await writeFile(
			path.join(root, "tsconfig.json"),
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						options: { defaultLocale: "en", useIsolating: config },
					},
				],
			}),
		);
		await writeFile(path.join(root, "messages.ftl"), "hello = Hello, { $name }!\n");
		await writeFile(
			path.join(root, "entry.ts"),
			'import { hello } from "./messages.ftl"; export const run = () => hello({ name: "Alice" });',
		);
		await build({
			root,
			logLevel: "silent",
			plugins: [fluent({ useIsolating: vite })],
			build: {
				outDir: "out",
				lib: {
					entry: path.join(root, "entry.ts"),
					formats: ["es"],
					fileName: () => "entry.mjs",
				},
				rolldownOptions: { external: ["@fluent/bundle"] },
			},
		});
		const mod = (await import(pathToFileURL(path.join(root, "out/entry.mjs")).href)) as {
			run: () => string;
		};
		expect(mod.run()).toBe(expected);
	});

	it("refreshes isolation from tsconfig when it changes", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-vite-refresh-"));
		const root = tmp.path;
		const configPath = path.join(root, "tsconfig.json");
		const config = (useIsolating: boolean) =>
			JSON.stringify({
				contentMappers: [{ package: "fluent-content-mapper", options: { useIsolating } }],
			});
		await linkDependencies(root);
		await writeFile(configPath, config(false));
		await writeFile(path.join(root, "messages.ftl"), "hello = Hello, { $name }!\n");
		const server = await createServer({
			root,
			logLevel: "silent",
			plugins: [fluent({ sharedTerms: [], defaultLocale: "en" })],
			server: { middlewareMode: true },
		});
		try {
			expect((await server.transformRequest("/messages.ftl"))?.code).toContain(
				"useIsolating: false",
			);
			await writeFile(configPath, config(true));
			server.watcher.emit("change", path.join(server.config.root, "tsconfig.json"));
			expect((await server.transformRequest("/messages.ftl"))?.code).toContain(
				"useIsolating: true",
			);
		} finally {
			await server.close();
		}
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
			"-brand = Example EN\n-unused-term = UNUSED_SHARED_TERM_999\n",
		);
		await writeFile(
			path.join(root, "src/locales/ja/terms.ftl"),
			"-brand = サンプル JA\n-unused-term = UNUSED_SHARED_TERM_JA_999\n",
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
			enText: "\u2068Example EN\u2069: Hello, \u2068Alice\u2069!",
			jaOverride: "\u2068サンプル JA\u2069: こんにちは、\u2068太郎\u2069 さん！",
			asyncJaText: "\u2068サンプル JA\u2069: こんにちは、\u2068花子\u2069 さん！",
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
		expect(mod.run()).toBe("\u2068\u2068FM\u2069 Pro\u2069 Docs");
	});

	it("executes mutually referencing message/term attributes and shared terms without TDZ while tree-shaking unused cycles", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-vite-scc-"));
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
							defaultLocale: "en",
							sharedTerms: ["./src/terms.ftl"],
						},
					},
				],
			}),
		);

		await writeFile(
			path.join(root, "src/terms.ftl"),
			[
				"-shared-a = { -shared-b.kind ->",
				"    [x] Shared A",
				"   *[other] Shared A-other",
				"}",
				"    .kind = x",
				"-shared-b = { -shared-a.kind ->",
				"    [x] Shared B",
				"   *[other] Shared B-other",
				"}",
				"    .kind = x",
				"-unused-shared-a = { -unused-shared-b.kind ->",
				"    [x] UNUSED_SHARED_CYCLE_A",
				"   *[other] UNUSED_SHARED_CYCLE_A_OTHER",
				"}",
				"    .kind = x",
				"-unused-shared-b = { -unused-shared-a.kind ->",
				"    [x] UNUSED_SHARED_CYCLE_B",
				"   *[other] UNUSED_SHARED_CYCLE_B_OTHER",
				"}",
				"    .kind = x",
				"",
			].join("\n"),
		);

		await writeFile(
			path.join(root, "src/messages.ftl"),
			[
				"-t1 = { -t2.kind ->",
				"    [x] T1",
				"   *[other] T1-other",
				"}",
				"    .kind = x",
				"-t2 = { -t1.kind ->",
				"    [x] T2",
				"   *[other] T2-other",
				"}",
				"    .kind = x",
				"-self = { -self.kind ->",
				"    [x] Self",
				"   *[other] Self-other",
				"}",
				"    .kind = x",
				"a = { b.label }",
				"    .label = A",
				"b = { a.label }",
				"    .label = B",
				"term-pair = { -t1 } / { -self }",
				"shared-pair = { -shared-a } / { -shared-b }",
				"unused-a = { unused-b.label }",
				"    .label = UNUSED_CYCLE_A_999",
				"unused-b = { unused-a.label }",
				"    .label = UNUSED_CYCLE_B_999",
				"",
			].join("\n"),
		);

		await writeFile(
			path.join(root, "src/entry.ts"),
			[
				'import { a, b, sharedPair, termPair } from "./messages.ftl";',
				"export function run() {",
				"  return {",
				"    a: a(),",
				"    aLabel: a.label(),",
				"    b: b(),",
				"    bLabel: b.label(),",
				"    termPair: termPair(),",
				"    sharedPair: sharedPair(),",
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
					fileName: () => "entry.mjs",
				},
				rolldownOptions: {
					external: ["@fluent/bundle"],
				},
			},
		});

		const bundleCode = await readFile(path.join(root, "out/entry.mjs"), "utf8");
		expect(bundleCode).not.toContain("UNUSED_CYCLE_A_999");
		expect(bundleCode).not.toContain("UNUSED_CYCLE_B_999");
		expect(bundleCode).not.toContain("UNUSED_SHARED_CYCLE_A");
		expect(bundleCode).not.toContain("UNUSED_SHARED_CYCLE_B");

		const mod = (await import(pathToFileURL(path.join(root, "out/entry.mjs")).href)) as {
			run: () => Record<string, string>;
		};
		expect(mod.run()).toEqual({
			a: "B",
			aLabel: "A",
			b: "A",
			bLabel: "B",
			termPair: "\u2068T1\u2069 / \u2068Self\u2069",
			sharedPair: "\u2068Shared A\u2069 / \u2068Shared B\u2069",
		});
	});

	it("invalidates cached shared term files in dev mode when sharedTerms change", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-vite-dev-cache-"));
		const root = tmp.path;
		await linkDependencies(root);
		await mkdir(path.join(root, "src"), { recursive: true });

		const termsPath = path.join(root, "src/terms.ftl");
		await writeFile(termsPath, "-brand = Dev Brand V1\n");
		await writeFile(
			path.join(root, "tsconfig.json"),
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						options: { defaultLocale: "en", sharedTerms: ["./src/terms.ftl"] },
					},
				],
			}),
		);
		await writeFile(path.join(root, "src/messages.ftl"), "title = { -brand } Portal\n");

		const server = await createServer({
			root,
			logLevel: "silent",
			plugins: [fluent()],
			server: { middlewareMode: true },
		});
		try {
			const v1Virtual = await server.transformRequest(
				"virtual:fluent-content-mapper/shared-terms",
			);
			expect(v1Virtual?.code).toContain("Dev Brand V1");

			await writeFile(termsPath, "-brand = Dev Brand V2\n");
			server.watcher.emit("change", termsPath);

			const v2Virtual = await server.transformRequest(
				"virtual:fluent-content-mapper/shared-terms",
			);
			expect(v2Virtual?.code).toContain("Dev Brand V2");
		} finally {
			await server.close();
		}
	});

	it("invalidates cached shared term files in build watch mode on sharedTerms and tsconfig changes", async () => {
		await using tmp = await mkdtempDisposable(
			path.join(os.tmpdir(), "fluent-vite-build-watch-"),
		);
		const root = tmp.path;
		await linkDependencies(root);
		await mkdir(path.join(root, "src"), { recursive: true });

		const tsconfigPath = path.join(root, "tsconfig.json");
		const termsPath = path.join(root, "src/terms.ftl");
		const termsV3Path = path.join(root, "src/terms-v3.ftl");

		await writeFile(termsPath, "-brand = Watch Brand V1\n");
		await writeFile(termsV3Path, "-brand = Watch Brand V3\n");
		await writeFile(
			tsconfigPath,
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						options: { defaultLocale: "en", sharedTerms: ["./src/terms.ftl"] },
					},
				],
			}),
		);
		await writeFile(path.join(root, "src/messages.ftl"), "title = { -brand } Portal\n");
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

		const result = await build({
			root,
			logLevel: "silent",
			plugins: [fluent()],
			build: {
				outDir: "out",
				minify: false,
				watch: {
					buildDelay: 20,
				},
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

		if (!("on" in result) || typeof result.close !== "function") {
			throw new Error("Expected Vite build with watch enabled to return a watcher");
		}
		const watcher = result;

		function nextBundleEnd(): Promise<void> {
			return new Promise((resolve, reject) => {
				const timeout = setTimeout(
					() => reject(new Error("Timed out waiting for build watch BUNDLE_END")),
					10000,
				);
				function onEvent(event: { code: string; error?: unknown }): void {
					if (event.code === "BUNDLE_END") {
						clearTimeout(timeout);
						watcher.off("event", onEvent);
						resolve();
					} else if (event.code === "ERROR") {
						clearTimeout(timeout);
						watcher.off("event", onEvent);
						reject(
							event.error instanceof Error ? event.error : new Error("Watch error"),
						);
					}
				}
				watcher.on("event", onEvent);
			});
		}

		try {
			const initialEnd = nextBundleEnd();
			await initialEnd;
			expect(await readFile(path.join(root, "out/entry.mjs"), "utf8")).toContain(
				"Watch Brand V1",
			);

			const termRebuild = nextBundleEnd();
			await writeFile(termsPath, "-brand = Watch Brand V2\n");
			await termRebuild;
			expect(await readFile(path.join(root, "out/entry.mjs"), "utf8")).toContain(
				"Watch Brand V2",
			);

			const configRebuild = nextBundleEnd();
			await writeFile(
				tsconfigPath,
				JSON.stringify({
					contentMappers: [
						{
							package: "fluent-content-mapper",
							options: { defaultLocale: "en", sharedTerms: ["./src/terms-v3.ftl"] },
						},
					],
				}),
			);
			await configRebuild;
			expect(await readFile(path.join(root, "out/entry.mjs"), "utf8")).toContain(
				"Watch Brand V3",
			);
		} finally {
			await result.close();
		}
	});
});
