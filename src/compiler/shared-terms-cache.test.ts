import { expect, it, vi } from "vitest";

import type { ReadSharedTermsResult } from "./config.js";
import { createSharedTermsCache } from "./shared-terms-cache.js";

it("reads lazily, retries missing terms, and reuses complete results until invalidation", () => {
	const complete = { files: [], watchedFiles: [], missingPaths: [] };
	const read = vi
		.fn<() => ReadSharedTermsResult>()
		.mockReturnValue(complete)
		.mockReturnValueOnce({ ...complete, missingPaths: ["missing.ftl"] });
	const cache = createSharedTermsCache(read);
	expect(read).not.toHaveBeenCalled();
	expect(cache.get().missingPaths).toEqual(["missing.ftl"]);
	expect(cache.get()).toBe(complete);
	expect(cache.get()).toBe(complete);
	expect(read).toHaveBeenCalledTimes(2);
	cache.invalidate();
	expect(read).toHaveBeenCalledTimes(2);
	expect(cache.get()).toBe(complete);
	expect(read).toHaveBeenCalledTimes(3);
});
