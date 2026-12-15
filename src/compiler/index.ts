import { realpathSync } from "node:fs";
import path from "node:path";

import {
	formatConfigOptionDiagnostics,
	loadFluentConfigFromTsconfig,
	readSharedTermFiles,
	type ReadSharedTermsResult,
	type ResolvedSharedTermEntry,
	type SharedTermsOption,
	validateAndResolveFluentOptions,
} from "./config.js";
import { compileFtlToJs, type FtlDiagnostic, generateSharedTermsJs } from "./core/index.js";

export const VIRTUAL_SHARED_TERMS_ID = "fluent-content-mapper/shared-terms";

export interface FluentPluginOptions {
	tsconfig?: string;
	sharedTerms?: SharedTermsOption;
	defaultLocale?: string;
	useIsolating?: boolean;
}

export interface FluentCompilerDeps {
	readSharedTerms?: (entries: readonly ResolvedSharedTermEntry[]) => ReadSharedTermsResult;
}

export interface FileChangeResult {
	isTsconfig: boolean;
	isSharedTerm: boolean;
}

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

function canonicalizePath(targetPath: string): string {
	const resolved = path.resolve(targetPath);
	try {
		return realpathSync(resolved);
	} catch {
		try {
			return path.join(realpathSync(path.dirname(resolved)), path.basename(resolved));
		} catch {
			return resolved;
		}
	}
}

/**
 * Create a shared Fluent compiler managing configuration, diagnostics, shared-term caching, and compilation.
 */
export function createFluentCompiler(
	options?: FluentPluginOptions,
	deps?: FluentCompilerDeps,
): FluentCompiler {
	const readSharedTerms = deps?.readSharedTerms ?? readSharedTermFiles;
	let projectRoot = process.cwd();
	let tsconfigPath = path.resolve(projectRoot, options?.tsconfig ?? "tsconfig.json");
	let configFiles: string[] = [tsconfigPath];
	let resolvedSharedTerms: ResolvedSharedTermEntry[] = [];
	let resolvedDefaultLocale: string | undefined = options?.defaultLocale;
	let resolvedUseIsolating: boolean | undefined = options?.useIsolating;
	let cachedSharedTerms: ReadSharedTermsResult | null = null;
	let configError: Error | null = null;

	const usesTsconfigConfig =
		options?.sharedTerms === undefined ||
		options?.defaultLocale === undefined ||
		options?.useIsolating === undefined;

	function invalidateSharedTerms(): void {
		cachedSharedTerms = null;
	}

	function refreshConfig(): void {
		try {
			const tsConfig = loadFluentConfigFromTsconfig(tsconfigPath);
			configFiles = tsConfig.configFiles;

			const explicitOptionsInput =
				options?.sharedTerms !== undefined ||
				options?.defaultLocale !== undefined ||
				options?.useIsolating !== undefined
					? {
							...(options.sharedTerms !== undefined
								? { sharedTerms: options.sharedTerms }
								: {}),
							...(options.defaultLocale !== undefined
								? { defaultLocale: options.defaultLocale }
								: {}),
							...(options.useIsolating !== undefined
								? { useIsolating: options.useIsolating }
								: {}),
						}
					: undefined;

			const explicitValidated = validateAndResolveFluentOptions(
				explicitOptionsInput,
				projectRoot,
			);
			const tsconfigDiagnostics = tsConfig.diagnostics.filter((diag) => {
				const key = diag.path[0];
				if (key === "sharedTerms" && options?.sharedTerms !== undefined) return false;
				if (key === "defaultLocale" && options?.defaultLocale !== undefined) return false;
				if (key === "useIsolating" && options?.useIsolating !== undefined) return false;
				return true;
			});
			const diagnostics = [...tsconfigDiagnostics, ...explicitValidated.diagnostics];
			if (diagnostics.length > 0) {
				throw new Error(formatConfigOptionDiagnostics(diagnostics));
			}

			resolvedSharedTerms =
				options?.sharedTerms !== undefined
					? explicitValidated.sharedTerms
					: tsConfig.sharedTerms;
			resolvedDefaultLocale = explicitValidated.defaultLocale ?? tsConfig.defaultLocale;
			resolvedUseIsolating = explicitValidated.useIsolating ?? tsConfig.useIsolating;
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

	function getSharedTermFiles(): ReadSharedTermsResult {
		if (cachedSharedTerms !== null) {
			return cachedSharedTerms;
		}
		const result = readSharedTerms(resolvedSharedTerms);
		if (result.missingPaths.length === 0) {
			cachedSharedTerms = result;
		}
		return result;
	}

	function getSharedTermPaths(): string[] {
		const seen = new Set<string>();
		const paths: string[] = [];
		for (const entry of resolvedSharedTerms) {
			if (!seen.has(entry.path)) {
				seen.add(entry.path);
				paths.push(entry.path);
			}
		}
		return paths;
	}

	function getWatchTargets(): string[] {
		const targets = new Set<string>();
		if (usesTsconfigConfig) {
			for (const file of configFiles) {
				targets.add(file);
			}
		}
		for (const termPath of getSharedTermPaths()) {
			targets.add(termPath);
		}
		return [...targets];
	}

	function classifyPath(changedPath: string): FileChangeResult {
		const resolvedChanged = canonicalizePath(changedPath);
		const isTsconfig =
			usesTsconfigConfig &&
			configFiles.some((file) => canonicalizePath(file) === resolvedChanged);
		const isSharedTerm = resolvedSharedTerms.some(
			(entry) => canonicalizePath(entry.path) === resolvedChanged,
		);
		return { isTsconfig, isSharedTerm };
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
