import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
	createFluentCompiler,
	formatDiagnosticsError,
	isTargetFtlId,
	offsetToLineColumn,
} from "./index.js";

describe("shared Fluent compiler", () => {
	it("identifies target .ftl IDs while excluding virtual and non-ftl modules", () => {
		expect(isTargetFtlId("/app/src/messages.ftl")).toBe("/app/src/messages.ftl");
		expect(isTargetFtlId("/app/src/messages.ftl?import")).toBe("/app/src/messages.ftl");
		expect(isTargetFtlId("\0virtual.ftl")).toBeNull();
		expect(isTargetFtlId("/app/src/main.ts")).toBeNull();
	});

	it("formats diagnostics with 1-based line and column positions", () => {
		const source = "ok = OK\nbad = { -missing }\n";
		expect(offsetToLineColumn(source, 8)).toEqual({ line: 2, column: 1 });
		const message = formatDiagnosticsError("messages.ftl", source, [
			{
				start: 16,
				length: 8,
				messageText: "Unknown term: -missing",
				code: 1004,
			},
		]);
		expect(message).toBe("[fluent] messages.ftl:2:9: Unknown term: -missing");
	});

	it("merges tsconfig.json with explicit plugin options and compiles .ftl and shared terms", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-compiler-"));
		const root = tmp.path;
		await mkdir(path.join(root, "src"), { recursive: true });
		const termsPath = path.join(root, "src/terms.ftl");
		await writeFile(termsPath, "-brand = Fluent\n");
		await writeFile(
			path.join(root, "tsconfig.json"),
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						extensions: [".ftl"],
						options: {
							defaultLocale: "ja",
							useIsolating: false,
							sharedTerms: ["./src/terms.ftl"],
						},
					},
				],
			}),
		);

		const compiler = createFluentCompiler({ defaultLocale: "en" });
		compiler.setProjectRoot(root);

		expect(compiler.usesTsconfig()).toBe(true);
		expect(compiler.getWatchTargets()).toEqual([path.join(root, "tsconfig.json"), termsPath]);
		expect(compiler.isRelevantWatchPath(termsPath)).toBe(true);
		expect(compiler.isRelevantWatchPath(path.join(root, "src/other.ftl"))).toBe(false);

		const sharedCode = compiler.loadSharedTermsModule();
		expect(sharedCode).toContain("_st_brand");

		const compiled = compiler.compileFtl(
			path.join(root, "src/messages.ftl"),
			"title = { -brand } Portal\n",
		);
		expect(compiled).toContain('createFluentScope("en", { useIsolating: false })');
		expect(compiled).toContain("_st_brand");
	});

	it("skips watching tsconfig.json when all options are explicitly provided", () => {
		const compiler = createFluentCompiler({
			sharedTerms: [],
			defaultLocale: "en",
			useIsolating: true,
		});
		expect(compiler.usesTsconfig()).toBe(false);
		expect(compiler.getWatchTargets()).toEqual([]);
	});

	it("throws descriptive errors for missing shared term files and FTL diagnostics", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-compiler-err-"));
		const missingPath = path.join(tmp.path, "missing.ftl");
		const compiler = createFluentCompiler({
			sharedTerms: [missingPath],
		});
		compiler.setProjectRoot(tmp.path);

		expect(() => compiler.loadSharedTermsModule()).toThrow(
			`[fluent] Shared term file not found: ${missingPath}`,
		);

		const cleanCompiler = createFluentCompiler({ sharedTerms: [] });
		expect(() =>
			cleanCompiler.compileFtl(path.join(tmp.path, "bad.ftl"), "bad = { -missing }\n"),
		).toThrow("[fluent]");
	});
});
