export const VIRTUAL_SHARED_TERMS_ID = "fluent-content-mapper/shared-terms";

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
