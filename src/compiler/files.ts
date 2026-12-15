import { existsSync, readFileSync } from "node:fs";

import {
	resolveFluentConfig,
	type ReadSharedTermsResult,
	type ResolvedSharedTermEntry,
} from "./config.js";
import type { SharedTermFile } from "./core/index.js";
import { readExtendedContentMappers } from "./tsconfig-files.js";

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
