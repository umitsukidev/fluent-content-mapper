import { expect, it } from "vitest";

import {
	compileFtlToJs,
	compileFtlToTs,
	generateSharedTermsJs,
	type SharedTermFile,
} from "./index.js";

function diagnosticsFor(source: string, sharedTerms: SharedTermFile[]) {
	const input = { fileName: "app.ftl", source, sharedTerms };
	const { diagnostics } = compileFtlToTs(input);
	expect(compileFtlToJs(input).diagnostics).toEqual(diagnostics);
	return diagnostics;
}

it("rejects unused local terms that collide with even one shared locale", () => {
	const source = "title = 🎉\n-brand = Local\n";
	const diagnostics = diagnosticsFor(source, [
		{ path: "en.ftl", locale: "en", source: "-brand = Shared\n" },
		{ path: "ja.ftl", locale: "ja", source: "-other = Other\n" },
	]);
	expect(diagnostics).toMatchObject([
		{
			code: 1002,
			start: source.indexOf("brand"),
			length: 5,
			messageText: expect.stringContaining("-brand"),
		},
	]);
});

it("reports unused shared cycles only in the affected locale, including standalone generation", () => {
	const sharedTerms = [
		{ path: "en.ftl", locale: "en", source: "-a = { -b }\n-b = { -a }\n" },
		{ path: "ja.ftl", locale: "ja", source: "-a = A\n-b = { -a }\n" },
	];
	const diagnostics = diagnosticsFor("title = OK\n", sharedTerms);
	expect(generateSharedTermsJs({ sharedTerms }).diagnostics).toEqual(diagnostics);
	expect(diagnostics).toMatchObject([
		{ code: 1006, messageText: expect.stringContaining("en.ftl") },
	]);
	expect(diagnostics[0]?.messageText).toContain("-a -> -b -> -a");
});

it("detects a cycle through a local message attribute and an unused shared term", () => {
	const diagnostics = diagnosticsFor("local =\n    .label = { -shared }\n", [
		{ path: "terms.ftl", source: "-shared = { local.label }\n" },
	]);
	expect(diagnostics).toMatchObject([
		{ code: 1006, messageText: expect.stringContaining("local.label") },
	]);
});

it("does not combine edges across locales to form a cycle", () => {
	const sharedTerms = [
		{ path: "en.ftl", locale: "en", source: "-a = { -b }\n-b = End\n" },
		{ path: "ja.ftl", locale: "ja", source: "-a = End\n-b = { -a }\n" },
	];
	expect(diagnosticsFor("title = { -a }\n", sharedTerms)).toEqual([]);
	expect(generateSharedTermsJs({ sharedTerms }).diagnostics).toEqual([]);
});

it("resolves local messages, attributes, and terms through a shared definition", () => {
	const sharedTerms = [
		{
			path: "terms.ftl",
			source: "-shared = { local } { local.label } { -local }\n-unused = { missing }\n",
		},
	];
	const source =
		'-local = Local\nlocal = { $name }\n    .label = Label\ntitle = { -shared(name: "Ada") }\n';
	expect(diagnosticsFor(source, sharedTerms)).toEqual([]);
	const input = { fileName: "app.ftl", source, sharedTerms };
	expect(compileFtlToTs(input).tsCode).toContain(
		"export declare const title: (args?: Record<string, never>",
	);
	expect(compileFtlToJs(input).jsCode).not.toContain("_st_unused");
	expect(generateSharedTermsJs({ sharedTerms }).diagnostics).toEqual([]);
});

it("only validates shared references reachable from a local pattern", () => {
	const sharedTerms = [
		{
			path: "terms.ftl",
			source: "local = Ignored\n-bad = { local }\n    .kind = { missing.label }\n",
		},
	];
	expect(diagnosticsFor("title = OK\n", sharedTerms)).toEqual([]);
	expect(diagnosticsFor("title = { -bad }\n", sharedTerms)).toMatchObject([
		{ code: 1005, messageText: expect.stringContaining('"local"') },
	]);
	const source = "-unused = Local\n    .attr = { -bad.kind ->\n       *[other] OK\n    }\n";
	expect(diagnosticsFor(source, sharedTerms)).toMatchObject([
		{ code: 1005, messageText: expect.stringContaining("missing.label") },
	]);
});

it("allows different nested shared terms per locale while requiring direct coverage", () => {
	const sharedTerms = [
		{ path: "en.ftl", locale: "en", source: "-brand = { -english }\n-english = EN\n" },
		{ path: "ja.ftl", locale: "ja", source: "-brand = { -japanese }\n-japanese = JA\n" },
	];
	expect(diagnosticsFor("title = { -brand }\n", sharedTerms)).toEqual([]);
	expect(diagnosticsFor("title = { -english }\n", sharedTerms)).toMatchObject([
		{ code: 1007, messageText: expect.stringContaining('"ja"') },
	]);
});

it("keeps a shared file's own message exports without importing its terms twice", () => {
	const input = {
		fileName: "terms.ftl",
		source: "-brand = Current\n-unused = { consumer }\ntitle = { -brand }\n",
		sharedTerms: [{ path: "terms.ftl", source: "-old = Previous\n" }],
	};
	const ts = compileFtlToTs(input);
	const js = compileFtlToJs(input);
	expect(ts.diagnostics).toEqual([]);
	expect(js.diagnostics).toEqual([]);
	expect(ts.tsCode).toContain("export declare const title:");
	expect(js.jsCode).toContain("export const title =");
	expect(js.jsCode).toContain("import { _st_brand }");
});
