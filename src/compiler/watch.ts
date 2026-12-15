export interface FileChangeResult {
	isTsconfig: boolean;
	isSharedTerm: boolean;
}

export function watchTargets(
	configFiles: readonly string[],
	termFiles: readonly string[],
): string[] {
	return [...new Set([...configFiles, ...termFiles])];
}
