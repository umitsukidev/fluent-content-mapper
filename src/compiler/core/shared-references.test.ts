import { expect, it } from "vitest";

import { compileFtlToJs, compileFtlToTs, type SharedTermFile } from "./index.js";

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
