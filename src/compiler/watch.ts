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

export function classifyChange(
	changed: string,
	configFiles: readonly string[],
	termFiles: readonly string[],
): FileChangeResult {
	return { isTsconfig: configFiles.includes(changed), isSharedTerm: termFiles.includes(changed) };
}
