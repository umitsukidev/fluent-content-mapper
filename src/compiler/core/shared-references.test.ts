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
