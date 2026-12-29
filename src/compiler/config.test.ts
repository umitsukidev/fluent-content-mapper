import path from "node:path";

import { describe, expect, it } from "vitest";

import {
	formatConfigOptionDiagnostics,
	INVALID_CONFIG_OPTION_CODE,
	mergeCompilerOptions,
	resolveFluentConfig,
	validateAndResolveFluentOptions,
} from "./config.js";
import {
	parseJsonc,
	extractExtendsSpecifiers,
	resolveContentMappersGraph,
	type TsconfigGraphNode,
} from "./tsconfig.js";

describe("tsconfig JSONC and extends resolution", () => {
	it("parses JSONC comments and trailing commas without corrupting string literals", () => {
		const jsonc = `{
			// comment with "quotes"
			"url": "https://example.com/*not-a-comment*/",
			/* block
			   comment */
			"items": [1, 2,],
		}`;
		const parsed = parseJsonc(jsonc) as {
			url: string;
			items: number[];
		};
		expect(parsed.url).toBe("https://example.com/*not-a-comment*/");
		expect(parsed.items).toEqual([1, 2]);
	});

	it("parses trailing commas followed by comments, UTF-8 BOM, and CR-only line endings", () => {
		expect(parseJsonc('{\n\t"contentMappers": [], // Comment\n}')).toEqual({
			contentMappers: [],
		});
		expect(parseJsonc('{\n\t"contentMappers": [], /* Comment */\n}')).toEqual({
			contentMappers: [],
		});
		expect(parseJsonc('\uFEFF{\n\t"contentMappers": []\n}')).toEqual({
			contentMappers: [],
		});
		expect(parseJsonc('// line comment\r{\r\t"contentMappers": [], // trailing\r}')).toEqual({
			contentMappers: [],
		});
		expect(parseJsonc("// only comment\n")).toEqual({});
	});

	it("throws on invalid JSONC syntax or non-object top-level values", () => {
		expect(() => parseJsonc("{ invalid }", "tsconfig.json")).toThrow(
			/Invalid JSONC \(tsconfig\.json\)/,
		);
		expect(() => parseJsonc("[]", "tsconfig.json")).toThrow(/expected a top-level JSON object/);
	});

	it("extracts valid extends specifiers and rejects invalid extends values", () => {
		expect(extractExtendsSpecifiers({}, "tsconfig.json")).toEqual([]);
		expect(extractExtendsSpecifiers({ extends: "./base.json" }, "tsconfig.json")).toEqual([
			"./base.json",
		]);
		expect(
			extractExtendsSpecifiers({ extends: ["./a.json", "./b.json"] }, "tsconfig.json"),
		).toEqual(["./a.json", "./b.json"]);
		expect(() => extractExtendsSpecifiers({ extends: 123 }, "tsconfig.json")).toThrow(
			/Invalid tsconfig extends value/,
		);
		expect(() =>
			extractExtendsSpecifiers({ extends: ["./a.json", 42] }, "tsconfig.json"),
		).toThrow(/Invalid tsconfig extends entry/);
	});

	it("resolves single, array, diamond, and child-overridden contentMappers graphs", () => {
		const mappersA = [{ package: "fluent-content-mapper", options: { defaultLocale: "en" } }];
		const mappersB = [{ package: "fluent-content-mapper", options: { defaultLocale: "ja" } }];
		const mappersChild = [{ package: "other-mapper" }];

		const graph = new Map<string, TsconfigGraphNode>([
			[
				"/base/a.json",
				{
					path: "/base/a.json",
					extendsPaths: [],
					hasContentMappers: true,
					contentMappers: mappersA,
				},
			],
			[
				"/base/b.json",
				{
					path: "/base/b.json",
					extendsPaths: ["/base/a.json"],
					hasContentMappers: true,
					contentMappers: mappersB,
				},
			],
			[
				"/base/empty.json",
				{ path: "/base/empty.json", extendsPaths: [], hasContentMappers: false },
			],
			[
				"/app/inherit.json",
				{
					path: "/app/inherit.json",
					extendsPaths: ["/base/a.json"],
					hasContentMappers: false,
				},
			],
			[
				"/app/preserve.json",
				{
					path: "/app/preserve.json",
					extendsPaths: ["/base/a.json", "/base/empty.json"],
					hasContentMappers: false,
				},
			],
			[
				"/app/diamond.json",
				{
					path: "/app/diamond.json",
					extendsPaths: ["/app/inherit.json", "/base/b.json"],
					hasContentMappers: false,
				},
			],
			[
				"/app/override.json",
				{
					path: "/app/override.json",
					extendsPaths: ["/base/a.json"],
					hasContentMappers: true,
					contentMappers: mappersChild,
				},
			],
		]);

		expect(resolveContentMappersGraph("/app/inherit.json", graph)).toEqual({
			contentMappers: mappersA,
			declaringConfigPath: "/base/a.json",
			configFiles: ["/app/inherit.json", "/base/a.json"],
		});
		expect(resolveContentMappersGraph("/app/preserve.json", graph)).toEqual({
			contentMappers: mappersA,
			declaringConfigPath: "/base/a.json",
			configFiles: ["/app/preserve.json", "/base/a.json", "/base/empty.json"],
		});
		expect(resolveContentMappersGraph("/app/diamond.json", graph)).toEqual({
			contentMappers: mappersB,
			declaringConfigPath: "/base/b.json",
			configFiles: ["/app/diamond.json", "/app/inherit.json", "/base/a.json", "/base/b.json"],
		});
		expect(resolveContentMappersGraph("/app/override.json", graph)).toEqual({
			contentMappers: mappersChild,
			declaringConfigPath: "/app/override.json",
			configFiles: ["/app/override.json", "/base/a.json"],
		});
	});

	it("detects circular extends in pure graph resolution", () => {
		const graph = new Map<string, TsconfigGraphNode>([
			["/a.json", { path: "/a.json", extendsPaths: ["/b.json"], hasContentMappers: false }],
			["/b.json", { path: "/b.json", extendsPaths: ["/a.json"], hasContentMappers: false }],
		]);
		expect(() => resolveContentMappersGraph("/a.json", graph)).toThrow(
			/Circular tsconfig extends detected at \/a\.json/,
		);
	});
});

