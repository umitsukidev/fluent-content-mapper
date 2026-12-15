import type { ReadSharedTermsResult } from "./config.js";

export function createSharedTermsCache<T extends ReadSharedTermsResult>(read: () => T) {
	let cached: T | undefined;

	function get(): T {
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
