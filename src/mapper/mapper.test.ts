import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { parseJsonc } from "#compiler/config.js";

import { createMapperSession } from "./session.js";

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

	it("resolves inherited sharedTerms relative to the declaring parent tsconfig", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-mapper-ext-"));
		const baseDir = path.join(tmp.path, "base");
		const appDir = path.join(tmp.path, "app");
		await mkdir(baseDir, { recursive: true });
		await mkdir(appDir, { recursive: true });

		const baseTerms = path.join(baseDir, "terms.ftl");
		await writeFile(baseTerms, "-brand = Inherited Brand\n");
		await writeFile(
			path.join(baseDir, "tsconfig.base.json"),
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						options: { sharedTerms: ["./terms.ftl"] },
					},
				],
			}),
		);
		const appTsconfig = path.join(appDir, "tsconfig.json");
		await writeFile(
			appTsconfig,
			JSON.stringify({
				extends: "../base/tsconfig.base.json",
			}),
		);

		const session = createMapperSession();
		const openResult = session.openProject({
			configFileName: appTsconfig,
			projectHandle: "p1",
			options: { sharedTerms: ["./terms.ftl"] },
			compilerOptions: {},
		});
		expect(openResult.watchedFiles).toEqual([baseTerms]);
		expect(openResult.optionDiagnostics).toBeUndefined();

		const transformed = session.transform({
			fileName: path.join(appDir, "msg.ftl"),
			content: "title = { -brand }\n",
			projectHandle: "p1",
		});
		expect(transformed.diagnostics).toEqual([]);
	});

	it("throws when openProject receives a missing configFileName", () => {
		const session = createMapperSession();
		expect(() =>
			session.openProject({
				configFileName: "/nonexistent/tsconfig.json",
				projectHandle: "p1",
				compilerOptions: {},
			}),
		).toThrow(/tsconfig file not found/);
	});
});
