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

	it("resolves single, array, and package tsconfig extends and watches inherited files", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-extends-"));
		const root = tmp.path;
		const baseDir = path.join(root, "config");
		const appDir = path.join(root, "packages/app");
		const pkgDir = path.join(root, "node_modules/@acme/tsconfig");
		await mkdir(baseDir, { recursive: true });
		await mkdir(path.join(appDir, "src"), { recursive: true });
		await mkdir(pkgDir, { recursive: true });

		const baseTerms = path.join(baseDir, "base-terms.ftl");
		const pkgTerms = path.join(pkgDir, "pkg-terms.ftl");
		await writeFile(baseTerms, "-brand = Base Brand\n");
		await writeFile(pkgTerms, "-brand = Pkg Brand\n");

		await writeFile(
			path.join(baseDir, "tsconfig.base.json"),
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						options: { sharedTerms: ["./base-terms.ftl"], defaultLocale: "en" },
					},
				],
			}),
		);
		await writeFile(
			path.join(pkgDir, "package.json"),
			JSON.stringify({ name: "@acme/tsconfig", version: "1.0.0" }),
		);
		await writeFile(
			path.join(pkgDir, "base.json"),
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						options: { sharedTerms: ["./pkg-terms.ftl"], useIsolating: false },
					},
				],
			}),
		);
		await writeFile(path.join(baseDir, "tsconfig.empty.json"), JSON.stringify({}));

		// Inherits from parent and resolves sharedTerms relative to declaring parent directory.
		const appTsconfig = path.join(appDir, "tsconfig.json");
		await writeFile(
			appTsconfig,
			JSON.stringify({
				extends: "../../config/tsconfig.base.json",
			}),
		);

		const compiler = createFluentCompiler();
		compiler.setProjectRoot(appDir);
		expect(compiler.getWatchTargets()).toEqual([
			appTsconfig,
			path.join(baseDir, "tsconfig.base.json"),
			baseTerms,
		]);
		expect(compiler.isRelevantWatchPath(path.join(baseDir, "tsconfig.base.json"))).toBe(true);
		expect(compiler.loadSharedTermsModule()).toContain("Base Brand");

		// Array extends: later entry without contentMappers preserves earlier entry; later entry with contentMappers replaces it.
		await writeFile(
			appTsconfig,
			JSON.stringify({
				extends: ["../../config/tsconfig.base.json", "../../config/tsconfig.empty.json"],
			}),
		);
		expect(loadFluentConfigFromTsconfig(appTsconfig).sharedTerms).toEqual([
			{ path: baseTerms },
		]);

		await writeFile(
			appTsconfig,
			JSON.stringify({
				extends: ["../../config/tsconfig.base.json", "@acme/tsconfig/base"],
			}),
		);
		expect(compiler.handleFileChange(appTsconfig)).toEqual({
			isTsconfig: true,
			isSharedTerm: false,
		});
		expect(compiler.loadSharedTermsModule()).toContain("Pkg Brand");
		expect(
			compiler.compileFtl(path.join(appDir, "src/msg.ftl"), "title = { -brand }\n"),
		).toContain("useIsolating: false");

		// Child declaring contentMappers replaces inherited entry completely.
		await writeFile(
			appTsconfig,
			JSON.stringify({
				extends: "../../config/tsconfig.base.json",
				contentMappers: [{ package: "other-mapper" }],
			}),
		);
		expect(loadFluentConfigFromTsconfig(appTsconfig).sharedTerms).toEqual([]);
	});

	it("allows diamond tsconfig extends and rejects circular or missing extends targets", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-extends-err-"));
		const root = tmp.path;

		await writeFile(path.join(root, "root.json"), JSON.stringify({}));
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
		expect(loadFluentConfigFromTsconfig(path.join(root, "diamond.json")).defaultLocale).toBe(
			"ja",
		);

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
});
