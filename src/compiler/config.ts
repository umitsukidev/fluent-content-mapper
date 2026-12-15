import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { parse as parseJsoncTree, printParseErrorCode, type ParseError } from "jsonc-parser";

import type { SharedTermFile } from "./core/index.js";

export type SharedTermsOption = string[] | Record<string, string[]>;

export interface ResolvedSharedTermEntry {
	path: string;
	locale?: string;
}

export interface ReadSharedTermsResult {
	files: SharedTermFile[];
	watchedFiles: string[];
	missingPaths: string[];
}

/**
 * Parse JSONC text into a top-level object, supporting comments, trailing commas, UTF-8 BOM, and CR-only line endings.
 */
export function parseJsonc(input: string, filePath?: string): Record<string, unknown> {
	const normalized = input.startsWith("\uFEFF") ? input.slice(1) : input;
	const errors: ParseError[] = [];
	const parsed: unknown = parseJsoncTree(normalized, errors, {
		allowTrailingComma: true,
		disallowComments: false,
		allowEmptyContent: true,
	});
	const location = filePath ? ` (${filePath})` : "";
	if (errors.length > 0) {
		const first = errors[0]!;
		throw new Error(
			`Invalid JSONC${location}: ${printParseErrorCode(first.error)} at offset ${first.offset}`,
		);
	}
	if (parsed === undefined) {
		return {};
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new Error(`Invalid JSONC${location}: expected a top-level JSON object`);
	}
	return parsed as Record<string, unknown>;
}

/**
 * Resolve a `sharedTerms` option value (array or per-locale map) relative to `baseDir`.
 */
export function resolveSharedTermsOption(
	option: unknown,
	baseDir: string,
): ResolvedSharedTermEntry[] {
	if (option === undefined || option === null) {
		return [];
	}

	const entries: ResolvedSharedTermEntry[] = [];
	const seen = new Set<string>();

	function pushEntry(rawPath: string, locale?: string): void {
		const resolved = path.resolve(baseDir, rawPath);
		const key = `${locale ?? ""}::${resolved}`;
		if (seen.has(key)) {
			return;
		}
		seen.add(key);
		entries.push(locale !== undefined ? { path: resolved, locale } : { path: resolved });
	}

	if (Array.isArray(option)) {
		for (const item of option) {
			if (typeof item === "string" && item.length > 0) {
				pushEntry(item);
			}
		}
		return entries;
	}

	if (typeof option === "object") {
		for (const [locale, list] of Object.entries(option as Record<string, unknown>)) {
			if (!Array.isArray(list)) {
				continue;
			}
			for (const item of list) {
				if (typeof item === "string" && item.length > 0) {
					pushEntry(item, locale);
				}
			}
		}
	}

	return entries;
}

export interface LoadedFluentConfig {
	sharedTerms: ResolvedSharedTermEntry[];
	defaultLocale?: string;
	useIsolating?: boolean;
	declaringConfigPath?: string;
	configFiles: string[];
}

interface ContentMappersState {
	contentMappers: unknown;
	declaringConfigPath?: string;
}

function isFile(filePath: string): boolean {
	try {
		return statSync(filePath).isFile();
	} catch {
		return false;
	}
}

function canonicalizeConfigPath(filePath: string): string {
	const resolved = path.resolve(filePath);
	try {
		return realpathSync(resolved);
	} catch {
		return resolved;
	}
}

function isPathSpecifier(specifier: string): boolean {
	return (
		path.isAbsolute(specifier) ||
		specifier === "." ||
		specifier === ".." ||
		specifier.startsWith("./") ||
		specifier.startsWith("../")
	);
}

function resolveRelativeConfigPath(specifier: string, fromFile: string): string | null {
	const resolved = path.resolve(path.dirname(fromFile), specifier);
	if (isFile(resolved)) {
		return resolved;
	}
	if (!resolved.endsWith(".json") && isFile(`${resolved}.json`)) {
		return `${resolved}.json`;
	}
	const dirConfig = path.join(resolved, "tsconfig.json");
	if (isFile(dirConfig)) {
		return dirConfig;
	}
	return null;
}

function tryPackageResolve(requireFn: NodeJS.Require, specifier: string): string | null {
	try {
		const resolved = requireFn.resolve(specifier);
		return isFile(resolved) ? resolved : null;
	} catch {
		return null;
	}
}

function resolvePackageConfigPath(specifier: string, fromFile: string): string | null {
	const requireFn = createRequire(path.resolve(fromFile));
	const direct = tryPackageResolve(requireFn, specifier);
	if (direct && (specifier.endsWith(".json") || direct.endsWith(".json"))) {
		return direct;
	}
	if (!specifier.endsWith(".json")) {
		const withExtension = tryPackageResolve(requireFn, `${specifier}.json`);
		if (withExtension) {
			return withExtension;
		}
		const asDirectory = tryPackageResolve(requireFn, `${specifier}/tsconfig.json`);
		if (asDirectory) {
			return asDirectory;
		}
	}
	return direct;
}

function resolveExtendsPath(specifier: string, fromFile: string): string {
	if (specifier.length === 0) {
		throw new Error(`Invalid empty tsconfig extends entry in ${fromFile}`);
	}
	const resolved = isPathSpecifier(specifier)
		? resolveRelativeConfigPath(specifier, fromFile)
		: resolvePackageConfigPath(specifier, fromFile);
	if (resolved === null) {
		throw new Error(`Cannot resolve tsconfig extends "${specifier}" from ${fromFile}`);
	}
	return resolved;
}

