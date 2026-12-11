import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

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
 * Strip `//` and `/* ... *\/` comments and trailing commas from JSONC text while preserving strings.
 */
export function stripJsonCommentsAndTrailingCommas(input: string): string {
	let out = "";
	let inString = false;
	let escaped = false;
	let inLineComment = false;
	let inBlockComment = false;

	for (let i = 0; i < input.length; i += 1) {
		const ch = input[i]!;
		const next = input[i + 1];

		if (inLineComment) {
			if (ch === "\n") {
				inLineComment = false;
				out += ch;
			}
			continue;
		}

		if (inBlockComment) {
			if (ch === "*" && next === "/") {
				inBlockComment = false;
				i += 1;
			} else if (ch === "\n") {
				out += ch;
			}
			continue;
		}

		if (inString) {
			out += ch;
			if (escaped) {
				escaped = false;
			} else if (ch === "\\") {
				escaped = true;
			} else if (ch === '"') {
				inString = false;
			}
			continue;
		}

		if (ch === '"') {
			inString = true;
			out += ch;
			continue;
		}

		if (ch === "/" && next === "/") {
			inLineComment = true;
			i += 1;
			continue;
		}

		if (ch === "/" && next === "*") {
			inBlockComment = true;
			i += 1;
			continue;
		}

		if (ch === ",") {
			let j = i + 1;
			while (j < input.length && /\s/.test(input[j]!)) {
				j += 1;
			}
			const lookahead = input[j];
			if (lookahead === "}" || lookahead === "]") {
				continue;
			}
		}

		out += ch;
	}

	return out;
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
}

/**
 * Load `contentMappers[].options` (`sharedTerms`, `defaultLocale`, and `useIsolating`) for `fluent-content-mapper` from a `tsconfig.json`.
 */
export function loadFluentConfigFromTsconfig(tsconfigPath: string): LoadedFluentConfig {
	if (!existsSync(tsconfigPath)) {
		return { sharedTerms: [] };
	}
	const raw = readFileSync(tsconfigPath, "utf8");
	const parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(raw)) as {
		contentMappers?: Array<{
			package?: unknown;
			options?: { sharedTerms?: unknown; defaultLocale?: unknown; useIsolating?: unknown };
		}>;
	};

	if (!Array.isArray(parsed.contentMappers)) {
		return { sharedTerms: [] };
	}

	const baseDir = path.dirname(tsconfigPath);
	for (const entry of parsed.contentMappers) {
		if (entry && entry.package === "fluent-content-mapper") {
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
			};
		}
	}

	return { sharedTerms: [] };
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