describe("Fluent option validation", () => {
	it.each([
		["ja-JP", "JA-jp"],
		["he", "iw"],
	])("reports conflicting shared term keys %s and %s even for empty lists", (first, second) => {
		const options = { sharedTerms: { [first]: [], [second]: [] } };
		const result = validateAndResolveFluentOptions(options, "/app");
		expect(result.diagnostics).toEqual([
			expect.objectContaining({ path: ["sharedTerms", second], code: 1008 }),
		]);
		expect(result.diagnostics[0]!.messageText).toContain(`"${first}" and "${second}"`);
		expect(() => mergeCompilerOptions(result, undefined, "/app")).toThrow(
			`(sharedTerms.${second})`,
		);
	});

	it.each(["not_a_valid_locale!!!", "en_US"])(
		"rejects invalid defaultLocale tag %j with code 1008",
		(defaultLocale) => {
			const result = validateAndResolveFluentOptions({ defaultLocale }, "/app");
			expect(result.defaultLocale).toBeUndefined();
			expect(result.diagnostics).toEqual([
				expect.objectContaining({
					path: ["defaultLocale"],
					code: INVALID_CONFIG_OPTION_CODE,
					messageText: `Invalid "defaultLocale" option "${defaultLocale}": expected a valid locale tag.`,
				}),
			]);
			expect(() => mergeCompilerOptions(result, undefined, "/app")).toThrow(
				`(defaultLocale) Invalid "defaultLocale" option "${defaultLocale}"`,
			);
		},
	);

	it("accepts valid defaultLocale tags and preserves original casing", () => {
		const result = validateAndResolveFluentOptions({ defaultLocale: "en-us" }, "/app");
		expect(result.diagnostics).toEqual([]);
		expect(result.defaultLocale).toBe("en-us");
	});

	it("allows distinct shared term locales with overlapping prefixes", () => {
		const sharedTerms = { ja: [], "ja-JP": [], "en-US": [], "en-GB": [] };
		expect(validateAndResolveFluentOptions({ sharedTerms }, "/app").diagnostics).toEqual([]);
	});

	it("accepts omitted and valid options and reports pinpointed diagnostics for invalid values", () => {
		expect(validateAndResolveFluentOptions(undefined, "/app")).toEqual({
			sharedTerms: [],
			diagnostics: [],
		});
		expect(validateAndResolveFluentOptions({}, "/app")).toEqual({
			sharedTerms: [],
			diagnostics: [],
		});

		const badRoot = validateAndResolveFluentOptions(123, "/app");
		expect(badRoot.diagnostics).toEqual([
			expect.objectContaining({ path: [], code: INVALID_CONFIG_OPTION_CODE }),
		]);

		const badScalar = validateAndResolveFluentOptions({ sharedTerms: 12345 }, "/app");
		expect(badScalar.diagnostics).toEqual([
			expect.objectContaining({ path: ["sharedTerms"], code: INVALID_CONFIG_OPTION_CODE }),
		]);

		const badArray = validateAndResolveFluentOptions(
			{ sharedTerms: ["./ok.ftl", 42, ""] },
			"/app",
		);
		expect(badArray.sharedTerms).toEqual([{ path: path.resolve("/app", "./ok.ftl") }]);
		expect(badArray.diagnostics).toEqual([
			expect.objectContaining({
				path: ["sharedTerms", 1],
				code: INVALID_CONFIG_OPTION_CODE,
			}),
			expect.objectContaining({
				path: ["sharedTerms", 2],
				code: INVALID_CONFIG_OPTION_CODE,
			}),
		]);

		const badLocaleMap = validateAndResolveFluentOptions(
			{
				sharedTerms: {
					"": ["./a.ftl"],
					en: "not-an-array",
					ja: ["./ja.ftl", null, "  "],
				},
				defaultLocale: "",
				useIsolating: "false",
			},
			"/app",
		);
		expect(badLocaleMap.sharedTerms).toEqual([
			{ path: path.resolve("/app", "./ja.ftl"), locale: "ja" },
		]);
		expect(badLocaleMap.diagnostics.map((d) => ({ path: d.path, code: d.code }))).toEqual([
			{ path: ["sharedTerms", ""], code: INVALID_CONFIG_OPTION_CODE },
			{ path: ["sharedTerms", "en"], code: INVALID_CONFIG_OPTION_CODE },
			{ path: ["sharedTerms", "ja", 1], code: INVALID_CONFIG_OPTION_CODE },
			{ path: ["sharedTerms", "ja", 2], code: INVALID_CONFIG_OPTION_CODE },
			{ path: ["defaultLocale"], code: INVALID_CONFIG_OPTION_CODE },
			{ path: ["useIsolating"], code: INVALID_CONFIG_OPTION_CODE },
		]);
		expect(formatConfigOptionDiagnostics(badScalar.diagnostics)).toContain("(sharedTerms)");
	});
});

