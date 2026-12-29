import { expect, it } from "vitest";

import { compileFtlToJs, compileFtlToTs } from "./index.js";

it("infers external arguments independently of term reference order", () => {
	const source = `label = { $name }
    .text = { $name }
-wrapper = { label }
-attr-wrapper = { label.text }
first = { -wrapper(name: "Alice") } { label }
last = { label } { -wrapper(name: "Alice") }
only = { -wrapper(name: "Alice") }
mixed =
    .caption = { -attr-wrapper(name: "Alice") } { label.text }
`;
	const { tsCode, diagnostics } = compileFtlToTs({ fileName: "messages.ftl", source });
	expect(diagnostics).toEqual([]);
	for (const id of ["first", "last"]) {
		expect(tsCode).toContain(
			`export declare const ${id}: (args: { readonly name: string | number }`,
		);
	}
	expect(tsCode).toContain("export declare const only: (args?: Record<string, never>");
	expect(tsCode).toContain("readonly caption: (args: { readonly name: string | number }");
});

it("reports invalid term arguments consistently in TS and JS compilation", () => {
	const source = `-brand = { $case ->
   *[nominative] Firefox
    [accusative] Firefoxa
}
-req = Term { $x }
default-brand = { -brand }
missing = { -req }
unknown = { -req(x: "ok", extra: "bad") }
positional = { -req("pos") }
`;
	const ts = compileFtlToTs({ fileName: "messages.ftl", source });
	const js = compileFtlToJs({ fileName: "messages.ftl", source });
	expect(ts.diagnostics).toEqual(js.diagnostics);
	expect(ts.diagnostics.map((d) => ({ code: d.code, messageText: d.messageText }))).toEqual([
		{
			code: 1009,
			messageText: 'Missing required argument "$x" for Fluent term "-req".',
		},
		{
			code: 1009,
			messageText: 'Fluent term "-req" does not accept positional arguments.',
		},
		{
			code: 1009,
			messageText: 'Missing required argument "$x" for Fluent term "-req".',
		},
		{
			code: 1009,
			messageText: 'Unknown argument "extra" for Fluent term "-req".',
		},
	]);
});
