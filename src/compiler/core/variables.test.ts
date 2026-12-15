import { expect, it } from "vitest";

import { compileFtlToTs } from "./index.js";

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
