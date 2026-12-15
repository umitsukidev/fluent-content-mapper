import type { ReadSharedTermsResult } from "./config.js";

export function createSharedTermsCache(read: () => ReadSharedTermsResult) {
	let cached: ReadSharedTermsResult | undefined;

	function get(): ReadSharedTermsResult {
		if (cached) return cached;
		const result = read();
		if (result.missingPaths.length === 0) cached = result;
		return result;
	}

	function invalidate(): void {
		cached = undefined;
	}

	return { get, invalidate };
}