describe("compiler option precedence", () => {
	const config = resolveFluentConfig({
		contentMappers: [
			{
				package: "fluent-content-mapper",
				options: {
					sharedTerms: ["terms.ftl"],
					defaultLocale: "ja",
					useIsolating: true,
				},
			},
		],
		declaringConfigPath: "/base/config.json",
		configFiles: ["/base/config.json"],
	});

	it("resolves inherited and explicit terms against their own roots", () => {
		expect(mergeCompilerOptions(config, undefined, "/app").sharedTerms).toEqual([
			{ path: path.resolve("/base/terms.ftl") },
		]);
		expect(
			mergeCompilerOptions(config, { sharedTerms: ["terms.ftl"] }, "/app").sharedTerms,
		).toEqual([{ path: path.resolve("/app/terms.ftl") }]);
		expect(
			mergeCompilerOptions(config, { sharedTerms: [], useIsolating: false }, "/app"),
		).toEqual({
			sharedTerms: [],
			useIsolating: false,
			defaultLocale: "ja",
		});
	});

	it("filters only overridden diagnostics and reports invalid explicit options", () => {
		expect(() => mergeCompilerOptions(config, { sharedTerms: { en_US: [] } }, "/app")).toThrow(
			"(sharedTerms.en_US)",
		);
		const invalid = validateAndResolveFluentOptions(
			{ sharedTerms: [42], defaultLocale: "", useIsolating: 1 },
			"/base",
		);
		expect(() =>
			mergeCompilerOptions(invalid, { sharedTerms: [], useIsolating: false }, "/app"),
		).toThrow(formatConfigOptionDiagnostics([invalid.diagnostics[1]!]));
		expect(
			mergeCompilerOptions(
				invalid,
				{ sharedTerms: [], useIsolating: false, defaultLocale: "en" },
				"/app",
			).defaultLocale,
		).toBe("en");
		expect(() => mergeCompilerOptions(config, { defaultLocale: "" }, "/app")).toThrow(
			/defaultLocale/,
		);
	});

	it("does not expand ${configDir} in explicit plugin or loader options", () => {
		expect(
			mergeCompilerOptions(config, { sharedTerms: ["${configDir}/terms.ftl"] }, "/app")
				.sharedTerms,
		).toEqual([{ path: path.resolve("/app", "${configDir}/terms.ftl") }]);
	});
});

