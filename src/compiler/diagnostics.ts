import type { FtlDiagnostic } from "./core/index.js";

/**
 * Convert a UTF-16 character offset into 1-based line and column numbers.
 */
export function offsetToLineColumn(
	source: string,
	utf16Offset: number,
): { line: number; column: number } {
	const clamped = Math.max(0, Math.min(utf16Offset, source.length));
	let line = 1;
	let column = 1;
	const start = source.startsWith("\uFEFF") ? 1 : 0;
	for (let i = start; i < clamped; i += 1) {
		if (source[i] === "\n") {
			line += 1;
			column = 1;
		} else {
			column += 1;
		}
	}
	return { line, column };
}

/**
 * Format Fluent diagnostics with file name, line, and column.
 */
export function formatDiagnosticsError(
	fileName: string,
	source: string,
	diagnostics: readonly FtlDiagnostic[],
): string {
	return diagnostics
		.map((diag) => {
			const { line, column } = offsetToLineColumn(source, diag.start);
			return `[fluent] ${fileName}:${line}:${column}: ${diag.messageText}`;
		})
		.join("\n");
}
