import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { describe, it, expect, inject } from "vitest";

import { supportsViteQueries, viteQueries } from "./changes.ts";
import { build, execute, fixture, configure } from "./consumer.ts";
import type { Target } from "./targets.ts";

function profile(locale: string) {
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
const cases = [
	{
		name: "basic",
		expected: {
			first: "\u2068Alice\u2069 \u2068Bob\u2069",
			last: "\u2068Bob\u2069 \u2068Alice\u2069",
			only: "Alice",
			mixed: "\u2068Alice\u2069 \u2068Bob\u2069",
			appTitle: "\u2068Fluent Mapper\u2069 Portal",
			welcome: "Welcome, \u2068Alice\u2069!",
			language: "Lang: \u2068ja\u2069",
			button: "Save",
			itemCount: "\u20681,500\u2069 items",
			published: "Published \u20682020\u2069",
			placeholder: "Enter email",
			ariaLabel: "Email address",
			searchValue: "Search",
			searchPlaceholder: "Type...",
		},
	},
	{ name: "attributes", expected: [profile("en"), profile("en"), profile("ja"), profile("en")] },
	{
		name: "cycles",
		expected: {
			a: "B",
			aLabel: "A",
			b: "A",
			bLabel: "B",
			termPair: "\u2068T1\u2069 / \u2068Self\u2069",
			localPair: "Local",
			sharedPair: "\u2068Shared A\u2069 / \u2068Shared B\u2069",
		},
	},
	{ name: "shared", expected: "\u2068\u2068FM\u2069 Pro\u2069 Docs" },
	{ name: "extends", expected: "Hello Extended Brand ConfigDir Product World" },
	{
		name: "locales",
		expected: [
			"One",
			"One",
			"Two",
			"Two",
			"Close",
			"\u2068Example EN\u2069: Hello, \u2068Alice\u2069!",
			"Close",
			"\u2068Example EN\u2069: Hello, \u2068Bob\u2069!",
			"Close",
			"\u2068Example EN\u2069: Hello, \u2068Alice\u2069!",
			"閉じる",
			"\u2068サンプル JA\u2069: こんにちは、\u2068太郎\u2069 さん！",
			"閉じる",
			"\u2068サンプル JA\u2069: こんにちは、\u2068花子\u2069 さん！",
			"\u2068サンプル JA\u2069 (\u2068en\u2069)",
			"サンプル JA",
		],
	},
	{ name: "lazy", expected: ["Hello", "Bonjour LAZY_LOCALE_SENTINEL"] },
];
export function buildSuite(target: Target) {
	const base = inject("consumerRoot");
	describe(target, () => {
		// These adapters expose the package root through absWorkingDir or compiler
		// context, so a build launched from the workspace must exercise those hooks.
		if (target === "esbuild" || target === "webpack" || target === "rspack") {
			it.each([{ sharedTerms: undefined }, { sharedTerms: ["./terms.ftl"] }])(
				"resolves package config with sharedTerms=$sharedTerms",
				async ({ sharedTerms }) => {
					await using tmp = await fixture(base, "shared");
					await configure(tmp.path, { useIsolating: false });
					await build(base, target, { projectRoot: tmp.path, sharedTerms });
					expect((await execute(tmp.path, target)).result).toBe("FM Pro Docs");
				},
			);
		}
		it.each(cases)("runs $name", async ({ name, expected }) => {
			await using tmp = await fixture(base, name);
			if (target !== "node") await build(tmp.path, target);
			const { result, initial, files } = await execute(tmp.path, target);
			expect(result).toEqual(expected);
			if (target === "node") return;
			const output = path.join(tmp.path, "out");
			const scripts = (await readdir(output, { recursive: true })).filter((file) =>
				/\.[cm]?js$/.test(file),
			);
			const lazyChunks = [];
			for (const file of scripts) {
				const absolute = path.join(output, file);
				const source = await readFile(absolute, "utf8");
				expect(source.includes("UNUSED_"), file).toBe(false);
				if (source.includes("LAZY_LOCALE_SENTINEL")) {
					expect(initial).not.toContain(absolute);
					lazyChunks.push(absolute);
				}
			}
			if (name === "lazy")
				expect(lazyChunks.some((chunk) => files.includes(chunk))).toBe(true);
		});
		if (supportsViteQueries(target)) {
			it(viteQueries.name, async () => {
				await using tmp = await fixture(base, viteQueries.fixture);
				await build(tmp.path, target);
				expect((await execute(tmp.path, target)).result).toBe(viteQueries.initial);
			});
		}
		it.each([true, false])(
			"exports undefined without a default locale and useIsolating=%s",
			async (useIsolating) => {
				await using tmp = await fixture(base, "isolation");
				await configure(tmp.path, { defaultLocale: undefined, useIsolating });
				await writeFile(path.join(tmp.path, "messages.ftl"), "undefined = Undefined\n");
				await writeFile(
					path.join(tmp.path, "entry.ts"),
					`import { undefined as message } from "./messages.ftl";
export function run() { return message({}, { locale: "en" }); }
`,
				);
				if (target !== "node") await build(tmp.path, target);
				expect((await execute(tmp.path, target)).result).toBe("Undefined");
			},
		);

		it.each([
			{ config: undefined, override: undefined, expected: "Hello, \u2068Alice\u2069!" },
			{ config: false, override: undefined, expected: "Hello, Alice!" },
			{ config: true, override: false, expected: "Hello, Alice!" },
			{ config: false, override: true, expected: "Hello, \u2068Alice\u2069!" },
		])(
			"applies isolation config=$config override=$override",
			async ({ config, override, expected }) => {
				await using tmp = await fixture(base, "isolation");
				await configure(tmp.path, { useIsolating: config });
				if (target !== "node") await build(tmp.path, target, { useIsolating: override });
				expect((await execute(tmp.path, target, override)).result).toBe(expected);
			},
		);
	});
}
