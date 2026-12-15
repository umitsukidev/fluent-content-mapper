import { describe, expect, it } from "vitest";

import { compileFtlToJs, compileFtlToTs, generateSharedTermsJs } from "./index.js";

describe("FTL compilation (WASM)", () => {
	it("generates TypeScript declarations, JSDoc, and ordered UTF-16 mappings", () => {
		const source = [
			"-brand-name = Fluent Mapper",
			"",
			"app-title = { -brand-name } ポータル",
			"",
			"save-button = 保存",
			"",
			"# ログイン直後の挨拶",
			"welcome = ようこそ、{ $name } さん！",
			"",
			"item-count = { NUMBER($count) } 件",
			"",
			"updated-at = { DATETIME($date) }",
			"",
			"login-input =",
			"    .placeholder = メール",
			"    .aria-label = メールアドレス",
			"",
			"search-box = 検索",
			"    .placeholder = キーワード",
			"",
		].join("\n");

		const result = compileFtlToTs({
			fileName: "messages.ftl",
			source,
		});

		expect(result.diagnostics).toEqual([]);
		expect(result.tsCode).toContain(
			"export declare const appTitle: (args?: Record<string, never>, options?: FormatOptions) => string;",
		);
		expect(result.tsCode).toContain(
			"export declare const saveButton: (args?: Record<string, never>, options?: FormatOptions) => string;",
		);
		expect(result.tsCode).toContain(
			"export declare const welcome: (args: { readonly name: string | number }, options?: FormatOptions) => string;",
		);
		expect(result.tsCode).toContain("readonly count: number");
		expect(result.tsCode).toContain("readonly date: Date | number");
		expect(result.tsCode).toContain("export declare const loginInput: {");
		expect(result.tsCode).toContain(
			"readonly ariaLabel: (args?: Record<string, never>, options?: FormatOptions) => string;",
		);
		expect(result.tsCode).toContain(
			"export declare const searchBox: ((args?: Record<string, never>, options?: FormatOptions) => string) & {",
		);
		expect(result.tsCode).toContain("ログイン直後の挨拶");
		expect(result.tsCode).toContain("ようこそ、{ $name } さん！");

		// Verify all mappings are ordered and disjoint in both virtual and original UTF-16 offsets.
		expect(result.mappings.length).toBeGreaterThan(0);
		for (let i = 0; i < result.mappings.length; i += 1) {
			const [vStart, vLen, oStart, oLen, kind] = result.mappings[i]!;
			expect(result.tsCode.slice(vStart, vStart + vLen).length).toBe(vLen);
			const origSlice = source.slice(oStart, oStart + oLen);
			if (kind === 0) {
				expect(result.tsCode.slice(vStart, vStart + vLen)).toBe(origSlice);
			}
			if (i > 0) {
				const prev = result.mappings[i - 1]!;
				expect(prev[0] + prev[1]).toBeLessThanOrEqual(vStart);
				expect(prev[2] + prev[3]).toBeLessThanOrEqual(oStart);
			}
		}
	});

	it("computes accurate UTF-16 offsets with Japanese and surrogate-pair characters", () => {
		const source = "prefix = あ😀い\nbad = { -missing-term }\n";
		const result = compileFtlToTs({
			fileName: "unicode.ftl",
			source,
		});

		expect(result.diagnostics).toHaveLength(1);
		const diag = result.diagnostics[0]!;
		expect(diag.messageText).toContain("-missing-term");
		expect(source.slice(diag.start, diag.start + diag.length)).toBe("missing-term");
	});

	it("returns identical diagnostics and emits both outputs for invalid FTL", () => {
		const input = { fileName: "invalid.ftl", source: "ok = OK\nbad = { -missing }\ngarb@ge\n" };
		const ts = compileFtlToTs(input);
		const js = compileFtlToJs(input);

		expect(ts.diagnostics).toEqual(js.diagnostics);
		expect(ts.diagnostics.some((d) => d.code === 1001)).toBe(true);
		expect(ts.diagnostics.some((d) => d.code === 1004)).toBe(true);
		expect(ts.tsCode).toContain("export declare const ok");
		expect(js.jsCode).toContain("export const ok");
	});

	it("reports syntax errors, circular references, and missing sharedTerms per locale", () => {
		const syntaxRes = compileFtlToTs({
			fileName: "bad.ftl",
			source: "ok = OK\ngarb@ge\n",
		});
		expect(syntaxRes.diagnostics.some((d) => d.code === 1001)).toBe(true);

		const cycleRes = compileFtlToTs({
			fileName: "cycle.ftl",
			source: "a = { b }\nb = { a }\n",
		});
		expect(cycleRes.diagnostics.some((d) => d.code === 1006)).toBe(true);

		const missingLocaleRes = compileFtlToTs({
			fileName: "app.ftl",
			source: "title = { -brand }\n",
			sharedTerms: [
				{ path: "en/terms.ftl", source: "-brand = Brand\n", locale: "en" },
				{ path: "ja/terms.ftl", source: "-other = Other\n", locale: "ja" },
			],
		});
		expect(missingLocaleRes.diagnostics.some((d) => d.code === 1007)).toBe(true);
	});

	it("generates shared terms JS for both common and per-locale definitions", () => {
		const common = generateSharedTermsJs({
			sharedTerms: [
				{
					path: "terms.ftl",
					source: "-short = FM\n-brand = { -short } Pro\n",
				},
			],
		});
		expect(common.diagnostics).toEqual([]);
		expect(common.jsCode).toContain("export const _st_short = /* @__PURE__ */ defineTerm");
		expect(common.jsCode).toContain("export const _st_brand = /* @__PURE__ */ defineTerm");

		const perLocale = generateSharedTermsJs({
			sharedTerms: [
				{ path: "en/terms.ftl", source: "-brand = Example\n", locale: "en" },
				{ path: "ja/terms.ftl", source: "-brand = サンプル\n", locale: "ja" },
			],
		});
		expect(perLocale.diagnostics).toEqual([]);
		expect(perLocale.jsCode).toContain("defineLocaleTerm");
		expect(perLocale.jsCode).toContain("export const _st_brand");
	});

	it("isolates term parameters, allows value-to-attribute references, and emits defaultLocale", () => {
		const input = {
			fileName: "fixes.ftl",
			defaultLocale: "ja",
			source: [
				"-brand = { $variant }",
				'title = { -brand(variant: "Example") }',
				"button = { button.label }",
				"    .label = 保存",
				"language = 言語：{ $locale }",
				"",
			].join("\n"),
		};
		const res = compileFtlToTs(input);

		expect(res.diagnostics).toEqual([]);
		expect(res.tsCode).toContain(
			"export declare const title: (args?: Record<string, never>, options?: FormatOptions) => string;",
		);
		expect(res.tsCode).not.toContain("readonly variant");
		const js = compileFtlToJs(input);
		expect(js.diagnostics).toEqual(res.diagnostics);
		expect(js.jsCode).toContain('createFluentScope("ja")');
		expect(js.jsCode).toContain("_scope.defineMessage(");
		expect(js.jsCode).toContain("_scope.defineMessageWithArgs(");
	});

	it("diagnoses undefined nested term references inside shared terms", () => {
		const input = {
			fileName: "messages.ftl",
			source: "welcome = Welcome to { -brand }\n",
			sharedTerms: [{ path: "terms.ftl", source: "-brand = { -undefined-term }\n" }],
		};
		const ts = compileFtlToTs(input);
		const js = compileFtlToJs(input);

		expect(ts.diagnostics).toEqual(js.diagnostics);
		expect(ts.diagnostics).toHaveLength(1);
		expect(ts.diagnostics[0]?.code).toBe(1004);
		expect(ts.diagnostics[0]?.messageText).toContain("-undefined-term");
	});

	it("aliases runtime imports when they collide with message export names", () => {
		const res = compileFtlToJs({
			fileName: "collision.ftl",
			source: "create-fluent-scope = Create a scope\n",
		});

		expect(res.diagnostics).toEqual([]);
		expect(res.jsCode).toContain(
			'import { createFluentScope as _rt_createFluentScope } from "fluent-content-mapper/runtime";',
		);
		expect(res.jsCode).toContain("const _scope = /* @__PURE__ */ _rt_createFluentScope();");
		expect(res.jsCode).toContain("export const createFluentScope =");
	});

	it("normalizes hyphenated locale identifiers in per-locale shared terms JS", () => {
		const res = generateSharedTermsJs({
			sharedTerms: [
				{ path: "en-US/terms.ftl", source: "-brand = Example US\n", locale: "en-US" },
				{ path: "zh-Hant/terms.ftl", source: "-brand = 範例\n", locale: "zh-Hant" },
			],
		});

		expect(res.diagnostics).toEqual([]);
		expect(res.jsCode).toContain("const _loc_en_US_brand = /* @__PURE__ */ defineTerm(");
		expect(res.jsCode).toContain("const _loc_zh_Hant_brand = /* @__PURE__ */ defineTerm(");
		expect(res.jsCode).toContain('"en-US": _loc_en_US_brand');
		expect(res.jsCode).toContain('"zh-Hant": _loc_zh_Hant_brand');
	});

	it("avoids synthetic attribute ID collisions with messages declared after the attribute", () => {
		const res = compileFtlToJs({
			fileName: "collision.ftl",
			source: "login =\n    .label = Login\n\nf-attr--login--label = Existing message\n",
		});

		expect(res.diagnostics).toEqual([]);
		expect(res.jsCode).toContain(
			'_scope.defineMessage("f-attr--login--label--1", "f-attr--login--label--1 = Login")',
		);
	});

	it("disallows thenable and strict-restricted export names while allowing valid properties and variables", () => {
		const invalidInput = {
			fileName: "disallowed.ftl",
			source: [
				"then = Then",
				"eval = Eval",
				"arguments = Arguments",
				"step =",
				"    .then = Next",
				"    .ok = OK",
				"",
			].join("\n"),
		};
		const ts = compileFtlToTs(invalidInput);
		const js = compileFtlToJs(invalidInput);

		expect(ts.diagnostics).toEqual(js.diagnostics);
		expect(ts.diagnostics).toHaveLength(4);
		expect(ts.diagnostics.every((d) => d.code === 1003)).toBe(true);
		expect(ts.tsCode).not.toContain("export declare const then");
		expect(ts.tsCode).not.toContain("export declare const eval");
		expect(ts.tsCode).not.toContain("export declare const arguments");
		expect(ts.tsCode).not.toContain("readonly then:");
		expect(ts.tsCode).toContain("export declare const step:");
		expect(ts.tsCode).toContain("readonly ok:");
		expect(js.jsCode).not.toContain("export const then");
		expect(js.jsCode).not.toContain("export const eval");
		expect(js.jsCode).not.toContain("export const arguments");
		expect(js.jsCode).not.toContain("\tthen:");
		expect(js.jsCode).toContain("export const step =");
		expect(js.jsCode).toContain("\tok:");

		const allowedInput = {
			fileName: "allowed.ftl",
			source: [
				"greeting = { $then }",
				"step =",
				"    .eval = Eval",
				"    .arguments = Args",
				"",
			].join("\n"),
		};
		const allowedTs = compileFtlToTs(allowedInput);
		const allowedJs = compileFtlToJs(allowedInput);

		expect(allowedTs.diagnostics).toEqual([]);
		expect(allowedJs.diagnostics).toEqual([]);
		expect(allowedTs.tsCode).toContain("readonly then: string | number");
		expect(allowedTs.tsCode).toContain("readonly eval:");
		expect(allowedTs.tsCode).toContain("readonly arguments:");
	});

	it("formats JSDoc with code previews, italic comments, and trailing separators", () => {
		const res = compileFtlToTs({
			fileName: "jsdoc.ftl",
			source: [
				"plain = Hello",
				"",
				"# Home screen greeting",
				"welcome = Hello, { $name }!",
				"",
				"# Input fields",
				"login-input =",
				"    .placeholder = Email",
				"",
			].join("\n"),
		});

		expect(res.diagnostics).toEqual([]);
		expect(res.tsCode).toContain(
			["/**", " * `Hello`", " *", " * ---", " *", " */", "export declare const plain:"].join(
				"\n",
			),
		);
		expect(res.tsCode).toContain(
			[
				"/**",
				" * `Hello, { $name }!`",
				" *",
				" * *Home screen greeting*",
				" *",
				" * ---",
				" *",
				" */",
				"export declare const welcome:",
			].join("\n"),
		);
		expect(res.tsCode).toContain(
			[
				"/**",
				" * *Input fields*",
				" *",
				" * ---",
				" *",
				" */",
				"export declare const loginInput: {",
				"\t/**",
				"\t * `Email`",
				"\t *",
				"\t * ---",
				"\t *",
				"\t */",
				"\treadonly placeholder:",
			].join("\n"),
		);
	});
});
