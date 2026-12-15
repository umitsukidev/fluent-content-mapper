import { describe, expect, it } from "vitest";

import { parseJsonc } from "#compiler/config.js";

describe("mapper configuration", () => {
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
		const withLineComment = '{\n\t"contentMappers": [], // Comment\n}';
		expect(parseJsonc(withLineComment)).toEqual({ contentMappers: [] });

		const withBlockComment = '{\n\t"contentMappers": [], /* Comment */\n}';
		expect(parseJsonc(withBlockComment)).toEqual({ contentMappers: [] });

		const withBom = '\uFEFF{\n\t"contentMappers": []\n}';
		expect(parseJsonc(withBom)).toEqual({ contentMappers: [] });

		const withCrOnly = '// line comment\r{\r\t"contentMappers": [], // trailing\r}';
		expect(parseJsonc(withCrOnly)).toEqual({ contentMappers: [] });

		expect(parseJsonc("// only comment\n")).toEqual({});
	});

	it("throws on invalid JSONC syntax or non-object top-level values", () => {
		expect(() => parseJsonc("{ invalid }", "tsconfig.json")).toThrow(
			/Invalid JSONC \(tsconfig\.json\)/,
		);
		expect(() => parseJsonc("[]", "tsconfig.json")).toThrow(/expected a top-level JSON object/);
	});
});
