import path from "node:path";

import {
	type FluentPluginOptions,
	mergeCompilerOptions,
	usesTsconfig,
	type ReadSharedTermsResult,
	type ResolvedSharedTermEntry,
} from "./config.js";
import { compileFtlToJs, generateSharedTermsJs } from "./core/index.js";
import { formatDiagnosticsError } from "./diagnostics.js";
import {
	canonicalizePath,
	matchWatchPaths,
	loadFluentConfigFromTsconfig,
	readSharedTermFiles,
} from "./files.js";
import { VIRTUAL_SHARED_TERMS_ID } from "./module-id.js";
import { createSharedTermInput } from "./shared-term-input.js";
import { createSharedTermsCache } from "./shared-terms-cache.js";
import { type FileChangeResult, watchTargets } from "./watch.js";

export type { FluentPluginOptions } from "./config.js";

export interface FluentCompilerDeps {
	projectRoot?: string;
	loadConfig?: typeof loadFluentConfigFromTsconfig;
	canonicalize?: (file: string) => string;
	readSharedTerms?: (entries: readonly ResolvedSharedTermEntry[]) => ReadSharedTermsResult;
}

export type { FileChangeResult } from "./watch.js";

export interface FluentCompiler {
	setProjectRoot(root: string): void;
	refreshConfig(): void;
	invalidateSharedTerms(): void;
	usesTsconfig(): boolean;
	getTsconfigPath(): string;
	getSharedTermPaths(): string[];
	getWatchTargets(): string[];
	isRelevantWatchPath(changedPath: string): boolean;
	handleFileChange(changedPath: string): FileChangeResult;
	loadSharedTermsModule(): string;
	compileFtl(fileName: string, source: string): string;
}

/**
 * Create a shared Fluent compiler managing configuration, diagnostics, shared-term caching, and compilation.
 */
export function createFluentCompiler(
	options?: FluentPluginOptions,
	deps?: FluentCompilerDeps,
): FluentCompiler {
	const readSharedTerms = deps?.readSharedTerms ?? readSharedTermFiles;
	const loadConfig = deps?.loadConfig ?? loadFluentConfigFromTsconfig;
	const canonicalize = deps?.canonicalize ?? canonicalizePath;
	let projectRoot = deps?.projectRoot ?? process.cwd();
	let tsconfigPath = path.resolve(projectRoot, options?.tsconfig ?? "tsconfig.json");
	let configFiles: string[] = [tsconfigPath];
	let resolvedSharedTerms: ResolvedSharedTermEntry[] = [];
	let resolvedDefaultLocale: string | undefined = options?.defaultLocale;
	let resolvedUseIsolating: boolean | undefined = options?.useIsolating;
	const { get: getSharedTermFiles, invalidate: invalidateSharedTerms } = createSharedTermsCache(
		() => {
			const snapshot = readSharedTerms(resolvedSharedTerms);
			return { ...snapshot, input: createSharedTermInput(snapshot.files, canonicalize) };
		},
	);
	let configError: Error | null = null;

	const usesTsconfigConfig = usesTsconfig(options);

	function refreshConfig(): void {
		try {
			const tsConfig = usesTsconfigConfig
				? loadConfig(tsconfigPath)
				: { sharedTerms: [], diagnostics: [], configFiles: [] };
			configFiles = tsConfig.configFiles;

			const merged = mergeCompilerOptions(tsConfig, options, projectRoot);
			resolvedSharedTerms = merged.sharedTerms;
			resolvedDefaultLocale = merged.defaultLocale;
			resolvedUseIsolating = merged.useIsolating;
			configError = null;
		} catch (error) {
			configError = error instanceof Error ? error : new Error(String(error));
		}
		invalidateSharedTerms();
	}

	refreshConfig();

	function setProjectRoot(root: string): void {
		projectRoot = path.resolve(root);
		tsconfigPath = path.resolve(projectRoot, options?.tsconfig ?? "tsconfig.json");
		configFiles = [tsconfigPath];
		refreshConfig();
	}

	function getSharedTermPaths(): string[] {
		return [...new Set(resolvedSharedTerms.map((entry) => entry.path))];
	}

	function watchedConfigs(): string[] {
		return usesTsconfigConfig ? configFiles : [];
	}

	function getWatchTargets(): string[] {
		return watchTargets(watchedConfigs(), getSharedTermPaths());
	}

	function classifyPath(changedPath: string): FileChangeResult {
		return matchWatchPaths(changedPath, watchedConfigs(), getSharedTermPaths(), canonicalize);
	}

	function isRelevantWatchPath(changedPath: string): boolean {
		const { isTsconfig, isSharedTerm } = classifyPath(changedPath);
		return isTsconfig || isSharedTerm;
	}

	function handleFileChange(changedPath: string): FileChangeResult {
		const status = classifyPath(changedPath);
		if (status.isTsconfig) {
			refreshConfig();
		} else if (status.isSharedTerm) {
			invalidateSharedTerms();
		}
		return status;
	}

	function requireSharedTerms() {
		if (configError !== null) {
			refreshConfig();
			if (configError !== null) {
				throw configError;
			}
		}
		const snapshot = getSharedTermFiles();
		const { missingPaths } = snapshot;
		if (missingPaths.length > 0) {
			throw new Error(`[fluent] Shared term file not found: ${missingPaths.join(", ")}`);
		}
		return snapshot;
	}

	function loadSharedTermsModule(): string {
		const { files } = requireSharedTerms();
		const out = generateSharedTermsJs({ sharedTerms: files });
		if (out.diagnostics.length > 0) {
			throw new Error(
				out.diagnostics.map((diag) => `[fluent] ${diag.messageText}`).join("\n"),
			);
		}
		return out.jsCode;
	}

	function compileFtl(fileName: string, source: string): string {
		const { input } = requireSharedTerms();
		const out = compileFtlToJs({
			...input(fileName, source),
			sharedTermsImport: VIRTUAL_SHARED_TERMS_ID,
			...(resolvedUseIsolating !== undefined ? { useIsolating: resolvedUseIsolating } : {}),
			...(resolvedDefaultLocale !== undefined
				? { defaultLocale: resolvedDefaultLocale }
				: {}),
		});
		if (out.diagnostics.length > 0) {
			throw new Error(formatDiagnosticsError(fileName, source, out.diagnostics));
		}
		return out.jsCode;
	}

	return {
		setProjectRoot,
		refreshConfig,
		invalidateSharedTerms,
		usesTsconfig: () => usesTsconfigConfig,
		getTsconfigPath: () => tsconfigPath,
		getSharedTermPaths,
		getWatchTargets,
		isRelevantWatchPath,
		handleFileChange,
		loadSharedTermsModule,
		compileFtl,
	};
}
