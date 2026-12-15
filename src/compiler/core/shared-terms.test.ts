import { describe, expect, it } from "vitest";

import {
	compileFtlToJs,
	compileFtlToTs,
	generateSharedTermsJs,
	type SharedTermFile,
} from "./index.js";

function sharedDiagnostics(sharedTerms: SharedTermFile[]) {
	const input = { fileName: "app.ftl", source: "title = Title\n", sharedTerms };
	const { diagnostics } = generateSharedTermsJs({ sharedTerms });
	expect(compileFtlToTs(input).diagnostics).toEqual(diagnostics);
	expect(compileFtlToJs(input).diagnostics).toEqual(diagnostics);
	return diagnostics;
}

describe("shared term input validation", () => {
	it("rejects mixed common and per-locale files in either order even with distinct IDs", () => {
		const common = { path: "common.ftl", source: "-brand = Brand\n" };
		const localized = { path: "en.ftl", source: "-product = Product\n", locale: "en" };
		const diagnostics = sharedDiagnostics([common, localized]);
		expect(sharedDiagnostics([localized, common])).toEqual(diagnostics);
		expect(diagnostics).toMatchObject([{ code: 1007 }]);
		for (const detail of ["common.ftl", "en.ftl", "Cannot mix"]) {
			expect(diagnostics[0]?.messageText).toContain(detail);
		}
	});

	it("diagnoses duplicate common terms within a single file", () => {
		const diagnostics = sharedDiagnostics([
			{ path: "terms.ftl", source: "-brand = First\n-brand = Second\n" },
		]);
		expect(diagnostics).toMatchObject([
			{ code: 1002, messageText: expect.stringContaining("-brand") },
		]);
		expect(diagnostics[0]?.messageText).toContain("terms.ftl");
	});

	it("identifies both files and the locale of a duplicate shared term", () => {
		const diagnostics = sharedDiagnostics([
			{ path: "one.ftl", source: "-brand = First\n", locale: "en" },
			{ path: "two.ftl", source: "-brand = Second\n", locale: "en" },
		]);
		expect(diagnostics).toMatchObject([{ code: 1002 }]);
		for (const detail of ["-brand", "one.ftl", "two.ftl", '"en"']) {
			expect(diagnostics[0]?.messageText).toContain(detail);
		}
	});

	it("allows the same term in different locales and ignores message definitions", () => {
		expect(
			sharedDiagnostics([
				{
					path: "en.ftl",
					source: "-brand = Brand\nbrand = First\nbrand = Second\n",
					locale: "en",
				},
				{ path: "ja.ftl", source: "-brand = ブランド\n", locale: "ja" },
			]),
		).toEqual([]);
	});
});
