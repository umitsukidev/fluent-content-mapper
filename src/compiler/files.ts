import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

import {
	resolveFluentConfig,
	type ReadSharedTermsResult,
	type ResolvedSharedTermEntry,
} from "./config.js";
import type { SharedTermFile } from "./core/index.js";
import { readExtendedContentMappers } from "./tsconfig-files.js";
import type { FileChangeResult } from "./watch.js";

export function loadFluentConfigFromTsconfig(tsconfigPath: string) {
	return resolveFluentConfig(readExtendedContentMappers(tsconfigPath));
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

export function canonicalizePath(
	targetPath: string,
	realpath: (file: string) => string = realpathSync,
): string {
	const resolved = path.resolve(targetPath);
	try {
		return realpath(resolved);
	} catch {
		try {
			return path.join(realpath(path.dirname(resolved)), path.basename(resolved));
		} catch {
			return resolved;
		}
	}
}

export function matchWatchPaths(
	changedPath: string,
	configFiles: readonly string[],
	termFiles: readonly string[],
	canonicalize: (file: string) => string,
): FileChangeResult {
	const changed = canonicalize(changedPath);
	return {
		isTsconfig: configFiles.some((file) => canonicalize(file) === changed),
		isSharedTerm: termFiles.some((file) => canonicalize(file) === changed),
	};
}