describe("${configDir} substitution in tsconfig sharedTerms", () => {
	it("expands ${configDir} relative to the consuming tsconfig across extends chains", () => {
		const resolved = resolveFluentConfig({
			contentMappers: [
				{
					package: "fluent-content-mapper",
					options: {
						sharedTerms: [
							"./base-terms.ftl",
							"${configDir}/local-terms.ftl",
							"${configDir}\\win-terms.ftl",
							"${configDir}bare.ftl",
							"${configDir}/../app/local-terms.ftl",
							"${configDir}/${configDir}/nested.ftl",
							"${CONFIGDIR}/upper.ftl",
							"sub/${configDir}/mid.ftl",
							"/abs/terms.ftl",
						],
					},
				},
			],
			declaringConfigPath: "/repo/shared/tsconfig.base.json",
			configFiles: [
				"/repo/app/tsconfig.json",
				"/repo/app/tsconfig.mid.json",
				"/repo/shared/tsconfig.base.json",
			],
		});

		expect(resolved.diagnostics).toEqual([]);
		expect(resolved.sharedTerms).toEqual([
			{ path: path.resolve("/repo/shared/base-terms.ftl") },
			{ path: path.resolve("/repo/app/local-terms.ftl") },
			{ path: path.resolve("/repo/app/win-terms.ftl") },
			{ path: path.resolve("/repo/app/bare.ftl") },
			{ path: path.resolve("/repo/app", "${configDir}/nested.ftl") },
			{ path: path.resolve("/repo/shared", "${CONFIGDIR}/upper.ftl") },
			{ path: path.resolve("/repo/shared", "sub/${configDir}/mid.ftl") },
			{ path: path.resolve("/abs/terms.ftl") },
		]);
	});

	it("expands ${configDir} in locale-map sharedTerms and deduplicates equivalent entries", () => {
		const resolved = resolveFluentConfig({
			contentMappers: [
				{
					package: "fluent-content-mapper",
					options: {
						sharedTerms: {
							en: [
								"${configDir}/en.ftl",
								"../app/en.ftl",
								"${configDir}",
								"./shared.ftl",
							],
						},
					},
				},
			],
			declaringConfigPath: "/repo/base/tsconfig.json",
			configFiles: ["/repo/app/tsconfig.json", "/repo/base/tsconfig.json"],
		});

		expect(resolved.diagnostics).toEqual([]);
		expect(resolved.sharedTerms).toEqual([
			{ path: path.resolve("/repo/app/en.ftl"), locale: "en" },
			{ path: path.resolve("/repo/app"), locale: "en" },
			{ path: path.resolve("/repo/base/shared.ftl"), locale: "en" },
		]);
	});
});