function readExtendedConfigChain(tsconfigPath: string): {
	state: ContentMappersState;
	configFiles: string[];
} {
	const configFiles: string[] = [];
	const seenConfigFiles = new Set<string>();
	const visiting = new Set<string>();
	const state: ContentMappersState = { contentMappers: undefined };

	function visit(filePath: string): void {
		const resolvedPath = path.resolve(filePath);
		const canonical = canonicalizeConfigPath(resolvedPath);
		if (visiting.has(canonical)) {
			throw new Error(`Circular tsconfig extends detected at ${resolvedPath}`);
		}
		if (!seenConfigFiles.has(canonical)) {
			seenConfigFiles.add(canonical);
			configFiles.push(resolvedPath);
		}
		visiting.add(canonical);
		try {
			const raw = readFileSync(resolvedPath, "utf8");
			const parsed = parseJsonc(raw, resolvedPath);
			const extendsValue = parsed.extends;
			if (typeof extendsValue === "string") {
				visit(resolveExtendsPath(extendsValue, resolvedPath));
			} else if (Array.isArray(extendsValue)) {
				for (const item of extendsValue) {
					if (typeof item !== "string") {
						throw new Error(`Invalid tsconfig extends entry in ${resolvedPath}`);
					}
					visit(resolveExtendsPath(item, resolvedPath));
				}
			} else if (extendsValue !== undefined) {
				throw new Error(`Invalid tsconfig extends value in ${resolvedPath}`);
			}

			if (Object.hasOwn(parsed, "contentMappers")) {
				state.contentMappers = parsed.contentMappers;
				state.declaringConfigPath = resolvedPath;
			}
		} finally {
			visiting.delete(canonical);
		}
	}

	visit(tsconfigPath);
	return { state, configFiles };
}

/**
 * Load `contentMappers[].options` (`sharedTerms`, `defaultLocale`, and `useIsolating`) for `fluent-content-mapper` from a `tsconfig.json`, resolving `extends` inheritance.
 */
export function loadFluentConfigFromTsconfig(tsconfigPath: string): LoadedFluentConfig {
	const resolvedTsconfigPath = path.resolve(tsconfigPath);
	if (!existsSync(resolvedTsconfigPath)) {
		return { sharedTerms: [], configFiles: [resolvedTsconfigPath] };
	}
	const { state, configFiles } = readExtendedConfigChain(resolvedTsconfigPath);

	if (!Array.isArray(state.contentMappers) || state.declaringConfigPath === undefined) {
		return { sharedTerms: [], configFiles };
	}

	const baseDir = path.dirname(state.declaringConfigPath);
	for (const entry of state.contentMappers as Array<{
		package?: unknown;
		options?: { sharedTerms?: unknown; defaultLocale?: unknown; useIsolating?: unknown };
	}>) {
		if (entry && typeof entry === "object" && entry.package === "fluent-content-mapper") {
			const sharedTerms = resolveSharedTermsOption(entry.options?.sharedTerms, baseDir);
			const rawDefaultLocale = entry.options?.defaultLocale;
			const defaultLocale =
				typeof rawDefaultLocale === "string" && rawDefaultLocale.length > 0
					? rawDefaultLocale
					: undefined;
			const rawUseIsolating = entry.options?.useIsolating;
			return {
				sharedTerms,
				...(defaultLocale !== undefined ? { defaultLocale } : {}),
				...(typeof rawUseIsolating === "boolean" ? { useIsolating: rawUseIsolating } : {}),
				declaringConfigPath: state.declaringConfigPath,
				configFiles,
			};
		}
	}

	return { sharedTerms: [], declaringConfigPath: state.declaringConfigPath, configFiles };
}

/**
 * Load `contentMappers[].options.sharedTerms` for `fluent-content-mapper` from a `tsconfig.json`.
 */
export function loadSharedTermsFromTsconfig(tsconfigPath: string): ResolvedSharedTermEntry[] {
	return loadFluentConfigFromTsconfig(tsconfigPath).sharedTerms;
}

/**
 * Read resolved `sharedTerms` `.ftl` files from disk, reporting any missing paths.
 */
export function readSharedTermFiles(
	entries: readonly ResolvedSharedTermEntry[],
): ReadSharedTermsResult {
	const files: SharedTermFile[] = [];
	const watchedFiles: string[] = [];
	const watchedSeen = new Set<string>();
	const missingPaths: string[] = [];

	for (const entry of entries) {
		if (!watchedSeen.has(entry.path)) {
			watchedSeen.add(entry.path);
			watchedFiles.push(entry.path);
		}
		if (!existsSync(entry.path)) {
			missingPaths.push(entry.path);
			continue;
		}
		const source = readFileSync(entry.path, "utf8");
		files.push(
			entry.locale !== undefined
				? { path: entry.path, source, locale: entry.locale }
				: { path: entry.path, source },
		);
	}

	return { files, watchedFiles, missingPaths };
}

/**
 * Compute a deterministic non-empty fingerprint for `dynamicConfig` projects.
 */
export function computeConfigIdentity(files: readonly SharedTermFile[]): string {
	if (files.length === 0) {
		return "default";
	}
	const hash = createHash("sha256");
	for (const file of files) {
		hash.update(file.locale ?? "");
		hash.update("\0");
		hash.update(file.path);
		hash.update("\0");
		hash.update(file.source);
		hash.update("\0");
	}
	return hash.digest("hex");
}
