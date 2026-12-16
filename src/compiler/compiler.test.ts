import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { LoadedFluentConfig, ResolvedSharedTermEntry } from "./config.js";
import { createFluentCompiler } from "./index.js";

const root = path.resolve("/app");
const termsPath = path.join(root, "src/terms.ftl");
const tsconfigPath = path.join(root, "tsconfig.json");

function memoryProject() {
	const sources = new Map([[termsPath, "-brand = Brand V1\n"]]);
	const config: LoadedFluentConfig = {
		configFiles: [tsconfigPath],
		sharedTerms: [{ path: termsPath }],
		defaultLocale: "ja",
		useIsolating: false,
		diagnostics: [],
	};
	const deps = {
		projectRoot: root,
		canonicalize: vi.fn((file: string) => file),
		loadConfig: vi.fn(() => config),
		readSharedTerms: vi.fn((entries: readonly ResolvedSharedTermEntry[]) => ({
			files: entries.flatMap((entry) => {
				const source = sources.get(entry.path);
				return source === undefined ? [] : [{ ...entry, source }];
			}),
			missingPaths: entries
				.filter((entry) => !sources.has(entry.path))
				.map((entry) => entry.path),
			watchedFiles: entries.map((entry) => entry.path),
		})),
	};
	return { sources, config, deps };
}

describe("shared Fluent compiler", () => {
	it("matches symlink aliases until shared term invalidation and preserves original paths", () => {
		const { deps } = memoryProject();
		const alias = path.join(root, "real/terms.ftl");
		let target = alias;
		deps.canonicalize.mockImplementation((file) => (file === termsPath ? target : file));
		const compiler = createFluentCompiler(undefined, deps);
		const source = "-brand = Current\ntitle = { -brand }\n";
		expect(compiler.compileFtl(alias, source)).toContain("export const title");
		expect(compiler.compileFtl(alias, source)).toContain("_st_brand");
		expect(deps.canonicalize.mock.calls.filter(([file]) => file === termsPath)).toHaveLength(1);
		expect(compiler.getSharedTermPaths()).toEqual([termsPath]);
		expect(() => compiler.compileFtl(alias, "invalid@\n")).toThrow(alias);
		target = path.join(root, "other/terms.ftl");
		compiler.invalidateSharedTerms();
		expect(() => compiler.compileFtl(alias, source)).toThrow("conflicts with a shared term");
		expect(compiler.compileFtl(target, source)).toContain("export const title");
	});

	it("does not resolve physical paths without shared terms", () => {
		const { deps } = memoryProject();
		const compiler = createFluentCompiler({ sharedTerms: [] }, deps);
		compiler.compileFtl("messages.ftl", "title = Title\n");
		expect(deps.canonicalize).not.toHaveBeenCalled();
	});

	it("merges tsconfig.json with explicit plugin options and compiles .ftl and shared terms", () => {
		const { deps } = memoryProject();
		const compiler = createFluentCompiler({ defaultLocale: "en" }, deps);
		compiler.setProjectRoot(root);
		expect(deps.loadConfig).toHaveBeenLastCalledWith(tsconfigPath);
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

	it("skips loading and watching tsconfig.json when all options are explicitly provided", () => {
		const { deps } = memoryProject();
		const compiler = createFluentCompiler(
			{
				sharedTerms: [],
				defaultLocale: "en",
				useIsolating: true,
			},
			deps,
		);
		expect(compiler.usesTsconfig()).toBe(false);
		expect(compiler.getWatchTargets()).toEqual([]);
		expect(compiler.isRelevantWatchPath(tsconfigPath)).toBe(false);
		expect(deps.canonicalize.mock.calls).toEqual([[tsconfigPath]]);
		expect(deps.loadConfig).not.toHaveBeenCalled();
	});

	it("resolves explicit terms again after a root change without reading config", () => {
		const { deps } = memoryProject();
		const compiler = createFluentCompiler(
			{ sharedTerms: ["src/terms.ftl"], defaultLocale: "en", useIsolating: false },
			deps,
		);
		expect(compiler.getWatchTargets()).toEqual([termsPath]);
		compiler.refreshConfig();
		compiler.setProjectRoot(path.join(root, "next"));
		expect(compiler.getWatchTargets()).toEqual([path.join(root, "next/src/terms.ftl")]);
		expect(deps.loadConfig).not.toHaveBeenCalled();
	});

	it("reports explicit option errors and FTL diagnostics", () => {
		const { deps } = memoryProject();
		expect(() =>
			createFluentCompiler(
				{ sharedTerms: [], defaultLocale: "", useIsolating: true },
				deps,
			).loadSharedTermsModule(),
		).toThrow(/defaultLocale/);
		expect(() =>
			createFluentCompiler(
				{ useIsolating: "true" as unknown as boolean },
				deps,
			).loadSharedTermsModule(),
		).toThrow(/useIsolating/);
		const compiler = createFluentCompiler({ sharedTerms: [] }, deps);
		expect(() => compiler.compileFtl("bad.ftl", "bad = { -missing }\n")).toThrow(
			"[fluent] bad.ftl:1:",
		);
	});

	it("caches shared term reads across compilations and invalidates on file or config changes", () => {
		const { deps, config, sources } = memoryProject();
		const readSpy = deps.readSharedTerms;
		const compiler = createFluentCompiler(undefined, deps);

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
		sources.set(termsPath, "-brand = Brand V2\n");
		expect(compiler.handleFileChange(termsPath)).toEqual({
			isTsconfig: false,
			isSharedTerm: true,
		});
		expect(compiler.loadSharedTermsModule()).toContain("Brand V2");
		expect(readSpy).toHaveBeenCalledTimes(2);

		// tsconfig.json change refreshes configuration and invalidates the cache.
		const nextTermsPath = path.join(root, "src/terms-v3.ftl");
		sources.set(nextTermsPath, "-brand = Brand V3\n");
		config.sharedTerms = [{ path: nextTermsPath }];
		expect(compiler.handleFileChange(tsconfigPath)).toEqual({
			isTsconfig: true,
			isSharedTerm: false,
		});
		expect(compiler.loadSharedTermsModule()).toContain("Brand V3");
		expect(readSpy).toHaveBeenCalledTimes(3);
	});

	it("does not cache missing shared term error states so newly created files recover immediately", () => {
		const missingPath = path.join(root, "missing.ftl");
		const { deps, sources } = memoryProject();
		const readSpy = deps.readSharedTerms;
		const compiler = createFluentCompiler({ sharedTerms: [missingPath] }, deps);

		expect(() => compiler.loadSharedTermsModule()).toThrow(
			`[fluent] Shared term file not found: ${missingPath}`,
		);
		expect(readSpy).toHaveBeenCalledTimes(1);

		sources.set(missingPath, "-brand = Recovered\n");
		expect(compiler.loadSharedTermsModule()).toContain("Recovered");
		expect(readSpy).toHaveBeenCalledTimes(2);

		// Subsequent call uses the newly populated cache.
		expect(compiler.loadSharedTermsModule()).toContain("Recovered");
		expect(readSpy).toHaveBeenCalledTimes(2);
	});
});
