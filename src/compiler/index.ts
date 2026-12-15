import path from "node:path";

import {
	type FluentPluginOptions,
	mergeCompilerOptions,
	usesTsconfig,
	type ReadSharedTermsResult,
	type ResolvedSharedTermEntry,
} from "./config.js";
import { compileFtlToJs, type FtlDiagnostic, generateSharedTermsJs } from "./core/index.js";
import { canonicalizePath, loadFluentConfigFromTsconfig, readSharedTermFiles } from "./files.js";
import { createSharedTermsCache } from "./shared-terms-cache.js";
import { classifyChange, type FileChangeResult, watchTargets } from "./watch.js";

export const VIRTUAL_SHARED_TERMS_ID = "fluent-content-mapper/shared-terms";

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
 * Convert a UTF-16 character offset into 1-based line and column numbers.
 */
export function offsetToLineColumn(
	source: string,
	utf16Offset: number,
): { line: number; column: number } {
	const clamped = Math.max(0, Math.min(utf16Offset, source.length));
	let line = 1;
	let column = 1;
	for (let i = 0; i < clamped; i += 1) {
		if (source[i] === "\n") {
			line += 1;
			column = 1;
		} else {
			column += 1;
		}
	}
	return { line, column };
}

/**
 * Format Fluent diagnostics with file name, line, and column.
 */
export function formatDiagnosticsError(
	fileName: string,
	source: string,
	diagnostics: readonly FtlDiagnostic[],
): string {
	return diagnostics
		.map((diag) => {
			const { line, column } = offsetToLineColumn(source, diag.start);
			return `[fluent] ${fileName}:${line}:${column}: ${diag.messageText}`;
		})
		.join("\n");
}

/**
 * Return the clean file path if `id` targets a non-virtual `.ftl` module, or `null` otherwise.
 */
export function isTargetFtlId(id: string): string | null {
	const [cleanId] = id.split("?", 1);
	if (!cleanId || cleanId.startsWith("\0") || !cleanId.endsWith(".ftl")) {
		return null;
	}
	return cleanId;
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
		() => readSharedTerms(resolvedSharedTerms),
	);
	let configError: Error | null = null;

	const usesTsconfigConfig = usesTsconfig(options);

	function refreshConfig(): void {
		try {
			const tsConfig = loadConfig(tsconfigPath);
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
		return classifyChange(
			canonicalize(changedPath),
			watchedConfigs().map((file) => canonicalize(file)),
			getSharedTermPaths().map((file) => canonicalize(file)),
		);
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

	function requireSharedTermFiles() {
		if (configError !== null) {
			refreshConfig();
			if (configError !== null) {
				throw configError;
			}
		}
		const { files, missingPaths } = getSharedTermFiles();
		if (missingPaths.length > 0) {
			throw new Error(`[fluent] Shared term file not found: ${missingPaths.join(", ")}`);
		}
		return files;
	}

	function loadSharedTermsModule(): string {
		const files = requireSharedTermFiles();
		const out = generateSharedTermsJs({ sharedTerms: files });
		if (out.diagnostics.length > 0) {
			throw new Error(
				out.diagnostics.map((diag) => `[fluent] ${diag.messageText}`).join("\n"),
			);
		}
		return out.jsCode;
	}

	function compileFtl(fileName: string, source: string): string {
		const files = requireSharedTermFiles();
		const out = compileFtlToJs({
			fileName,
			source,
			sharedTermsImport: VIRTUAL_SHARED_TERMS_ID,
			sharedTerms: files,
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
