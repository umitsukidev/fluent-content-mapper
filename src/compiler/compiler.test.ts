import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { loadFluentConfigFromTsconfig, readSharedTermFiles } from "./config.js";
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
		expect(compiled).toContain('from "fluent-content-mapper/shared-terms"');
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

	it("caches shared term reads across compilations and invalidates on file or config changes", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-compiler-cache-"));
		const root = tmp.path;
		await mkdir(path.join(root, "src"), { recursive: true });
		const termsPath = path.join(root, "src/terms.ftl");
		const tsconfigPath = path.join(root, "tsconfig.json");

		await writeFile(termsPath, "-brand = Brand V1\n");
		await writeFile(
			tsconfigPath,
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						options: { sharedTerms: ["./src/terms.ftl"], defaultLocale: "en" },
					},
				],
			}),
		);

		const readSpy = vi.fn(readSharedTermFiles);
		const compiler = createFluentCompiler(undefined, { readSharedTerms: readSpy });
		compiler.setProjectRoot(root);

		expect(readSpy).not.toHaveBeenCalled();

		expect(compiler.loadSharedTermsModule()).toContain("Brand V1");
		expect(readSpy).toHaveBeenCalledTimes(1);

		expect(compiler.compileFtl(path.join(root, "src/a.ftl"), "a = { -brand }\n")).toContain(
			"_st_brand",
		);
		expect(compiler.compileFtl(path.join(root, "src/b.ftl"), "b = { -brand }\n")).toContain(
			"_st_brand",
		);
		expect(readSpy).toHaveBeenCalledTimes(1);

		// Unrelated path changes keep the cache intact.
		expect(compiler.handleFileChange(path.join(root, "src/a.ftl"))).toEqual({
			isTsconfig: false,
			isSharedTerm: false,
		});
		expect(compiler.loadSharedTermsModule()).toContain("Brand V1");
		expect(readSpy).toHaveBeenCalledTimes(1);

		// Shared term change invalidates the cache.
		await writeFile(termsPath, "-brand = Brand V2\n");
		expect(compiler.handleFileChange(termsPath)).toEqual({
			isTsconfig: false,
			isSharedTerm: true,
		});
		expect(compiler.loadSharedTermsModule()).toContain("Brand V2");
		expect(readSpy).toHaveBeenCalledTimes(2);

		// tsconfig.json change refreshes configuration and invalidates the cache.
		const nextTermsPath = path.join(root, "src/terms-v3.ftl");
		await writeFile(nextTermsPath, "-brand = Brand V3\n");
		await writeFile(
			tsconfigPath,
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						options: { sharedTerms: ["./src/terms-v3.ftl"], defaultLocale: "ja" },
					},
				],
			}),
		);
		expect(compiler.handleFileChange(tsconfigPath)).toEqual({
			isTsconfig: true,
			isSharedTerm: false,
		});
		expect(compiler.loadSharedTermsModule()).toContain("Brand V3");
		expect(readSpy).toHaveBeenCalledTimes(3);
	});

	it("does not cache missing shared term error states so newly created files recover immediately", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-compiler-miss-"));
		const missingPath = path.join(tmp.path, "terms.ftl");
		const readSpy = vi.fn(readSharedTermFiles);
		const compiler = createFluentCompiler(
			{ sharedTerms: [missingPath], defaultLocale: "en" },
			{ readSharedTerms: readSpy },
		);

		expect(() => compiler.loadSharedTermsModule()).toThrow(
			`[fluent] Shared term file not found: ${missingPath}`,
		);
		expect(readSpy).toHaveBeenCalledTimes(1);

		await writeFile(missingPath, "-brand = Recovered\n");
		expect(compiler.loadSharedTermsModule()).toContain("Recovered");
		expect(readSpy).toHaveBeenCalledTimes(2);

		// Subsequent call uses the newly populated cache.
		expect(compiler.loadSharedTermsModule()).toContain("Recovered");
		expect(readSpy).toHaveBeenCalledTimes(2);
	});

	it("handles tsconfig extends inheritance, diamond graphs, and circular or missing errors", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-extends-unit-"));
		const root = tmp.path;

		await writeFile(
			path.join(root, "root.json"),
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						options: { sharedTerms: ["./root.ftl"], defaultLocale: "en" },
					},
				],
			}),
		);
		await writeFile(path.join(root, "left.json"), JSON.stringify({ extends: "./root.json" }));
		await writeFile(
			path.join(root, "right.json"),
			JSON.stringify({
				extends: "./root.json",
				contentMappers: [
					{ package: "fluent-content-mapper", options: { defaultLocale: "ja" } },
				],
			}),
		);
		await writeFile(
			path.join(root, "diamond.json"),
			JSON.stringify({ extends: ["./left.json", "./right.json"] }),
		);
		const diamond = loadFluentConfigFromTsconfig(path.join(root, "diamond.json"));
		expect(diamond.defaultLocale).toBe("ja");
		expect(diamond.sharedTerms).toEqual([]);
		expect(diamond.configFiles).toEqual([
			path.join(root, "diamond.json"),
			path.join(root, "left.json"),
			path.join(root, "root.json"),
			path.join(root, "right.json"),
		]);

		// Later extends entry omitting contentMappers preserves earlier entry.
		await writeFile(path.join(root, "empty.json"), JSON.stringify({}));
		await writeFile(
			path.join(root, "preserve.json"),
			JSON.stringify({ extends: ["./root.json", "./empty.json"] }),
		);
		expect(loadFluentConfigFromTsconfig(path.join(root, "preserve.json")).sharedTerms).toEqual([
			{ path: path.join(root, "root.ftl") },
		]);

		await writeFile(path.join(root, "a.json"), JSON.stringify({ extends: "./b.json" }));
		await writeFile(path.join(root, "b.json"), JSON.stringify({ extends: "./a.json" }));
		expect(() => loadFluentConfigFromTsconfig(path.join(root, "a.json"))).toThrow(
			/Circular tsconfig extends/,
		);

		await writeFile(
			path.join(root, "missing.json"),
			JSON.stringify({ extends: "./does-not-exist.json" }),
		);
		expect(() => loadFluentConfigFromTsconfig(path.join(root, "missing.json"))).toThrow(
			/Cannot resolve tsconfig extends/,
		);
	});

	it("retains invalid option and JSONC errors until compile/load and recovers on valid reload", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-opt-err-"));
		const root = tmp.path;
		const tsconfigPath = path.join(root, "tsconfig.json");
		await writeFile(
			tsconfigPath,
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						options: { sharedTerms: 12345 },
					},
				],
			}),
		);
		const compilerFromTsconfig = createFluentCompiler();
		compilerFromTsconfig.setProjectRoot(root);
		expect(() => compilerFromTsconfig.loadSharedTermsModule()).toThrow(/sharedTerms/);
		expect(() =>
			compilerFromTsconfig.compileFtl(path.join(root, "a.ftl"), "a = Hello\n"),
		).toThrow(/sharedTerms/);

		// Temporarily broken JSONC does not throw in handleFileChange and recovers once fixed.
		await writeFile(tsconfigPath, "{ invalid json");
		expect(compilerFromTsconfig.handleFileChange(tsconfigPath)).toEqual({
			isTsconfig: true,
			isSharedTerm: false,
		});
		expect(() => compilerFromTsconfig.loadSharedTermsModule()).toThrow(/Invalid JSONC/);

		await writeFile(
			tsconfigPath,
			'{\n\t"contentMappers": [], // Comment after trailing comma\n}',
		);
		expect(compilerFromTsconfig.handleFileChange(tsconfigPath)).toEqual({
			isTsconfig: true,
			isSharedTerm: false,
		});
		expect(compilerFromTsconfig.compileFtl(path.join(root, "a.ftl"), "a = Hello\n")).toContain(
			"Hello",
		);

		const badDefaultLocale = createFluentCompiler({ defaultLocale: "" });
		expect(() => badDefaultLocale.loadSharedTermsModule()).toThrow(/defaultLocale/);

		const badUseIsolating = createFluentCompiler({
			useIsolating: "true" as unknown as boolean,
		});
		expect(() => badUseIsolating.loadSharedTermsModule()).toThrow(/useIsolating/);
	});

	it("does not cache missing extends target error states so newly created configs recover immediately", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-ext-miss-"));
		const root = tmp.path;
		const basePath = path.join(root, "tsconfig.base.json");
		const tsconfigPath = path.join(root, "tsconfig.json");
		await writeFile(tsconfigPath, JSON.stringify({ extends: "./tsconfig.base.json" }));

		const compiler = createFluentCompiler();
		compiler.setProjectRoot(root);
		expect(() => compiler.loadSharedTermsModule()).toThrow(/Cannot resolve tsconfig extends/);

		await writeFile(
			basePath,
			JSON.stringify({
				contentMappers: [
					{ package: "fluent-content-mapper", options: { defaultLocale: "en" } },
				],
			}),
		);
		expect(compiler.compileFtl(path.join(root, "a.ftl"), "a = Recovered\n")).toContain(
			"Recovered",
		);
		expect(compiler.getWatchTargets()).toContain(basePath);
	});
});
