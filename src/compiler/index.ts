import path from "node:path";

import { compileFtlToJs, type FtlDiagnostic, generateSharedTermsJs } from "#/wasm/index.js";

import {
	loadFluentConfigFromTsconfig,
	readSharedTermFiles,
	type ReadSharedTermsResult,
	type ResolvedSharedTermEntry,
	resolveSharedTermsOption,
	type SharedTermsOption,
} from "./config.js";

export const VIRTUAL_SHARED_TERMS_ID = "virtual:fluent-content-mapper/shared-terms";

export interface FluentPluginOptions {
	tsconfig?: string;
	sharedTerms?: SharedTermsOption;
	defaultLocale?: string;
	useIsolating?: boolean;
}

export interface FileChangeResult {
	isTsconfig: boolean;
	isSharedTerm: boolean;
}

export interface FluentCompiler {
	setProjectRoot(root: string): void;
	refreshConfig(): void;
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
 * Create a shared Fluent compiler managing configuration, diagnostics, and compilation.
 */
export function createFluentCompiler(options?: FluentPluginOptions): FluentCompiler {
	let projectRoot = process.cwd();
	let tsconfigPath = path.resolve(projectRoot, options?.tsconfig ?? "tsconfig.json");
	let resolvedSharedTerms: ResolvedSharedTermEntry[] = [];
	let resolvedDefaultLocale: string | undefined = options?.defaultLocale;
	let resolvedUseIsolating: boolean | undefined = options?.useIsolating;

	const usesTsconfigConfig =
		options?.sharedTerms === undefined ||
		options?.defaultLocale === undefined ||
		options?.useIsolating === undefined;

	function refreshConfig(): void {
		const tsConfig = loadFluentConfigFromTsconfig(tsconfigPath);
		resolvedSharedTerms =
			options?.sharedTerms !== undefined
				? resolveSharedTermsOption(options.sharedTerms, projectRoot)
				: tsConfig.sharedTerms;
		resolvedDefaultLocale = options?.defaultLocale ?? tsConfig.defaultLocale;
		resolvedUseIsolating = options?.useIsolating ?? tsConfig.useIsolating;
	}

	refreshConfig();

	function setProjectRoot(root: string): void {
		projectRoot = path.resolve(root);
		tsconfigPath = path.resolve(projectRoot, options?.tsconfig ?? "tsconfig.json");
		refreshConfig();
	}

	function getSharedTermFiles(): ReadSharedTermsResult {
		return readSharedTermFiles(resolvedSharedTerms);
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
			targets.add(tsconfigPath);
		}
		for (const termPath of getSharedTermPaths()) {
			targets.add(termPath);
		}
		return [...targets];
	}

	function classifyPath(changedPath: string): FileChangeResult {
		const resolvedChanged = path.resolve(changedPath);
		const isTsconfig = usesTsconfigConfig && resolvedChanged === tsconfigPath;
		const isSharedTerm = resolvedSharedTerms.some((entry) => entry.path === resolvedChanged);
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
		}
		return status;
	}

	function requireSharedTermFiles() {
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
