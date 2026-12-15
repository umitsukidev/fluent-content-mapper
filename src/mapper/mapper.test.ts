import { describe, expect, it } from "vitest";

import { parseJsonc } from "#compiler/tsconfig.js";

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
});
